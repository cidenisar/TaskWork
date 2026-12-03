"use server";

import { revalidatePath } from "next/cache";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";
import { logAudit } from "@/lib/config/audit";
import { resolverUbicacionId, tagGpsSiFalta, type PayloadUbicacionNueva, type PayloadGps } from "@/lib/ubicaciones/resolver";
import { labelUbicacion } from "@/components/ubicaciones/types";
import { CATEGORIA_EQUIPO_LABEL } from "@/components/equipos/types";
import { crearEntregaDepositoLote } from "@/lib/deposito/crear-lote";
import {
  bateriaDesdeJson,
  puedeBorrarLote,
  puedeCorregirMovimientos,
  puedeEditarLote,
  resumenLote,
  saldoLinea,
  validarCantidadesLinea,
  validarDevolucion,
  type PedidoDevolucion,
} from "@/lib/materiales/lotes";
import type { DatosBateria } from "@/lib/baterias/types";
import type { EquipoCategoria, LoteMaterialLineaRow, LoteMaterialRow, TipoMontajeCamara } from "@/lib/database.types";

const FOTOS_REMITO_MAX = 3;
const BUCKET_FOTOS = "informe-fotos";

// ---------------------------------------------------------------------------
// Tipos que viajan al navegador
// ---------------------------------------------------------------------------

export interface LineaLoteDTO {
  id: string;
  categoriaEquipo: EquipoCategoria;
  descripcion: string;
  marcaModelo: string;
  numeroSerie: string;
  etiquetaYpf: string;
  cantidadSacada: number;
  cantidadUsada: number;
  cantidadDevuelta: number;
  saldo: number;
  consumoPromedioW: number | null;
  consumoMaxW: number | null;
  tipoMontaje: TipoMontajeCamara | null;
  alturaMontajeM: number | null;
  bateria: DatosBateria;
}

export interface LoteDTO {
  id: string;
  numeroGeneracion: string;
  nombre: string;
  ubicacionId: string | null;
  ubicacionLabel: string | null;
  fecha: string;
  remitoNumero: string | null;
  tieneFotosRemito: boolean;
  creadoPorId: string;
  creadoPorNombre: string;
  createdAt: string;
  lineas: LineaLoteDTO[];
  estado: "abierto" | "cerrado";
  saldoTotal: number;
  sinMovimientos: boolean;
  /** Lo que el usuario que lo pide puede hacer con este lote (el servidor lo vuelve a verificar al ejecutar). */
  puedeEditar: boolean;
  puedeBorrar: boolean;
  puedeCorregirMovimientos: boolean;
}

function aLineaDTO(l: LoteMaterialLineaRow): LineaLoteDTO {
  return {
    id: l.id,
    categoriaEquipo: l.categoria_equipo,
    descripcion: l.descripcion,
    marcaModelo: l.marca_modelo ?? "",
    numeroSerie: l.numero_serie ?? "",
    etiquetaYpf: l.etiqueta_ypf ?? "",
    cantidadSacada: l.cantidad_sacada,
    cantidadUsada: l.cantidad_usada,
    cantidadDevuelta: l.cantidad_devuelta,
    saldo: saldoLinea({ cantidadSacada: l.cantidad_sacada, cantidadUsada: l.cantidad_usada, cantidadDevuelta: l.cantidad_devuelta }),
    consumoPromedioW: l.consumo_promedio_w,
    consumoMaxW: l.consumo_max_w,
    tipoMontaje: l.tipo_montaje,
    alturaMontajeM: l.altura_montaje_m,
    bateria: bateriaDesdeJson(l.bateria),
  };
}

function servicio(): ReturnType<typeof createServiceRoleClient> | null {
  try {
    return createServiceRoleClient();
  } catch {
    return null;
  }
}
const SIN_SERVICIO = "Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor.";

// ---------------------------------------------------------------------------
// Crear
// ---------------------------------------------------------------------------

