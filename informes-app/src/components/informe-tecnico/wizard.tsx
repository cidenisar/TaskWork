"use client";

import { lineasDeTareas } from "@/lib/tareas/puro";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Stepper, type WizardStep } from "@/components/ui/stepper";
import type { ImagenInforme, Tecnico, Vehiculo } from "@/lib/types";
import { crearInformeTecnicoAction } from "@/app/(app)/informe-tecnico/nuevo/actions";
import { nuevoNumeroGeneracionInforme } from "@/lib/informe-tecnico/numero-generacion";
import { Step1General } from "./step-1-general";
import { Step2Equipo } from "./step-2-equipo";
import { Step3Imagenes } from "./step-3-imagenes";
import { Step4Revision } from "./step-4-revision";
import { EMPTY_FORM, type CatalogosInforme, type EmailDestinatario, type InformeFormState } from "./types";
import { ErrorNote } from "@/components/notes";
import { reportarErrorCliente } from "@/lib/client-error-report";
import { resizeImageToJpeg } from "@/lib/image-resize";
import type { MaterialInformeItem, RemitoItem } from "./materiales-types";
import type { HallazgoInspeccionIa } from "@/lib/inspeccion-ia/types";
import type { EstadoChecklist } from "@/lib/database.types";

const STEPS: WizardStep[] = [
  { title: "Información General", sub: "Datos básicos del informe" },
  { title: "Técnicos y Recursos", sub: "Personal, seguridad y vehículos asignados" },
  { title: "Imágenes", sub: "Documentación visual" },
  { title: "Revisión", sub: "Confirmá los datos antes de generar el PDF" },
];

