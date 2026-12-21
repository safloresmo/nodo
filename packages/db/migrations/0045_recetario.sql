-- Recetario público (docs/adr/0015-recetario-publico.md): las primeras tablas de Nodo que cruzan cuentas. No llevan workspace_id ni
-- son registros: quien agrega el Recetario (una fila en recetario_miembros) ve las recetas de todos los demás miembros. Solo se agregan
-- tablas y funciones.
--   recetario_miembros   quién agregó el Recetario
--   recetas              las recetas; sin DELETE para nodo_app: archivar es lo único que existe
--   recetas_favoritas    lo que cada quien guardó
--   recetas_reportes     un reporte por persona y receta; solo los ve quien administra la instalación (el operador)

create function app.sin_acentos(t text) returns text language sql immutable parallel safe
as $$ select translate(lower(t), 'áàäâéèëêíìïîóòöôúùüûñ', 'aaaaeeeeiiiioooouuuun') $$;

create function app.ingredientes_validos(p jsonb) returns boolean language sql immutable
as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) <= 60 and not exists (
    select 1 from jsonb_array_elements(p) e
    where jsonb_typeof(e) <> 'object'
      or jsonb_typeof(e -> 'nombre') is distinct from 'string' or length(btrim(e ->> 'nombre')) not between 1 and 120
      or (e ? 'cantidad' and jsonb_typeof(e -> 'cantidad') not in ('number', 'null'))
      or (e ? 'unidad' and (jsonb_typeof(e -> 'unidad') not in ('string', 'null') or length(e ->> 'unidad') > 30)))
$$;