export interface LineaLoteAlta {
  categoriaEquipo: EquipoCategoria;
  descripcion: string;
  marcaModelo: string;
  numeroSerie: string;
  etiquetaYpf: string;
  cantidad: number;
  consumoPromedioW: number | null;
  consumoMaxW: number | null;
  tipoMontaje: TipoMontajeCamara | null;
  alturaMontajeM: number | null;
  bateria: DatosBateria;
}

export interface CrearLotePayload {
  nombre: string;
  fecha: string;
  remitoNumero: string | null;
  /** El sitio es opcional al dar de alta: se completa al usar el lote en un informe o al devolverlo. */
  ubicacionId: string | null;
  ubicacionNueva: PayloadUbicacionNueva | null;
  gps: PayloadGps | null;
  lineas: LineaLoteAlta[];
}

export interface CrearLoteResult {
  success: boolean;
  error?: string;
  loteId?: string;
  numeroGeneracion?: string;
}

/**
 * Da de alta un lote: lo que se sacó del depósito con un remito, con número (MAT-AAAA-NNNN),
 * nombre y, si se quiere, las fotos del remito como comprobante. No crea equipos del sitio:
 * eso pasa recién cuando un informe usa cada línea. Recibe FormData (`payload` JSON + `remitoFoto` imágenes).
 */
export async function crearLoteAction(formData: FormData): Promise<CrearLoteResult> {
  const profile = await requireProfile();
  let payload: CrearLotePayload;
  try {
    payload = JSON.parse(String(formData.get("payload") ?? ""));
  } catch {
    return { success: false, error: "No se pudo leer el formulario." };
  }
  const nombre = (payload.nombre ?? "").trim().slice(0, 120);
  if (!nombre) return { success: false, error: "Poné un nombre al lote (por ejemplo “Cámaras Refinería Norte”)." };
  if (!payload.fecha) return { success: false, error: "Falta la fecha." };
  const lineas = (payload.lineas ?? []).filter((l) => l.descripcion?.trim());
  if (lineas.length === 0) return { success: false, error: "Cargá al menos un material." };
  for (const l of lineas) {
    if (!Number.isInteger(l.cantidad) || l.cantidad < 1) return { success: false, error: `La cantidad de “${l.descripcion.trim()}” tiene que ser un número entero de al menos 1.` };
  }

  const service = servicio();
  if (!service) return { success: false, error: SIN_SERVICIO };
  const supabase = await createClient();

  let ubicacionId: string | null = null;
  if (payload.ubicacionId || payload.ubicacionNueva) {
    const r = await resolverUbicacionId(supabase, { ubicacionId: payload.ubicacionId, ubicacionNueva: payload.ubicacionNueva }, profile.id, "el lote de materiales");
    if ("error" in r) return { success: false, error: r.error };
    ubicacionId = r.id;
    if (payload.gps) await tagGpsSiFalta(supabase, ubicacionId, payload.gps, profile.id);
  }

  const { data: numero, error: numErr } = await service.rpc("siguiente_numero_lote_materiales");
  if (numErr || !numero) return { success: false, error: `No se pudo numerar el lote: ${numErr?.message ?? "error desconocido"}` };

  const { data: lote, error: loteErr } = await service
    .from("lotes_materiales")
    .insert({
      numero_generacion: numero,
      nombre,
      ubicacion_id: ubicacionId,
      fecha: payload.fecha,
      remito_numero: payload.remitoNumero?.trim().slice(0, 60) || null,
      created_by: profile.id,
    })
    .select("id")
    .single();
  if (loteErr || !lote) return { success: false, error: `No se pudo crear el lote: ${loteErr?.message ?? "error desconocido"}` };

  const { error: lineasErr } = await service.from("lote_material_lineas").insert(
    lineas.map((l, i) => ({
      lote_id: lote.id,
      orden: i,
      categoria_equipo: l.categoriaEquipo,
      descripcion: l.descripcion.trim().slice(0, 200),
      marca_modelo: l.marcaModelo?.trim() || null,
      numero_serie: l.numeroSerie?.trim() || null,
      etiqueta_ypf: l.etiquetaYpf?.trim() || null,
      cantidad_sacada: l.cantidad,
      consumo_promedio_w: l.consumoPromedioW,
      consumo_max_w: l.consumoMaxW,
      tipo_montaje: l.tipoMontaje,
      altura_montaje_m: l.alturaMontajeM,
      bateria: l.bateria as unknown as Record<string, unknown>,
    })),
  );
  if (lineasErr) {
    await service.from("lotes_materiales").delete().eq("id", lote.id); // no dejar un lote vacío a medias
    return { success: false, error: `No se pudieron guardar los materiales: ${lineasErr.message}` };
  }

  const fotos = formData.getAll("remitoFoto").filter((f): f is File => f instanceof File).slice(0, FOTOS_REMITO_MAX);
  const paths: string[] = [];
  for (const [i, f] of fotos.entries()) {
    const path = `${profile.id}/lotes-materiales/${numero}/remito-${i + 1}.jpg`;
    const { error } = await service.storage.from(BUCKET_FOTOS).upload(path, Buffer.from(await f.arrayBuffer()), { contentType: "image/jpeg", upsert: true });
    if (!error) paths.push(path);
  }
  if (paths.length > 0) await service.from("lotes_materiales").update({ fotos_remito_urls: paths }).eq("id", lote.id);

  revalidatePath("/panel/materiales");
  return { success: true, loteId: lote.id, numeroGeneracion: numero };
}

