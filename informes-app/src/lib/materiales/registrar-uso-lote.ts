import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { cantidadUsable } from "./lotes";

/**
 * Suma `cantidad` a lo USADO de una línea de lote (un informe la instaló). Nunca pasa del saldo: si otro informe
 * usó parte antes, se registra solo lo que quedaba. El lote queda con el sitio del informe (último uso).
 * Devuelve cuánto se registró y el N° del lote (para dejarlo en el informe). Nunca tira: un fallo acá no debe cortar el informe que ya se guardó.
 */
export async function registrarUsoLineaLote(
  service: SupabaseClient<Database>,
  lineaId: string,
  cantidad: number,
  ubicacionId: string | null,
): Promise<{ usado: number; loteNumero: string | null }> {
  let loteNumero: string | null = null;
  try {
    for (let intento = 0; intento < 3; intento++) {
      const { data: linea } = await service.from("lote_material_lineas").select("lote_id, cantidad_sacada, cantidad_usada, cantidad_devuelta").eq("id", lineaId).maybeSingle();
      if (!linea) return { usado: 0, loteNumero };
      if (loteNumero === null) {
        const { data: lote } = await service.from("lotes_materiales").select("numero_generacion").eq("id", linea.lote_id).maybeSingle();
        loteNumero = lote?.numero_generacion ?? null;
      }
      const usar = cantidadUsable({ cantidadSacada: linea.cantidad_sacada, cantidadUsada: linea.cantidad_usada, cantidadDevuelta: linea.cantidad_devuelta }, cantidad);
      if (usar <= 0) return { usado: 0, loteNumero };
      const { data: ok } = await service
        .from("lote_material_lineas")
        .update({ cantidad_usada: linea.cantidad_usada + usar })
        .eq("id", lineaId)
        .eq("cantidad_usada", linea.cantidad_usada) // si cambió mientras tanto, se relee y se reintenta
        .select("id");
      if (ok && ok.length > 0) {
        // El sitio del lote es "dónde se usó por última vez": informa en la lista y sugiere el sitio al devolver.
        if (ubicacionId) await service.from("lotes_materiales").update({ ubicacion_id: ubicacionId }).eq("id", linea.lote_id);
        return { usado: usar, loteNumero };
      }
    }
  } catch {
    // best-effort
  }
  return { usado: 0, loteNumero };
}
