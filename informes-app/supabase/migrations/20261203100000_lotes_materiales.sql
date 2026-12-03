-- Lotes de materiales: lo que se saca del depósito con un remito se da de alta
-- como UN lote con número (MAT-AAAA-NNNN) y nombre. Cada línea lleva cuánto se
-- sacó, cuánto se usó en informes y cuánto se devolvió; el saldo es la
-- diferencia. Los equipos del sitio se crean recién cuando un informe usa la
-- línea (antes cada línea nacía como un equipo suelto aunque no se instalara).
-- Las escrituras las hace la app con service role (con control de rol en el
-- código); la lectura es para cualquier usuario autenticado, porque cualquier
-- técnico puede usar o devolver un lote de la cuadrilla.

create table public.lotes_materiales_contador (
  anio integer primary key,
  ultimo integer not null default 0
);
alter table public.lotes_materiales_contador enable row level security;

create or replace function public.siguiente_numero_lote_materiales()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_anio integer := extract(year from now())::integer;
  v_n integer;
begin
  insert into public.lotes_materiales_contador (anio, ultimo) values (v_anio, 1)
  on conflict (anio) do update set ultimo = public.lotes_materiales_contador.ultimo + 1
  returning ultimo into v_n;
  return 'MAT-' || v_anio || '-' || lpad(v_n::text, 4, '0');
end;
$$;
revoke all on function public.siguiente_numero_lote_materiales() from public;
grant execute on function public.siguiente_numero_lote_materiales() to service_role;

create table public.lotes_materiales (
  id uuid primary key default gen_random_uuid(),
  numero_generacion text not null unique,
  nombre text not null,
  ubicacion_id uuid references public.ubicaciones(id) on delete set null,
  fecha date not null,
  remito_numero text,
  fotos_remito_urls text[],
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create index lotes_materiales_created_at_idx on public.lotes_materiales (created_at desc);
create index lotes_materiales_ubicacion_idx on public.lotes_materiales (ubicacion_id);

create table public.lote_material_lineas (
  id uuid primary key default gen_random_uuid(),
  lote_id uuid not null references public.lotes_materiales(id) on delete cascade,
  orden integer not null default 0,
  categoria_equipo public.equipo_categoria not null default 'otro',
  descripcion text not null,
  marca_modelo text,
  numero_serie text,
  etiqueta_ypf text,
  cantidad_sacada integer not null,
  cantidad_usada integer not null default 0,
  cantidad_devuelta integer not null default 0,
  consumo_promedio_w numeric,
  consumo_max_w numeric,
  tipo_montaje public.tipo_montaje_camara,
  altura_montaje_m numeric,
  -- Baterías / potencia (DatosBateria de lib/baterias) tal como la IA o el técnico la cargaron.
  bateria jsonb,
  constraint lote_linea_cantidades_check check (
    cantidad_sacada > 0 and cantidad_usada >= 0 and cantidad_devuelta >= 0
    and cantidad_usada + cantidad_devuelta <= cantidad_sacada
  )
);
create index lote_material_lineas_lote_idx on public.lote_material_lineas (lote_id, orden);

alter table public.lotes_materiales enable row level security;
alter table public.lote_material_lineas enable row level security;
create policy "lotes_materiales_select" on public.lotes_materiales for select using ((select auth.uid()) is not null);
create policy "lote_material_lineas_select" on public.lote_material_lineas for select using ((select auth.uid()) is not null);

-- Lo que hoy figura como "alta pendiente" (equipos sin informe, con fecha de alta)
-- pasa a un lote "Altas anteriores" por técnico y sitio, y deja de ser un equipo del sitio.
do $$
declare
  g record;
  v_lote uuid;
  v_num text;
begin
  for g in
    select created_by, ubicacion_id, min(fecha_alta) as fecha
    from public.equipos
    where informe_instalacion_id is null and fecha_alta is not null and estado = 'activo'
      and not exists (select 1 from public.informe_materiales im where im.equipo_id = equipos.id)
      and not exists (select 1 from public.equipo_relevamiento_lecturas l where l.equipo_id = equipos.id)
    group by created_by, ubicacion_id
  loop
    v_num := public.siguiente_numero_lote_materiales();
    insert into public.lotes_materiales (numero_generacion, nombre, ubicacion_id, fecha, created_by)
    values (v_num, 'Altas anteriores', g.ubicacion_id, g.fecha, g.created_by)
    returning id into v_lote;

    insert into public.lote_material_lineas
      (lote_id, orden, categoria_equipo, descripcion, marca_modelo, numero_serie, etiqueta_ypf, cantidad_sacada,
       consumo_promedio_w, consumo_max_w, tipo_montaje, altura_montaje_m)
    select v_lote, row_number() over (order by e.fecha_alta, e.created_at), e.categoria_equipo, e.texto, e.marca_modelo,
           e.numero_serie, e.etiqueta_ypf, greatest(coalesce(e.cantidad, 1), 1),
           e.consumo_promedio_w, e.consumo_max_w, e.tipo_montaje, e.altura_montaje_m
    from public.equipos e
    where e.created_by = g.created_by and e.ubicacion_id = g.ubicacion_id
      and e.informe_instalacion_id is null and e.fecha_alta is not null and e.estado = 'activo'
      and not exists (select 1 from public.informe_materiales im where im.equipo_id = e.id)
      and not exists (select 1 from public.equipo_relevamiento_lecturas l where l.equipo_id = e.id);

    delete from public.equipos e
    where e.created_by = g.created_by and e.ubicacion_id = g.ubicacion_id
      and e.informe_instalacion_id is null and e.fecha_alta is not null and e.estado = 'activo'
      and not exists (select 1 from public.informe_materiales im where im.equipo_id = e.id)
      and not exists (select 1 from public.equipo_relevamiento_lecturas l where l.equipo_id = e.id);
  end loop;
end $$;