/**
 * Qué número tendría el próximo lote (solo para mostrarlo en el formulario). No lo reserva: el número real se asigna,
 * correlativo y sin repetirse, recién al guardar.
 */
export async function proximoNumeroLoteAction(): Promise<string | null> {
  await requireProfile();
  const service = servicio();
  if (!service) return null;
  const anio = new Date().getFullYear();
  const { data } = await service.from("lotes_materiales_contador").select("ultimo").eq("anio", anio).maybeSingle();
  return `MAT-${anio}-${String((data?.ultimo ?? 0) + 1).padStart(4, "0")}`;
}

// ---------------------------------------------------------------------------
// Leer
// ---------------------------------------------------------------------------

async function armarLotes(service: NonNullable<ReturnType<typeof servicio>>, filas: LoteMaterialRow[], profileId: string, rol: Parameters<typeof puedeEditarLote>[0]): Promise<LoteDTO[]> {
  if (filas.length === 0) return [];
  const ids = filas.map((f) => f.id);
  const ubicacionIds = [...new Set(filas.map((f) => f.ubicacion_id).filter((x): x is string => !!x))];
  const creadorIds = [...new Set(filas.map((f) => f.created_by))];

  const [lineasRes, ubicRes, perfilesRes] = await Promise.all([
    service.from("lote_material_lineas").select("*").in("lote_id", ids).order("orden"),
    ubicacionIds.length
      ? service.from("ubicaciones").select("id, pais, region, provincia, localidad, sitio, planta, oficina, lat, lng").in("id", ubicacionIds)
      : Promise.resolve({ data: [] as never[] }),
    service.from("profiles").select("id, nombre_completo").in("id", creadorIds),
  ]);
  const lineasPorLote = new Map<string, LoteMaterialLineaRow[]>();
  for (const l of lineasRes.data ?? []) lineasPorLote.set(l.lote_id, [...(lineasPorLote.get(l.lote_id) ?? []), l]);
  const labelUbic = new Map((ubicRes.data ?? []).map((u) => [u.id, labelUbicacion(u)]));
  const nombreCreador = new Map((perfilesRes.data ?? []).map((p) => [p.id, p.nombre_completo]));

  return filas.map((f) => {
    const lineas = (lineasPorLote.get(f.id) ?? []).map(aLineaDTO);
    const r = resumenLote(lineas);
    const esCreador = f.created_by === profileId;
    return {
      id: f.id,
      numeroGeneracion: f.numero_generacion,
      nombre: f.nombre,
      ubicacionId: f.ubicacion_id,
      ubicacionLabel: f.ubicacion_id ? (labelUbic.get(f.ubicacion_id) ?? null) : null,
      fecha: f.fecha,
      remitoNumero: f.remito_numero,
      tieneFotosRemito: (f.fotos_remito_urls ?? []).length > 0,
      creadoPorId: f.created_by,
      creadoPorNombre: nombreCreador.get(f.created_by) ?? "—",
      createdAt: f.created_at,
      lineas,
      estado: r.estado,
      saldoTotal: r.saldo,
      sinMovimientos: r.sinMovimientos,
      puedeEditar: puedeEditarLote(rol, esCreador, r.sinMovimientos),
      puedeBorrar: puedeBorrarLote(rol, esCreador, r.sinMovimientos),
      puedeCorregirMovimientos: puedeCorregirMovimientos(rol),
    };
  });
}

