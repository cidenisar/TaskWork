"use server";

import { revalidatePath } from "next/cache";
import { requireProfile, requireAdmin } from "@/lib/auth";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { puedeGestionarBajas, puedeGestionarDeposito } from "@/lib/types";
import { CATEGORIA_EQUIPO_LABEL as RACK_CATEGORIA_LABEL } from "@/components/racks/types";
import { CATEGORIA_EQUIPO_LABEL as EQUIPO_CATEGORIA_LABEL } from "@/components/equipos/types";
import { TIPO_EQUIPO_LABEL as TIPO_EQUIPO_DEPOSITO_LABEL } from "@/components/deposito/types";
import { nuevoNumeroGeneracionEntrega } from "@/lib/deposito/numero-generacion";
import { renderEntregaDepositoPdf } from "@/lib/pdf/render";
import { buildEntregaDepositoFilename } from "@/lib/pdf/filename";
import { resolverEquipo, resolverEquipoMantenimiento, TABLA_POR_TIPO } from "@/lib/equipamiento/resolver-equipo";
import { ejecutarBaja } from "@/lib/equipamiento/dar-de-baja";
import { nuevoNumeroGeneracionMantenimientoEquipamiento } from "@/lib/mantenimiento/numero-generacion";
import { renderMantenimientoPdf } from "@/lib/pdf/render";
import { buildMantenimientoFilename } from "@/lib/pdf/filename";
import { obtenerDestinatariosAutoEnvio } from "@/lib/email/destinatarios-auto-envio";
import { enviarPdfPorEmail } from "@/lib/email/enviar-pdf";
import { verificarLimiteIa } from "@/lib/ai/rate-limit";
import { crearMensajeIa, hayAlgunaIaConfigurada } from "@/lib/ai/motor";
import type {
  MotivoBaja,
  MotivoEntregaDeposito,
  CondicionMaterial,
  TipoEquipoBaja,
  TipoEquipoMantenimiento,
  EstadoChecklist,
  MotivoReprogramacionMantenimiento,
} from "@/lib/database.types";

export interface EstimarConsumoResult {
  success: boolean;
  error?: string;
  estimados?: number;
  sinDato?: number;
}

interface Watts {
  promedio: number | null;
  max: number | null;
}

/**
 * Backfill de "Consumo estimado (IA)" para equipamiento que ya estaba
 * cargado antes de que existiera este campo (o para el que la IA no pudo
 * estimar en el momento del relevamiento). Un solo pedido a Claude con
 * TODOS los ítems pendientes de un sitio — más barato y rápido que uno por
 * ítem — pide promedio y máximo por cada uno, en el mismo orden. Solo
 * texto (categoría + marca/modelo ya identificados), sin fotos: la
 * estimación es por conocimiento general de ese modelo, no por lo que se
 * ve en una imagen. Pide los dos valores por separado — un solo número
 * confundía el vatiaje nominal de la fuente/cargador del equipo con lo que
 * en los hechos consume en uso normal (ej. una notebook con cargador de
 * 65W consume mucho menos que eso la mayoría del tiempo).
 */
