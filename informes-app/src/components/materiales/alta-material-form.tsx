"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { crearLoteAction, proximoNumeroLoteAction, type LineaLoteAlta } from "@/app/panel/materiales/lotes-actions";
import { UbicacionFields, type GpsCapturado } from "@/components/ubicaciones/ubicacion-fields";
import type { Ubicacion } from "@/components/ubicaciones/types";
import { CATEGORIA_EQUIPO_OPCIONES, CATEGORIA_EQUIPO_LABEL, EQUIPO_FOTO_IA_MAX } from "@/components/equipos/types";
import { TIPO_MONTAJE_OPCIONES, TIPO_MONTAJE_LABEL, calcularRecursoAltura, type ConfigRecursoAltura } from "@/lib/equipos/recurso-altura";
import type { EquipoCategoria } from "@/lib/database.types";
import { Icon } from "@/components/icon";
import { reportarErrorCliente } from "@/lib/client-error-report";
import { BateriaCampos, fuenteUnicaDeClase, useFuentesBateria } from "@/components/baterias/bateria-campos";
import { DATOS_BATERIA_VACIOS, type DatosBateria } from "@/lib/baterias/types";
import { REMITO_FOTO_MAX } from "@/components/informe-tecnico/materiales-types";
import type { LineaRemito } from "@/lib/materiales/remito";
import { resizeImageToJpeg } from "@/lib/image-resize";

/**
 * `revisar`/`posibleObsolescencia` son transitorios de UI (igual criterio
 * que MaterialInformeItem en Informe Técnico) — nunca se mandan al server
 * action, se sacan antes en `guardar()`.
 */
type MaterialAltaItem = LineaLoteAlta & {
  revisar: boolean;
  posibleObsolescencia: string | null;
};

const MATERIAL_BASE: MaterialAltaItem = {
  categoriaEquipo: "otro",
  descripcion: "",
  marcaModelo: "",
  numeroSerie: "",
  etiquetaYpf: "",
  cantidad: 1,
  consumoPromedioW: null,
  consumoMaxW: null,
  tipoMontaje: null,
  alturaMontajeM: null,
  bateria: DATOS_BATERIA_VACIOS,
  revisar: false,
  posibleObsolescencia: null,
};

