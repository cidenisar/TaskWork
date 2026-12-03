import { NextRequest, NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { crearMensajeIa, hayAlgunaIaConfigurada, mensajeErrorIa } from "@/lib/ai/motor";
import { requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { REMITO_FOTO_MAX } from "@/components/informe-tecnico/materiales-types";
import { instruccionInspeccionIa, INSTRUCCION_RESPUESTA_HALLAZGOS, parseHallazgosDetectados } from "@/lib/inspeccion-ia/prompt";
import { verificarLimiteIa } from "@/lib/ai/rate-limit";
import { parsearLineasRemito } from "@/lib/materiales/remito";
import { CATEGORIA_EQUIPO_OPCIONES, CATEGORIA_EQUIPO_LABEL } from "@/components/equipos/types";

const CATEGORIAS_TEXTO = CATEGORIA_EQUIPO_OPCIONES.map((c) => `"${c}" (${CATEGORIA_EQUIPO_LABEL[c]})`).join(", ");

/**
 * Lee hasta REMITO_FOTO_MAX fotos del remito en papel que entrega el
 * depósito (distinto de leer-foto de materiales: acá no se identifica un
 * objeto físico, se lee una lista/tabla — impresa o manuscrita) y devuelve
 * el N° de remito (si es legible) más cada línea con su descripción y
 * cantidad. Pueden ser varias fotos del MISMO remito (varias páginas, o un
 * reintento de una que salió borrosa) — se combinan en una sola lectura
 * para no duplicar líneas. Es la lista "esperada" para la sección
 * Materiales de Informe Técnico — el técnico la revisa, y lo que no
 * termine usado/instalado queda como sobrante para la devolución
 * automática a depósito.
 */

/** Mismo criterio que el resto de los endpoints de lectura con IA: deja registro en Configuración → Errores del dispositivo, nunca corta la respuesta. */
async function logDiagnostico(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  mensaje: string,
  extra?: string,
) {
  try {
    await supabase.from("client_errores").insert({
      user_id: userId,
      contexto: "leer-remito-informe-tecnico-ia",
      mensaje: mensaje.slice(0, 2000),
      stack: extra ? extra.slice(0, 4000) : null,
    });
  } catch {
    // el diagnóstico es best-effort, nunca debe romper la respuesta real
  }
}

export async function POST(req: NextRequest) {
  const profile = await requireProfile();
  const supabase = await createClient();

  if (!hayAlgunaIaConfigurada()) {
    return NextResponse.json({ error: "La lectura de fotos con IA no está configurada en este entorno (falta la clave de alguna IA)." }, { status: 503 });
  }

  const limite = await verificarLimiteIa(supabase, profile.id);
  if (!limite.permitido) {
    return NextResponse.json({ error: limite.error }, { status: 429 });
  }

  const formData = await req.formData();
  const files = formData.getAll("fotos").filter((f): f is File => f instanceof File);
  if (files.length === 0) {
    return NextResponse.json({ error: "Falta al menos una foto del remito." }, { status: 400 });
  }
  if (files.length > REMITO_FOTO_MAX) {
    return NextResponse.json({ error: `Máximo ${REMITO_FOTO_MAX} fotos por remito.` }, { status: 400 });
  }

  const imagenes = await Promise.all(
    files.map(async (file) => ({
      base64: Buffer.from(await file.arrayBuffer()).toString("base64"),
      mediaType: (file.type === "image/png" ? "image/png" : "image/jpeg") as "image/png" | "image/jpeg",
    })),
  );
  const contextoFotos =
    imagenes.length > 1
      ? ` Te paso ${imagenes.length} fotos del MISMO remito — pueden ser páginas distintas, o un reintento de una que salió ` +
        "borrosa/incompleta: combiná todo en una sola lista, sin duplicar una línea que aparezca en más de una foto."
      : "";

  // Catálogo configurable de Inspección IA (Configuración → Catálogos,
  // módulo "informe_tecnico") — se evalúa contra las mismas fotos del
  // remito, además de transcribir las líneas. Si no hay ningún ítem
  // cargado, se le pide a la IA una lista vacía.
  const { data: catalogoHallazgos } = await supabase
    .from("catalogo_inspeccion_ia")
    .select("id, texto")
    .eq("modulo", "informe_tecnico")
    .order("orden");
  const hallazgosItems = catalogoHallazgos ?? [];
  const instruccionHallazgos = instruccionInspeccionIa(hallazgosItems);

  try {
    const response = await crearMensajeIa(supabase, { endpoint: "informe-tecnico/leer-remito", modulo: "informe-tecnico", userId: profile.id, preferirClaude: true }, {
      model: "claude-opus-5-5",
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      max_tokens: 8192,
      output_config: { effort: "medium" },
      system:
        "Sos un asistente que ayuda a un técnico a cargar el remito en papel que le entregó el depósito junto con los materiales " +
        "que retiró (impreso o escrito a mano, a veces con mala letra o mala foto). Tu trabajo es transcribir la lista de materiales " +
        `del remito — NO identificar objetos en una foto de equipamiento, acá hay texto/una tabla para leer.${contextoFotos}\n\n` +
        'Devolvé "remitoNumero": el número del remito si está impreso o escrito en algún lugar del documento (ej. "0001-00004521"), ' +
        'o null si no lo encontrás o no es legible con certeza — no inventes un número.\n\n' +
        'Devolvé "items": un array con cada línea de material/producto de la lista, cada uno con:\n' +
        '- "descripcion": el texto de esa línea tal cual se lee (ej. "Cámara domo IP 4MP", "UPS 1500VA"). Transcribí lo que dice, no ' +
        "lo reinterpretes ni resumas de más. Si una línea no se entiende ni parcialmente, no la inventes — omitila.\n" +
        '- "cantidad": el NÚMERO que el remito trae para esa línea (columna cantidad / cant. / unid. / "x 10"), tal cual, como número ' +
        "(no como texto). Leé la columna con cuidado, fila por fila: cada línea tiene su propia cantidad y NO es siempre 1. Si esa línea " +
        'realmente no trae ningún número legible, devolvé null — NO inventes un 1.\n' +
        `- "categoriaEquipo": EXACTAMENTE una de estas cadenas, la que mejor describa qué es esa línea: ${CATEGORIAS_TEXTO}. Usá "otro" ` +
        "si es un material suelto (cable, conector, tornillería, etc.) o no sabés.\n" +
        '- "marcaModelo": la marca y/o el modelo si el remito los trae en esa línea (columna aparte o dentro de la descripción), si no "".\n' +
        '- "numeroSerie": el N° de serie de esa línea (columnas "N° de serie", "S/N", "Serie", "Serial"), tal cual, sin espacios de más. ' +
        'Si no hay, "". NO lo inventes ni lo completes de memoria.\n' +
        '- "etiquetaYpf": la etiqueta / N° de inventario / código de patrimonio de esa línea (columnas "Etiqueta", "Inventario", "Activo fijo", ' +
        '"Cód. YPF"), tal cual. Si no hay, "". NO lo inventes.\n' +
        "Si una línea trae VARIOS números de serie o etiquetas (uno por unidad, por ejemplo cantidad 3 con tres series), devolvé UNA línea por " +
        'cada unidad, con "cantidad": 1 y su propio número de serie/etiqueta, en lugar de una sola línea con la cantidad total. Un material a ' +
        "granel sin serie (cable, tornillos) sigue siendo una sola línea con su cantidad.\n\n" +
        "No inventes líneas que no estén en el remito, y no completes de memoria algo que la foto no deja ver con claridad. Si la " +
        "foto no muestra ningún remito o lista legible, devolvé un array vacío en \"items\"." +
        `${instruccionHallazgos}\n\n` +
        'Respondé ÚNICAMENTE con un JSON válido: {"remitoNumero": string | null, "items": [{"descripcion": string, "cantidad": ' +
        `number | null, "categoriaEquipo": string, "marcaModelo": string, "numeroSerie": string, "etiquetaYpf": string}], "hallazgos": [...]} donde ${INSTRUCCION_RESPUESTA_HALLAZGOS}, sin texto antes ni después, sin bloque de código ` +
        "markdown.",
      messages: [
        {
          role: "user",
          content: [
            ...imagenes.map((img) => ({
              type: "image" as const,
              source: { type: "base64" as const, media_type: img.mediaType, data: img.base64 },
            })),
            {
              type: "text",
              text: imagenes.length > 1 ? `Transcribime este remito combinando estas ${imagenes.length} fotos.` : "Transcribime este remito.",
            },
          ],
        },
      ],
    });

    const textBlock = response.content.find((b) => b.type === "text");
    if (response.stop_reason === "refusal" || !textBlock) {
      await logDiagnostico(supabase, profile.id, `leer-remito: stop_reason=${response.stop_reason}, sin bloque de texto utilizable`);
      return NextResponse.json({ error: "No se pudo leer el remito." }, { status: 502 });
    }

    let parsed: { remitoNumero: string | null; items: unknown; hallazgos?: unknown[] };
    try {
      const match = textBlock.text.match(/\{[\s\S]*\}/);
      parsed = JSON.parse(match ? match[0] : textBlock.text);
    } catch {
      await logDiagnostico(supabase, profile.id, "leer-remito: la respuesta no fue JSON parseable", textBlock.text);
      return NextResponse.json({ error: "La IA no pudo leer el remito — probá con otra foto o cargá la lista a mano." }, { status: 502 });
    }
    const items = parsearLineasRemito(parsed.items);
    if (items.length === 0) {
      await logDiagnostico(supabase, profile.id, "leer-remito: la IA no detectó líneas", textBlock.text);
      return NextResponse.json({ error: "No se reconoció ninguna línea en el remito — probá con otra foto o cargá la lista a mano." }, { status: 200 });
    }

    return NextResponse.json({
      remitoNumero: typeof parsed.remitoNumero === "string" && parsed.remitoNumero.trim() ? parsed.remitoNumero.trim().slice(0, 60) : null,
      // cantidadLeida=false: el remito no traía un número legible para esa línea (la cantidad vale 1 pero hay que revisarla).
      items,
      hallazgos: parseHallazgosDetectados(parsed.hallazgos, hallazgosItems),
    });
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err);
    await logDiagnostico(supabase, profile.id, `leer-remito: error contactando la API de Anthropic — ${detalle}`);
    if (err instanceof Anthropic.AuthenticationError) {
      return NextResponse.json({ error: "La clave de IA configurada no es válida — avisá a un Administrador." }, { status: 502 });
    }
    if (err instanceof Anthropic.PermissionDeniedError) {
      return NextResponse.json(
        { error: "La cuenta de IA no tiene permiso o crédito disponible para esta operación — avisá a un Administrador." },
        { status: 502 },
      );
    }
    if (err instanceof Anthropic.RateLimitError) {
      return NextResponse.json({ error: "El servicio de IA está saturado en este momento — probá de nuevo en un minuto." }, { status: 502 });
    }
    if (err instanceof Anthropic.APIError && (err.status === 400 || err.status === 402) && /credit|billing|quota/i.test(detalle)) {
      return NextResponse.json(
        { error: "La cuenta de IA no tiene crédito disponible — avisá a un Administrador para recargarla." },
        { status: 502 },
      );
    }
    return NextResponse.json({ error: mensajeErrorIa(err) }, { status: 502 });
  }
}