/** Lotes para la pestaña Materiales → Lotes. Cualquier usuario ve todos (la cuadrilla comparte el material). */
export async function listarLotesAction(opts: { soloAbiertos: boolean; limite?: number }): Promise<LoteDTO[]> {
  const profile = await requireProfile();
  const service = servicio();
  if (!service) return [];
  const limite = Math.min(Math.max(opts.limite ?? 40, 1), 200);

  // Abiertos = alguna línea con saldo: se trae de más y se filtra, porque el saldo se calcula entre columnas.
  const { data } = await service.from("lotes_materiales").select("*").order("created_at", { ascending: false }).limit(opts.soloAbiertos ? 400 : limite);
  const todos = await armarLotes(service, data ?? [], profile.id, profile.rol);
  const filtrados = opts.soloAbiertos ? todos.filter((l) => l.estado === "abierto") : todos;
  return filtrados.slice(0, limite);
}

export async function obtenerFotosRemitoLoteAction(loteId: string): Promise<string[]> {
  await requireProfile();
  const service = servicio();
  if (!service) return [];
  const { data } = await service.from("lotes_materiales").select("fotos_remito_urls").eq("id", loteId).maybeSingle();
  const urls: string[] = [];
  for (const path of data?.fotos_remito_urls ?? []) {
    const { data: signed } = await service.storage.from(BUCKET_FOTOS).createSignedUrl(path, 60 * 30);
    if (signed?.signedUrl) urls.push(signed.signedUrl);
  }
  return urls;
}

export interface LineaParaInforme extends LineaLoteDTO {
  loteId: string;
}
export interface LoteParaInforme {
  id: string;
  numeroGeneracion: string;
  nombre: string;
  fecha: string;
  ubicacionLabel: string | null;
  lineas: LineaParaInforme[];
}

/**
 * Lotes con saldo que se pueden usar en un informe. Por defecto, los del MISMO SITIO (cada sala, planta u oficina es su
 * propia ubicación, pero un lote cargado para "Laboratorio" también sirve para un informe de la "Sala de Energía" del
 * mismo sitio) y los que todavía no tienen sitio; con `incluirOtrosSitios`, los de cualquier sitio. Solo trae las
 * líneas con saldo. Cualquier técnico puede usarlos.
 */
export async function buscarLotesParaInformeAction(ubicacionId: string, incluirOtrosSitios = false): Promise<LoteParaInforme[]> {
  const profile = await requireProfile();
  const service = servicio();
  if (!service) return [];

  let consulta = service.from("lotes_materiales").select("*").order("created_at", { ascending: false }).limit(100);
  if (!incluirOtrosSitios) {
    // El id se arma dentro de un filtro de texto de PostgREST: solo se acepta un UUID.
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ubicacionId)) return [];
    const { data: ubic } = await service.from("ubicaciones").select("provincia, sitio").eq("id", ubicacionId).maybeSingle();
    let ids = [ubicacionId];
    if (ubic) {
      const { data: hermanas } = await service.from("ubicaciones").select("id").eq("provincia", ubic.provincia).eq("sitio", ubic.sitio);
      ids = [...new Set([ubicacionId, ...(hermanas ?? []).map((u) => u.id)])];
    }
    consulta = consulta.or(`ubicacion_id.in.(${ids.join(",")}),ubicacion_id.is.null`);
  }
  const { data } = await consulta;
  const lotes = await armarLotes(service, data ?? [], profile.id, profile.rol);
  return lotes
    .filter((l) => l.estado === "abierto")
    .map((l) => ({
      id: l.id,
      numeroGeneracion: l.numeroGeneracion,
      nombre: l.nombre,
      fecha: l.fecha,
      ubicacionLabel: l.ubicacionLabel,
      lineas: l.lineas.filter((x) => x.saldo > 0).map((x) => ({ ...x, loteId: l.id })),
    }));
}

