import { Document, Page, Text, View, Image, StyleSheet } from "@react-pdf/renderer";
import { BORDER, commonStyles, KeyValueRow, PdfHeader, PdfFooter } from "./common";
import { HALLAZGO_ESTADO_LABEL } from "@/lib/inspeccion-ia/types";
import type { EstadoChecklist } from "@/lib/database.types";

/**
 * Replica el layout de "Informe Tecnico - Diseño PDF.pdf" (ver spec sección 11):
 * cabecera de 3 columnas repetida, título con línea de acento naranja, tabla de
 * datos clave azul marino / blanco, fotos de a 2 por fila, tareas pendientes en
 * viñetas, y pie con firmas + línea de documento — repetidos en cada página.
 */

const styles = StyleSheet.create({
  bulletRow: { flexDirection: "row", marginBottom: 3 },
  bulletDot: { width: 10, fontSize: 9 },
  bulletText: { flex: 1, fontSize: 9, lineHeight: 1.4 },
  table: { border: `1pt solid ${BORDER}`, marginBottom: 4 },
  headRow: { flexDirection: "row", backgroundColor: "#EDEFF2", borderBottom: `1pt solid ${BORDER}` },
  row: { flexDirection: "row", borderBottom: `1pt solid ${BORDER}` },
  rowLast: { flexDirection: "row" },
  th: { fontSize: 7, fontFamily: "Helvetica-Bold", padding: 3.5 },
  td: { fontSize: 7, padding: 3.5 },
});

const W_MAT = { n: "5%", categoria: "16%", descripcion: "27%", marca: "16%", serie: "16%", cantidad: "6%", comentario: "14%" };
const W_REM = { descripcion: "60%", esperada: "20%", sobrante: "20%" };

export interface InformePdfTecnico {
  nombre: string;
  torre: string | null;
  esSeguridad: boolean;
}

export interface InformePdfVehiculo {
  patente: string;
  marcaModelo: string | null;
}

export interface InformePdfImagen {
  buffer: Buffer;
  lat: number | null;
  lon: number | null;
  accuracyM: number | null;
}

export interface InformePdfMaterial {
  categoriaLabel: string;
  descripcion: string;
  marcaModelo: string | null;
  numeroSerie: string | null;
  etiquetaYpf: string | null;
  cantidad: number;
  comentario: string | null;
  /** N° del lote de materiales (MAT-AAAA-NNNN) del que salió, si vino de uno. */
  loteNumero?: string | null;
}

export interface InformePdfRemitoItem {
  descripcion: string;
  cantidadEsperada: number;
  cantidadSobrante: number;
}

export interface InformeHallazgo {
  texto: string;
  estado: EstadoChecklist;
  comentario: string | null;
}

export interface InformePdfProps {
  numeroGeneracion: string;
  titulo: string;
  fechaLabel: string;
  cliente: string;
  proyecto: string;
  ticketNumero: string | null;
  tipoInforme: string | null;
  permisoTrabajo: string | null;
  provincia: string | null;
  ubicacion: string | null;
  descripcionTrabajo: string | null;
  tareasPendientes: string[];
  /** Pendientes de visitas anteriores que se resolvieron en esta visita. */
  tareasResueltas?: string[];
  tecnicos: InformePdfTecnico[];
  vehiculos: InformePdfVehiculo[];
  imagenes: InformePdfImagen[];
  materiales: InformePdfMaterial[];
  remitoNumero: string | null;
  remitoItems: InformePdfRemitoItem[];
  remitoFotoBuffers: Buffer[] | null;
  hallazgos: InformeHallazgo[];
  entregaDepositoNumeroGeneracion: string | null;
  logoBuffer: Buffer | null;
  appName: string;
  realizoNombre: string;
}

