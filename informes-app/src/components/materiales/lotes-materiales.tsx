"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  devolverDeLoteAction,
  editarLoteAction,
  eliminarLoteAction,
  listarLotesAction,
  obtenerFotosRemitoLoteAction,
  type LineaLoteEdicion,
  type LoteDTO,
} from "@/app/panel/materiales/lotes-actions";
import { CATEGORIA_EQUIPO_LABEL, CATEGORIA_EQUIPO_OPCIONES } from "@/components/equipos/types";
import { labelUbicacion, type Ubicacion } from "@/components/ubicaciones/types";
import { Icon } from "@/components/icon";
import { Spinner } from "@/components/spinner";

function fmtFecha(fecha: string | null): string {
  if (!fecha) return "—";
  const [y, m, d] = fecha.slice(0, 10).split("-");
  return d && m && y ? `${d}/${m}/${y}` : fecha;
}

const celdaNumero = { width: 64, textAlign: "right" as const, fontVariantNumeric: "tabular-nums" as const };

/**
 * Lotes de materiales (lo que se sacó del depósito con un remito): cada uno con su saldo por línea.
 * Cualquier técnico puede devolver parte o todo el saldo a depósito; editar y eliminar es de Administrador y
 * Superusuario (y del creador mientras nadie haya usado ni devuelto nada) — el servidor lo vuelve a verificar.
 */
