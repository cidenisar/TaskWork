"use server";

import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { renderInformeTecnicoPdf } from "@/lib/pdf/render";
import { buildInformeTecnicoFilename } from "@/lib/pdf/filename";
import { resolverUbicacionId, tagGpsSiFalta, type PayloadGps } from "@/lib/ubicaciones/resolver";
import { CATEGORIA_EQUIPO_LABEL } from "@/components/equipos/types";
import { sincronizarTareasDelInforme } from "@/lib/tareas/sincronizar";
import { conVinetas, lineasDeTareas } from "@/lib/tareas/puro";
import { resolverTareasDeLaVisita } from "@/lib/tareas/resolver-visita";
import type { EstadoChecklist } from "@/lib/database.types";

interface PayloadTecnico {
  nombre: string;
  torre: string;
  esSeguridad: boolean;
}
interface PayloadVehiculo {
  patente: string;
  marcaModelo: string;
}
interface Payload {
  titulo: string;
  fecha: string;
  cliente: string;
  proyecto: string;
  ticketNumero: string;
  tipoInforme: string;
  tipoInformeNuevo: string;
  permisoTrabajo: string;
  provinciaFiltro: string;
  ubicacionId: string; // "" = no se tocó la ubicación en esta edición
  localidadNueva: string;
  sitioNueva: string;
  plantaNueva: string;
  oficinaNueva: string;
  gps: PayloadGps | null;
  descripcionTrabajo: string;
  tareasPendientes: string;
  /** Pendientes del sitio tildados como "resuelta en esta visita". */
  tareasResueltasIds?: string[];
  tecnicos: PayloadTecnico[];
  vehiculos: PayloadVehiculo[];
}

export interface ActualizarInformeResult {
  success: boolean;
  error?: string;
  pdfUrl?: string | null;
}

function formatFechaArg(fecha: string): string {
  const [y, m, d] = fecha.split("-");
  return d && m && y ? `${d}/${m}/${y}` : fecha;
}

/**
 * Edita un informe ya generado — spec: "solo datos, las fotos quedan como
 * están" (no se agregan/sacan fotos acá, ver Step3Imagenes solo en creación).
 * Reemplaza técnicos/vehículos asignados, actualiza los campos de texto, y
 * regenera el PDF con los mismos datos de fotos que ya tenía guardados.
 */
