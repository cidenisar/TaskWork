import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { emailAplicaATipo, type TipoEmail } from "./tipos";

/**
 * Lista de destinatarios que reciben un tipo de PDF por mail — Configuración
 * → Emails de envío: interruptor `config_general.auto_enviar_email` + lista
 * `config_emails_envio`, donde cada dirección recibe todos los tipos
 * (`tipos` null) o solo los que se le marcaron (ver `tipos.ts`). Lo usan
 * todos los módulos que generan un PDF al crear/cerrar un registro.
 * Devuelve [] si el interruptor está apagado, ningún destinatario activo
 * recibe ese tipo, o falta configurar GMAIL_USER/GMAIL_APP_PASSWORD en el
 * servidor — en cualquiera de esos casos, el llamador simplemente no manda
 * nada (nunca corta el flujo).
 */
export async function obtenerDestinatariosAutoEnvio(supabase: SupabaseClient<Database>, tipo: TipoEmail): Promise<string[]> {
  if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) return [];

  const { data: config } = await supabase.from("config_general").select("auto_enviar_email").eq("id", 1).single();
  if (!config?.auto_enviar_email) return [];

  const { data: emails } = await supabase.from("config_emails_envio").select("email, tipos").eq("activo", true);
  return (emails ?? []).filter((e) => emailAplicaATipo(e.tipos, tipo)).map((e) => e.email);
}