export function LotesMateriales({ ubicaciones }: { ubicaciones: Ubicacion[] }) {
  const router = useRouter();
  const [soloAbiertos, setSoloAbiertos] = useState(true);
  const [lotes, setLotes] = useState<LoteDTO[] | null>(null);
  const [abiertoId, setAbiertoId] = useState<string | null>(null);
  const [devolviendoId, setDevolviendoId] = useState<string | null>(null);
  const [editando, setEditando] = useState<LoteDTO | null>(null);
  const [confirmandoBorrarId, setConfirmandoBorrarId] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [visor, setVisor] = useState<{ titulo: string; urls: string[] } | null>(null);

  // `recarga` fuerza volver a pedir la lista después de devolver / editar / eliminar.
  const [recarga, setRecarga] = useState(0);
  const recargar = () => setRecarga((n) => n + 1);

  useEffect(() => {
    let cancelado = false;
    listarLotesAction({ soloAbiertos }).then((data) => {
      if (!cancelado) setLotes(data);
    });
    return () => {
      cancelado = true;
    };
  }, [soloAbiertos, recarga]);

  function cambiarFiltro(abiertos: boolean) {
    if (abiertos === soloAbiertos) return;
    setLotes(null);
    setSoloAbiertos(abiertos);
  }

  async function borrar(l: LoteDTO) {
    setBusyId(l.id);
    setMensaje(null);
    const res = await eliminarLoteAction(l.id);
    setBusyId(null);
    setConfirmandoBorrarId(null);
    if (!res.success) {
      setMensaje({ tipo: "error", texto: res.error || "No se pudo eliminar el lote." });
      return;
    }
    setMensaje({ tipo: "ok", texto: `Lote ${l.numeroGeneracion} eliminado.` });
    recargar();
    router.refresh();
  }

  async function verRemito(l: LoteDTO) {
    setBusyId(l.id);
    const urls = await obtenerFotosRemitoLoteAction(l.id);
    setBusyId(null);
    if (urls.length === 0) {
      setMensaje({ tipo: "error", texto: "No se pudieron abrir las fotos del remito." });
      return;
    }
    setVisor({ titulo: `${l.numeroGeneracion} · ${l.nombre}`, urls });
  }

  return (
    <div>
      <div style={{ display: "flex", gap: 8, marginBottom: 12, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className={`btn btn-sm ${soloAbiertos ? "btn-primary" : "btn-secondary"}`} onClick={() => cambiarFiltro(true)}>
          Con saldo
        </button>
        <button type="button" className={`btn btn-sm ${!soloAbiertos ? "btn-primary" : "btn-secondary"}`} onClick={() => cambiarFiltro(false)}>
          Todos
        </button>
        <span className="hint" style={{ margin: 0 }}>
          Lo que se sacó del depósito: cuánto se usó en informes, cuánto se devolvió y cuánto queda.
        </span>
      </div>

      {mensaje && (
        <div className={mensaje.tipo === "ok" ? "ai-note" : "error-text"} style={{ marginBottom: 12 }}>
          <span>{mensaje.texto}</span>
        </div>
      )}

      {lotes === null ? (
        <Spinner />
      ) : lotes.length === 0 ? (
        <div className="empty-note">{soloAbiertos ? "No hay lotes con saldo pendiente." : "Todavía no se dio de alta ningún lote."}</div>
      ) : (
        <div className="list-grid">
          {lotes.map((l) => {
            const abierto = abiertoId === l.id;
            return (
              <div className="hist-item" key={l.id} style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setAbiertoId(abierto ? null : l.id)}
                  style={{ all: "unset", cursor: "pointer", display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}
                  aria-expanded={abierto}
                >
                  <div className="hist-main">
                    <div className="hist-title">
                      {l.numeroGeneracion} · {l.nombre}
                    </div>
                    <div className="hist-meta">
                      {l.ubicacionLabel ? `Último uso: ${l.ubicacionLabel}` : "Todavía sin usar"} · {fmtFecha(l.fecha)} · {l.creadoPorNombre}
                      {l.remitoNumero ? ` · remito ${l.remitoNumero}` : ""}
                    </div>
                  </div>
                  <span className="chip" style={{ whiteSpace: "nowrap" }}>
                    {l.estado === "cerrado" ? "Cerrado" : `Saldo ${l.saldoTotal}`}
                  </span>
                </button>

                {abierto && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ display: "flex", gap: 8, fontSize: 11, color: "var(--muted, inherit)" }}>
                      <span style={{ flex: 1 }}>Material</span>
                      <span style={celdaNumero}>Sacada</span>
                      <span style={celdaNumero}>Usada</span>
                      <span style={celdaNumero}>Devuelta</span>
                      <span style={celdaNumero}>Saldo</span>
                    </div>
                    {l.lineas.map((x) => (
                      <div key={x.id} style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                        <span style={{ flex: 1, minWidth: 0 }}>
                          {x.descripcion}
                          <span className="hint" style={{ display: "block", margin: 0 }}>
                            {CATEGORIA_EQUIPO_LABEL[x.categoriaEquipo]}
                            {x.marcaModelo ? ` · ${x.marcaModelo}` : ""}
                            {x.numeroSerie ? ` · N° serie ${x.numeroSerie}` : ""}
                            {x.etiquetaYpf ? ` · YPF ${x.etiquetaYpf}` : ""}
                          </span>
                        </span>
                        <span style={celdaNumero}>{x.cantidadSacada}</span>
                        <span style={celdaNumero}>{x.cantidadUsada}</span>
                        <span style={celdaNumero}>{x.cantidadDevuelta}</span>
                        <span style={{ ...celdaNumero, fontWeight: 600 }}>{x.saldo}</span>
                      </div>
                    ))}

                    {devolviendoId === l.id ? (
                      <PanelDevolver
                        lote={l}
                        ubicaciones={ubicaciones}
                        onCancelar={() => setDevolviendoId(null)}
                        onHecho={async (texto) => {
                          setDevolviendoId(null);
                          setMensaje({ tipo: "ok", texto });
                          recargar();
                          router.refresh();
                        }}
                      />
                    ) : (
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
                        {l.saldoTotal > 0 && (
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDevolviendoId(l.id)}>
                            Devolver a depósito
                          </button>
                        )}
                        {l.cantidadFotosRemito > 0 && (
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void verRemito(l)} disabled={busyId === l.id}>
                            <Icon name="camera" size={13} /> {busyId === l.id ? "Abriendo..." : `Ver remito (${l.cantidadFotosRemito} foto${l.cantidadFotosRemito === 1 ? "" : "s"})`}
                          </button>
                        )}
                        {l.puedeEditar && (
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditando(l)}>
                            <Icon name="edit" size={13} /> Editar
                          </button>
                        )}
                        {l.puedeBorrar &&
                          (confirmandoBorrarId === l.id ? (
                            <>
                              <button type="button" className="btn btn-sm btn-primary" onClick={() => void borrar(l)} disabled={busyId === l.id}>
                                {busyId === l.id ? "Eliminando..." : "Sí, eliminar el lote"}
                              </button>
                              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirmandoBorrarId(null)} disabled={busyId === l.id}>
                                Cancelar
                              </button>
                            </>
                          ) : (
                            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConfirmandoBorrarId(l.id)}>
                              Eliminar
                            </button>
                          ))}
                      </div>
                    )}
                    {confirmandoBorrarId === l.id && !l.sinMovimientos && (
                      <div className="hint" style={{ color: "var(--warn)", margin: 0 }}>
                        Este lote ya tuvo movimientos: los equipos creados en informes no se borran, solo desaparece el lote y su saldo.
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {visor && <VisorRemito titulo={visor.titulo} urls={visor.urls} onCerrar={() => setVisor(null)} />}

      {editando && (
        <EditorLote
          lote={editando}
          ubicaciones={ubicaciones}
          onCerrar={() => setEditando(null)}
          onGuardado={async () => {
            setEditando(null);
            setMensaje({ tipo: "ok", texto: "Lote actualizado." });
            recargar();
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

/** Todas las fotos del remito del lote, una debajo de la otra, en una sola ventana. */
function VisorRemito({ titulo, urls, onCerrar }: { titulo: string; urls: string[]; onCerrar: () => void }) {
  return (
    <div className="modal-overlay" onClick={onCerrar}>
      <div className="modal-card" style={{ maxWidth: 900, maxHeight: "92vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", marginBottom: 8 }}>
          <div className="section-label" style={{ margin: 0 }}>
            Remito — {titulo} ({urls.length} foto{urls.length === 1 ? "" : "s"})
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onCerrar}>
            Cerrar
          </button>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {urls.map((u, i) => (
            <div key={u}>
              <div className="hint" style={{ margin: "0 0 4px" }}>
                Foto {i + 1} de {urls.length} ·{" "}
                <a href={u} target="_blank" rel="noopener noreferrer">
                  abrir en otra pestaña
                </a>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt={`Foto ${i + 1} del remito`} style={{ width: "100%", height: "auto", borderRadius: 6 }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function PanelDevolver({
  lote,
  ubicaciones,
  onCancelar,
  onHecho,
}: {
  lote: LoteDTO;
  ubicaciones: Ubicacion[];
  onCancelar: () => void;
  onHecho: (texto: string) => void | Promise<void>;
}) {
  const conSaldo = lote.lineas.filter((x) => x.saldo > 0);
  const [cantidades, setCantidades] = useState<Record<string, number>>({});
  const [ubicacionId, setUbicacionId] = useState(lote.ubicacionId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function devolver() {
    setError(null);
    setBusy(true);
    const res = await devolverDeLoteAction({
      loteId: lote.id,
      ubicacionId: ubicacionId || null,
      items: conSaldo.map((x) => ({ lineaId: x.id, cantidad: cantidades[x.id] ?? 0 })),
    });
    setBusy(false);
    if (!res.success) {
      setError(res.error || "No se pudo registrar la devolución.");
      return;
    }
    await onHecho(`Devolución registrada${res.numeroEntrega ? ` (${res.numeroEntrega})` : ""}. El saldo del lote ya se actualizó.`);
  }

  return (
    <div className="card" style={{ margin: 0 }}>
      <div className="section-label">¿Cuánto devolvés?</div>
      <div className="field" style={{ maxWidth: 420 }}>
        <label>Sitio desde el que devolvés *</label>
        <select value={ubicacionId} onChange={(e) => setUbicacionId(e.target.value)} disabled={busy}>
          <option value="">Elegí un sitio…</option>
          {ubicaciones.map((u) => (
            <option key={u.id} value={u.id}>
              {labelUbicacion(u)}
            </option>
          ))}
        </select>
      </div>
      {conSaldo.map((x) => (
        <div key={x.id} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
          <span style={{ flex: 1, minWidth: 0 }}>{x.descripcion}</span>
          <span className="hint" style={{ margin: 0, whiteSpace: "nowrap" }}>
            saldo {x.saldo}
          </span>
          <input
            type="number"
            min={0}
            max={x.saldo}
            value={cantidades[x.id] ?? 0}
            onChange={(e) => setCantidades((prev) => ({ ...prev, [x.id]: Math.min(x.saldo, Math.max(0, Math.round(Number(e.target.value) || 0))) }))}
            style={{ width: 80 }}
            disabled={busy}
            aria-label={`Cantidad a devolver de ${x.descripcion}`}
          />
        </div>
      ))}
      {error && <div className="error-text" style={{ marginBottom: 8 }}>{error}</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCantidades(Object.fromEntries(conSaldo.map((x) => [x.id, x.saldo])))} disabled={busy}>
          Devolver todo el saldo
        </button>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => void devolver()} disabled={busy}>
          {busy ? "Registrando..." : "Registrar devolución"}
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onCancelar} disabled={busy}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function EditorLote({
  lote,
  ubicaciones,
  onCerrar,
  onGuardado,
}: {
  lote: LoteDTO;
  ubicaciones: Ubicacion[];
  onCerrar: () => void;
  onGuardado: () => void | Promise<void>;
}) {
  const [nombre, setNombre] = useState(lote.nombre);
  const [fecha, setFecha] = useState(lote.fecha.slice(0, 10));
  const [remitoNumero, setRemitoNumero] = useState(lote.remitoNumero ?? "");
  const [ubicacionId, setUbicacionId] = useState(lote.ubicacionId ?? "");
  const [lineas, setLineas] = useState<LineaLoteEdicion[]>(
    lote.lineas.map((x) => ({
      id: x.id,
      categoriaEquipo: x.categoriaEquipo,
      descripcion: x.descripcion,
      marcaModelo: x.marcaModelo,
      numeroSerie: x.numeroSerie,
      etiquetaYpf: x.etiquetaYpf,
      cantidadSacada: x.cantidadSacada,
      cantidadUsada: x.cantidadUsada,
      cantidadDevuelta: x.cantidadDevuelta,
    })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function actualizar(i: number, patch: Partial<LineaLoteEdicion>) {
    setLineas((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }

  async function guardar() {
    setError(null);
    setBusy(true);
    const res = await editarLoteAction({ loteId: lote.id, nombre, fecha, remitoNumero: remitoNumero || null, ubicacionId: ubicacionId || null, lineas });
    setBusy(false);
    if (!res.success) {
      setError(res.error || "No se pudo guardar.");
      return;
    }
    await onGuardado();
  }

  const numero = (valor: string) => Math.max(0, Math.round(Number(valor) || 0));

  return (
    <div className="modal-overlay" onClick={() => !busy && onCerrar()}>
      <div className="modal-card" style={{ maxWidth: 860, maxHeight: "90vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
        <div className="section-label" style={{ marginBottom: 4 }}>
          Editar {lote.numeroGeneracion}
        </div>
        {lote.puedeCorregirMovimientos && (
          <p className="hint" style={{ margin: "0 0 12px" }}>
            Como Administrador / Superusuario también podés corregir lo usado y lo devuelto de cada línea (por ejemplo si se borró un informe).
          </p>
        )}

        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
          <div className="field" style={{ marginBottom: 0, flex: "1 1 240px" }}>
            <label>Nombre *</label>
            <input type="text" value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={120} disabled={busy} />
          </div>
          <div className="field" style={{ marginBottom: 0, width: 160 }}>
            <label>Fecha</label>
            <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} disabled={busy} />
          </div>
          <div className="field" style={{ marginBottom: 0, width: 180 }}>
            <label>N° de remito</label>
            <input type="text" value={remitoNumero} onChange={(e) => setRemitoNumero(e.target.value)} maxLength={60} disabled={busy} />
          </div>
        </div>
        <div className="field" style={{ maxWidth: 480 }}>
          <label>Último sitio donde se usó</label>
          <select value={ubicacionId} onChange={(e) => setUbicacionId(e.target.value)} disabled={busy}>
            <option value="">Todavía sin usar</option>
            {ubicaciones.map((u) => (
              <option key={u.id} value={u.id}>
                {labelUbicacion(u)}
              </option>
            ))}
          </select>
        </div>

        <div className="item-list" style={{ marginTop: 8 }}>
          {lineas.map((l, i) => (
            <div className="list-item" key={l.id ?? `nueva-${i}`} style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                <div className="field" style={{ marginBottom: 0, flex: "2 1 240px" }}>
                  <label style={{ fontSize: 11 }}>Descripción</label>
                  <input type="text" value={l.descripcion} onChange={(e) => actualizar(i, { descripcion: e.target.value })} disabled={busy} />
                </div>
                <div className="field" style={{ marginBottom: 0, width: 170 }}>
                  <label style={{ fontSize: 11 }}>Categoría</label>
                  <select value={l.categoriaEquipo} onChange={(e) => actualizar(i, { categoriaEquipo: e.target.value as LineaLoteEdicion["categoriaEquipo"] })} disabled={busy}>
                    {CATEGORIA_EQUIPO_OPCIONES.map((c) => (
                      <option key={c} value={c}>
                        {CATEGORIA_EQUIPO_LABEL[c]}
                      </option>
                    ))}
                  </select>
                </div>
                <button type="button" className="remove-btn" onClick={() => setLineas((prev) => prev.filter((_, idx) => idx !== i))} disabled={busy} aria-label="Quitar esta línea">
                  <Icon name="x" size={12} />
                </button>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                <div className="field" style={{ marginBottom: 0, flex: "1 1 160px" }}>
                  <label style={{ fontSize: 11 }}>Marca / modelo</label>
                  <input type="text" value={l.marcaModelo} onChange={(e) => actualizar(i, { marcaModelo: e.target.value })} disabled={busy} />
                </div>
                <div className="field" style={{ marginBottom: 0, width: 150 }}>
                  <label style={{ fontSize: 11 }}>N° de serie</label>
                  <input type="text" value={l.numeroSerie} onChange={(e) => actualizar(i, { numeroSerie: e.target.value })} disabled={busy} />
                </div>
                <div className="field" style={{ marginBottom: 0, width: 130 }}>
                  <label style={{ fontSize: 11 }}>Etiqueta YPF</label>
                  <input type="text" value={l.etiquetaYpf} onChange={(e) => actualizar(i, { etiquetaYpf: e.target.value })} disabled={busy} />
                </div>
                <div className="field" style={{ marginBottom: 0, width: 80 }}>
                  <label style={{ fontSize: 11 }}>Sacada</label>
                  <input type="number" min={1} value={l.cantidadSacada} onChange={(e) => actualizar(i, { cantidadSacada: Math.max(1, numero(e.target.value)) })} disabled={busy} />
                </div>
                {lote.puedeCorregirMovimientos && l.id && (
                  <>
                    <div className="field" style={{ marginBottom: 0, width: 80 }}>
                      <label style={{ fontSize: 11 }}>Usada</label>
                      <input type="number" min={0} value={l.cantidadUsada} onChange={(e) => actualizar(i, { cantidadUsada: numero(e.target.value) })} disabled={busy} />
                    </div>
                    <div className="field" style={{ marginBottom: 0, width: 80 }}>
                      <label style={{ fontSize: 11 }}>Devuelta</label>
                      <input type="number" min={0} value={l.cantidadDevuelta} onChange={(e) => actualizar(i, { cantidadDevuelta: numero(e.target.value) })} disabled={busy} />
                    </div>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          style={{ marginTop: 8 }}
          onClick={() =>
            setLineas((prev) => [
              ...prev,
              { id: null, categoriaEquipo: "otro", descripcion: "", marcaModelo: "", numeroSerie: "", etiquetaYpf: "", cantidadSacada: 1, cantidadUsada: 0, cantidadDevuelta: 0 },
            ])
          }
          disabled={busy}
        >
          + Agregar línea
        </button>

        {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 14 }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onCerrar} disabled={busy}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void guardar()} disabled={busy}>
            {busy ? "Guardando..." : "Guardar cambios"}
          </button>
        </div>
      </div>
    </div>
  );
}
