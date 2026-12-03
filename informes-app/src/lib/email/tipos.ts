/**
 * Tipos de PDF / informe que la app manda por mail. Cada destinatario de
 * Configuración → Emails de envío puede recibir todos o solo algunos
 * (`config_emails_envio.tipos`: null = todos, array = solo esos).
 */
export const TIPOS_EMAIL = [
  { id: "informe_tecnico", label: "Informe Técnico" },
  { id: "equipos", label: "Equipos individuales" },
  { id: "tableros", label: "Tableros (relevamiento)" },
  { id: "tableros_mantenimiento", label: "Mantenimiento de tableros" },
  { id: "salas", label: "Salas / Shelters" },
  { id: "torres", label: "Torres de comunicación" },
  { id: "racks", label: "Racks" },
  { id: "riesgo_viaje", label: "Riesgo de Viaje" },
  { id: "rendicion_gastos", label: "Rendición de Gastos" },
  { id: "service_vehiculo", label: "Service de vehículo" },
  { id: "entrega_deposito", label: "Entrega a Depósito" },
  { id: "mantenimiento_equipamiento", label: "Mantenimiento de equipamiento" },
  { id: "baja_equipamiento", label: "Baja de equipamiento" },
  { id: "resumen_tareas", label: "Resumen semanal de tareas (lunes)" },
] as const;

export type TipoEmail = (typeof TIPOS_EMAIL)[number]["id"];

const IDS = new Set<string>(TIPOS_EMAIL.map((t) => t.id));

/** ¿Este destinatario recibe el tipo dado? null = recibe todos. */
export function emailAplicaATipo(tipos: string[] | null | undefined, tipo: TipoEmail): boolean {
  return tipos == null || tipos.includes(tipo);
}

/** Deja solo ids válidos y sin repetir, en el orden del catálogo. Si están todos, devuelve null (= todos, y los tipos que se agreguen después también le llegan). */
export function normalizarTipos(tipos: readonly string[]): string[] | null {
  const elegidos = new Set(tipos.filter((t) => IDS.has(t)));
  if (elegidos.size === TIPOS_EMAIL.length) return null;
  return TIPOS_EMAIL.map((t) => t.id).filter((id) => elegidos.has(id));
}