async function estimarWatts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  items: { texto: string; marcaModelo: string | null; categoriaLabel: string }[],
): Promise<Watts[]> {
  if (items.length === 0) return [];
  if (!hayAlgunaIaConfigurada()) return items.map(() => ({ promedio: null, max: null }));

  const listado = items
    .map((it, i) => `${i + 1}. [${it.categoriaLabel}] ${it.texto}${it.marcaModelo ? ` — marca/modelo: ${it.marcaModelo}` : " — sin marca/modelo legible"}`)
    .join("\n");

  try {
    // tipo "texto": es una ESTIMACIÓN por conocimiento general, no una lectura — varias IAs casi nunca dan el mismo número
    // exacto, así que no se vota: responde la primera IA prendida (en orden de prioridad).
    const response = await crearMensajeIa(supabase, { endpoint: "ubicaciones/estimar-consumo", modulo: "ubicaciones", userId, tipo: "texto" }, {
      model: "claude-opus-5",
      max_tokens: 2048,
      output_config: { effort: "low" },
      system:
        "Estimás el consumo eléctrico de equipamiento de telecomunicaciones/energía de un sitio técnico, a partir de tu conocimiento " +
        "general de marcas/modelos — nunca a partir de una foto, solo del texto que te paso. Para cada ítem dame DOS números: " +
        '"promedio" (consumo típico en Watts en uso normal) y "max" (consumo pico/máximo en Watts, bajo la carga más alta que pueda ' +
        "darse en operación normal). Importante: el promedio es el consumo REAL típico, NUNCA el vatiaje nominal de la fuente/" +
        "cargador/power supply del equipo si ese número es mayor — una fuente de 65W es lo máximo que PUEDE entregar, no lo que el " +
        "equipo consume la mayoría del tiempo. El máximo sí puede acercarse al vatiaje nominal de la fuente cuando el equipo puede " +
        "llegar a exigirle casi toda su capacidad, pero no lo copies mecánicamente sin pensarlo — siempre \"max\" >= \"promedio\". Es " +
        "una ESTIMACIÓN para planificación energética, no una medición exacta: está bien dar números aproximados si conocés el rango " +
        "típico de ese modelo o de modelos muy similares de la misma familia/fabricante. Devolvé null en los dos campos de un ítem si " +
        "no tiene marca/modelo, o si la marca/modelo no te resulta nada familiar — nunca inventes un número para un equipo que no " +
        "podés justificar de ninguna forma.\n\n" +
        `Respondé ÚNICAMENTE con un JSON válido: un array de ${items.length} objetos {"promedio": number | null, "max": number | ` +
        "null}, en el MISMO ORDEN que la lista (uno por ítem, ninguno de más ni de menos), sin texto antes ni después, sin bloque de " +
        "código markdown.",
      messages: [{ role: "user", content: `Lista de equipamiento:\n${listado}` }],
    });
    const textBlock = response.content.find((b) => b.type === "text");
    if (response.stop_reason === "refusal" || !textBlock) return items.map(() => ({ promedio: null, max: null }));
    const match = textBlock.text.match(/\[[\s\S]*\]/);
    const parsed = JSON.parse(match ? match[0] : textBlock.text);
    if (!Array.isArray(parsed)) return items.map(() => ({ promedio: null, max: null }));
    return items.map((_, i) => {
      const v = parsed[i];
      const promedio = v && typeof v.promedio === "number" && Number.isFinite(v.promedio) && v.promedio > 0 ? v.promedio : null;
      const maxCrudo = v && typeof v.max === "number" && Number.isFinite(v.max) && v.max > 0 ? v.max : null;
      const max = maxCrudo !== null && promedio !== null ? Math.max(maxCrudo, promedio) : maxCrudo;
      return { promedio, max };
    });
  } catch {
    return items.map(() => ({ promedio: null, max: null }));
  }
}

/**
 * Solo Administrador: `rack_equipamientos`/`equipos` tienen UPDATE
 * restringido a is_admin() por RLS (a propósito, para no dejar que
 * cualquier técnico edite equipamiento que cargó otro) — así que esto
 * fallaría en silencio (0 filas afectadas) para un técnico, no con un
 * error. Se valida el rol explícitamente para dar un mensaje claro en vez
 * de ese silencio.
 */