create function app.pasos_validos(p jsonb) returns boolean language sql immutable
as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) <= 40 and not exists (
    select 1 from jsonb_array_elements(p) e where jsonb_typeof(e) <> 'string' or length(e #>> '{}') not between 1 and 1000)
$$;

-- El texto que se busca: nombre, cocina, ingredientes y etiquetas, sin acentos (unaccent no está instalada).
create function app.receta_texto(nombre text, cocina text, ingredientes jsonb, etiquetas text[]) returns text language sql immutable
as $$
  select app.sin_acentos(concat_ws(' ', nombre, cocina, array_to_string(etiquetas, ' '),
    (select string_agg(e ->> 'nombre', ' ') from jsonb_array_elements(ingredientes) e)))
$$;

create table recetario_miembros (
  user_id uuid primary key references profiles (user_id) on delete cascade,
  desde   timestamptz not null default now()
);

create table recetas (
  id                  uuid primary key default uuidv7(),
  autor_id            uuid not null references profiles (user_id) on delete cascade,
  nombre              text not null check (length(btrim(nombre)) between 1 and 120),
  foto_huella         text references imagenes (huella),
  porciones           integer not null default 1 check (porciones between 1 and 100),
  minutos_preparacion integer not null default 0 check (minutos_preparacion between 0 and 1440),
  minutos_coccion     integer not null default 0 check (minutos_coccion between 0 and 1440),
  dificultad          text not null default 'facil' check (dificultad in ('facil', 'media', 'dificil')),
  tipo_comida         text not null check (tipo_comida in ('desayuno', 'comida', 'cena', 'postre', 'botana', 'bebida')),
  cocina              text check (length(cocina) <= 60),
  etiquetas           text[] not null default '{}' check (cardinality(etiquetas) <= 12),
  ingredientes        jsonb not null default '[]' check (app.ingredientes_validos(ingredientes)),
  pasos               jsonb not null default '[]' check (app.pasos_validos(pasos)),
  archivada           boolean not null default false,
  version             integer not null default 1,
  guardadas           integer not null default 0,
  creada_en           timestamptz not null default now(),
  actualizada_en      timestamptz not null default now(),
  busqueda            tsvector generated always as (to_tsvector('spanish', app.receta_texto(nombre, cocina, ingredientes, etiquetas))) stored
);
create index recetas_busqueda on recetas using gin (busqueda);
create index recetas_autor on recetas (autor_id);
create index recetas_tipo_comida on recetas (tipo_comida);

create table recetas_favoritas (
  user_id   uuid not null references profiles (user_id) on delete cascade,
  receta_id uuid not null references recetas (id) on delete cascade,
  primary key (user_id, receta_id)
);
create index recetas_favoritas_receta on recetas_favoritas (receta_id);

create table recetas_reportes (
  receta_id uuid not null references recetas (id) on delete cascade,
  user_id   uuid not null references profiles (user_id) on delete cascade,
  motivo    text not null check (motivo in ('spam', 'ofensivo', 'no_es_receta', 'otro')),
  detalle   text check (length(detalle) <= 500),
  creado    timestamptz not null default now(),
  atendido  boolean not null default false,
  primary key (receta_id, user_id)
);

do $$
declare t text;
begin
  foreach t in array array['recetario_miembros', 'recetas', 'recetas_favoritas', 'recetas_reportes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- quién puede

-- Quien administra la instalación: el operador (profiles.is_operator, migración 0004), solo con sesión.
create function app.es_admin_instalacion() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select app.user_id() is not null and app.key_id() is null and app.is_operator() $$;

-- Ser miembro del Recetario y, con llave, tener `p_nivel` sobre un área suya de Recetario (ADR 0015).
create function app.recetario_puede(p_nivel access_level) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select app.user_id() is not null
    and exists (select 1 from recetario_miembros m where m.user_id = app.user_id())
    and (app.key_id() is null or exists (select 1 from areas a where a.module = 'recetario' and not a.archived and app.can(a.id, p_nivel)))
$$;

create policy miembros_propia on recetario_miembros for select using (user_id = app.user_id());
create policy miembros_alta on recetario_miembros for insert with check (user_id = app.user_id() and app.key_id() is null);
create policy miembros_baja on recetario_miembros for delete using (user_id = app.user_id() and app.key_id() is null);

create policy recetas_ver on recetas for select
  using (app.recetario_puede('read') and (not archivada or autor_id = app.user_id()));
create policy recetas_crear on recetas for insert
  with check (autor_id = app.user_id() and app.recetario_puede('write'));
create policy recetas_cambiar on recetas for update
  using (autor_id = app.user_id() and app.recetario_puede('write'))
  with check (autor_id = app.user_id() and app.recetario_puede('write'));

create policy favoritas_ver on recetas_favoritas for select using (user_id = app.user_id() and app.recetario_puede('read'));
create policy favoritas_guardar on recetas_favoritas for insert
  with check (user_id = app.user_id() and app.recetario_puede('write') and exists (select 1 from recetas r where r.id = receta_id));
create policy favoritas_quitar on recetas_favoritas for delete using (user_id = app.user_id() and app.recetario_puede('write'));

create policy reportes_crear on recetas_reportes for insert
  with check (user_id = app.user_id() and app.recetario_puede('write') and exists (select 1 from recetas r where r.id = receta_id));
create policy reportes_ver on recetas_reportes for select using (app.es_admin_instalacion());
create policy reportes_atender on recetas_reportes for update using (app.es_admin_instalacion()) with check (app.es_admin_instalacion());

grant select, insert, delete on recetario_miembros to nodo_app;
grant select, insert on recetas to nodo_app;
grant update (nombre, porciones, minutos_preparacion, minutos_coccion, dificultad, tipo_comida, cocina, etiquetas, ingredientes, pasos, archivada) on recetas to nodo_app;
grant select, insert, delete on recetas_favoritas to nodo_app;
grant select, insert on recetas_reportes to nodo_app;
grant update (atendido) on recetas_reportes to nodo_app;

-- versión y fecha suben con cada cambio de la receta; el conteo de guardadas (que nadie más puede contar por RLS) lo lleva un disparador
create function app.recetas_versionar() returns trigger language plpgsql as $$
begin
  if new.guardadas = old.guardadas then
    new.version := old.version + 1;
    new.actualizada_en := now();
  end if;
  return new;
end $$;
create trigger recetas_versionar before update on recetas for each row execute function app.recetas_versionar();

create function app.recetas_contar() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then update recetas set guardadas = guardadas + 1 where id = new.receta_id;
  else update recetas set guardadas = greatest(guardadas - 1, 0) where id = old.receta_id; end if;
  return null;
end $$;
create trigger recetas_contar after insert or delete on recetas_favoritas for each row execute function app.recetas_contar();

-- ---------------------------------------------------------------- lo que se ve del autor

-- Solo el nombre y si tiene foto de perfil, y solo del autor de una receta que quien pregunta puede ver.
create function app.autor_de_receta(p_usuario uuid) returns table (nombre text, tiene_foto boolean)
language sql stable security definer set search_path = public, pg_temp
as $$
  select p.name, exists (select 1 from fotos_de_perfil f where f.user_id = p.user_id)
  from profiles p
  where p.user_id = p_usuario and app.recetario_puede('read')
    and exists (select 1 from recetas r where r.autor_id = p.user_id and (not r.archivada or r.autor_id = app.user_id()))
$$;

-- ---------------------------------------------------------------- foto de la receta (en `imagenes`, una vez por huella)

-- Responde 'ok', 'no_existe' (no es tu receta), 'sin_permiso' o 'cuota' (mismo tope por persona que las fotos de los registros).
create function app.receta_foto_poner(p_receta uuid, p_tipo text, p_ancho integer, p_alto integer, p_datos bytea, p_tope bigint) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); h text := encode(sha256(p_datos), 'hex'); usado bigint; ya boolean;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  if not app.recetario_puede('write') then return 'sin_permiso'; end if;
  perform pg_advisory_xact_lock(hashtextextended('imagenes:' || me::text, 35));
  if not exists (select 1 from recetas where id = p_receta and autor_id = me) then return 'no_existe'; end if;
  select exists (select 1 from imagenes_de_registro where user_id = me and huella = h) or exists (select 1 from recetas where autor_id = me and foto_huella = h) into ya;
  if not ya then
    select coalesce(sum(i.tamano), 0) into usado from imagenes i where i.huella in
      (select huella from imagenes_de_registro where user_id = me and huella is not null union select foto_huella from recetas where autor_id = me and foto_huella is not null);
    if usado + octet_length(p_datos) > p_tope then return 'cuota'; end if;
  end if;
  insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values (h, p_tipo, p_ancho, p_alto, octet_length(p_datos), p_datos) on conflict (huella) do nothing;
  update recetas set foto_huella = h where id = p_receta;
  return 'ok';
end $$;

create function app.receta_foto(p_receta uuid) returns table (huella text, tipo text, datos bytea)
language sql stable security definer set search_path = public, pg_temp
as $$
  select i.huella, i.tipo, i.datos from recetas r join imagenes i on i.huella = r.foto_huella
  where r.id = p_receta and app.recetario_puede('read') and (not r.archivada or r.autor_id = app.user_id())
$$;

-- La limpieza de imágenes no borra la foto de una receta.
create or replace function app.imagenes_limpiar(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a integer; b integer; c integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  delete from imagenes i where i.creada_en < p_now - interval '1 day'
    and not exists (select 1 from imagenes_de_registro g where g.huella = i.huella)
    and not exists (select 1 from vistas_de_enlace v where v.imagen_huella = i.huella)
    and not exists (select 1 from recetas r where r.foto_huella = i.huella);
  get diagnostics a = row_count;
  delete from imagenes_pedidas where en < p_now - interval '2 hours';
  get diagnostics b = row_count;
  delete from vistas_pedidas where en < p_now - interval '2 hours';
  get diagnostics c = row_count;
  return a + b + c;
end $$;

-- ---------------------------------------------------------------- reportar

-- Anota el reporte (uno por persona y receta) y encola un aviso push para cada administrador. Responde 'ok', 'repetido' o 'no_existe'.
create function app.receta_reportar(p_receta uuid, p_motivo text, p_detalle text) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id();
begin
  if me is null or not app.recetario_puede('write') then raise exception 'sin permiso' using errcode = '42501'; end if;
  if not exists (select 1 from recetas r where r.id = p_receta and (not r.archivada or r.autor_id = me)) then return 'no_existe'; end if;
  insert into recetas_reportes (receta_id, user_id, motivo, detalle) values (p_receta, me, p_motivo, p_detalle) on conflict do nothing;
  if not found then return 'repetido'; end if;
  insert into jobs (kind, user_id, key)
  select 'aviso_reporte', p.user_id, 'reporte:' || p_receta || ':' || me from profiles p where p.is_operator
  on conflict (kind, user_id, key) do nothing;
  return 'ok';
end $$;