// ---------------------------------------------------------------------------
// Editar / borrar (Administrador y Superusuario siempre; el creador mientras nadie movió nada)
// ---------------------------------------------------------------------------

export interface LineaLoteEdicion {
  /** null = línea nueva. */
  id: string | null;
  categoriaEquipo: EquipoCategoria;
  descripcion: string;
  marcaModelo: string;
  numeroSerie: string;
  etiquetaYpf: string;
  cantidadSacada: number;
  /** Solo se tienen en cuenta si quien edita es Administrador o Superusuario. */
  cantidadUsada: number;
  cantidadDevuelta: number;
}

export interface EditarLotePayload {
  loteId: string;
  nombre: string;
  fecha: string;
  remitoNumero: string | null;
  ubicacionId: string | null;
  lineas: LineaLoteEdicion[];
}

export interface AccionLoteResult {
  success: boolean;
  error?: string;
}

export async function editarLoteAction(payload: EditarLotePayload): Promise<AccionLoteResult> {
  const profile = await requireProfile();
  const service = servicio();
  if (!service) return { success: false, error: SIN_SERVICIO };

  const nombre = payload.nombre.trim().slice(0, 120);
  if (!nombre) return { success: false, error: "El lote necesita un nombre." };
  if (!payload.fecha) return { success: false, error: "Falta la fecha." };
  const lineasNuevas = payload.lineas.filter((l) => l.descripcion.trim());
  if (lineasNuevas.length === 0) return { success: false, error: "El lote tiene que tener al menos un material (si lo querés sacar, eliminá el lote)." };

  const [{ data: lote }, { data: lineasActuales }] = await Promise.all([
    service.from("lotes_materiales").select("*").eq("id", payload.loteId).maybeSingle(),
    service.from("lote_material_lineas").select("*").eq("lote_id", payload.loteId),
  ]);
  if (!lote) return { success: false, error: "No se encontró el lote." };
  const actuales = lineasActuales ?? [];
  const r = resumenLote(actuales.map((l) => ({ cantidadSacada: l.cantidad_sacada, cantidadUsada: l.cantidad_usada, cantidadDevuelta: l.cantidad_devuelta })));
  if (!puedeEditarLote(profile.rol, lote.created_by === profile.id, r.sinMovimientos)) {
    return { success: false, error: "Este lote ya tuvo movimientos: solo un Administrador o Superusuario puede corregirlo." };
  }
  const corrigeMovimientos = puedeCorregirMovimientos(profile.rol);

  // Validar todo antes de tocar nada.
  const porId = new Map(actuales.map((l) => [l.id, l]));
  for (const l of lineasNuevas) {
    const previa = l.id ? porId.get(l.id) : undefined;
    if (l.id && !previa) return { success: false, error: "Una de las líneas ya no existe — recargá la pantalla." };
    const usada = corrigeMovimientos ? l.cantidadUsada : (previa?.cantidad_usada ?? 0);
    const devuelta = corrigeMovimientos ? l.cantidadDevuelta : (previa?.cantidad_devuelta ?? 0);
    const err = validarCantidadesLinea({ cantidadSacada: l.cantidadSacada, cantidadUsada: usada, cantidadDevuelta: devuelta });
    if (err) return { success: false, error: `“${l.descripcion.trim()}”: ${err}` };
  }
  const idsQueQuedan = new Set(lineasNuevas.map((l) => l.id).filter((x): x is string => !!x));
  const aBorrar = actuales.filter((l) => !idsQueQuedan.has(l.id));
  if (!corrigeMovimientos && aBorrar.some((l) => l.cantidad_usada > 0 || l.cantidad_devuelta > 0)) {
    return { success: false, error: "No se puede sacar una línea que ya se usó o se devolvió." };
  }

  const { error: loteErr } = await service
    .from("lotes_materiales")
    .update({ nombre, fecha: payload.fecha, remito_numero: payload.remitoNumero?.trim().slice(0, 60) || null, ubicacion_id: payload.ubicacionId })
    .eq("id", payload.loteId);
  if (loteErr) return { success: false, error: `No se pudo guardar el lote: ${loteErr.message}` };

  if (aBorrar.length > 0) await service.from("lote_material_lineas").delete().in("id", aBorrar.map((l) => l.id));

  let orden = 0;
  for (const l of lineasNuevas) {
    const previa = l.id ? porId.get(l.id) : undefined;
    const comunes = {
      orden: orden++,
      categoria_equipo: l.categoriaEquipo,
      descripcion: l.descripcion.trim().slice(0, 200),
      marca_modelo: l.marcaModelo.trim() || null,
      numero_serie: l.numeroSerie.trim() || null,
      etiqueta_ypf: l.etiquetaYpf.trim() || null,
      cantidad_sacada: l.cantidadSacada,
    };
    if (previa) {
      const movimientos = corrigeMovimientos ? { cantidad_usada: l.cantidadUsada, cantidad_devuelta: l.cantidadDevuelta } : {};
      // Se baja primero lo usado/devuelto y después lo sacado, o al revés, según convenga para no violar el chequeo en el medio.
      const { error } = await service.from("lote_material_lineas").update({ ...comunes, ...movimientos }).eq("id", previa.id);
      if (error) return { success: false, error: `No se pudo guardar “${l.descripcion.trim()}”: ${error.message}` };
    } else {
      const { error } = await service.from("lote_material_lineas").insert({ lote_id: payload.loteId, ...comunes });
      if (error) return { success: false, error: `No se pudo agregar “${l.descripcion.trim()}”: ${error.message}` };
    }
  }

  await logAudit(service, profile, `Editó el lote de materiales ${lote.numero_generacion} (${nombre})`);
  revalidatePath("/panel/materiales");
  return { success: true };
}