export async function estimarConsumoRacksAction(rackIds: string[]): Promise<EstimarConsumoResult> {
  const profile = await requireProfile();
  if (profile.rol !== "admin") return { success: false, error: "Solo un Administrador puede completar esto." };
  if (rackIds.length === 0) return { success: true, estimados: 0, sinDato: 0 };

  const supabase = await createClient();
  const limite = await verificarLimiteIa(supabase, profile.id);
  if (!limite.permitido) return { success: false, error: limite.error };

  const { data: pendientes, error } = await supabase
    .from("rack_equipamientos")
    .select("id, texto, marca_modelo, categoria_equipo")
    .in("rack_id", rackIds)
    .is("consumo_promedio_w", null);
  if (error) return { success: false, error: error.message };
  if (!pendientes || pendientes.length === 0) return { success: true, estimados: 0, sinDato: 0 };

  const watts = await estimarWatts(
    supabase,
    profile.id,
    pendientes.map((p) => ({ texto: p.texto, marcaModelo: p.marca_modelo, categoriaLabel: RACK_CATEGORIA_LABEL[p.categoria_equipo] })),
  );

  let estimados = 0;
  let sinDato = 0;
  for (let i = 0; i < pendientes.length; i++) {
    if (watts[i].promedio === null) {
      sinDato++;
      continue;
    }
    const { error: updErr } = await supabase
      .from("rack_equipamientos")
      .update({ consumo_promedio_w: watts[i].promedio, consumo_max_w: watts[i].max })
      .eq("id", pendientes[i].id);
    if (!updErr) estimados++;
  }
  revalidatePath("/ubicaciones/[id]", "page");
  return { success: true, estimados, sinDato };
}

export async function estimarConsumoEquiposAction(ubicacionIds: string[]): Promise<EstimarConsumoResult> {
  const profile = await requireProfile();
  if (profile.rol !== "admin") return { success: false, error: "Solo un Administrador puede completar esto." };
  if (ubicacionIds.length === 0) return { success: true, estimados: 0, sinDato: 0 };

  const supabase = await createClient();
  const limite = await verificarLimiteIa(supabase, profile.id);
  if (!limite.permitido) return { success: false, error: limite.error };

  const { data: pendientes, error } = await supabase
    .from("equipos")
    .select("id, texto, marca_modelo, categoria_equipo")
    .in("ubicacion_id", ubicacionIds)
    .is("consumo_promedio_w", null);
  if (error) return { success: false, error: error.message };
  if (!pendientes || pendientes.length === 0) return { success: true, estimados: 0, sinDato: 0 };

  const watts = await estimarWatts(
    supabase,
    profile.id,
    pendientes.map((p) => ({ texto: p.texto, marcaModelo: p.marca_modelo, categoriaLabel: EQUIPO_CATEGORIA_LABEL[p.categoria_equipo] })),
  );

  let estimados = 0;
  let sinDato = 0;
  for (let i = 0; i < pendientes.length; i++) {
    if (watts[i].promedio === null) {
      sinDato++;
      continue;
    }
    const { error: updErr } = await supabase
      .from("equipos")
      .update({ consumo_promedio_w: watts[i].promedio, consumo_max_w: watts[i].max })
      .eq("id", pendientes[i].id);
    if (!updErr) estimados++;
  }
  revalidatePath("/ubicaciones/[id]", "page");
  return { success: true, estimados, sinDato };
}

export interface DarDeBajaPayload {
  tipoEquipo: TipoEquipoBaja;
  equipoId: string;
  motivo: MotivoBaja;
  comentario: string;
  fecha: string;
}

export interface DarDeBajaResult {
  success: boolean;
  error?: string;
  bajaId?: string;
  numeroGeneracion?: string;
}

/**
 * Dar de baja un equipo: lo saca del equipamiento activo del sitio
 * (`estado = 'baja'`, nunca se borra la fila) y genera un comprobante en
 * PDF para entregar junto con el equipo físico a depósito. Solo Admin/
 * Supervisor — mismo gate que Estadísticas — y por eso corre con el
 * cliente de Service Role: `rack_equipamientos`/`equipos`/`tablero_circuitos`
 * tienen UPDATE restringido a `is_admin()` por RLS (un Supervisor no pasaría
 * ese check directo) — bypasear RLS acá es controlado porque la action en sí
 * ya valida el rol antes de tocar nada.
 */
export async function darDeBajaAction(payload: DarDeBajaPayload): Promise<DarDeBajaResult> {
  const profile = await requireProfile();
  if (!puedeGestionarBajas(profile.rol)) {
    return { success: false, error: "Solo un Administrador o Supervisor puede dar de baja equipamiento." };
  }
  if (!payload.fecha) return { success: false, error: "Falta la fecha." };

  let service: ReturnType<typeof createServiceRoleClient>;
  try {
    service = createServiceRoleClient();
  } catch {
    return {
      success: false,
      error: "Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor — sin esa variable no se puede dar de baja equipamiento.",
    };
  }

  const resultado = await ejecutarBaja(service, { ...payload, realizadoPorProfileId: profile.id, realizoNombre: profile.nombreCompleto });
  if (resultado.success) revalidatePath("/ubicaciones/[id]", "page");
  return resultado;
}

