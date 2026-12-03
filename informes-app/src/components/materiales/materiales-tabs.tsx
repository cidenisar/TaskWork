"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { BuscarMateriales } from "./buscar-materiales";
import { AltaMaterialForm } from "./alta-material-form";
import { LotesMateriales } from "./lotes-materiales";
import type { Ubicacion } from "@/components/ubicaciones/types";
import type { ConfigRecursoAltura } from "@/lib/equipos/recurso-altura";

type Tab = "buscar" | "alta" | "lotes";

/** `?tab=devolver` era el nombre viejo de la pestaña: ahora es Lotes (la devolución se hace desde cada lote). */
function normalizarTab(v: string | null): Tab | null {
  if (v === "devolver") return "lotes";
  return v === "buscar" || v === "alta" || v === "lotes" ? v : null;
}

/**
 * Pestañas del módulo Materiales (ver dilema de materiales, CRITERIOS_Y_IDEAS.md
 * §29): "Buscar" rastrea dónde quedó algo; "Alta" registra, como UN lote
 * con número y nombre, lo que se saca de depósito con un remito ANTES de instalarlo;
 * "Lotes" muestra el saldo de cada uno y desde ahí se devuelve a depósito lo que sobra.
 * `?tab=` permite entrar directo a una pestaña puntual (ver la card
 * "Materiales" del home móvil, que linkea directo a `?tab=alta` — esa es la
 * acción de campo, no la búsqueda). El page.tsx que renderiza esto va
 * envuelto en <Suspense> porque useSearchParams lo exige.
 */
export function MaterialesTabs({
  ubicaciones,
  provincias,
  recursoAlturaConfig,
}: {
  ubicaciones: Ubicacion[];
  provincias: string[];
  recursoAlturaConfig: ConfigRecursoAltura[];
}) {
  const tabInicial = useSearchParams().get("tab");
  const [tab, setTab] = useState<Tab>(() => normalizarTab(tabInicial) ?? "buscar");

  return (
    <div>
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <button type="button" className={`btn btn-sm ${tab === "buscar" ? "btn-primary" : "btn-secondary"}`} onClick={() => setTab("buscar")}>
          Buscar
        </button>
        <button type="button" className={`btn btn-sm ${tab === "alta" ? "btn-primary" : "btn-secondary"}`} onClick={() => setTab("alta")}>
          Alta
        </button>
        <button type="button" className={`btn btn-sm ${tab === "lotes" ? "btn-primary" : "btn-secondary"}`} onClick={() => setTab("lotes")}>
          Lotes
        </button>
      </div>
      {tab === "buscar" && <BuscarMateriales />}
      {tab === "alta" && <AltaMaterialForm ubicaciones={ubicaciones} provincias={provincias} recursoAlturaConfig={recursoAlturaConfig} />}
      {tab === "lotes" && <LotesMateriales ubicaciones={ubicaciones} />}
    </div>
  );
}