export function AltaMaterialForm({
  ubicaciones,
  provincias,
  recursoAlturaConfig,
}: {
  ubicaciones: Ubicacion[];
  provincias: string[];
  recursoAlturaConfig: ConfigRecursoAltura[];
}) {
  const router = useRouter();
  const [provinciaFiltro, setProvinciaFiltro] = useState("");
  const [ubicacionId, setUbicacionId] = useState("");
  const [localidadNueva, setLocalidadNueva] = useState("");
  const [sitioNueva, setSitioNueva] = useState("");
  const [plantaNueva, setPlantaNueva] = useState("");
  const [oficinaNueva, setOficinaNueva] = useState("");
  const [gps, setGps] = useState<GpsCapturado | null>(null);
  const [fecha, setFecha] = useState(() => new Date().toISOString().slice(0, 10));
  const [nombreLote, setNombreLote] = useState("");
  /** El número lo asigna la app (correlativo): acá solo se muestra cuál sería. El real queda al guardar. */
  const [proximoNumero, setProximoNumero] = useState<string | null>(null);
  const [recargaNumero, setRecargaNumero] = useState(0);
  useEffect(() => {
    let cancelado = false;
    proximoNumeroLoteAction().then((n) => {
      if (!cancelado) setProximoNumero(n);
    });
    return () => {
      cancelado = true;
    };
  }, [recargaNumero]);
  const [remitoNumero, setRemitoNumero] = useState("");
  /** Fotos del remito ya leídas: se guardan con el lote como comprobante (máx. 3). */
  const [remitoGuardadas, setRemitoGuardadas] = useState<File[]>([]);
  const [materiales, setMateriales] = useState<MaterialAltaItem[]>([{ ...MATERIAL_BASE }]);
  const fuentesBateria = useFuentesBateria(ubicacionId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exito, setExito] = useState<string | null>(null);

  const [fotosIa, setFotosIa] = useState<File[]>([]);
  const [iaBusy, setIaBusy] = useState(false);
  const [iaNote, setIaNote] = useState<string | null>(null);
  const fotoCameraInputRef = useRef<HTMLInputElement>(null);
  const fotoGaleriaInputRef = useRef<HTMLInputElement>(null);

  // Remito del depósito (impreso o a mano): se lee entero con las cantidades y cada línea queda como un material a dar de alta.
  const [remitoFotos, setRemitoFotos] = useState<File[]>([]);
  const [remitoBusy, setRemitoBusy] = useState(false);
  const [remitoNote, setRemitoNote] = useState<string | null>(null);
  const remitoCameraRef = useRef<HTMLInputElement>(null);
  const remitoGaleriaRef = useRef<HTMLInputElement>(null);

  function agregarFotosRemito(files: File[]) {
    if (files.length === 0) return;
    setRemitoNote(null);
    setRemitoFotos((prev) => [...prev, ...files.slice(0, Math.max(0, REMITO_FOTO_MAX - prev.length))]);
  }

  async function leerRemito() {
    if (remitoFotos.length === 0) return;
    setRemitoBusy(true);
    setRemitoNote(null);
    try {
      const fd = new FormData();
      let primerError: string | null = null;
      let enviadas = 0;
      for (const f of remitoFotos) {
        try {
          fd.append("fotos", await resizeImageToJpeg(f), "remito.jpg");
          enviadas++;
        } catch (err) {
          if (!primerError) primerError = err instanceof Error ? err.message : `No se pudo leer "${f.name}".`;
        }
      }
      if (enviadas === 0) {
        setRemitoNote(primerError || "No se pudo leer ninguna de las fotos.");
        return;
      }
      const res = await fetch("/api/informe-tecnico/leer-remito", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setRemitoNote(data.error || "No se pudo leer el remito.");
        return;
      }
      const lineas: LineaRemito[] = data.items ?? [];
      if (data.remitoNumero) {
        setRemitoNumero(data.remitoNumero);
        setNombreLote((prev) => prev || `Remito ${data.remitoNumero}`);
      }
      if (lineas.length === 0) {
        setRemitoNote(data.error || "No se detectó ninguna línea en el remito — probá con otra foto o cargalo a mano.");
        return;
      }
      setMateriales((prev) => [
        ...prev.filter((m) => m.descripcion.trim() !== ""),
        ...lineas.map((l) => ({
          ...MATERIAL_BASE,
          categoriaEquipo: l.categoriaEquipo,
          descripcion: l.descripcion,
          cantidad: l.cantidad,
          revisar: !l.cantidadLeida,
        })),
      ]);
      const sinCantidad = lineas.filter((l) => !l.cantidadLeida).length;
      setRemitoNote(
        `Se leyeron ${lineas.length} línea${lineas.length === 1 ? "" : "s"}${data.remitoNumero ? ` del remito ${data.remitoNumero}` : " del remito"} con sus cantidades — revisalas antes de guardar.` +
          (sinCantidad > 0 ? ` ⚠ ${sinCantidad} sin cantidad legible: quedó en 1, corregila.` : ""),
      );
      // Ya leídas: pasan a ser el comprobante del lote y no se vuelven a leer (si no, se duplicarían las líneas).
      setRemitoGuardadas((prev) => [...prev, ...remitoFotos].slice(0, 3));
      setRemitoFotos([]);
    } catch (err) {
      setRemitoNote("No se pudo leer el remito.");
      reportarErrorCliente(err instanceof Error ? err.message : "Error leyendo remito en el alta de material", "leer-remito-alta-material");
    } finally {
      setRemitoBusy(false);
    }
  }

  function agregarFotosIa(files: File[]) {
    if (files.length === 0) return;
    setIaNote(null);
    setFotosIa((prev) => {
      const disponibles = EQUIPO_FOTO_IA_MAX - prev.length;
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
    try {
      const fd = new FormData();
      // Achicadas antes de subir: las fotos de la cámara pesan varios MB y el servidor rechaza pedidos de más de ~4,5 MB.
      for (const f of fotosIa) fd.append("fotos", await resizeImageToJpeg(f), "material.jpg");
      const res = await fetch("/api/equipos/leer-foto", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setIaNote(data.error || "No se pudo leer las fotos.");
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
        bateria: DatosBateria;
      }[] = data.equipos ?? [];
      if (detectados.length === 0) {
        setIaNote("No se detectó ningún material/equipo en las fotos — probá con otras o cargalo a mano.");
        return;
      }
      setMateriales((prev) => [
        ...prev.filter((m) => m.descripcion.trim() !== ""),
        ...detectados.map((d) => ({
          ...MATERIAL_BASE,
          categoriaEquipo: d.categoriaEquipo,
          descripcion: d.texto,
          marcaModelo: d.marcaModelo,
          numeroSerie: d.numeroSerie,
          etiquetaYpf: d.etiquetaYpf,
          consumoPromedioW: d.consumoPromedioW,
          consumoMaxW: d.consumoMaxW,
          revisar: d.identificado !== true,
          posibleObsolescencia: d.posibleObsolescencia,
          bateria: vincularBancoDetectado(d.bateria),
        })),
      ]);
      const sinEtiqueta = detectados.filter((d) => d.identificado !== true).length;
      setIaNote(
        `Se identificaron ${detectados.length} material${detectados.length === 1 ? "" : "es"}` +
          (sinEtiqueta > 0 ? ` — ${sinEtiqueta} sin etiqueta legible, marcados para revisar.` : " — revisá antes de guardar.") +
          " Completá la cantidad de cada uno a mano.",
      );
      setFotosIa([]);
    } catch (err) {
      setIaNote("No se pudo leer las fotos.");
      reportarErrorCliente(err instanceof Error ? err.message : "Error leyendo fotos de alta de material con IA", "leer-foto-alta-material");
    } finally {
      setIaBusy(false);
    }
  }

  /** Un banco recién detectado se vincula solo si en el sitio hay UN solo rectificador/UPS del tipo al que parece servir. */
  function vincularBancoDetectado(b: DatosBateria): DatosBateria {
    if (b.alimentadoPorId) return b;
    const candidata = fuenteUnicaDeClase(fuentesBateria, b.bateriaDestino);
    return candidata ? { ...b, alimentadoPorTipo: candidata.tipo, alimentadoPorId: candidata.id } : b;
  }

  function actualizar(i: number, patch: Partial<MaterialAltaItem>) {
    setMateriales((prev) => prev.map((m, idx) => (idx === i ? { ...m, ...patch } : m)));
  }
  function agregar() {
    setMateriales((prev) => [...prev, { ...MATERIAL_BASE }]);
  }
  function quitar(i: number) {
    setMateriales((prev) => prev.filter((_, idx) => idx !== i));
  }

  async function guardar() {
    setError(null);
    setExito(null);
    if (!nombreLote.trim()) {
      setError("Poné un nombre al lote (por ejemplo “Cámaras Refinería Norte”).");
      return;
    }
    if (!fecha) {
      setError("Falta la fecha.");
      return;
    }
    if (materiales.every((m) => !m.descripcion.trim())) {
      setError("Cargá al menos un material.");
      return;
    }

    setBusy(true);
    try {
      const fd = new FormData();
      fd.append(
        "payload",
        JSON.stringify({
          nombre: nombreLote,
          fecha,
          remitoNumero: remitoNumero.trim() || null,
          // El sitio es opcional: si falta, el lote lo toma del primer informe que lo use (o al devolverlo).
          ubicacionId: !ubicacionId || ubicacionId === "__new" ? null : ubicacionId,
          ubicacionNueva:
            ubicacionId === "__new"
              ? { provincia: provinciaFiltro, localidad: localidadNueva, sitio: sitioNueva, planta: plantaNueva, oficina: oficinaNueva }
              : null,
          gps: ubicacionId ? gps : null,
          lineas: materiales
            .filter((m) => m.descripcion.trim())
            .map((m) => ({
              categoriaEquipo: m.categoriaEquipo,
              descripcion: m.descripcion,
              marcaModelo: m.marcaModelo,
              numeroSerie: m.numeroSerie,
              etiquetaYpf: m.etiquetaYpf,
              cantidad: m.cantidad,
              consumoPromedioW: m.consumoPromedioW,
              consumoMaxW: m.consumoMaxW,
              tipoMontaje: m.tipoMontaje,
              alturaMontajeM: m.alturaMontajeM,
              bateria: m.bateria,
            })),
        }),
      );
      // Las fotos del remito van achicadas: son un comprobante, no hace falta la resolución de la cámara.
      for (const f of remitoGuardadas) {
        try {
          fd.append("remitoFoto", await resizeImageToJpeg(f, 1400, 0.75), "remito.jpg");
        } catch {
          // una foto que no se pudo achicar no impide dar de alta el lote
        }
      }
      const res = await crearLoteAction(fd);
      if (!res.success) {
        setError(res.error || "No se pudo dar de alta el lote.");
        return;
      }
      setRecargaNumero((n) => n + 1);
      setExito(`Lote ${res.numeroGeneracion} creado. En el Informe Técnico lo agregás de una con “Agregar un lote de materiales”.`);
      setMateriales([{ ...MATERIAL_BASE }]);
      setNombreLote("");
      setRemitoNumero("");
      setRemitoGuardadas([]);
      setRemitoNote(null);
      setIaNote(null);
      setUbicacionId("");
      setSitioNueva("");
      setPlantaNueva("");
      setOficinaNueva("");
      setLocalidadNueva("");
      router.refresh();
    } catch (err) {
      setError("No se pudo dar de alta el lote — probá de nuevo.");
      reportarErrorCliente(err instanceof Error ? err.message : "Error creando lote de materiales", "crear-lote-materiales");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <div className="section-label">Dar de alta un lote de materiales</div>
      <p className="empty-note" style={{ marginBottom: 12 }}>
        Lo que sacás de depósito con un remito queda como UN lote con número y nombre. Cargalo con la foto del remito (cada línea
        con su cantidad) o con fotos del material. Después, en el Informe Técnico, agregás el lote entero de una; lo que no uses
        queda en el lote para otro informe o para devolver a depósito.
      </p>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
        <div className="field" style={{ marginBottom: 0, width: 190 }}>
          <label>N° de lote (automático)</label>
          <input type="text" value={proximoNumero ?? "…"} readOnly tabIndex={-1} style={{ fontWeight: 600 }} aria-describedby="ayuda-numero-lote" />
        </div>
        <div className="field" style={{ marginBottom: 0, flex: "1 1 260px" }}>
          <label>Nombre del lote *</label>
          <input
            type="text"
            value={nombreLote}
            onChange={(e) => setNombreLote(e.target.value)}
            placeholder="Ej: Cámaras Refinería Norte"
            maxLength={120}
            disabled={busy}
          />
        </div>
        <div className="field" style={{ marginBottom: 0, width: 200 }}>
          <label>N° de remito del depósito</label>
          <input type="text" value={remitoNumero} onChange={(e) => setRemitoNumero(e.target.value)} maxLength={60} disabled={busy} placeholder="Opcional" />
        </div>
      </div>
      <p id="ayuda-numero-lote" className="hint" style={{ margin: "-4px 0 12px" }}>
        El N° de lote lo asigna la app, correlativo y sin repetirse: se confirma al guardar. El N° de remito es el que trae el papel del
        depósito (la IA lo lee de la foto); si no tiene, dejalo vacío.
      </p>

      <p className="hint" style={{ margin: "0 0 8px" }}>
        El sitio es opcional ahora: si todavía no sabés dónde se instala, dejalo sin elegir y el lote toma el del primer informe que lo use.
      </p>

      <UbicacionFields
        ubicaciones={ubicaciones}
        provincias={provincias}
        provinciaFiltro={provinciaFiltro}
        onProvinciaFiltroChange={setProvinciaFiltro}
        ubicacionId={ubicacionId}
        onUbicacionIdChange={setUbicacionId}
        localidadNueva={localidadNueva}
        onLocalidadNuevaChange={setLocalidadNueva}
        sitioNueva={sitioNueva}
        onSitioNuevaChange={setSitioNueva}
        plantaNueva={plantaNueva}
        onPlantaNuevaChange={setPlantaNueva}
        oficinaNueva={oficinaNueva}
        onOficinaNuevaChange={setOficinaNueva}
        onGpsCapturado={setGps}
        disabled={busy}
      />

      <div className="field" style={{ maxWidth: 200, marginTop: 12 }}>
        <label>Fecha</label>
        <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} disabled={busy} />
      </div>

      <div className="hint" style={{ margin: "12px 0 8px" }}>
        <Icon name="ai" size={13} /> <b>Con el remito del depósito:</b> sacale foto al remito (impreso o a mano, hasta {REMITO_FOTO_MAX} fotos) y la
        IA carga cada línea con su cantidad. Después revisás y le agregás serie/etiqueta a lo que la tenga.
      </div>
      <input
        ref={remitoCameraRef}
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
        ref={remitoGaleriaRef}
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
        <button type="button" className="ai-btn" onClick={() => remitoCameraRef.current?.click()} disabled={busy || remitoBusy || remitoFotos.length >= REMITO_FOTO_MAX}>
          <Icon name="camera" size={13} /> Foto del remito ({remitoFotos.length}/{REMITO_FOTO_MAX})
        </button>
        <button type="button" className="ai-btn" onClick={() => remitoGaleriaRef.current?.click()} disabled={busy || remitoBusy || remitoFotos.length >= REMITO_FOTO_MAX}>
          <Icon name="upload" size={13} /> Subir remito
        </button>
        {remitoFotos.length > 0 && (
          <button type="button" className="ai-btn" onClick={() => void leerRemito()} disabled={busy || remitoBusy}>
            <Icon name="ai" size={13} /> {remitoBusy ? "Leyendo remito..." : `Leer remito (${remitoFotos.length} foto${remitoFotos.length === 1 ? "" : "s"})`}
          </button>
        )}
      </div>
      {remitoFotos.length > 0 && (
        <div className="chip-row" style={{ marginTop: 0, marginBottom: 12 }}>
          {remitoFotos.map((f, i) => (
            <span className="chip" key={i}>
              Remito {i + 1}
              <button type="button" onClick={() => setRemitoFotos((prev) => prev.filter((_, idx) => idx !== i))} disabled={remitoBusy} aria-label={`Quitar foto ${i + 1} del remito`}>
                <Icon name="x" size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      {remitoGuardadas.length > 0 && (
        <div className="chip-row" style={{ marginTop: 0, marginBottom: 12 }}>
          {remitoGuardadas.map((f, i) => (
            <span className="chip" key={`${f.name}-${i}`}>
              Remito leído {i + 1} · se guarda con el lote
              <button type="button" onClick={() => setRemitoGuardadas((prev) => prev.filter((_, idx) => idx !== i))} disabled={busy} aria-label={`No guardar la foto ${i + 1} del remito`}>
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

      <div className="hint" style={{ margin: "12px 0" }}>
        <Icon name="ai" size={13} /> O sacale hasta {EQUIPO_FOTO_IA_MAX} fotos al material (podés sacar fotos de varios materiales
        distintos de una sola vez) y la IA completa categoría, marca/modelo y N° de serie — revisá y completá la cantidad antes
        de guardar. También podés cargarlo a mano más abajo.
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
          disabled={busy || iaBusy || fotosIa.length >= EQUIPO_FOTO_IA_MAX}
        >
          <Icon name="camera" size={13} /> Sacar foto ({fotosIa.length}/{EQUIPO_FOTO_IA_MAX})
        </button>
        <button
          type="button"
          className="ai-btn"
          onClick={() => fotoGaleriaInputRef.current?.click()}
          disabled={busy || iaBusy || fotosIa.length >= EQUIPO_FOTO_IA_MAX}
        >
          <Icon name="upload" size={13} /> Subir foto
        </button>
        {fotosIa.length > 0 && (
          <button type="button" className="ai-btn" onClick={() => void leerFotosConIa()} disabled={busy || iaBusy}>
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

      <div className="item-list" style={{ marginTop: 12 }}>
        {materiales.map((m, i) => (
          <div className="list-item" key={i} style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
            {m.revisar && (
              <div className="hint" style={{ color: "var(--warn)", margin: 0 }}>
                <Icon name="warning" size={12} /> Revisá esta línea: la foto no tenía etiqueta legible o el remito no traía una cantidad clara.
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
                <select value={m.categoriaEquipo} onChange={(e) => actualizar(i, { categoriaEquipo: e.target.value as EquipoCategoria })} disabled={busy}>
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
                  placeholder="Ej: Cámara domo IP 4MP"
                  value={m.descripcion}
                  onChange={(e) => actualizar(i, { descripcion: e.target.value, revisar: false })}
                  disabled={busy}
                />
              </div>
              <div className="field" style={{ marginBottom: 0, width: 80 }}>
                <label style={{ fontSize: 11 }}>Cantidad</label>
                <input type="number" min={1} value={m.cantidad} onChange={(e) => actualizar(i, { cantidad: Math.max(1, Number(e.target.value) || 1) })} disabled={busy} />
              </div>
              {materiales.length > 1 && (
                <button type="button" className="remove-btn" onClick={() => quitar(i)} disabled={busy}>
                  <Icon name="x" size={12} />
                </button>
              )}
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
              <div className="field" style={{ marginBottom: 0, width: 150 }}>
                <label style={{ fontSize: 11 }}>Marca/Modelo</label>
                <input type="text" placeholder="Opcional" value={m.marcaModelo} onChange={(e) => actualizar(i, { marcaModelo: e.target.value })} disabled={busy} />
              </div>
              <div className="field" style={{ marginBottom: 0, width: 150 }}>
                <label style={{ fontSize: 11 }}>N° de Serie</label>
                <input type="text" placeholder="Opcional" value={m.numeroSerie} onChange={(e) => actualizar(i, { numeroSerie: e.target.value })} disabled={busy} />
              </div>
              <div className="field" style={{ marginBottom: 0, width: 110 }}>
                <label style={{ fontSize: 11 }}>Etiqueta YPF</label>
                <input type="text" placeholder="N° inventario" value={m.etiquetaYpf} onChange={(e) => actualizar(i, { etiquetaYpf: e.target.value })} disabled={busy} />
              </div>
            </div>

            <BateriaCampos
              categoria={m.categoriaEquipo}
              marcaModelo={m.marcaModelo}
              datos={m.bateria}
              onChange={(patch) => actualizar(i, { bateria: { ...m.bateria, ...patch } })}
              fuentes={fuentesBateria}
              disabled={busy}
            />

            {m.categoriaEquipo === "camara_cctv" && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                <div className="field" style={{ marginBottom: 0, width: 150 }}>
                  <label style={{ fontSize: 11 }}>
                    Montaje <span className="opt">(opcional)</span>
                  </label>
                  <select value={m.tipoMontaje ?? ""} onChange={(e) => actualizar(i, { tipoMontaje: (e.target.value || null) as MaterialAltaItem["tipoMontaje"] })} disabled={busy}>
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
                    onChange={(e) => actualizar(i, { alturaMontajeM: e.target.value === "" ? null : Number(e.target.value) })}
                    disabled={busy}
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
          </div>
        ))}
      </div>

      <button type="button" className="btn btn-secondary btn-sm" onClick={agregar} disabled={busy} style={{ marginTop: 10 }}>
        <Icon name="plus" size={13} /> Agregar otro material
      </button>

      {error && (
        <div className="error-text" style={{ marginTop: 12 }}>
          {error}
        </div>
      )}
      {exito && (
        <div className="hint" style={{ marginTop: 12, color: "var(--ok)" }}>
          <Icon name="check" size={13} /> {exito}
        </div>
      )}
      <button type="button" className="btn btn-primary" onClick={guardar} disabled={busy} style={{ marginTop: 12 }}>
        {busy ? "Guardando..." : "Dar de alta el lote"}
      </button>
    </div>
  );
}
