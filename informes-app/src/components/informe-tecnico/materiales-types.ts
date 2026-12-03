import type { EquipoCategoria, TipoEquipoBaja, TipoMontajeCamara } from "@/lib/database.types";
import { DATOS_BATERIA_VACIOS, type DatosBateria } from "@/lib/baterias/types";

/** Fotos de materiales/equipos que se mandan juntas a la IA en una sola lectura (mismo criterio que Equipos Individuales). */
export const MATERIAL_FOTO_IA_MAX = 10;

/** Fotos del remito (puede tener varias páginas, o convenir reintentar una que salió borrosa) — se mandan todas juntas a la IA en una sola lectura. */
export const REMITO_FOTO_MAX = 8;

/**
 * Categorías que existen TANTO en equipos sueltos (`EquipoCategoria`) como
 * dentro de un rack (`RackCategoriaEquipo`) — ahí es donde tiene sentido
 * preguntar "¿va dentro de un rack ya registrado?", para no terminar con el
 * mismo switch/UPS duplicado en `equipos` Y en `rack_equipamientos`. "otro"
 * queda afuera a propósito: es demasiado genérica, preguntaría de más.
 */
export const CATEGORIAS_POSIBLES_EN_RACK: EquipoCategoria[] = ["switch", "ups", "banco_baterias"];

export interface MaterialInformeItem {
  categoriaEquipo: EquipoCategoria;
  descripcion: string;
  marcaModelo: string;
  numeroSerie: string;
  etiquetaYpf: string;
  cantidad: number;
  consumoPromedioW: number | null;
  consumoMaxW: number | null;
  /** Solo tiene sentido si categoriaEquipo === "camara_cctv" — ver CATEGORIAS_POSIBLES_EN_RACK para el mismo criterio de "solo aplica a una categoría puntual". */
  tipoMontaje: TipoMontajeCamara | null;
  alturaMontajeM: number | null;
  comentario: string;
  /** Baterías / potencia (banco, UPS, rectificador) — ver lib/baterias. Viene del lote o de la lectura con IA. */
  bateria: DatosBateria;
  revisar: boolean;
  /** Si está elegido, el alta va a `rack_equipamientos` (en ese rack) en vez de a `equipos` — ver CATEGORIAS_POSIBLES_EN_RACK. */
  rackId: string | null;
  /**
   * Si viene de un lote de materiales (Materiales → Lotes): la línea del lote que se usa. Al guardar el informe
   * se descuenta de su saldo; el equipo del sitio se crea recién ahí.
   */
  loteLineaId: string | null;
  /** Solo para mostrar: N° del lote y cuánto saldo tenía la línea cuando se agregó. */
  loteNumero: string | null;
  loteSaldo: number | null;
  /** Si está elegido, este material reemplaza al equipo indicado — dispara la baja automática del viejo al guardar. */
  reemplazaEquipoId: string | null;
  reemplazaTipo: TipoEquipoBaja | null;
  /** Solo para mostrar en el picker ya elegido, sin tener que re-resolver. */
  reemplazaTexto: string | null;
  /** Foto puntual (ya redimensionada a JPEG) cargada cuando "Verificar instalación" no encontró este material en las fotos generales. */
  fotoConfirmacion: Blob | null;
  /**
   * Solo transitorio en el form (no se persiste): sugerencia de la IA sobre
   * si el modelo identificado parece viejo/discontinuado — a modo de aviso
   * para evaluar un reemplazo por obsolescencia, nunca una afirmación.
   */
  posibleObsolescencia: string | null;
}

export const MATERIAL_INFORME_BASE: Omit<MaterialInformeItem, "descripcion" | "revisar"> = {
  categoriaEquipo: "otro",
  marcaModelo: "",
  numeroSerie: "",
  etiquetaYpf: "",
  cantidad: 1,
  consumoPromedioW: null,
  consumoMaxW: null,
  tipoMontaje: null,
  alturaMontajeM: null,
  comentario: "",
  bateria: DATOS_BATERIA_VACIOS,
  rackId: null,
  loteLineaId: null,
  loteNumero: null,
  loteSaldo: null,
  reemplazaEquipoId: null,
  reemplazaTipo: null,
  reemplazaTexto: null,
  fotoConfirmacion: null,
  posibleObsolescencia: null,
};

/**
 * Una línea del remito leída por IA (o cargada a mano): lo que el depósito
 * dice que se entregó. `cantidadSobrante` arranca en 0 — se ajusta si parte
 * (o todo) de esa línea no se usó/instaló; lo que quede con sobrante > 0 se
 * convierte en la devolución automática a depósito al guardar el informe.
 */
export interface RemitoItem {
  descripcion: string;
  cantidadEsperada: number;
  cantidadSobrante: number;
  /** Foto puntual (ya redimensionada a JPEG) cargada cuando "Verificar instalación" no encontró este material en las fotos generales. */
  fotoConfirmacion: Blob | null;
}
