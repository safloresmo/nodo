-- «Recuerdos»: una línea al día, con una foto si se quiere, para contestar «¿qué pasó un día como hoy?». Es solo de quien lo escribió,
-- también dentro de un espacio compartido, y no cuelga de un área. Una llave, una conexión o el operador no lo ven ni lo cambian
-- mientras la persona no abra «Recuerdos» a sus llaves y conexiones (`memory_settings`), y aun entonces solo una llave o una
-- conexión OAuth suyas: un widget, un enlace público o un aviso a otra dirección nunca. La foto solo se sube y se ve con sesión.
-- Solo añade tablas y funciones, y amplía las dos que cuentan y limpian fotos.

create table memory_settings (
  user_id      uuid primary key references profiles (user_id) on delete cascade,
  open_to_keys boolean not null default false,
  -- el recordatorio de la noche es opcional y arranca apagado
  remind       boolean not null default false,
  updated_at   timestamptz not null default now()
);

create function app.recuerdos_visibles() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select app.user_id() is not null and (
    app.key_id() is null
    or (app.key_is_person() and coalesce((select s.open_to_keys from memory_settings s where s.user_id = app.user_id()), false))
  )
$$;

-- Un día, una línea: escribir otra vez el mismo día la corrige.
create table memories (
  id         uuid primary key default uuidv7(),
  user_id    uuid not null references profiles (user_id) on delete cascade,
  day        date not null check (day between date '1900-01-01' and date '2200-01-01'),
  body       text not null check (char_length(body) between 1 and 280),
  version    integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, day)
);

-- La foto de un día: una por día, en `imagenes` (una vez por huella). Como `gift_photos` (0064): sin permisos para `nodo_app`, solo
-- por las funciones de abajo y solo para quien la puso, nunca con una llave.
create table memory_photos (
  memory_id uuid primary key references memories (id) on delete cascade,
  user_id   uuid not null references profiles (user_id) on delete cascade,
  huella    text not null references imagenes (huella),
  creada_en timestamptz not null default now()
);
create index memory_photos_huella on memory_photos (huella);
create index memory_photos_persona on memory_photos (user_id);

do $$
declare t text;
begin
  foreach t in array array['memory_settings', 'memories', 'memory_photos'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
  end loop;
end $$;

grant select, insert, update on memory_settings to nodo_app;
grant select, insert, update, delete on memories to nodo_app;
-- Solo la persona, con sesión, cambia si Recuerdos se abre a sus llaves.
create policy memory_settings_own on memory_settings for all using (user_id = app.user_id() and app.key_id() is null) with check (user_id = app.user_id() and app.key_id() is null);
create policy memories_own on memories for all using (user_id = app.user_id() and app.recuerdos_visibles()) with check (user_id = app.user_id() and app.recuerdos_visibles());

-- ---------------------------------------------------------------- fotos

-- Las huellas que cuentan para el tope de espacio de la persona: lo de antes (0064) y las fotos de Recuerdos.
create or replace function app.fotos_de_persona(p_sin_ticket uuid default null) returns setof text
language sql stable security definer set search_path = public, pg_temp
as $$
  select huella from imagenes_de_registro where user_id = app.user_id() and huella is not null
  union select imagen_huella from vistas_de_enlace where user_id = app.user_id() and imagen_huella is not null
  union select foto_huella from recetas where autor_id = app.user_id() and foto_huella is not null
  union select huella from tickets where user_id = app.user_id() and registro_id is distinct from p_sin_ticket
  union select huella from gift_photos where user_id = app.user_id()
  union select huella from memory_photos where user_id = app.user_id()
$$;

-- Pone o cambia la foto de un día propio. 'ok', 'no_existe' o 'cuota'. Solo una persona con sesión.
create function app.recuerdo_foto_poner(p_ref uuid, p_tipo text, p_ancho integer, p_alto integer, p_datos bytea, p_tope bigint) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); h text := encode(sha256(p_datos), 'hex'); usado bigint; ya boolean;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('imagenes:' || me::text, 35));
  if not exists (select 1 from memories where id = p_ref and user_id = me) then return 'no_existe'; end if;
  select h in (select app.fotos_de_persona()) into ya;
  if not ya then
    select coalesce(sum(i.tamano), 0) into usado from imagenes i where i.huella in (select app.fotos_de_persona());
    if usado + octet_length(p_datos) > p_tope then return 'cuota'; end if;
  end if;
  insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values (h, p_tipo, p_ancho, p_alto, octet_length(p_datos), p_datos) on conflict (huella) do nothing;
  insert into memory_photos (memory_id, user_id, huella) values (p_ref, me, h)
  on conflict (memory_id) do update set huella = excluded.huella, creada_en = now();
  return 'ok';
end $$;

create function app.recuerdo_foto_de(p_ref uuid) returns table (huella text, tipo text, ancho integer, alto integer, datos bytea)
language sql stable security definer set search_path = public, pg_temp
as $$
  select i.huella, i.tipo, i.ancho, i.alto, i.datos
  from memory_photos f join imagenes i on i.huella = f.huella
  where f.memory_id = p_ref and f.user_id = app.user_id() and app.key_id() is null
$$;

create function app.recuerdo_foto_quitar(p_ref uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  delete from memory_photos where memory_id = p_ref and user_id = app.user_id();
  return found;
end $$;

-- Los días propios que tienen foto, para pintarlos sin pedirlas una por una. Una llave nunca las ve.
create function app.recuerdo_fotos_propias() returns table (memory_id uuid, creada_en timestamptz)
language sql stable security definer set search_path = public, pg_temp
as $$
  select memory_id, creada_en from memory_photos where user_id = app.user_id() and app.key_id() is null
$$;

-- La limpieza de fotos huérfanas (0064) no borra una huella que la foto de un día usa.
create or replace function app.imagenes_limpiar(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a integer; b integer; c integer; d integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  delete from imagenes i where i.creada_en < p_now - interval '1 day'
    and not exists (select 1 from imagenes_de_registro g where g.huella = i.huella)
    and not exists (select 1 from vistas_de_enlace v where v.imagen_huella = i.huella)
    and not exists (select 1 from recetas r where r.foto_huella = i.huella)
    and not exists (select 1 from tickets t where t.huella = i.huella)
    and not exists (select 1 from gift_photos f where f.huella = i.huella)
    and not exists (select 1 from memory_photos m where m.huella = i.huella);
  get diagnostics a = row_count;
  delete from imagenes_pedidas where en < p_now - interval '2 hours';
  get diagnostics b = row_count;
  delete from vistas_pedidas where en < p_now - interval '2 hours';
  get diagnostics c = row_count;
  delete from ubicar_pedidas where en < p_now - interval '2 hours';
  get diagnostics d = row_count;
  return a + b + c + d;
end $$;