export interface EntregarEquipoADepositoPayload {
  tipoEquipo: TipoEquipoBaja;
  equipoId: string;
  condicion: CondicionMaterial;
  motivo: MotivoEntregaDeposito;
  comentario: string;
  fecha: string;
}

export interface EntregarADepositoResult {
  success: boolean;
  error?: string;
  entregaId?: string;
  numeroGeneracion?: string;
}

/**
 * Entregar a depósito un equipo que YA estaba cargado en un sitio (no es
 * una Baja: el equipo vuelve nuevo/usado-funcional, no roto/obsoleto) —
 * mismo mecanismo de "estado" (`en_deposito` en vez de `baja`) y mismo
 * criterio de Service Role que darDeBajaAction, por la misma razón: ni
 * Supervisor pasa el UPDATE de rack_equipamientos/equipos por RLS directo.
 */
export async function entregarEquipoADepositoAction(payload: EntregarEquipoADepositoPayload): Promise<EntregarADepositoResult> {
  const profile = await requireProfile();
  if (!puedeGestionarDeposito(profile.rol)) {
    return { success: false, error: "Solo un Administrador o Supervisor puede entregar equipamiento a depósito." };
  }
  if (!payload.fecha) return { success: false, error: "Falta la fecha." };

  let service: ReturnType<typeof createServiceRoleClient>;
  try {
    service = createServiceRoleClient();
  } catch {
    return {
      success: false,
      error: "Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor — sin esa variable no se puede entregar a depósito.",
    };
  }

  const equipo = await resolverEquipo(service, payload.tipoEquipo, payload.equipoId);
  if (!equipo) return { success: false, error: "No se encontró el equipo." };
  if (equipo.estadoActual !== "activo") return { success: false, error: "Este equipo ya no está activo en el sitio." };

  const { data: ubicacion } = await service
    .from("ubicaciones")
    .select("region, provincia, localidad, sitio, planta, oficina")
    .eq("id", equipo.ubicacionId)
    .single();
  if (!ubicacion) return { success: false, error: "No se encontró la ubicación del equipo." };

  let numeroGeneracion = nuevoNumeroGeneracionEntrega();
  let entregaId: string | null = null;
  for (let attempt = 0; attempt < 5 && !entregaId; attempt++) {
    const { data, error } = await service
      .from("entregas_deposito")
      .insert({
        numero_generacion: numeroGeneracion,
        origen: "equipo_existente",
        tipo_equipo: payload.tipoEquipo,
        equipo_id: payload.equipoId,
        descripcion: equipo.texto,
        categoria: equipo.categoriaLabel,
        marca_modelo: equipo.marcaModelo,
        numero_serie: equipo.numeroSerie,
        etiqueta_ypf: equipo.etiquetaYpf,
        cantidad: 1,
        condicion: payload.condicion,
        motivo: payload.motivo,
        comentario: payload.comentario.trim() || null,
        ubicacion_id: equipo.ubicacionId,
        fecha: payload.fecha,
        created_by: profile.id,
      })
      .select("id")
      .single();
    if (error) {
      if (error.code === "23505") {
        numeroGeneracion = nuevoNumeroGeneracionEntrega();
        continue;
      }
      return { success: false, error: `No se pudo registrar la entrega: ${error.message}` };
    }
    entregaId = data!.id;
  }
  if (!entregaId) return { success: false, error: "No se pudo asignar un número de generación único. Probá de nuevo." };

  await service.from(TABLA_POR_TIPO[payload.tipoEquipo]).update({ estado: "en_deposito" }).eq("id", payload.equipoId);

  const { data: config } = await service.from("config_general").select("logo_empresa_url").eq("id", 1).single();
  let logoBuffer: Buffer | null = null;
  if (config?.logo_empresa_url) {
    try {
      const res = await fetch(config.logo_empresa_url);
      if (res.ok) logoBuffer = Buffer.from(await res.arrayBuffer());
    } catch {
      // seguimos sin logo antes que fallar la generación del PDF
    }
  }

  const pdfBuffer = await renderEntregaDepositoPdf({
    numeroGeneracion,
    region: ubicacion.region,
    provincia: ubicacion.provincia,
    localidad: ubicacion.localidad,
    sitio: ubicacion.sitio,
    planta: ubicacion.planta,
    oficina: ubicacion.oficina,
    fecha: payload.fecha,
    items: [
      {
        tipoEquipoLabel: TIPO_EQUIPO_DEPOSITO_LABEL[payload.tipoEquipo],
        descripcion: equipo.texto,
        categoria: equipo.categoriaLabel,
        marcaModelo: equipo.marcaModelo,
        numeroSerie: equipo.numeroSerie,
        etiquetaYpf: equipo.etiquetaYpf,
        cantidad: 1,
        condicion: payload.condicion,
        motivo: payload.motivo,
        comentario: payload.comentario.trim() || null,
      },
    ],
    fotosEvidenciaBuffers: null,
    logoBuffer,
    appName: "TaskWork",
    realizoNombre: profile.nombreCompleto,
  });

  const pdfFilename = buildEntregaDepositoFilename({ numeroGeneracion, descripcion: equipo.texto, sitio: ubicacion.sitio });
  const pdfPath = `${profile.id}/entregas-deposito/${entregaId}/${pdfFilename}`;
  const { error: pdfUpErr } = await service.storage
    .from("informes-pdf")
    .upload(pdfPath, pdfBuffer, { contentType: "application/pdf", upsert: true });
  if (!pdfUpErr) {
    await service.from("entregas_deposito").update({ pdf_url: pdfPath, pdf_generado_at: new Date().toISOString() }).eq("id", entregaId);

    const destinatarios = await obtenerDestinatariosAutoEnvio(service, "entrega_deposito");
    if (destinatarios.length > 0) {
      await enviarPdfPorEmail({
        to: destinatarios,
        asunto: `Entrega a Depósito ${numeroGeneracion} — ${equipo.texto}`,
        texto: `Se entregó a depósito "${equipo.texto}" (${numeroGeneracion}). Se adjunta el PDF.`,
        pdfBuffer,
        filename: pdfFilename,
      });
    }
  }

  revalidatePath("/ubicaciones/[id]", "page");
  return { success: true, entregaId, numeroGeneracion };
}

