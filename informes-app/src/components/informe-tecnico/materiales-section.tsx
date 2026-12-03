"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Icon } from "@/components/icon";
import { resizeImageToJpeg } from "@/lib/image-resize";
import { reportarErrorCliente } from "@/lib/client-error-report";
import { CATEGORIA_EQUIPO_OPCIONES, CATEGORIA_EQUIPO_LABEL } from "@/components/equipos/types";
import {
  CATEGORIAS_POSIBLES_EN_RACK,
  MATERIAL_FOTO_IA_MAX,
  MATERIAL_INFORME_BASE,
  REMITO_FOTO_MAX,
  type MaterialInformeItem,
  type RemitoItem,
} from "./materiales-types";
import {
  listarRacksDeUbicacionAction,
  buscarEquipoReemplazoAction,
  type RackDeUbicacion,
  type EquipoParaReemplazo,
} from "@/app/(app)/informe-tecnico/nuevo/materiales-picker-actions";
import { BateriaCampos, useFuentesBateria } from "@/components/baterias/bateria-campos";
import { DATOS_BATERIA_VACIOS, type DatosBateria } from "@/lib/baterias/types";
import { buscarLotesParaInformeAction, type LoteParaInforme, type LineaParaInforme } from "@/app/panel/materiales/lotes-actions";
import type { EquipoCategoria, EstadoChecklist, TipoEquipoBaja } from "@/lib/database.types";
import { mezclarHallazgos, type HallazgoInspeccionIa } from "@/lib/inspeccion-ia/types";
import { HallazgosInspeccionIaSection } from "@/components/inspeccion-ia/hallazgos-section";
import { TIPO_MONTAJE_OPCIONES, TIPO_MONTAJE_LABEL, calcularRecursoAltura, type ConfigRecursoAltura } from "@/lib/equipos/recurso-altura";

/**
 * Buscador de "¿reemplaza a un equipo existente?" acotado al sitio del
 * informe — al elegir uno, el alta del material nuevo va a disparar,
 * automáticamente, la baja de este equipo viejo (ver ejecutarBaja).
 */
