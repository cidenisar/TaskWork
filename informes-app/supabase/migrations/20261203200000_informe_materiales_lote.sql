-- Qué lote de materiales (MAT-AAAA-NNNN) aportó cada material usado en un informe.
-- lote_numero queda como dato propio (no solo como vínculo) para que el informe lo siga mostrando aunque el
-- lote se edite o se elimine; lote_linea_id es una referencia blanda (sin FK) por la misma razón.
alter table public.informe_materiales
  add column lote_numero text,
  add column lote_linea_id uuid;
