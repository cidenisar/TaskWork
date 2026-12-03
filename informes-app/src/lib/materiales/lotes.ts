import type { Rol } from "@/lib/database.types";
import { DATOS_BATERIA_VACIOS, type DatosBateria } from "@/lib/baterias/types";

/**
 * Lotes de materiales (lo que se saca del depósito con un remito): reglas puras,
 * sin base de datos, para poder probarlas. Cada línea lleva cuánto se SACÓ, cuánto
 * se USÓ en informes y cuánto se DEVOLVIÓ; el saldo es lo que queda en mano.
 */
export interface Cantidades {
  cantidadSacada: number;
  cantidadUsada: number;
  cantidadDevuelta: number;
}

export function saldoLinea(l: Cantidades): number {
  return Math.max(0, l.cantidadSacada - l.cantidadUsada - l.cantidadDevuelta);
}

export type EstadoLote = "abierto" | "cerrado";

export interface ResumenLote {
  estado: EstadoLote;
  sacadas: number;
  usadas: number;
  devueltas: number;
  saldo: number;
  /** Nadie usó ni devolvió nada todavía: se puede corregir o borrar sin dejar rastros. */
  sinMovimientos: boolean;
}

export function resumenLote(lineas: Cantidades[]): ResumenLote {
  const sacadas = lineas.reduce((a, l) => a + l.cantidadSacada, 0);
  const usadas = lineas.reduce((a, l) => a + l.cantidadUsada, 0);
  const devueltas = lineas.reduce((a, l) => a + l.cantidadDevuelta, 0);
  const saldo = lineas.reduce((a, l) => a + saldoLinea(l), 0);
  return { estado: saldo === 0 ? "cerrado" : "abierto", sacadas, usadas, devueltas, saldo, sinMovimientos: usadas === 0 && devueltas === 0 };
}

/** Administrador y Superusuario siempre; quien lo creó, solo mientras nadie usó ni devolvió nada. */
export function puedeEditarLote(rol: Rol, esCreador: boolean, sinMovimientos: boolean): boolean {
  return rol === "admin" || rol === "superusuario" || (esCreador && sinMovimientos);
}
export const puedeBorrarLote = puedeEditarLote;

/** Corregir a mano lo usado/devuelto (por ejemplo si se borró un informe) es solo de Administrador y Superusuario. */
export function puedeCorregirMovimientos(rol: Rol): boolean {
  return rol === "admin" || rol === "superusuario";
}

export interface PedidoDevolucion {
  lineaId: string;
  cantidad: number;
}

/**
 * Valida una devolución contra el saldo de cada línea. Ignora los pedidos en 0,
 * rechaza decimales, negativos, líneas que no son del lote o cantidades mayores al saldo.
 */
export function validarDevolucion<T extends Cantidades & { id: string; descripcion: string }>(
  lineas: T[],
  pedidos: PedidoDevolucion[],
): { ok: true; items: { linea: T; cantidad: number }[] } | { ok: false; error: string } {
  const items: { linea: T; cantidad: number }[] = [];
  const vistos = new Set<string>();
  for (const p of pedidos) {
    if (!Number.isFinite(p.cantidad) || !Number.isInteger(p.cantidad) || p.cantidad < 0) return { ok: false, error: "Las cantidades a devolver tienen que ser números enteros." };
    if (p.cantidad === 0) continue;
    if (vistos.has(p.lineaId)) return { ok: false, error: "Hay una línea repetida en la devolución." };
    vistos.add(p.lineaId);
    const linea = lineas.find((l) => l.id === p.lineaId);
    if (!linea) return { ok: false, error: "Una de las líneas ya no pertenece a este lote." };
    const saldo = saldoLinea(linea);
    if (p.cantidad > saldo) return { ok: false, error: `De “${linea.descripcion}” solo quedan ${saldo}; no se puede devolver ${p.cantidad}.` };
    items.push({ linea, cantidad: p.cantidad });
  }
  if (items.length === 0) return { ok: false, error: "Indicá cuánto devolvés de al menos una línea." };
  return { ok: true, items };
}

/** Cuánto de lo pedido se puede registrar como usado: nunca más que el saldo (otro informe pudo usarlo antes). */
export function cantidadUsable(l: Cantidades, pedida: number): number {
  if (!Number.isFinite(pedida) || pedida <= 0) return 0;
  return Math.min(Math.round(pedida), saldoLinea(l));
}

/** Valida las cantidades de una línea editada a mano. */
export function validarCantidadesLinea(l: Cantidades): string | null {
  const todos = [l.cantidadSacada, l.cantidadUsada, l.cantidadDevuelta];
  if (todos.some((n) => !Number.isInteger(n))) return "Las cantidades tienen que ser números enteros.";
  if (l.cantidadSacada < 1) return "La cantidad sacada tiene que ser al menos 1.";
  if (l.cantidadUsada < 0 || l.cantidadDevuelta < 0) return "Lo usado y lo devuelto no pueden ser negativos.";
  if (l.cantidadUsada + l.cantidadDevuelta > l.cantidadSacada) return "Lo usado más lo devuelto no puede superar lo que se sacó.";
  return null;
}

/** Lee el JSON de baterías guardado en una línea (puede venir incompleto o de una versión anterior). */
export function bateriaDesdeJson(json: unknown): DatosBateria {
  if (!json || typeof json !== "object") return { ...DATOS_BATERIA_VACIOS };
  const o = json as Record<string, unknown>;
  const texto = (v: unknown) => (typeof v === "string" ? v : "");
  const entero = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);
  const destino = o.bateriaDestino === "rectificador" || o.bateriaDestino === "ups" ? o.bateriaDestino : null;
  const origen = o.bateriaOrigen === "contadas" || o.bateriaOrigen === "por_modelo" || o.bateriaOrigen === "manual" ? o.bateriaOrigen : null;
  const ups = o.upsBaterias === "internas" || o.upsBaterias === "banco_externo" ? o.upsBaterias : null;
  const tipoFuente = o.alimentadoPorTipo === "equipo_individual" || o.alimentadoPorTipo === "rack_equipamiento" ? o.alimentadoPorTipo : null;
  const idFuente = typeof o.alimentadoPorId === "string" && o.alimentadoPorId ? o.alimentadoPorId : null;
  return {
    bateriaDestino: destino,
    bateriaCantidad: entero(o.bateriaCantidad),
    bateriaOrigen: origen,
    bateriaTipo: texto(o.bateriaTipo),
    upsBaterias: ups,
    potenciaNominal: texto(o.potenciaNominal),
    alimentadoPorTipo: tipoFuente && idFuente ? tipoFuente : null,
    alimentadoPorId: tipoFuente && idFuente ? idFuente : null,
  };
}