export interface RegistrarMantenimientoResult {
  success: boolean;
  error?: string;
}

/**
 * Registrar un mantenimiento realizado (Racks/Equipos Individuales/Salas —
 * ver `lib/mantenimiento/types.ts` para por qué Tableros/Torres no entran
 * acá, tienen su propio flujo) es trabajo de campo normal, no una decisión
 * operativa como Bajas/Entregas a Depósito — abierto a cualquier técnico,
 * sin gate de rol. Genera un PDF simple (misma plantilla que mantenimiento
 * de Tablero y Service de Vehículos) y lo manda por mail.
 */
export async function registrarMantenimientoAction(formData: FormData): Promise<RegistrarMantenimientoResult> {
  const profile = await requireProfile();

  const raw = formData.get("payload");
  if (typeof raw !== "string") return { success: false, error: "Faltan datos del mantenimiento." };
  let payload: {
    tipoEquipo: TipoEquipoMantenimiento;
    equipoId: string;
    fecha: string;
    descripcion: string;
    checklist?: { itemId: string; estado: EstadoChecklist; observacion: string }[];
  };
  try {
    payload = JSON.parse(raw);
  } catch {
    return { success: false, error: "Faltan datos del mantenimiento." };
  }
  if (!payload.tipoEquipo || !payload.equipoId || !payload.fecha) {
    return { success: false, error: "Faltan datos del mantenimiento." };
  }

  const supabase = await createClient();

  const equipo = await resolverEquipoMantenimiento(supabase, payload.tipoEquipo, payload.equipoId);
  if (!equipo) return { success: false, error: "No se encontró el equipo/sala." };
  const { data: ubicacion } = await supabase
    .from("ubicaciones")
    .select("region, provincia, localidad, sitio, planta, oficina")
    .eq("id", equipo.ubicacionId)
    .single();

  let numeroGeneracion = nuevoNumeroGeneracionMantenimientoEquipamiento();
  for (let intento = 0; intento < 5; intento++) {
    const { data: existente } = await supabase
      .from("mantenimientos_equipamiento")
      .select("id")
      .eq("numero_generacion", numeroGeneracion)
      .limit(1)
      .maybeSingle();
    if (!existente) break;
    numeroGeneracion = nuevoNumeroGeneracionMantenimientoEquipamiento();
  }

  const { data: mantenimiento, error } = await supabase
    .from("mantenimientos_equipamiento")
    .insert({
      tipo_equipo: payload.tipoEquipo,
      equipo_id: payload.equipoId,
      fecha: payload.fecha,
      descripcion: payload.descripcion.trim() || null,
      numero_generacion: numeroGeneracion,
      created_by: profile.id,
    })
    .select("id")
    .single();
  if (error || !mantenimiento) {
    return { success: false, error: error?.message || "No se pudo registrar el mantenimiento." };
  }

  const foto = formData.get("foto");
  let fotoBuffer: Buffer | null = null;
  if (foto instanceof File && foto.size > 0) {
    fotoBuffer = Buffer.from(await foto.arrayBuffer());
    const path = `${profile.id}/mantenimientos/${mantenimiento.id}.jpg`;
    const { error: upErr } = await supabase.storage.from("informe-fotos").upload(path, fotoBuffer, { contentType: "image/jpeg", upsert: true });
    if (!upErr) {
      await supabase.from("mantenimientos_equipamiento").update({ foto_url: path }).eq("id", mantenimiento.id);
    } else {
      fotoBuffer = null;
    }
  }

  let checklistPdf: { texto: string; estado: string; observacion: string | null }[] | null = null;
  if (payload.checklist && payload.checklist.length > 0) {
    await supabase.from("mantenimiento_checklist_respuestas").insert(
      payload.checklist.map((c) => ({
        mantenimiento_id: mantenimiento.id,
        item_id: c.itemId,
        estado: c.estado,
        observacion: c.observacion.trim() || null,
      })),
    );
    const { data: itemsCatalogo } = await supabase
      .from("mantenimiento_checklist_items")
      .select("id, texto")
      .in(
        "id",
        payload.checklist.map((c) => c.itemId),
      );
    const textoPorId = new Map((itemsCatalogo ?? []).map((i) => [i.id, i.texto]));
    checklistPdf = payload.checklist
      .map((c) => ({ texto: textoPorId.get(c.itemId), estado: c.estado, observacion: c.observacion.trim() || null }))
      .filter((c): c is { texto: string; estado: EstadoChecklist; observacion: string | null } => !!c.texto);
  }

  const { data: config } = await supabase.from("config_general").select("logo_empresa_url").eq("id", 1).single();
  let logoBuffer: Buffer | null = null;
  if (config?.logo_empresa_url) {
    try {
      const res = await fetch(config.logo_empresa_url);
      if (res.ok) logoBuffer = Buffer.from(await res.arrayBuffer());
    } catch {
      // seguimos sin logo antes que fallar la generación del PDF
    }
  }

  const pdfBuffer = await renderMantenimientoPdf({
    numeroGeneracion,
    documentoLabel: "MANTENIMIENTO DE EQUIPAMIENTO",
    contextoLabel: equipo.texto,
    region: ubicacion?.region ?? null,
    provincia: ubicacion?.provincia ?? null,
    localidad: ubicacion?.localidad ?? null,
    sitio: ubicacion?.sitio ?? null,
    planta: ubicacion?.planta ?? null,
    oficina: ubicacion?.oficina ?? null,
    fecha: payload.fecha,
    descripcion: payload.descripcion.trim() || null,
    kilometraje: null,
    proximoMantenimiento: null,
    checklist: checklistPdf,
    fotoBuffer,
    logoBuffer,
    appName: "TaskWork",
    realizoNombre: profile.nombreCompleto,
  });
  const pdfFilename = buildMantenimientoFilename({ numeroGeneracion, contexto: equipo.texto, sitio: ubicacion?.sitio });
  const pdfPath = `${profile.id}/mantenimientos/${mantenimiento.id}/${pdfFilename}`;
  const { error: pdfUpErr } = await supabase.storage
    .from("informes-pdf")
    .upload(pdfPath, pdfBuffer, { contentType: "application/pdf", upsert: true });
  if (!pdfUpErr) {
    await supabase
      .from("mantenimientos_equipamiento")
      .update({ pdf_url: pdfPath, pdf_generado_at: new Date().toISOString() })
      .eq("id", mantenimiento.id);

    const destinatarios = await obtenerDestinatariosAutoEnvio(supabase, "mantenimiento_equipamiento");
    if (destinatarios.length > 0) {
      await enviarPdfPorEmail({
        to: destinatarios,
        asunto: `Mantenimiento de Equipamiento ${numeroGeneracion} — ${equipo.texto}`,
        texto: `Se registró un mantenimiento de "${equipo.texto}" (${numeroGeneracion}). Se adjunta el PDF.`,
        pdfBuffer,
        filename: pdfFilename,
      });
    }
  }

  revalidatePath("/ubicaciones/[id]", "page");
  revalidatePath("/panel/mantenimientos");
  return { success: true };
}