export function InformeTecnicoPdf(props: InformePdfProps) {
  const {
    numeroGeneracion,
    titulo,
    fechaLabel,
    cliente,
    proyecto,
    ticketNumero,
    tipoInforme,
    permisoTrabajo,
    provincia,
    ubicacion,
    descripcionTrabajo,
    tareasPendientes,
    tareasResueltas = [],
    tecnicos,
    vehiculos,
    imagenes,
    materiales,
    remitoNumero,
    remitoItems,
    remitoFotoBuffers,
    hallazgos,
    entregaDepositoNumeroGeneracion,
    logoBuffer,
    appName,
    realizoNombre,
  } = props;

  // "Realizó" identifica a quien está logueado generando el informe (spec
  // sección 11), no a la lista de técnicos asignados en el Paso 2 — esa ya
  // figura completa en la tabla de datos clave de arriba.
  const realizo = realizoNombre.toUpperCase();
  const documentoLinea = `Documento: ${cliente || "—"}-Público · Generado por ${appName}`;
  const vehText = vehiculos.length
    ? vehiculos.map((v) => (v.marcaModelo ? `${v.patente} (${v.marcaModelo})` : v.patente)).join(", ")
    : "—";
  const seguridad = tecnicos.filter((t) => t.esSeguridad);
  // Lotes de materiales (MAT-AAAA-NNNN) de los que salió lo instalado, sin repetir y en orden.
  const lotesUsados = [...new Set(materiales.map((m) => m.loteNumero).filter((n): n is string => !!n))];

  return (
    <Document title={`${numeroGeneracion} — ${titulo}`}>
      <Page size="A4" style={commonStyles.page} wrap>
        <PdfHeader documentoLabel="INFORME TÉCNICO" titulo={titulo} fechaLabel={fechaLabel} numeroGeneracion={numeroGeneracion} logoBuffer={logoBuffer} />

        <Text style={commonStyles.mainTitle}>
          {titulo} — {proyecto}
        </Text>

        <View style={commonStyles.kvTable}>
          <KeyValueRow k="N° de Generación:" v={numeroGeneracion} />
          <KeyValueRow k="Cliente:" v={cliente} />
          <KeyValueRow k="Proyecto:" v={proyecto} />
          <KeyValueRow k="Fecha de Ejecución:" v={fechaLabel} />
          <KeyValueRow k="Ticket / N° Incidente:" v={ticketNumero || "—"} />
          <KeyValueRow k="Tipo de Informe:" v={tipoInforme || "—"} />
          {permisoTrabajo ? <KeyValueRow k="Permiso de Trabajo:" v={permisoTrabajo} /> : null}
          <KeyValueRow k="Provincia:" v={provincia || "—"} />
          <KeyValueRow k="Ubicación:" v={ubicacion || "—"} />
          <KeyValueRow
            k="Personal Afectado (Técnico — Torre):"
            v={tecnicos.length ? tecnicos.map((t) => `${t.nombre} — ${t.torre || "sin torre"}`).join("\n") : "—"}
          />
          <KeyValueRow
            k="Técnico Higiene y Seguridad:"
            v={seguridad.length ? `Sí — ${seguridad.map((t) => t.nombre).join(", ")}` : "No"}
          />
          <KeyValueRow k="Vehículo(s) Utilizado(s):" v={vehText} />
          <KeyValueRow k="Cantidad de Técnicos:" v={String(tecnicos.length)} last />
        </View>

        {descripcionTrabajo && (
          <>
            <Text style={commonStyles.sectionTitle}>Descripción del Trabajo</Text>
            <View style={commonStyles.textBox}>
              <Text style={[commonStyles.paragraph, { marginBottom: 0 }]}>{descripcionTrabajo}</Text>
            </View>
          </>
        )}

        {materiales.length > 0 && (
          <>
            <Text style={commonStyles.sectionTitle}>Materiales / equipos ({materiales.length})</Text>
            {lotesUsados.length > 0 && (
              <Text style={commonStyles.paragraph}>
                {lotesUsados.length === 1 ? "Lote de materiales" : "Lotes de materiales"}: {lotesUsados.join(", ")}
              </Text>
            )}
            <View style={styles.table}>
              <View style={styles.headRow} fixed>
                <Text style={[styles.th, { width: W_MAT.n }]}>N°</Text>
                <Text style={[styles.th, { width: W_MAT.categoria }]}>Categoría</Text>
                <Text style={[styles.th, { width: W_MAT.descripcion }]}>Descripción</Text>
                <Text style={[styles.th, { width: W_MAT.marca }]}>Marca/Modelo</Text>
                <Text style={[styles.th, { width: W_MAT.serie }]}>Serie / Etiq. YPF</Text>
                <Text style={[styles.th, { width: W_MAT.cantidad, textAlign: "right" }]}>Cant.</Text>
                <Text style={[styles.th, { width: W_MAT.comentario }]}>Comentario</Text>
              </View>
              {materiales.map((m, i) => {
                const serieYpf = [m.numeroSerie ? `S/N ${m.numeroSerie}` : null, m.etiquetaYpf ? `YPF ${m.etiquetaYpf}` : null]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <View style={i === materiales.length - 1 ? styles.rowLast : styles.row} key={i} wrap={false}>
                    <Text style={[styles.td, { width: W_MAT.n }]}>{i + 1}</Text>
                    <Text style={[styles.td, { width: W_MAT.categoria }]}>{m.categoriaLabel}</Text>
                    <Text style={[styles.td, { width: W_MAT.descripcion }]}>
                      {m.descripcion}
                      {m.loteNumero ? `\nLote ${m.loteNumero}` : ""}
                    </Text>
                    <Text style={[styles.td, { width: W_MAT.marca }]}>{m.marcaModelo || "—"}</Text>
                    <Text style={[styles.td, { width: W_MAT.serie }]}>{serieYpf || "—"}</Text>
                    <Text style={[styles.td, { width: W_MAT.cantidad, textAlign: "right" }]}>{m.cantidad}</Text>
                    <Text style={[styles.td, { width: W_MAT.comentario }]}>{m.comentario || "—"}</Text>
                  </View>
                );
              })}
            </View>
          </>
        )}

        {remitoFotoBuffers && remitoFotoBuffers.length > 0 && (
          <>
            <Text style={commonStyles.sectionTitle}>Remito{remitoNumero ? ` — N° ${remitoNumero}` : ""}</Text>
            <View style={commonStyles.photoGrid}>
              {remitoFotoBuffers.map((buf, i) => (
                <View style={commonStyles.photoCell} key={i} wrap={false}>
                  <Image src={buf} style={commonStyles.photo} />
                </View>
              ))}
            </View>
          </>
        )}

        {remitoItems.length > 0 && (
          <>
            <Text style={commonStyles.sectionTitle}>Lista del remito</Text>
            <View style={styles.table}>
              <View style={styles.headRow} fixed>
                <Text style={[styles.th, { width: W_REM.descripcion }]}>Descripción</Text>
                <Text style={[styles.th, { width: W_REM.esperada, textAlign: "right" }]}>Cant. remito</Text>
                <Text style={[styles.th, { width: W_REM.sobrante, textAlign: "right" }]}>Cant. sobrante</Text>
              </View>
              {remitoItems.map((r, i) => (
                <View style={i === remitoItems.length - 1 ? styles.rowLast : styles.row} key={i} wrap={false}>
                  <Text style={[styles.td, { width: W_REM.descripcion }]}>{r.descripcion}</Text>
                  <Text style={[styles.td, { width: W_REM.esperada, textAlign: "right" }]}>{r.cantidadEsperada}</Text>
                  <Text style={[styles.td, { width: W_REM.sobrante, textAlign: "right" }]}>{r.cantidadSobrante || "—"}</Text>
                </View>
              ))}
            </View>
          </>
        )}

        {hallazgos.length > 0 && (
          <>
            <Text style={commonStyles.sectionTitle}>Inspección IA</Text>
            <View style={styles.table}>
              <View style={styles.headRow} fixed>
                <Text style={[styles.th, { width: "40%" }]}>Ítem</Text>
                <Text style={[styles.th, { width: "15%" }]}>Estado</Text>
                <Text style={[styles.th, { width: "45%" }]}>Comentario</Text>
              </View>
              {hallazgos.map((h, i) => (
                <View style={i === hallazgos.length - 1 ? styles.rowLast : styles.row} key={i} wrap={false}>
                  <Text style={[styles.td, { width: "40%" }]}>{h.texto}</Text>
                  <Text
                    style={[
                      styles.td,
                      { width: "15%" },
                      h.estado === "no_ok" ? { fontFamily: "Helvetica-Bold" } : {},
                    ]}
                  >
                    {HALLAZGO_ESTADO_LABEL[h.estado]}
                  </Text>
                  <Text style={[styles.td, { width: "45%" }]}>{h.comentario || "—"}</Text>
                </View>
              ))}
            </View>
          </>
        )}

        {entregaDepositoNumeroGeneracion && (
          <Text style={commonStyles.paragraph}>
            El material sobrante del remito se devolvió automáticamente a depósito — comprobante{" "}
            <Text style={{ fontFamily: "Helvetica-Bold" }}>{entregaDepositoNumeroGeneracion}</Text>.
          </Text>
        )}

        {imagenes.length > 0 && (
          <View style={commonStyles.photoGrid}>
            {imagenes.map((img, i) => (
              <View style={commonStyles.photoCell} key={i} wrap={false}>
                <Image src={img.buffer} style={commonStyles.photo} />
                <Text style={commonStyles.photoCaption}>
                  Foto {i + 1}
                  {img.lat != null && img.lon != null
                    ? ` · ${img.lat.toFixed(5)}, ${img.lon.toFixed(5)}${img.accuracyM != null ? ` (±${Math.round(img.accuracyM)}m)` : ""}`
                    : " · Ubicación no disponible"}
                </Text>
              </View>
            ))}
          </View>
        )}

        {tareasResueltas.length > 0 && (
          <>
            <Text style={commonStyles.sectionTitle}>Tareas resueltas en esta visita</Text>
            {tareasResueltas.map((t, i) => (
              <View style={styles.bulletRow} key={i}>
                <Text style={styles.bulletDot}>•</Text>
                <Text style={styles.bulletText}>{t}</Text>
              </View>
            ))}
          </>
        )}

        {tareasPendientes.length > 0 && (
          <>
            <Text style={commonStyles.sectionTitle}>Tareas Pendientes</Text>
            {tareasPendientes.map((t, i) => (
              <View style={styles.bulletRow} key={i}>
                <Text style={styles.bulletDot}>•</Text>
                <Text style={styles.bulletText}>{t}</Text>
              </View>
            ))}
          </>
        )}

        {permisoTrabajo && (
          <>
            <Text style={commonStyles.sectionTitle}>Documentación de la Tarea</Text>
            <Text style={commonStyles.paragraph}>Permiso de Trabajo: {permisoTrabajo}</Text>
          </>
        )}

        <PdfFooter realizo={realizo} documentoLinea={documentoLinea} />
      </Page>
    </Document>
  );
}