export async function eliminarLoteAction(loteId: string): Promise<AccionLoteResult> {
  const profile = await requireProfile();
  const service = servicio();
  if (!service) return { success: false, error: SIN_SERVICIO };

  const [{ data: lote }, { data: lineas }] = await Promise.all([
    service.from("lotes_materiales").select("*").eq("id", loteId).maybeSingle(),
    service.from("lote_material_lineas").select("cantidad_sacada, cantidad_usada, cantidad_devuelta").eq("lote_id", loteId),
  ]);
  if (!lote) return { success: false, error: "No se encontró el lote." };
  const r = resumenLote((lineas ?? []).map((l) => ({ cantidadSacada: l.cantidad_sacada, cantidadUsada: l.cantidad_usada, cantidadDevuelta: l.cantidad_devuelta })));
  if (!puedeBorrarLote(profile.rol, lote.created_by === profile.id, r.sinMovimientos)) {
    return { success: false, error: "Este lote ya tuvo movimientos: solo un Administrador o Superusuario puede eliminarlo." };
  }

  if ((lote.fotos_remito_urls ?? []).length > 0) await service.storage.from(BUCKET_FOTOS).remove(lote.fotos_remito_urls ?? []);
  const { error } = await service.from("lotes_materiales").delete().eq("id", loteId);
  if (error) return { success: false, error: `No se pudo eliminar: ${error.message}` };

  await logAudit(service, profile, `Eliminó el lote de materiales ${lote.numero_generacion} (${lote.nombre})${r.sinMovimientos ? "" : ` — tenía movimientos: ${r.usadas} usadas, ${r.devueltas} devueltas`}`);
  revalidatePath("/panel/materiales");
  return { success: true };
}

// ---------------------------------------------------------------------------
// Devolver a depósito (cualquier técnico)
// ---------------------------------------------------------------------------

