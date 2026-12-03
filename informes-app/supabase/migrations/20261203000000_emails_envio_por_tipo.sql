-- Cada destinatario de mail puede recibir solo ciertos tipos de PDF/informe.
-- null = todos los tipos (el comportamiento de siempre: los destinatarios que
-- ya estaban cargados siguen recibiendo todo). Un array = solo esos tipos
-- (ids de src/lib/email/tipos.ts); un array vacío = no recibe ninguno.
alter table public.config_emails_envio add column tipos text[];