function ReemplazaPicker({
  ubicacionId,
  valor,
  onElegir,
  onQuitar,
  disabled,
}: {
  ubicacionId: string;
  valor: { tipo: TipoEquipoBaja; texto: string } | null;
  onElegir: (r: EquipoParaReemplazo) => void;
  onQuitar: () => void;
  disabled: boolean;
}) {
  const [abierto, setAbierto] = useState(false);
  const [query, setQuery] = useState("");
  const [resultados, setResultados] = useState<EquipoParaReemplazo[]>([]);
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onOutside(e: MouseEvent | TouchEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setAbierto(false);
    }
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("touchstart", onOutside);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("touchstart", onOutside);
    };
  }, []);

  async function buscar(q: string) {
    setQuery(q);
    if (q.trim().length < 2) {
      setResultados([]);
      return;
    }
    setBusy(true);
    const res = await buscarEquipoReemplazoAction(ubicacionId, q);
    setResultados(res);
    setBusy(false);
  }

  if (valor) {
    return (
      <div className="field" style={{ marginBottom: 0 }}>
        <label style={{ fontSize: 11 }}>Reemplaza a</label>
        <span className="chip">
          {valor.texto}
          <button type="button" onClick={onQuitar} disabled={disabled} aria-label="Quitar reemplazo">
            <Icon name="x" size={11} />
          </button>
        </span>
      </div>
    );
  }

  return (
    <div ref={wrapRef} className="field autocomplete-wrap" style={{ marginBottom: 0, minWidth: 200 }}>
      <label style={{ fontSize: 11 }}>¿Reemplaza a un equipo existente? (opcional)</label>
      <input
        type="text"
        placeholder="Buscar por nombre, marca o N° de serie..."
        value={query}
        onFocus={() => setAbierto(true)}
        onChange={(e) => void buscar(e.target.value)}
        disabled={disabled}
      />
      {abierto && query.trim().length >= 2 && (
        <div className="autocomplete-panel">
          {busy && <div className="autocomplete-item" style={{ cursor: "default" }}>Buscando...</div>}
          {!busy && resultados.length === 0 && (
            <div className="autocomplete-item" style={{ cursor: "default" }}>
              Sin resultados en este sitio.
            </div>
          )}
          {resultados.map((r) => (
            <button
              type="button"
              key={`${r.tipo}-${r.id}`}
              className="autocomplete-item"
              onMouseDown={(e) => {
                e.preventDefault();
                onElegir(r);
                setQuery("");
                setResultados([]);
                setAbierto(false);
              }}
            >
              {r.texto} — {r.detalle}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Botón + panel para traer al informe un LOTE de materiales (lo que se sacó del depósito con un remito, dado de
 * alta en Materiales → Alta): al elegirlo entran todas sus líneas de una vez, con la cantidad igual a su saldo —
 * el técnico solo corrige lo que no usó, y lo no usado queda en el lote para otro informe o para devolver.
 * Se ofrecen todos los lotes con saldo: el alta no lleva sitio, el material toma la ubicación de este informe.
 */
function LotesPicker({
  lineasYaAgregadas,
  onElegir,
  disabled,
}: {
  lineasYaAgregadas: Set<string>;
  onElegir: (lote: LoteParaInforme, lineas: LineaParaInforme[]) => void;
  disabled: boolean;
}) {
  const [lotes, setLotes] = useState<LoteParaInforme[] | null>(null);
  const [abierto, setAbierto] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelado = false;
    buscarLotesParaInformeAction().then((res) => {
      if (!cancelado) setLotes(res);
    });
    return () => {
      cancelado = true;
    };
  }, []);

  useEffect(() => {
    function onOutside(e: MouseEvent | TouchEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setAbierto(false);
    }
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("touchstart", onOutside);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("touchstart", onOutside);
    };
  }, []);

  const disponibles = (lotes ?? [])
    .map((l) => ({ lote: l, lineas: l.lineas.filter((x) => !lineasYaAgregadas.has(x.id)) }))
    .filter((x) => x.lineas.length > 0);

  return (
    <div ref={wrapRef} style={{ position: "relative", display: "inline-block" }}>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAbierto((v) => !v)} disabled={disabled}>
        <Icon name="search" size={13} /> Agregar un lote de materiales{lotes === null ? "" : ` (${disponibles.length})`}
      </button>
      {abierto && (
        <div className="autocomplete-panel" style={{ minWidth: 300 }}>
          {lotes === null ? (
            <div className="hint" style={{ margin: 8 }}>Buscando lotes…</div>
          ) : disponibles.length === 0 ? (
            <div className="hint" style={{ margin: 8 }}>
              No hay lotes con saldo. Se dan de alta en Materiales → Alta.
            </div>
          ) : (
            disponibles.map(({ lote, lineas }) => (
              <button
                type="button"
                key={lote.id}
                className="autocomplete-item"
                onClick={() => {
                  onElegir(lote, lineas);
                  setAbierto(false);
                }}
              >
                <b>{lote.numeroGeneracion}</b> · {lote.nombre}
                <span className="hint" style={{ display: "block", margin: 0 }}>
                  {lineas.length} línea{lineas.length === 1 ? "" : "s"} con saldo{lote.ubicacionLabel ? ` · último uso: ${lote.ubicacionLabel}` : ""}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Sección opcional de "Materiales/equipos" dentro de Informe Técnico — no
 * es exclusiva de una instalación, cualquier trabajo (reparación, etc.)
 * puede haber usado materiales. Dos listas con fotos + IA independientes:
 * "Materiales instalados" (reusa /api/equipos/leer-foto, igual universo que
 * Equipos Individuales — cada uno se da de alta como equipo real al
 * guardar) y "Remito" (lee la tabla de un remito de depósito en papel). El
 * técnico ajusta la cantidad sobrante de cada línea del remito que no se
 * usó — eso genera sola la devolución a depósito al guardar el informe.
 */
export function MaterialesSection({
  ubicacionId,
  materiales,
  setMateriales,
  remitoFotos,
  setRemitoFotos,
  remitoNumero,
  setRemitoNumero,
  remitoItems,
  setRemitoItems,
  hallazgos,
  onEstadoHallazgo,
  onComentarioHallazgo,
  recursoAlturaConfig,
  disabled,
}: {
  ubicacionId: string | null;
  materiales: MaterialInformeItem[];
  setMateriales: Dispatch<SetStateAction<MaterialInformeItem[]>>;
  remitoFotos: File[];
  setRemitoFotos: Dispatch<SetStateAction<File[]>>;
  remitoNumero: string;
  setRemitoNumero: Dispatch<SetStateAction<string>>;
  remitoItems: RemitoItem[];
  setRemitoItems: Dispatch<SetStateAction<RemitoItem[]>>;
  hallazgos: HallazgoInspeccionIa[];
  onEstadoHallazgo: (itemId: string, estado: EstadoChecklist) => void;
  onComentarioHallazgo: (itemId: string, comentario: string) => void;
  recursoAlturaConfig: ConfigRecursoAltura[];
  disabled: boolean;
}) {
  // Rectificadores/UPS ya cargados en el sitio del informe: para vincular un banco de baterías a uno de ellos.
  const fuentesBateria = useFuentesBateria(ubicacionId ?? "");
  const [fotosIa, setFotosIa] = useState<File[]>([]);
  const [iaBusy, setIaBusy] = useState(false);
  const [iaNote, setIaNote] = useState<string | null>(null);
  const fotoCameraInputRef = useRef<HTMLInputElement>(null);
  const fotoGaleriaInputRef = useRef<HTMLInputElement>(null);

  const [remitoBusy, setRemitoBusy] = useState(false);
  const [remitoNote, setRemitoNote] = useState<string | null>(null);
  const remitoCameraInputRef = useRef<HTMLInputElement>(null);
  const remitoGaleriaInputRef = useRef<HTMLInputElement>(null);

  // Racks ya registrados en el sitio — para el selector "¿va dentro de un rack?" (switch/UPS/banco de baterías).
  const [racksDelSitio, setRacksDelSitio] = useState<RackDeUbicacion[]>([]);
  useEffect(() => {
    if (!ubicacionId) return;
    let cancelado = false;
    listarRacksDeUbicacionAction(ubicacionId).then((racks) => {
      if (!cancelado) setRacksDelSitio(racks);
    });
    return () => {
      cancelado = true;
    };
  }, [ubicacionId]);

  function agregarFotosIa(files: File[]) {
    if (files.length === 0) return;
    setIaNote(null);
    setFotosIa((prev) => {
      const disponibles = MATERIAL_FOTO_IA_MAX - prev.length;
      if (disponibles <= 0) return prev;
      return [...prev, ...files.slice(0, disponibles)];
    });
  }

  function quitarFotoIa(i: number) {
    setFotosIa((prev) => prev.filter((_, idx) => idx !== i));
  }

  async function leerFotosConIa() {
    if (fotosIa.length === 0) return;
    setIaBusy(true);
    setIaNote(null);
    const fallidas: File[] = [];
    let primerError: string | null = null;
    try {
      const fd = new FormData();
      for (const f of fotosIa) {
        try {
          const jpeg = await resizeImageToJpeg(f);
          fd.append("fotos", jpeg, "material.jpg");
        } catch (err) {
          fallidas.push(f);
          const msg = err instanceof Error ? err.message : `No se pudo leer "${f.name}".`;
          if (!primerError) primerError = msg;
        }
      }
      const exitosas = fotosIa.length - fallidas.length;
      if (exitosas === 0) {
        setIaNote(primerError || "No se pudo leer ninguna de las fotos.");
        return;
      }
      const res = await fetch("/api/equipos/leer-foto", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setIaNote(data.error || "No se pudo leer las fotos.");
        setFotosIa(fallidas);
        return;
      }
      const detectados: {
        texto: string;
        categoriaEquipo: EquipoCategoria;
        marcaModelo: string;
        numeroSerie: string;
        etiquetaYpf: string;
        identificado: boolean;
        consumoPromedioW: number | null;
        consumoMaxW: number | null;
        posibleObsolescencia: string | null;
        bateria?: DatosBateria;
      }[] = data.equipos ?? [];
      if (detectados.length === 0) {
        setIaNote(
          "No se detectó ningún material/equipo en las fotos — probá con otras o cargalo a mano." +
            (fallidas.length > 0 ? ` (${fallidas.length} foto${fallidas.length === 1 ? "" : "s"} no se pudo leer: ${primerError})` : ""),
        );
        setFotosIa(fallidas);
        return;
      }
      setMateriales((prev) => [
        ...prev,
        ...detectados.map((d) => ({
          ...MATERIAL_INFORME_BASE,
          categoriaEquipo: d.categoriaEquipo,
          descripcion: d.texto,
          marcaModelo: d.marcaModelo,
          numeroSerie: d.numeroSerie,
          etiquetaYpf: d.etiquetaYpf,
          consumoPromedioW: d.consumoPromedioW,
          consumoMaxW: d.consumoMaxW,
          bateria: d.bateria ?? DATOS_BATERIA_VACIOS,
          revisar: d.identificado !== true,
          posibleObsolescencia: d.posibleObsolescencia,
        })),
      ]);
      const sinEtiqueta = detectados.filter((d) => d.identificado !== true).length;
      setIaNote(
        `Se identificaron ${detectados.length} material${detectados.length === 1 ? "" : "es"} desde ${exitosas} foto${exitosas === 1 ? "" : "s"}` +
          (sinEtiqueta > 0
            ? ` — ${sinEtiqueta} sin etiqueta legible, marcados para revisar.`
            : " — revisá la categoría/marca/serie antes de guardar.") +
          " Completá la cantidad de cada uno a mano." +
          (fallidas.length > 0 ? ` (${fallidas.length} foto${fallidas.length === 1 ? "" : "s"} no se pudo leer: ${primerError})` : ""),
      );
      setFotosIa(fallidas);
    } catch (err) {
      setIaNote("No se pudo leer las fotos.");
      reportarErrorCliente(err instanceof Error ? err.message : "Error leyendo fotos de materiales con IA", "leer-foto-materiales-informe");
    } finally {
      setIaBusy(false);
    }
  }

  function agregarMaterial() {
    setMateriales((prev) => [...prev, { ...MATERIAL_INFORME_BASE, descripcion: "", revisar: false }]);
  }

  function agregarLote(lote: LoteParaInforme, lineas: LineaParaInforme[]) {
    setMateriales((prev) => [
      ...prev,
      ...lineas.map((l) => ({
        ...MATERIAL_INFORME_BASE,
        categoriaEquipo: l.categoriaEquipo,
        descripcion: l.descripcion,
        marcaModelo: l.marcaModelo,
        numeroSerie: l.numeroSerie,
        etiquetaYpf: l.etiquetaYpf,
        cantidad: l.saldo,
        consumoPromedioW: l.consumoPromedioW,
        consumoMaxW: l.consumoMaxW,
        tipoMontaje: l.tipoMontaje,
        alturaMontajeM: l.alturaMontajeM,
        bateria: l.bateria,
        loteLineaId: l.id,
        loteNumero: lote.numeroGeneracion,
        loteSaldo: l.saldo,
        revisar: false,
      })),
    ]);
  }

  function actualizarMaterial(i: number, patch: Partial<MaterialInformeItem>) {
    setMateriales((prev) => prev.map((m, idx) => (idx === i ? { ...m, ...patch } : m)));
  }

  function quitarMaterial(i: number) {
    setMateriales((prev) => prev.filter((_, idx) => idx !== i));
  }

  function agregarFotosRemito(files: File[]) {
    if (files.length === 0) return;
    setRemitoNote(null);
    setRemitoFotos((prev) => {
      const disponibles = REMITO_FOTO_MAX - prev.length;
      if (disponibles <= 0) return prev;
      return [...prev, ...files.slice(0, disponibles)];
    });
  }

  function quitarFotoRemito(i: number) {
    setRemitoFotos((prev) => prev.filter((_, idx) => idx !== i));
  }

  async function leerRemitoConIa() {
    if (remitoFotos.length === 0) return;
    setRemitoBusy(true);
    setRemitoNote(null);
    const fallidas: File[] = [];
    let primerError: string | null = null;
    try {
      const fd = new FormData();
      for (const f of remitoFotos) {
        try {
          const jpeg = await resizeImageToJpeg(f);
          fd.append("fotos", jpeg, "remito.jpg");
        } catch (err) {
          fallidas.push(f);
          const msg = err instanceof Error ? err.message : `No se pudo leer "${f.name}".`;
          if (!primerError) primerError = msg;
        }
      }
      const exitosas = remitoFotos.length - fallidas.length;
      if (exitosas === 0) {
        setRemitoNote(primerError || "No se pudo leer ninguna de las fotos.");
        return;
      }
      const res = await fetch("/api/informe-tecnico/leer-remito", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setRemitoNote(data.error || "No se pudo leer el remito.");
        setRemitoFotos(fallidas);
        return;
      }
      const detectados: { descripcion: string; cantidad: number; cantidadLeida?: boolean }[] = data.items ?? [];
      if (detectados.length === 0) {
        setRemitoNote(data.error || "No se detectó ninguna línea en el remito — cargala a mano.");
        setRemitoFotos(fallidas);
        return;
      }
      if (data.remitoNumero) setRemitoNumero(data.remitoNumero);
      setRemitoItems((prev) => [
        ...prev,
        ...detectados.map((d) => ({ descripcion: d.descripcion, cantidadEsperada: d.cantidad, cantidadSobrante: 0, fotoConfirmacion: null })),
      ]);
      const hallazgosNuevos: HallazgoInspeccionIa[] = data.hallazgos ?? [];
      let hallazgosDetectadosAhora = 0;
      if (hallazgosNuevos.length > 0) {
        const combinados = mezclarHallazgos(hallazgos, hallazgosNuevos);
        hallazgosDetectadosAhora = combinados.filter((h) => h.estado === "no_ok").length;
        combinados.forEach((h) => {
          onEstadoHallazgo(h.itemId, h.estado as EstadoChecklist);
          onComentarioHallazgo(h.itemId, h.comentario);
        });
      }
      const sinCantidad = detectados.filter((d) => d.cantidadLeida === false).length;
      setRemitoNote(
        `Se leyeron ${detectados.length} línea${detectados.length === 1 ? "" : "s"} del remito desde ${exitosas} foto${exitosas === 1 ? "" : "s"} — revisalas antes de guardar.` +
          (sinCantidad > 0
            ? ` ⚠ ${sinCantidad} línea${sinCantidad === 1 ? "" : "s"} sin cantidad legible: quedó en 1, corregila a mano.`
            : "") +
          (hallazgosDetectadosAhora > 0
            ? ` ⚠ Se detectaron ${hallazgosDetectadosAhora} hallazgo${hallazgosDetectadosAhora === 1 ? "" : "s"} de inspección — revisalos más abajo.`
            : "") +
          (fallidas.length > 0 ? ` (${fallidas.length} foto${fallidas.length === 1 ? "" : "s"} no se pudo leer: ${primerError})` : ""),
      );
      setRemitoFotos(fallidas);
    } catch (err) {
      setRemitoNote("No se pudo leer el remito.");
      reportarErrorCliente(err instanceof Error ? err.message : "Error leyendo remito con IA", "leer-remito-informe");
    } finally {
      setRemitoBusy(false);
    }
  }

  function agregarLineaRemito() {
    setRemitoItems((prev) => [...prev, { descripcion: "", cantidadEsperada: 1, cantidadSobrante: 0, fotoConfirmacion: null }]);
  }

  function actualizarLineaRemito(i: number, patch: Partial<RemitoItem>) {
    setRemitoItems((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  function quitarLineaRemito(i: number) {
    setRemitoItems((prev) => prev.filter((_, idx) => idx !== i));
  }

  const totalSobrante = remitoItems.reduce((acc, r) => acc + (r.cantidadSobrante || 0), 0);

  return (
    <div>
      <div className="card">
        <div className="section-label">Remito (opcional)</div>
        <div className="hint" style={{ margin: "-4px 0 12px" }}>
          <Icon name="ai" size={13} /> Si retiraste el material de depósito con un remito en papel, sacale hasta {REMITO_FOTO_MAX}{" "}
          fotos (por ejemplo si tiene varias páginas, o para reintentar una que salió borrosa) — la IA combina todo en una sola
          lista de materiales y cantidades. Después ajustá la cantidad sobrante de lo que no terminó usado/instalado.
        </div>
        <input
          ref={remitoCameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          style={{ display: "none" }}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            agregarFotosRemito(files);
          }}
        />
        <input
          ref={remitoGaleriaInputRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: "none" }}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            agregarFotosRemito(files);
          }}
        />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: remitoFotos.length ? 8 : 12 }}>
          <button
            type="button"
            className="ai-btn"
            onClick={() => remitoCameraInputRef.current?.click()}
            disabled={disabled || remitoBusy || remitoFotos.length >= REMITO_FOTO_MAX}
          >
            <Icon name="camera" size={13} /> Sacar foto ({remitoFotos.length}/{REMITO_FOTO_MAX})
          </button>
          <button
            type="button"
            className="ai-btn"
            onClick={() => remitoGaleriaInputRef.current?.click()}
            disabled={disabled || remitoBusy || remitoFotos.length >= REMITO_FOTO_MAX}
          >
            <Icon name="upload" size={13} /> Subir foto
          </button>
          {remitoFotos.length > 0 && (
            <button type="button" className="ai-btn" onClick={() => void leerRemitoConIa()} disabled={disabled || remitoBusy}>
              <Icon name="ai" size={13} /> {remitoBusy ? "Leyendo..." : `Leer ${remitoFotos.length} foto${remitoFotos.length === 1 ? "" : "s"} con IA`}
            </button>
          )}
        </div>
        {remitoFotos.length > 0 && (
          <div className="chip-row" style={{ marginTop: 0, marginBottom: 12 }}>
            {remitoFotos.map((f, i) => (
              <span className="chip" key={i}>
                Foto {i + 1}
                <button type="button" onClick={() => quitarFotoRemito(i)} disabled={remitoBusy} aria-label={`Quitar foto ${i + 1}`}>
                  <Icon name="x" size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        {remitoNote && (
          <div className="ai-note" style={{ marginBottom: 12 }}>
            <span>{remitoNote}</span>
          </div>
        )}

        <HallazgosInspeccionIaSection
          hallazgos={hallazgos}
          onEstado={onEstadoHallazgo}
          onComentario={onComentarioHallazgo}
          disabled={disabled}
        />

        <div className="field" style={{ marginBottom: 12, maxWidth: 260 }}>
          <label style={{ fontSize: 11 }}>N° de Remito</label>
          <input type="text" placeholder="Opcional" value={remitoNumero} onChange={(e) => setRemitoNumero(e.target.value)} disabled={disabled} />
        </div>

        {remitoItems.length === 0 && <div className="empty-note">Todavía no hay líneas del remito cargadas.</div>}
        <div className="item-list" style={{ marginTop: remitoItems.length ? 0 : 12 }}>
          {remitoItems.map((r, i) => (
            <div className="list-item" key={i} style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                <div className="field" style={{ marginBottom: 0, flex: 1, minWidth: 180 }}>
                  <label style={{ fontSize: 11 }}>Descripción (del remito)</label>
                  <input
                    type="text"
                    placeholder="Ej: Cámara domo IP 4MP"
                    value={r.descripcion}
                    onChange={(e) => actualizarLineaRemito(i, { descripcion: e.target.value })}
                    disabled={disabled}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0, width: 110 }}>
                  <label style={{ fontSize: 11 }}>Cant. remito</label>
                  <input
                    type="number"
                    min={1}
                    value={r.cantidadEsperada}
                    onChange={(e) => actualizarLineaRemito(i, { cantidadEsperada: Math.max(1, Number(e.target.value) || 1) })}
                    disabled={disabled}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0, width: 110 }}>
                  <label style={{ fontSize: 11 }}>Cant. sobrante</label>
                  <input
                    type="number"
                    min={0}
                    value={r.cantidadSobrante}
                    onChange={(e) => actualizarLineaRemito(i, { cantidadSobrante: Math.max(0, Number(e.target.value) || 0) })}
                    disabled={disabled}
                  />
                </div>
                <button type="button" className="remove-btn" onClick={() => quitarLineaRemito(i)} disabled={disabled}>
                  <Icon name="x" size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={agregarLineaRemito} disabled={disabled} style={{ marginTop: 10 }}>
          <Icon name="plus" size={13} /> Agregar línea manual
        </button>
        {totalSobrante > 0 && (
          <div className="hint" style={{ marginTop: 10, color: "var(--warn)" }}>
            <Icon name="truck" size={12} /> Al guardar se va a generar una devolución a depósito con {totalSobrante} unidad
            {totalSobrante === 1 ? "" : "es"} sobrante{totalSobrante === 1 ? "" : "s"}.
          </div>
        )}
      </div>

      <div className="card">
        <div className="section-label">Materiales / equipos usados</div>
        <div className="hint" style={{ margin: "-4px 0 12px" }}>
          <Icon name="ai" size={13} /> Sacale hasta {MATERIAL_FOTO_IA_MAX} fotos a lo que usaste/instalaste (cámaras, UPS, tableros,
          lo que sea) y la IA identifica qué es cada uno — podés sacar fotos de varios materiales distintos de una sola vez. Cada
          uno queda dado de alta como equipo en este Sitio. Siempre revisá antes de guardar, y completá la cantidad a mano.
        </div>
        <input
          ref={fotoCameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          style={{ display: "none" }}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            agregarFotosIa(files);
          }}
        />
        <input
          ref={fotoGaleriaInputRef}
          type="file"
          accept="image/*"
          multiple
          style={{ display: "none" }}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            agregarFotosIa(files);
          }}
        />
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: fotosIa.length ? 8 : 12 }}>
          <button
            type="button"
            className="ai-btn"
            onClick={() => fotoCameraInputRef.current?.click()}
            disabled={disabled || iaBusy || fotosIa.length >= MATERIAL_FOTO_IA_MAX}
          >
            <Icon name="camera" size={13} /> Sacar foto ({fotosIa.length}/{MATERIAL_FOTO_IA_MAX})
          </button>
          <button
            type="button"
            className="ai-btn"
            onClick={() => fotoGaleriaInputRef.current?.click()}
            disabled={disabled || iaBusy || fotosIa.length >= MATERIAL_FOTO_IA_MAX}
          >
            <Icon name="upload" size={13} /> Subir foto
          </button>
          {fotosIa.length > 0 && (
            <button type="button" className="ai-btn" onClick={() => void leerFotosConIa()} disabled={disabled || iaBusy}>
              <Icon name="ai" size={13} /> {iaBusy ? "Procesando..." : `Procesar ${fotosIa.length} foto${fotosIa.length === 1 ? "" : "s"} con IA`}
            </button>
          )}
        </div>
        {fotosIa.length > 0 && (
          <div className="chip-row" style={{ marginTop: 0, marginBottom: 12 }}>
            {fotosIa.map((f, i) => (
              <span className="chip" key={i}>
                Foto {i + 1}
                <button type="button" onClick={() => quitarFotoIa(i)} disabled={iaBusy} aria-label={`Quitar foto ${i + 1}`}>
                  <Icon name="x" size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        {iaNote && (
          <div className="ai-note" style={{ marginBottom: 12 }}>
            <span>{iaNote}</span>
          </div>
        )}

        {materiales.length === 0 && <div className="empty-note">Todavía no hay materiales cargados.</div>}
        <div className="item-list" style={{ marginTop: materiales.length ? 0 : 12 }}>
          {materiales.map((m, i) => (
            <div className="list-item" key={i} style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
              {m.revisar && (
                <div className="hint" style={{ color: "var(--warn)", margin: 0 }}>
                  <Icon name="warning" size={12} /> Sin etiqueta legible en la foto — revisá y corregí lo que no coincida.
                </div>
              )}
              {m.posibleObsolescencia && (
                <div className="hint" style={{ color: "var(--warn)", margin: 0 }}>
                  <Icon name="warning" size={12} /> {m.posibleObsolescencia}
                </div>
              )}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                <div className="field" style={{ marginBottom: 0, width: 170 }}>
                  <label style={{ fontSize: 11 }}>Categoría</label>
                  <select
                    value={m.categoriaEquipo}
                    onChange={(e) => actualizarMaterial(i, { categoriaEquipo: e.target.value as EquipoCategoria })}
                    disabled={disabled}
                  >
                    {CATEGORIA_EQUIPO_OPCIONES.map((cat) => (
                      <option key={cat} value={cat}>
                        {CATEGORIA_EQUIPO_LABEL[cat]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0, flex: 1, minWidth: 160 }}>
                  <label style={{ fontSize: 11 }}>Descripción</label>
                  <input
                    type="text"
                    placeholder="Ej: Cámara domo IP instalada en acceso"
                    value={m.descripcion}
                    onChange={(e) => actualizarMaterial(i, { descripcion: e.target.value, revisar: false })}
                    disabled={disabled}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0, width: 80 }}>
                  <label style={{ fontSize: 11 }}>Cantidad</label>
                  <input
                    type="number"
                    min={1}
                    max={m.loteSaldo ?? undefined}
                    value={m.cantidad}
                    onChange={(e) => actualizarMaterial(i, { cantidad: Math.min(m.loteSaldo ?? Infinity, Math.max(1, Number(e.target.value) || 1)) })}
                    disabled={disabled}
                  />
                  {m.loteSaldo !== null && (
                    <span className="hint" style={{ fontSize: 10, margin: "2px 0 0" }}>
                      {m.cantidad < m.loteSaldo ? `Quedan ${m.loteSaldo - m.cantidad} en ${m.loteNumero}` : `Lote ${m.loteNumero}`}
                    </span>
                  )}
                </div>
                <button type="button" className="remove-btn" onClick={() => quitarMaterial(i)} disabled={disabled}>
                  <Icon name="x" size={12} />
                </button>
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                <div className="field" style={{ marginBottom: 0, width: 150 }}>
                  <label style={{ fontSize: 11 }}>Marca/Modelo</label>
                  <input
                    type="text"
                    placeholder="Opcional"
                    value={m.marcaModelo}
                    onChange={(e) => actualizarMaterial(i, { marcaModelo: e.target.value })}
                    disabled={disabled}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0, width: 150 }}>
                  <label style={{ fontSize: 11 }}>N° de Serie</label>
                  <input
                    type="text"
                    placeholder="Opcional"
                    value={m.numeroSerie}
                    onChange={(e) => actualizarMaterial(i, { numeroSerie: e.target.value })}
                    disabled={disabled}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0, width: 110 }}>
                  <label style={{ fontSize: 11 }}>Etiqueta YPF</label>
                  <input
                    type="text"
                    placeholder="N° inventario"
                    value={m.etiquetaYpf}
                    onChange={(e) => actualizarMaterial(i, { etiquetaYpf: e.target.value })}
                    disabled={disabled}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0, flex: 1, minWidth: 160 }}>
                  <label style={{ fontSize: 11 }}>Comentario</label>
                  <input
                    type="text"
                    placeholder="Opcional"
                    value={m.comentario}
                    onChange={(e) => actualizarMaterial(i, { comentario: e.target.value })}
                    disabled={disabled}
                  />
                </div>
              </div>

              <BateriaCampos
                categoria={m.categoriaEquipo}
                marcaModelo={m.marcaModelo}
                datos={m.bateria}
                onChange={(patch) => actualizarMaterial(i, { bateria: { ...m.bateria, ...patch } })}
                fuentes={fuentesBateria}
                disabled={disabled}
              />

              {m.categoriaEquipo === "camara_cctv" && (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                  <div className="field" style={{ marginBottom: 0, width: 150 }}>
                    <label style={{ fontSize: 11 }}>
                      Montaje <span className="opt">(opcional)</span>
                    </label>
                    <select
                      value={m.tipoMontaje ?? ""}
                      onChange={(e) => actualizarMaterial(i, { tipoMontaje: (e.target.value || null) as MaterialInformeItem["tipoMontaje"] })}
                      disabled={disabled}
                    >
                      <option value="">—</option>
                      {TIPO_MONTAJE_OPCIONES.map((t) => (
                        <option key={t} value={t}>
                          {TIPO_MONTAJE_LABEL[t]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field" style={{ marginBottom: 0, width: 110 }}>
                    <label style={{ fontSize: 11 }}>
                      Altura (m) <span className="opt">(opcional)</span>
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.1"
                      placeholder="Ej: 12"
                      value={m.alturaMontajeM ?? ""}
                      onChange={(e) => actualizarMaterial(i, { alturaMontajeM: e.target.value === "" ? null : Number(e.target.value) })}
                      disabled={disabled}
                    />
                  </div>
                  {(() => {
                    const recurso = calcularRecursoAltura(m.tipoMontaje, m.alturaMontajeM, recursoAlturaConfig);
                    return recurso ? (
                      <span className="chip">
                        <Icon name="wrench" size={11} /> Recurso: {recurso}
                      </span>
                    ) : null;
                  })()}
                </div>
              )}

              {ubicacionId && (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                  {CATEGORIAS_POSIBLES_EN_RACK.includes(m.categoriaEquipo) && racksDelSitio.length > 0 && (
                    <div className="field" style={{ marginBottom: 0, width: 220 }}>
                      <label style={{ fontSize: 11 }}>¿Va dentro de un rack ya registrado?</label>
                      <select
                        value={m.rackId ?? ""}
                        onChange={(e) => actualizarMaterial(i, { rackId: e.target.value || null })}
                        disabled={disabled}
                      >
                        <option value="">No — queda como equipo suelto</option>
                        {racksDelSitio.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.denominacion}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <ReemplazaPicker
                    ubicacionId={ubicacionId}
                    valor={m.reemplazaEquipoId && m.reemplazaTipo ? { tipo: m.reemplazaTipo, texto: m.reemplazaTexto ?? "" } : null}
                    onElegir={(r) => actualizarMaterial(i, { reemplazaEquipoId: r.id, reemplazaTipo: r.tipo, reemplazaTexto: r.texto })}
                    onQuitar={() => actualizarMaterial(i, { reemplazaEquipoId: null, reemplazaTipo: null, reemplazaTexto: null })}
                    disabled={disabled}
                  />
                </div>
              )}
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={agregarMaterial} disabled={disabled}>
            <Icon name="plus" size={13} /> Agregar material manual
          </button>
          {ubicacionId && (
            <LotesPicker
              lineasYaAgregadas={new Set(materiales.map((m) => m.loteLineaId).filter((id): id is string => id !== null))}
              onElegir={agregarLote}
              disabled={disabled}
            />
          )}
        </div>
      </div>
    </div>
  );
}
