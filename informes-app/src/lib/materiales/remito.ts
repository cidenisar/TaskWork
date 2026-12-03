import { CATEGORIA_EQUIPO_OPCIONES } from "@/components/equipos/types";
import type { EquipoCategoria } from "@/lib/database.types";

/** Una línea de remito ya validada. `cantidadLeida` = false cuando el remito no traía un número legible para esa línea. */
export interface LineaRemito {
  descripcion: string;
  cantidad: number;
  cantidadLeida: boolean;
  categoriaEquipo: EquipoCategoria;
  /** Lo que el remito trae además de la cantidad; "" si esa línea no lo dice. */
  marcaModelo: string;
  numeroSerie: string;
  etiquetaYpf: string;
}

const textoCorto = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, max) : "");

const CATEGORIAS_VALIDAS = new Set<string>(CATEGORIA_EQUIPO_OPCIONES);

/**
 * Interpreta la cantidad que devolvió una IA. Acepta número o texto ("10", "10 u.", "2,5") — un valor
 * que llega como texto NO es "sin cantidad": antes se descartaba y la línea quedaba en 1. Si no hay un
 * número positivo se devuelve 1 pero marcado como NO leído, para que la pantalla pida revisarlo en vez de
 * pasar un 1 inventado por cantidad real. Los decimales se redondean (las unidades son enteras).
 */
export function interpretarCantidadRemito(valor: unknown): { cantidad: number; leida: boolean } {
  let n: number | null = null;
  if (typeof valor === "number") n = valor;
  else if (typeof valor === "string") {
    const m = valor.trim().match(/^\D*(\d+(?:[.,]\d+)?)/);
    if (m) n = Number(m[1].replace(",", "."));
  }
  if (n === null || !Number.isFinite(n) || n <= 0) return { cantidad: 1, leida: false };
  return { cantidad: Math.min(Math.max(1, Math.round(n)), 100000), leida: true };
}

/** Valida lo que devolvió la IA para "items" de un remito: descarta líneas sin descripción y normaliza cantidad y categoría. */
export function parsearLineasRemito(items: unknown): LineaRemito[] {
  if (!Array.isArray(items)) return [];
  const lineas: LineaRemito[] = [];
  for (const it of items) {
    if (!it || typeof it !== "object") continue;
    const o = it as Record<string, unknown>;
    if (typeof o.descripcion !== "string" || !o.descripcion.trim()) continue;
    const { cantidad, leida } = interpretarCantidadRemito(o.cantidad);
    lineas.push({
      descripcion: o.descripcion.trim().slice(0, 160),
      cantidad,
      cantidadLeida: leida,
      categoriaEquipo: (typeof o.categoriaEquipo === "string" && CATEGORIAS_VALIDAS.has(o.categoriaEquipo) ? o.categoriaEquipo : "otro") as EquipoCategoria,
      marcaModelo: textoCorto(o.marcaModelo, 120),
      numeroSerie: textoCorto(o.numeroSerie, 60),
      etiquetaYpf: textoCorto(o.etiquetaYpf, 40),
    });
  }
  return lineas;
}