export async function actualizarInformeTecnicoAction(
  informeId: string,
  formData: FormData,
): Promise<ActualizarInformeResult> {
  const profile = await requireProfile();
  // Un Administrador puede editar el informe de cualquiera, no solo el
  // propio — mismo criterio que el borrado (ver eliminarMedicionAction/
  // eliminar-registro.ts): a partir de acá se bypassea RLS con la service
  // role key, recién después de confirmar el rol server-side. Para
  // cualquier otro usuario se mantiene el cliente normal, que sigue
  // forzando "informes_tecnicos_update_own" — solo puede editar lo suyo.
  const supabase = (profile.rol === "admin" || profile.rol === "superusuario") ? createServiceRoleClient() : await createClient();

  const raw = formData.get("payload");
  if (typeof raw !== "string") return { success: false, error: "Datos inválidos." };
  let payload: Payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return { success: false, error: "Datos inválidos." };
  }
  const tareasLineas = lineasDeTareas(payload.tareasPendientes);
  if (!payload.titulo?.trim() || !payload.fecha || !payload.cliente?.trim() || !payload.proyecto?.trim()) {
    return { success: false, error: "Faltan campos obligatorios (título, fecha, cliente, proyecto)." };
  }

  // Para un usuario normal, RLS (informes_tecnicos_select_own) filtra esto a
  // informes propios — si no es el dueño, esto devuelve null y cortamos acá.
  // Para un Administrador, `supabase` ya es la service role client de arriba.
  const { data: informeActual, error: fetchErr } = await supabase
    .from("informes_tecnicos")
    .select("numero_generacion, provincia, ubicacion, ubicacion_id, remito_fotos_urls, remito_numero, entrega_deposito_numero_generacion")
    .eq("id", informeId)
    .single();
  if (fetchErr || !informeActual) {
    return { success: false, error: "No se encontró el informe, o no tenés permiso para editarlo." };
  }
  const numeroGeneracion = informeActual.numero_generacion;

  // La Ubicación solo se toca si en esta edición se eligió/creó una — si el
  // picker quedó vacío (informe viejo con provincia/ubicación de texto
  // libre que nadie reemplazó), se deja tal cual estaba en vez de borrarla.
  let provinciaFinal = informeActual.provincia;
  let ubicacionTextoFinal = informeActual.ubicacion;
  let ubicacionIdFinal: string | null | undefined; // undefined = no incluir en el update
  if (payload.ubicacionId) {
    const resuelta = await resolverUbicacionId(
      supabase,
      {
        ubicacionId: payload.ubicacionId !== "__new" ? payload.ubicacionId : null,
        ubicacionNueva:
          payload.ubicacionId === "__new"
            ? {
                provincia: payload.provinciaFiltro,
                localidad: payload.localidadNueva,
                sitio: payload.sitioNueva,
                planta: payload.plantaNueva,
                oficina: payload.oficinaNueva,
              }
            : null,
      },
      profile.id,
      "el informe",
    );
    if ("error" in resuelta) return { success: false, error: resuelta.error };
    await tagGpsSiFalta(supabase, resuelta.id, payload.gps, profile.id);

    const { data: ubicacionRow } = await supabase
      .from("ubicaciones")
      .select("provincia, localidad, sitio, planta, oficina")
      .eq("id", resuelta.id)
      .single();
    if (!ubicacionRow) return { success: false, error: "No se encontró la ubicación recién resuelta." };

    provinciaFinal = ubicacionRow.provincia;
    ubicacionTextoFinal = [ubicacionRow.oficina, ubicacionRow.planta, ubicacionRow.sitio].filter(Boolean).join(" - ") || null;
    ubicacionIdFinal = resuelta.id;
  }

  // Las tareas pendientes se agrupan por ubicación: sin una no hay dónde ponerlas. Si en esta edición no se tocó
  // la ubicación, vale la que el informe ya tenía.
  const ubicacionDeLasTareas = ubicacionIdFinal ?? informeActual.ubicacion_id;
  if (lineasDeTareas(payload.tareasPendientes).length > 0 && !ubicacionDeLasTareas) {
    return { success: false, error: "Elegí una ubicación para poder guardar las tareas pendientes." };
  }

  const tipoInformeFinal =
    payload.tipoInforme === "__new" ? payload.tipoInformeNuevo.trim() : payload.tipoInforme.trim();
  if (tipoInformeFinal) {
    await supabase
      .from("catalogo_tipos_informe")
      .upsert({ nombre: tipoInformeFinal }, { onConflict: "nombre", ignoreDuplicates: true });
  }
  for (const t of payload.tecnicos) {
    const torre = t.torre?.trim();
    if (torre) {
      await supabase.from("catalogo_torres").upsert({ nombre: torre }, { onConflict: "nombre", ignoreDuplicates: true });
    }
  }
  const clienteValue = payload.cliente.trim();
  if (clienteValue) {
    await supabase.from("catalogo_clientes").upsert({ nombre: clienteValue }, { onConflict: "nombre", ignoreDuplicates: true });
  }

  const { error: updErr } = await supabase
    .from("informes_tecnicos")
    .update({
      titulo: payload.titulo.trim(),
      fecha: payload.fecha,
      cliente: payload.cliente.trim(),
      proyecto: payload.proyecto.trim(),
      ticket_numero: payload.ticketNumero.trim() || null,
      permiso_trabajo: payload.permisoTrabajo.trim() || null,
      tipo_informe: tipoInformeFinal || null,
      provincia: provinciaFinal,
      ubicacion: ubicacionTextoFinal,
      ...(ubicacionIdFinal !== undefined ? { ubicacion_id: ubicacionIdFinal } : {}),
      descripcion_trabajo: payload.descripcionTrabajo.trim() || null,
      tareas_pendientes: tareasLineas.length > 0 ? conVinetas(tareasLineas) : null,
    })
    .eq("id", informeId);
  if (updErr) return { success: false, error: `No se pudo actualizar el informe: ${updErr.message}` };

  // Técnicos y vehículos asignados: se reemplazan enteros (borrar + volver a
  // insertar) en vez de tratar de diffear — mucho más simple y el volumen es
  // chico (unos pocos por informe).
  await supabase.from("informe_tecnicos_asignados").delete().eq("informe_id", informeId);
  if (payload.tecnicos.length) {
    const { error } = await supabase.from("informe_tecnicos_asignados").insert(
      payload.tecnicos.map((t) => ({
        informe_id: informeId,
        tecnico_nombre: t.nombre.trim(),
        torre: t.torre?.trim() || null,
        es_tecnico_seguridad: t.esSeguridad,
      })),
    );
    if (error) return { success: false, error: `No se pudieron guardar los técnicos: ${error.message}` };
  }

  await supabase.from("informe_vehiculos").delete().eq("informe_id", informeId);
  if (payload.vehiculos.length) {
    const { error } = await supabase.from("informe_vehiculos").insert(
      payload.vehiculos.map((v) => ({
        informe_id: informeId,
        patente: v.patente.trim(),
        marca_modelo: v.marcaModelo?.trim() || null,
      })),
    );
    if (error) return { success: false, error: `No se pudieron guardar los vehículos: ${error.message}` };
  }

  // Fotos: se quedan como estaban — las traemos de vuelta desde Storage para
  // regenerar el PDF con los datos de texto ya corregidos.
  const { data: imagenesRows } = await supabase
    .from("informe_imagenes")
    .select("url, lat, lon, accuracy_m")
    .eq("informe_id", informeId)
    .order("orden");

  const imagenesPdf: { buffer: Buffer; lat: number | null; lon: number | null; accuracyM: number | null }[] = [];
  for (const img of imagenesRows ?? []) {
    const { data: blob } = await supabase.storage.from("informe-fotos").download(img.url);
    if (!blob) continue; // una foto que ya no está disponible no debe tirar abajo la edición
    imagenesPdf.push({
      buffer: Buffer.from(await blob.arrayBuffer()),
      lat: img.lat,
      lon: img.lon,
      accuracyM: img.accuracy_m,
    });
  }

  // Materiales/remito: "las fotos quedan como están" también acá — no hay
  // UI para editar la lista en esta pantalla, solo se vuelven a traer para
  // que la regeneración del PDF no pierda esa sección si el informe ya
  // tenía materiales cargados.
  const { data: materialesRows } = await supabase
    .from("informe_materiales")
    .select("categoria_equipo, descripcion, marca_modelo, numero_serie, etiqueta_ypf, cantidad, comentario, lote_numero")
    .eq("informe_id", informeId);
  const materialesPdf = (materialesRows ?? []).map((m) => ({
    categoriaLabel: CATEGORIA_EQUIPO_LABEL[m.categoria_equipo],
    descripcion: m.descripcion,
    marcaModelo: m.marca_modelo,
    numeroSerie: m.numero_serie,
    etiquetaYpf: m.etiqueta_ypf,
    cantidad: m.cantidad,
    comentario: m.comentario,
    loteNumero: m.lote_numero,
  }));

  const remitoFotoBuffers: Buffer[] = [];
  for (const path of informeActual.remito_fotos_urls ?? []) {
    const { data: blob } = await supabase.storage.from("informe-fotos").download(path);
    if (blob) remitoFotoBuffers.push(Buffer.from(await blob.arrayBuffer()));
  }

  // Inspección IA: esta pantalla no tiene UI para editar los hallazgos (fuera
  // de alcance) — igual criterio que materiales/remito arriba: se recuperan
  // los ya guardados para que la regeneración del PDF no pierda esa sección.
  const { data: hallazgosRows } = await supabase
    .from("inspeccion_ia_hallazgos")
    .select("item_id, estado, comentario")
    .eq("modulo", "informe_tecnico")
    .eq("registro_id", informeId);
  let hallazgosPdf: { texto: string; estado: EstadoChecklist; comentario: string | null }[] = [];
  if (hallazgosRows && hallazgosRows.length > 0) {
    const { data: hallazgosCatalogo } = await supabase
      .from("catalogo_inspeccion_ia")
      .select("id, texto")
      .in(
        "id",
        hallazgosRows.map((h) => h.item_id),
      );
    const textoPorId = new Map((hallazgosCatalogo ?? []).map((h) => [h.id, h.texto]));
    hallazgosPdf = hallazgosRows
      .map((h) => ({ texto: textoPorId.get(h.item_id), estado: h.estado, comentario: h.comentario }))
      .filter((h): h is { texto: string; estado: EstadoChecklist; comentario: string | null } => !!h.texto);
  }

  const { data: config } = await supabase.from("config_general").select("logo_empresa_url").eq("id", 1).single();
  let logoBuffer: Buffer | null = null;
  if (config?.logo_empresa_url) {
    try {
      const res = await fetch(config.logo_empresa_url);
      if (res.ok) logoBuffer = Buffer.from(await res.arrayBuffer());
    } catch {
      // seguimos sin logo antes que fallar la regeneración del PDF
    }
  }

  const tareasPendientes = tareasLineas;

  // Antes del PDF: lo tildado como "resuelta en esta visita" se cierra y sale listado en el PDF.
  // Con el cliente del USUARIO, no el service role: la función SQL toma quién cierra de auth.uid().
  const tareasResueltas = await resolverTareasDeLaVisita(await createClient(), {
    informeId: informeId,
    tareaIds: payload.tareasResueltasIds ?? [],
    userId: profile.id,
  });

  const pdfBuffer = await renderInformeTecnicoPdf({
    numeroGeneracion,
    titulo: payload.titulo.trim(),
    fechaLabel: formatFechaArg(payload.fecha),
    cliente: payload.cliente.trim(),
    proyecto: payload.proyecto.trim(),
    ticketNumero: payload.ticketNumero.trim() || null,
    tipoInforme: tipoInformeFinal || null,
    permisoTrabajo: payload.permisoTrabajo.trim() || null,
    provincia: provinciaFinal,
    ubicacion: ubicacionTextoFinal,
    descripcionTrabajo: payload.descripcionTrabajo.trim() || null,
    tareasPendientes,
    tareasResueltas,
    tecnicos: payload.tecnicos.map((t) => ({
      nombre: t.nombre.trim(),
      torre: t.torre?.trim() || null,
      esSeguridad: t.esSeguridad,
    })),
    vehiculos: payload.vehiculos.map((v) => ({
      patente: v.patente.trim(),
      marcaModelo: v.marcaModelo?.trim() || null,
    })),
    imagenes: imagenesPdf,
    materiales: materialesPdf,
    remitoNumero: informeActual.remito_numero,
    // Las líneas del remito (esperado/sobrante) son transitorias — solo se
    // usan para calcular la devolución al momento de guardar, no quedan
    // persistidas — así que no se pueden reconstruir acá. El material dado
    // de alta (arriba) y la referencia a la devolución si la hubo sí
    // persisten y se mantienen.
    remitoItems: [],
    remitoFotoBuffers,
    hallazgos: hallazgosPdf,
    entregaDepositoNumeroGeneracion: informeActual.entrega_deposito_numero_generacion,
    logoBuffer,
    appName: "TaskWork",
    realizoNombre: profile.nombreCompleto,
  });

  const pdfFilename = buildInformeTecnicoFilename({
    numeroGeneracion,
    titulo: payload.titulo.trim(),
    provincia: provinciaFinal,
    ubicacion: ubicacionTextoFinal,
  });
  const pdfPath = `${profile.id}/${informeId}/${pdfFilename}`;
  const { error: pdfUpErr } = await supabase.storage
    .from("informes-pdf")
    .upload(pdfPath, pdfBuffer, { contentType: "application/pdf", upsert: true });

  let pdfUrl: string | null = null;
  if (!pdfUpErr) {
    await supabase
      .from("informes_tecnicos")
      .update({ pdf_url: pdfPath, pdf_generado_at: new Date().toISOString(), estado: "generado" })
      .eq("id", informeId);
    const { data: signed } = await supabase.storage.from("informes-pdf").createSignedUrl(pdfPath, 60 * 60);
    pdfUrl = signed?.signedUrl ?? null;
  }

  await sincronizarTareasDelInforme(supabase, {
    informeId,
    ubicacionId: ubicacionDeLasTareas,
    texto: payload.tareasPendientes,
    userId: profile.id,
  });

  return { success: true, pdfUrl };
}