export interface ProgramarMantenimientoResult {
  success: boolean;
  error?: string;
}

/**
 * Programación MANUAL de la próxima visita (fecha + técnico asignado,
 * opcional) — pisa, solo para mostrar, la fecha que sale del cálculo de
 * intervalo (lib/mantenimiento/types.ts) cuando hace falta coordinar algo
 * puntual (ej. "esta UPS la visitamos el 15/11 sí o sí"). Igual criterio
 * de acceso que registrarMantenimientoAction: trabajo de campo normal,
 * sin gate de rol. Un equipo tiene como máximo UNA programación activa
 * (upsert por tipo_equipo+equipo_id, unique en la tabla) — reprogramar
 * pisa la anterior, no acumula.
 */
export async function programarMantenimientoAction(payload: {
  tipoEquipo: TipoEquipoMantenimiento;
  equipoId: string;
  fechaProgramada: string;
  asignadoA: string | null;
  nota: string;
  motivo: MotivoReprogramacionMantenimiento | null;
}): Promise<ProgramarMantenimientoResult> {
  const profile = await requireProfile();
  if (!payload.tipoEquipo || !payload.equipoId || !payload.fechaProgramada) {
    return { success: false, error: "Faltan datos de la programación." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("mantenimiento_programaciones").upsert(
    {
      tipo_equipo: payload.tipoEquipo,
      equipo_id: payload.equipoId,
      fecha_programada: payload.fechaProgramada,
      asignado_a: payload.asignadoA,
      nota: payload.nota.trim() || null,
      motivo: payload.motivo,
      origen: "manual",
      created_by: profile.id,
    },
    { onConflict: "tipo_equipo,equipo_id" },
  );
  if (error) return { success: false, error: error.message };

  revalidatePath("/ubicaciones/[id]", "page");
  revalidatePath("/panel/mantenimientos");
  return { success: true };
}

/** Solo Admin — igual criterio que el borrado de un mantenimiento ya registrado (RLS admin-only en la tabla). */
export async function quitarProgramacionMantenimientoAction(tipoEquipo: TipoEquipoMantenimiento, equipoId: string): Promise<ProgramarMantenimientoResult> {
  await requireAdmin();
  const supabase = await createClient();
  const { error } = await supabase
    .from("mantenimiento_programaciones")
    .delete()
    .eq("tipo_equipo", tipoEquipo)
    .eq("equipo_id", equipoId);
  if (error) return { success: false, error: error.message };

  revalidatePath("/ubicaciones/[id]", "page");
  revalidatePath("/panel/mantenimientos");
  return { success: true };
}
