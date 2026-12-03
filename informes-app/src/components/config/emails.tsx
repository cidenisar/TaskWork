"use client";

import { useState } from "react";
import { setAutoEnviarEmailAction, addEmailAction, removeEmailAction, setEmailTiposAction } from "@/app/(app)/configuracion/actions/emails";
import { Icon } from "@/components/icon";
import { TIPOS_EMAIL } from "@/lib/email/tipos";

export interface EmailRow {
  id: string;
  email: string;
  activo: boolean;
  /** null = recibe todos los tipos de PDF. */
  tipos: string[] | null;
}

export function EmailsCard({ autoEnviar: initialAuto, emails: initialEmails }: { autoEnviar: boolean; emails: EmailRow[] }) {
  const [autoEnviar, setAutoEnviar] = useState(initialAuto);
  const [emails, setEmails] = useState(initialEmails);
  const [nuevo, setNuevo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggleAuto() {
    const next = !autoEnviar;
    setAutoEnviar(next);
    const res = await setAutoEnviarEmailAction(next);
    if (!res.success) setAutoEnviar(!next);
  }

  async function addEmail() {
    if (!nuevo.trim()) return;
    setBusy(true);
    setError(null);
    const res = await addEmailAction(nuevo);
    setBusy(false);
    if (!res.success) {
      setError(res.error || "No se pudo agregar.");
      return;
    }
    setEmails((prev) => [...prev, { id: crypto.randomUUID(), email: nuevo.trim().toLowerCase(), activo: true, tipos: null }]);
    setNuevo("");
  }

  const [abierto, setAbierto] = useState<string | null>(null);

  async function guardarTipos(row: EmailRow, tipos: string[] | null) {
    const antes = row.tipos;
    setEmails((prev) => prev.map((e) => (e.id === row.id ? { ...e, tipos } : e)));
    setError(null);
    const res = await setEmailTiposAction(row.id, row.email, tipos);
    if (!res.success) {
      setEmails((prev) => prev.map((e) => (e.id === row.id ? { ...e, tipos: antes } : e)));
      setError(res.error || "No se pudo guardar.");
      return;
    }
    // El servidor puede normalizar (todos tildados = todos): se toma lo que quedó guardado.
    setEmails((prev) => prev.map((e) => (e.id === row.id ? { ...e, tipos: res.tipos ?? null } : e)));
  }

  function alternarTipo(row: EmailRow, id: string) {
    const actuales = row.tipos ?? TIPOS_EMAIL.map((t) => t.id);
    const siguiente = actuales.includes(id) ? actuales.filter((t) => t !== id) : [...actuales, id];
    void guardarTipos(row, siguiente);
  }

  function resumenTipos(tipos: string[] | null) {
    if (tipos === null) return "Recibe todos los PDF";
    if (tipos.length === 0) return "No recibe ningún PDF";
    return `Recibe ${tipos.length} de ${TIPOS_EMAIL.length} tipos`;
  }

  async function removeEmail(row: EmailRow) {
    setBusy(true);
    const res = await removeEmailAction(row.id, row.email);
    setBusy(false);
    if (res.success) setEmails((prev) => prev.filter((e) => e.id !== row.id));
  }

  return (
    <div className="card">
      <div className="section-label">Envío automático por email</div>
      <div className="switch-row">
        <div className="txt">
          <b>Enviar el PDF automáticamente al generarlo</b>
          <span>Se manda apenas termina de generarse, a los destinatarios de abajo</span>
        </div>
        <label className="switch">
          <input type="checkbox" checked={autoEnviar} onChange={toggleAuto} />
          <span className="slider"></span>
        </label>
      </div>
      <div className="email-row">
        <input
          type="email"
          placeholder="nombre@empresa.com"
          value={nuevo}
          onChange={(e) => setNuevo(e.target.value)}
          disabled={busy}
        />
        <button type="button" className="btn btn-primary btn-sm" onClick={addEmail} disabled={busy}>
          + Agregar
        </button>
      </div>
      {error && <div className="error-text" style={{ marginBottom: 10 }}>{error}</div>}
      <div className="item-list" style={{ marginTop: 0 }}>
        {emails.length === 0 ? (
          <div className="empty-note">Todavía no agregaste destinatarios.</div>
        ) : (
          emails.map((e) => (
            <div key={e.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="list-item">
                <div className="info">
                  <div className="avatar">
                    <Icon name="mail" size={14} />
                  </div>
                  <div>
                    <div className="item-name">{e.email}</div>
                    <div className="hint" style={{ margin: 0 }}>{resumenTipos(e.tipos)}</div>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAbierto(abierto === e.id ? null : e.id)}>
                    {abierto === e.id ? "Cerrar" : "Elegir qué recibe"}
                  </button>
                  <button type="button" className="remove-btn" onClick={() => removeEmail(e)} disabled={busy}>
                    <Icon name="x" size={12} />
                  </button>
                </div>
              </div>
              {abierto === e.id && (
                <div className="card" style={{ margin: 0 }}>
                  <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => guardarTipos(e, null)}>
                      Todos
                    </button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => guardarTipos(e, [])}>
                      Ninguno
                    </button>
                  </div>
                  {TIPOS_EMAIL.map((t) => (
                    <label className="checkbox-row" key={t.id} style={{ marginBottom: 6 }}>
                      <input type="checkbox" checked={e.tipos === null || e.tipos.includes(t.id)} onChange={() => alternarTipo(e, t.id)} />
                      <span className="txt">{t.label}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