export function InformeTecnicoWizard({
  catalogos,
  catalogoHallazgos,
  emails,
}: {
  catalogos: CatalogosInforme;
  catalogoHallazgos: { id: string; texto: string }[];
  emails: EmailDestinatario[];
}) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [form, setForm] = useState<InformeFormState>(EMPTY_FORM);
  const [tecnicos, setTecnicos] = useState<Tecnico[]>([]);
  const [vehiculos, setVehiculos] = useState<Vehiculo[]>([]);
  const [imagenes, setImagenes] = useState<ImagenInforme[]>([]);
  const [materiales, setMateriales] = useState<MaterialInformeItem[]>([]);
  const [remitoFotos, setRemitoFotos] = useState<File[]>([]);
  const [remitoNumero, setRemitoNumero] = useState("");
  const [remitoItems, setRemitoItems] = useState<RemitoItem[]>([]);
  // Arranca con el catálogo completo sin evaluar (estado null) — el técnico
  // puede marcarlos a mano aunque no use la lectura con IA; cada lectura IA
  // sugiere un estado que igual queda a confirmar/corregir acá (mismo
  // criterio que Tableros).
  const [hallazgos, setHallazgos] = useState<HallazgoInspeccionIa[]>(
    () => catalogoHallazgos.map((h) => ({ itemId: h.id, texto: h.texto, estado: null, comentario: "" })),
  );
  const [selectedEmails, setSelectedEmails] = useState<Set<string>>(
    () => new Set(emails.filter((e) => e.activo).map((e) => e.email)),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{
    informeId: string;
    numeroGeneracion: string;
    pdfUrl: string | null;
    emailEnviado?: boolean;
  } | null>(
    null,
  );
  const [stepError, setStepError] = useState<string | null>(null);

  const numeroGeneracion = useMemo(() => nuevoNumeroGeneracionInforme(), []);

  function patchForm(patch: Partial<InformeFormState>) {
    setForm((f) => ({ ...f, ...patch }));
  }
  function toggleEmail(email: string) {
    setSelectedEmails((prev) => {
      const next = new Set(prev);
      if (next.has(email)) next.delete(email);
      else next.add(email);
      return next;
    });
  }
  function setEstadoHallazgo(itemId: string, estado: EstadoChecklist) {
    setHallazgos((prev) => prev.map((h) => (h.itemId === itemId ? { ...h, estado } : h)));
  }
  function setComentarioHallazgo(itemId: string, comentario: string) {
    setHallazgos((prev) => prev.map((h) => (h.itemId === itemId ? { ...h, comentario } : h)));
  }

  function validateStep1(): string | null {
    if (!form.titulo.trim()) return "Falta el Título del Informe.";
    if (!form.fecha) return "Falta la Fecha.";
    if (!form.cliente.trim()) return "Falta el Cliente.";
    if (!form.proyecto.trim()) return "Falta el Proyecto.";
    if (lineasDeTareas(form.tareasPendientes).length > 0 && !form.ubicacionId) return "Elegí la Ubicación para poder guardar las tareas pendientes.";
    return null;
  }

  function nextStep() {
    if (step === 1) {
      const err = validateStep1();
      if (err) {
        setStepError(err);
        return;
      }
    }
    setStepError(null);
    setStep((s) => Math.min(STEPS.length, s + 1));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function prevStep() {
    setStepError(null);
    setStep((s) => Math.max(1, s - 1));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleGenerar() {
    setSubmitting(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append(
        "payload",
        JSON.stringify({
          ...form,
          tecnicos,
          vehiculos,
          imagenes: imagenes.map((i) => ({ lat: i.lat, lon: i.lon, accuracyM: i.accuracyM, tomadaEn: i.tomadaEn })),
          emailsSeleccionados: Array.from(selectedEmails),
          numeroGeneracionPreferido: numeroGeneracion,
          materiales: materiales.map((m) => ({
            categoriaEquipo: m.categoriaEquipo,
            descripcion: m.descripcion.trim(),
            marcaModelo: m.marcaModelo.trim(),
            numeroSerie: m.numeroSerie.trim(),
            etiquetaYpf: m.etiquetaYpf.trim(),
            cantidad: m.cantidad,
            consumoPromedioW: m.consumoPromedioW,
            consumoMaxW: m.consumoMaxW,
            tipoMontaje: m.tipoMontaje,
            alturaMontajeM: m.alturaMontajeM,
            comentario: m.comentario.trim(),
            bateria: m.bateria,
            rackId: m.rackId,
            loteLineaId: m.loteLineaId,
            reemplazaEquipoId: m.reemplazaEquipoId,
            reemplazaTipo: m.reemplazaTipo,
          })),
          remitoNumero: remitoNumero.trim() || null,
          remitoItems: remitoItems.map((r) => ({
            descripcion: r.descripcion.trim(),
            cantidadEsperada: r.cantidadEsperada,
            cantidadSobrante: r.cantidadSobrante,
          })),
          hallazgos: hallazgos
            .filter((h) => h.estado !== null)
            .map((h) => ({ itemId: h.itemId, estado: h.estado, comentario: h.comentario.trim() })),
        }),
      );
      imagenes.forEach((img, i) => fd.append(`imagen_${i}`, img.blob, `foto-${i}.jpg`));
      for (const foto of remitoFotos) {
        const jpeg = await resizeImageToJpeg(foto);
        fd.append("remitoFoto", jpeg, "remito.jpg");
      }
      materiales.forEach((m, i) => {
        if (m.fotoConfirmacion) fd.append(`materialFotoConfirmacion_${i}`, m.fotoConfirmacion, "confirmacion.jpg");
      });
      remitoItems.forEach((r, i) => {
        if (r.fotoConfirmacion) fd.append(`remitoItemFotoConfirmacion_${i}`, r.fotoConfirmacion, "confirmacion.jpg");
      });

      const result = await crearInformeTecnicoAction(fd);
      if (!result.success) {
        const mensaje = result.error || "No se pudo generar el informe.";
        setError(mensaje);
        reportarErrorCliente(mensaje, "generar-informe-tecnico");
        return;
      }
      setSuccess({
        informeId: result.informeId!,
        numeroGeneracion: result.numeroGeneracion!,
        pdfUrl: result.pdfUrl ?? null,
        emailEnviado: result.emailEnviado,
      });
      router.refresh();
    } catch (err) {
      // Mostramos el mensaje real (aunque sea técnico) en vez de uno genérico:
      // es justo lo que necesitamos para diagnosticar un fallo en un equipo
      // que no podemos probar nosotros — y además queda reportado.
      const mensaje = err instanceof Error ? err.message : "Ocurrió un error inesperado generando el informe.";
      setError(mensaje);
      reportarErrorCliente(mensaje, "generar-informe-tecnico", err instanceof Error ? err.stack : undefined);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <Stepper steps={STEPS} current={step} />

      {step === 1 && <Step1General form={form} onChange={patchForm} catalogos={catalogos} />}
      {step === 2 && (
        <Step2Equipo
          tecnicos={tecnicos}
          setTecnicos={setTecnicos}
          vehiculos={vehiculos}
          setVehiculos={setVehiculos}
          catalogos={catalogos}
          materialesProps={{
            tieneUbicacion: Boolean(form.ubicacionId),
            ubicacionId: form.ubicacionId && form.ubicacionId !== "__new" ? form.ubicacionId : null,
            materiales,
            setMateriales,
            remitoFotos,
            setRemitoFotos,
            remitoNumero,
            setRemitoNumero,
            remitoItems,
            setRemitoItems,
            hallazgos,
            setEstadoHallazgo,
            setComentarioHallazgo,
          }}
        />
      )}
      {step === 3 && <Step3Imagenes imagenes={imagenes} setImagenes={setImagenes} cliente={form.cliente} />}
      {step === 4 && (
        <Step4Revision
          numeroGeneracion={numeroGeneracion}
          form={form}
          ubicaciones={catalogos.ubicaciones}
          tecnicos={tecnicos}
          vehiculos={vehiculos}
          imagenes={imagenes}
          materiales={materiales}
          setMateriales={setMateriales}
          remitoNumero={remitoNumero}
          remitoItems={remitoItems}
          setRemitoItems={setRemitoItems}
          hallazgos={hallazgos}
          emails={emails}
          selectedEmails={selectedEmails}
          onToggleEmail={toggleEmail}
          submitting={submitting}
          error={error}
          success={success}
        />
      )}

      {stepError && <ErrorNote>{stepError}</ErrorNote>}

      <div className="footer-nav">
        <button
          type="button"
          className="btn btn-secondary"
          style={{ visibility: step === 1 ? "hidden" : "visible" }}
          onClick={prevStep}
          disabled={submitting}
        >
          ← Anterior
        </button>
        {step === STEPS.length ? (
          success ? (
            <button type="button" className="btn btn-primary" onClick={() => router.push("/informe-tecnico/historial")}>
              Ir al historial →
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={handleGenerar} disabled={submitting}>
              {submitting ? "Generando..." : "Generar PDF →"}
            </button>
          )
        ) : (
          <button type="button" className="btn btn-primary" onClick={nextStep}>
            Siguiente →
          </button>
        )}
      </div>
    </div>
  );
}
