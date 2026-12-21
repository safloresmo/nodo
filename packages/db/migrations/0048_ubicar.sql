-- Ubicar casas (docs/adr/0016-ubicar.md): una colección con campos numéricos `lat` y `lng` y algún texto en `direccion`, `colonia`,
-- `municipio` o `zona` se geocodifica al guardar, en segundo plano, con OpenStreetMap. Ninguna tabla tiene permisos ni políticas
-- para `nodo_app`: solo se tocan por funciones `security definer`.
--   ubicaciones_cache  el resultado de cada consulta de una persona (para no repetirla; un «sin resultado» dura 7 días)
--   ubicar_pedidas     cada trabajo pedido, para el tope por hora
--   ubicar_reloj       la última petición a Nominatim de toda la instalación (1 por segundo)

create table ubicaciones_cache (
  user_id  uuid not null references profiles (user_id) on delete cascade,
  consulta text not null check (length(consulta) <= 400),
  hallada  boolean not null,
  lat      double precision,
  lng      double precision,
  en       timestamptz not null default now(),
  primary key (user_id, consulta)
);

create table ubicar_pedidas (
  user_id uuid not null references profiles (user_id) on delete cascade,
  en      timestamptz not null default now()
);
create index ubicar_pedidas_persona on ubicar_pedidas (user_id, en);

create table ubicar_reloj (
  una    boolean primary key default true check (una),
  ultima timestamptz not null default now()
);
insert into ubicar_reloj default values;

do $$
declare t text;
begin
  foreach t in array array['ubicaciones_cache', 'ubicar_pedidas', 'ubicar_reloj'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
  end loop;
end $$;

-- ¿Esta colección sigue la convención? Campos lat y lng numéricos.
create function app.coleccion_ubicable(p_coleccion uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from collections c where c.id = p_coleccion and not c.archived
    and c.schema -> 'campos' -> 'lat' ->> 'tipo' = 'numero' and c.schema -> 'campos' -> 'lng' ->> 'tipo' = 'numero')
$$;

-- ¿Este dato pide ubicarse? Falta lat o lng y hay texto de dónde sacarlo.
create function app.dato_sin_ubicar(p_data jsonb) returns boolean
language sql immutable
as $$
  select (nullif(p_data ->> 'lat', '') is null or nullif(p_data ->> 'lng', '') is null)
     and (nullif(btrim(p_data ->> 'direccion'), '') is not null or nullif(btrim(p_data ->> 'colonia'), '') is not null
          or nullif(btrim(p_data ->> 'municipio'), '') is not null or nullif(btrim(p_data ->> 'zona'), '') is not null)
$$;

-- Encola el trabajo de un registro. Tope: 60 por hora por persona; pasado, se programa al ritmo del tope (1 por minuto).
create function app.ubicar_solicitar(p_registro uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); cuando timestamptz := now();
begin
  if me is null then return false; end if;
  if not exists (select 1 from records r where r.id = p_registro and app.can(r.area_id, 'write')) then return false; end if;
  if (select count(*) from ubicar_pedidas where user_id = me and en > now() - interval '1 hour') >= 60 then
    cuando := greatest(now(), (select max(en) from ubicar_pedidas where user_id = me)) + interval '1 minute';
  end if;
  insert into ubicar_pedidas (user_id, en) values (me, cuando);
  insert into jobs (kind, user_id, key, run_at) values ('ubicar', me, 'ubicar:' || p_registro, cuando)
  on conflict (kind, user_id, key) do update
    set state = 'pending', run_at = excluded.run_at, attempts = 0, locked_until = null, last_error = null, finished_at = null
    where jobs.state in ('done', 'failed');
  return true;
end $$;

-- Al guardar un registro de una colección ubicable. Un fallo aquí se traga: ubicar es un adorno y nunca impide guardar.
create function app.ubicar_del_registro() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or new.archived or not app.dato_sin_ubicar(new.data) then return new; end if;
  begin
    if app.coleccion_ubicable(new.collection_id) then perform app.ubicar_solicitar(new.id); end if;
  exception when others then
    raise warning 'ubicar: no se pudo anotar un registro (%)', sqlstate;
  end;
  return new;
end $$;

create trigger records_ubicar after insert or update of data on records
  for each row execute function app.ubicar_del_registro();

-- ---------------------------------------------------------------- lo que hace el trabajo (corre como la persona que pidió)

-- Turno para pedir a Nominatim: devuelve cuántos milisegundos esperar para respetar 1 petición por segundo en toda la instalación.
create function app.ubicar_turno() returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare siguiente timestamptz;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select greatest(now(), ultima + interval '1 second') into siguiente from ubicar_reloj for update;
  update ubicar_reloj set ultima = siguiente;
  return ceil(extract(epoch from (siguiente - now())) * 1000)::integer;
end $$;

-- Lo que ya se consultó: lo hallado vale siempre; un «sin resultado», 7 días.
create function app.ubicar_cache(p_consulta text) returns table (hallada boolean, lat double precision, lng double precision)
language sql stable security definer set search_path = public, pg_temp
as $$
  select c.hallada, c.lat, c.lng from ubicaciones_cache c
  where c.user_id = app.user_id() and app.key_id() is null and c.consulta = p_consulta and (c.hallada or c.en > now() - interval '7 days')
$$;

create function app.ubicar_guardar(p_consulta text, p_lat double precision, p_lng double precision) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  insert into ubicaciones_cache (user_id, consulta, hallada, lat, lng) values (app.user_id(), p_consulta, p_lat is not null, p_lat, p_lng)
  on conflict (user_id, consulta) do update set hallada = excluded.hallada, lat = excluded.lat, lng = excluded.lng, en = now();
end $$;

-- ---------------------------------------------------------------- limpieza: también se barren los topes de ubicar

create or replace function app.imagenes_limpiar(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a integer; b integer; c integer; d integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  delete from imagenes i where i.creada_en < p_now - interval '1 day'
    and not exists (select 1 from imagenes_de_registro g where g.huella = i.huella)
    and not exists (select 1 from vistas_de_enlace v where v.imagen_huella = i.huella);
  get diagnostics a = row_count;
  delete from imagenes_pedidas where en < p_now - interval '2 hours';
  get diagnostics b = row_count;
  delete from vistas_pedidas where en < p_now - interval '2 hours';
  get diagnostics c = row_count;
  delete from ubicar_pedidas where en < p_now - interval '2 hours';
  get diagnostics d = row_count;
  return a + b + c + d;
end $$;

-- ---------------------------------------------------------------- los registros que ya existen, a nombre del dueño del espacio

insert into jobs (kind, user_id, key, run_at)
select 'ubicar', m.user_id, 'ubicar:' || r.id, now()
  from records r
  join memberships m on m.workspace_id = r.workspace_id and m.role = 'owner'
 where not r.archived and app.coleccion_ubicable(r.collection_id) and app.dato_sin_ubicar(r.data)
on conflict (kind, user_id, key) do nothing;