export interface DevolverLotePayload {
  loteId: string;
  /** Solo hace falta si el lote todavía no tiene sitio: la entrega a depósito se registra en un sitio. */
  ubicacionId: string | null;
  items: PedidoDevolucion[];
}

export interface DevolverLoteResult extends AccionLoteResult {
  /** N° de la entrega a depósito (DEP-…) que respalda lo devuelto. */
  numeroEntrega?: string;
}

/** Devuelve parte (o todo) el saldo de un lote al depósito: genera la entrega a depósito (con PDF y mail) y descuenta el saldo. */
export async function devolverDeLoteAction(payload: DevolverLotePayload): Promise<DevolverLoteResult> {
  const profile = await requireProfile();
  const service = servicio();
  if (!service) return { success: false, error: SIN_SERVICIO };

  const [{ data: lote }, { data: lineasRows }] = await Promise.all([
    service.from("lotes_materiales").select("*").eq("id", payload.loteId).maybeSingle(),
    service.from("lote_material_lineas").select("*").eq("lote_id", payload.loteId),
  ]);
  if (!lote) return { success: false, error: "No se encontró el lote." };
  const lineas = (lineasRows ?? []).map((l) => ({
    id: l.id,
    descripcion: l.descripcion,
    cantidadSacada: l.cantidad_sacada,
    cantidadUsada: l.cantidad_usada,
    cantidadDevuelta: l.cantidad_devuelta,
    fila: l,
  }));
  const validacion = validarDevolucion(lineas, payload.items);
  if (!validacion.ok) return { success: false, error: validacion.error };

  const ubicacionId = lote.ubicacion_id ?? payload.ubicacionId;
  if (!ubicacionId) return { success: false, error: "Elegí el sitio desde el que se devuelve el material." };
  const { data: ubicacion } = await service.from("ubicaciones").select("region, provincia, localidad, sitio, planta, oficina").eq("id", ubicacionId).maybeSingle();
  if (!ubicacion) return { success: false, error: "No se encontró el sitio elegido." };

  const entrega = await crearEntregaDepositoLote({
    supabase: service,
    ubicacionId,
    ubicacion,
    fecha: new Date().toISOString().slice(0, 10),
    materiales: validacion.items.map(({ linea, cantidad }) => ({
      descripcion: linea.descripcion,
      categoria: CATEGORIA_EQUIPO_LABEL[linea.fila.categoria_equipo] ?? "",
      marcaModelo: linea.fila.marca_modelo ?? "",
      numeroSerie: linea.fila.numero_serie ?? "",
      etiquetaYpf: linea.fila.etiqueta_ypf ?? "",
      cantidad,
      condicion: "nuevo" as const,
      motivo: "sobrante_obra" as const,
      comentario: `Devuelto del lote ${lote.numero_generacion} (${lote.nombre}).`,
    })),
    createdBy: profile.id,
    realizoNombre: profile.nombreCompleto,
    fotosEvidencia: [],
  });
  if (!entrega.success) return { success: false, error: entrega.error ?? "No se pudo registrar la devolución." };

  // Descontar del saldo. Si otro movimiento cambió la línea justo ahora, se relee y se reintenta.
  for (const { linea, cantidad } of validacion.items) {
    for (let intento = 0; intento < 3; intento++) {
      const { data: fresca } = await service.from("lote_material_lineas").select("cantidad_devuelta").eq("id", linea.id).maybeSingle();
      if (!fresca) break;
      const { data: actualizada } = await service
        .from("lote_material_lineas")
        .update({ cantidad_devuelta: fresca.cantidad_devuelta + cantidad })
        .eq("id", linea.id)
        .eq("cantidad_devuelta", fresca.cantidad_devuelta)
        .select("id");
      if (actualizada && actualizada.length > 0) break;
    }
  }
  if (!lote.ubicacion_id) await service.from("lotes_materiales").update({ ubicacion_id: ubicacionId }).eq("id", lote.id);

  revalidatePath("/panel/materiales");
  revalidatePath("/entregas-deposito/historial");
  return { success: true, numeroEntrega: entrega.numeroGeneracion };
}
