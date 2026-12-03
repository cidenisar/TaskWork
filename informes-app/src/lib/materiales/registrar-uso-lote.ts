import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { cantidadUsable } from "./lotes";

/**
 * Suma `cantidad` a lo USADO de una línea de lote (un informe la instaló). Nunca pasa del saldo: si otro informe
 * usó parte antes, se registra solo lo que quedaba. El lote queda con el sitio del informe (último uso).
 * Devuelve cuánto se registró. Nunca tira: un fallo acá no debe cortar el informe que ya se guardó.
 */
export async function registrarUsoLineaLote(
  service: SupabaseClient<Database>,
  lineaId: string,
  cantidad: number,
  ubicacionId: string | null,
): Promise<number> {
  try {
    for (let intento = 0; intento < 3; intento++) {
      const { data: linea } = await service.from("lote_material_lineas").select("lote_id, cantidad_sacada, cantidad_usada, cantidad_devuelta").eq("id", lineaId).maybeSingle();
      if (!linea) return 0;
      const usar = cantidadUsable({ cantidadSacada: linea.cantidad_sacada, cantidadUsada: linea.cantidad_usada, cantidadDevuelta: linea.cantidad_devuelta }, cantidad);
      if (usar <= 0) return 0;
      const { data: ok } = await service
        .from("lote_material_lineas")
        .update({ cantidad_usada: linea.cantidad_usada + usar })
        .eq("id", lineaId)
        .eq("cantidad_usada", linea.cantidad_usada) // si cambió mientras tanto, se relee y se reintenta
        .select("id");
      if (ok && ok.length > 0) {
        // El sitio del lote es "dónde se usó por última vez": informa en la lista y sugiere el sitio al devolver.
        if (ubicacionId) await service.from("lotes_materiales").update({ ubicacion_id: ubicacionId }).eq("id", linea.lote_id);
        return usar;
      }
    }
  } catch {
    // best-effort
  }
  return 0;
}
