-- «Para regalar» en Deseados: a quién se le regala, sus fechas, las ideas guardadas con su precio, lo ya regalado y un presupuesto por
-- persona y año. Un regalo es una sorpresa: todo es solo de quien lo escribió, también dentro de un espacio o un área compartidos, y
-- ni el operador ni ninguna llave (aunque sea de la misma persona, de una sola área, de un widget o de una conexión) lo ve o lo
-- cambia. Por eso va en tablas propias, con la seguridad por filas de `documents` (0061), y no en colecciones de un área, que siempre
-- se comparten con quien comparte el área. Solo añade: tablas, funciones, y la suma de las fotos nuevas al espacio y a la limpieza.

create table gift_people (
  id           uuid primary key default uuidv7(),
  user_id      uuid not null references profiles (user_id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 60),
  relation     text check (char_length(relation) <= 40),
  likes        text check (char_length(likes) <= 200),
  avoid        text check (char_length(avoid) <= 200),
  size         text check (char_length(size) <= 80),
  notify       boolean not null default true,
  notice_days  integer not null default 7 check (notice_days between 1 and 90),
  log_expense  boolean not null default false,
  -- el color de su círculo (uno de seis de la paleta): se reparte al añadirla, para que no cambie ni se repita mientras haya libres
  tone         smallint not null default 0 check (tone between 0 and 5),
  archived     boolean not null default false,
  version      integer not null default 1 check (version >= 1),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table gift_dates (
  id        uuid primary key default uuidv7(),
  user_id   uuid not null references profiles (user_id) on delete cascade,
  recipient_id uuid not null,
  kind      text not null check (kind in ('cumple', 'aniversario', 'navidad', 'madres', 'otro')),
  label     text check (char_length(label) between 1 and 60),
  month     smallint not null check (month between 1 and 12),
  day       smallint not null,
  year      smallint check (year between 1900 and 2200),
  -- el 29 de febrero existe; el 30 de febrero y el 31 de abril no
  check (day between 1 and (array[31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])[month]),
  -- Navidad y el Día de las madres no se mueven: son esas fechas y no otras
  check (kind <> 'navidad' or (month = 12 and day = 25)),
  check (kind <> 'madres' or (month = 5 and day = 10)),
  check (kind <> 'otro' or label is not null),
  foreign key (recipient_id) references gift_people (id) on delete cascade
);
create index gift_dates_person on gift_dates (recipient_id);

create function app.regalo_precios_validos(lista jsonb) returns boolean
language sql immutable
as $$
  select case when jsonb_typeof(lista) = 'array' then
    jsonb_array_length(lista) <= 30 and octet_length(lista::text) <= 6000
    and not exists (
      select 1 from jsonb_array_elements(lista) e
      where jsonb_typeof(e) <> 'object'
        or coalesce(e ->> 'fecha', '') !~ '^\d{4}-\d{2}-\d{2}$'
        or jsonb_typeof(e -> 'precio') is distinct from 'number' or (e ->> 'precio') !~ '^\d{1,10}$' or (e ->> 'precio')::numeric < 1
        or (e ? 'tienda' and jsonb_typeof(e -> 'tienda') not in ('null', 'string'))
        or char_length(coalesce(e ->> 'tienda', '')) > 80
    )
  else false end
$$;

create table gift_ideas (
  id            uuid primary key default uuidv7(),
  user_id       uuid not null references profiles (user_id) on delete cascade,
  recipient_id     uuid not null,
  name          text not null check (char_length(name) between 1 and 80),
  note          text check (char_length(note) <= 200),
  store         text check (char_length(store) <= 80),
  link          text check (link ~ '^https://' and char_length(link) <= 2000),
  price_cents   bigint check (price_cents between 1 and 100000000000),
  target_cents  bigint check (target_cents between 1 and 100000000000),
  prices        jsonb not null default '[]' check (app.regalo_precios_validos(prices)),
  status        text not null default 'idea' check (status in ('idea', 'comprado', 'regalado')),
  occasion      text check (occasion in ('cumple', 'aniversario', 'navidad', 'madres', 'otro')),
  occasion_year smallint check (occasion_year is null or (occasion_year between 1900 and 2200 and occasion is not null)),
  bought_on     date check (bought_on between date '1900-01-01' and date '2200-01-01'),
  paid_cents    bigint check (paid_cents between 0 and 100000000000),
  given_on      date check (given_on between date '1900-01-01' and date '2200-01-01'),
  given_note    text check (char_length(given_note) <= 200),
  -- el gasto que se anotó en Finanzas al comprar: el área, el renglón del libro (para deshacerlo) y el movimiento
  expense       jsonb check (expense is null or (jsonb_typeof(expense) = 'object' and octet_length(expense::text) <= 300)),
  archived      boolean not null default false,
  version       integer not null default 1 check (version >= 1),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  -- lo comprado o regalado tiene día y monto; una idea no
  check ((status = 'idea') = (bought_on is null and paid_cents is null)),
  check (status = 'regalado' or (given_on is null and given_note is null)),
  check (status <> 'regalado' or given_on is not null),
  foreign key (recipient_id) references gift_people (id) on delete cascade
);
create index gift_ideas_person on gift_ideas (recipient_id) where not archived;

-- El presupuesto de una persona desde un año; un año sin fila hereda el último anterior.
create table gift_budgets (
  user_id      uuid not null references profiles (user_id) on delete cascade,
  recipient_id    uuid not null,
  year         smallint not null check (year between 1900 and 2200),
  amount_cents bigint not null check (amount_cents between 0 and 100000000000),
  primary key (recipient_id, year),
  foreign key (recipient_id) references gift_people (id) on delete cascade
);

-- Una fecha, una idea o un presupuesto solo cuelga de una persona de quien lo escribe (con la seguridad por filas, quien llama
-- solo ve a las suyas: una persona ajena responde igual que una que no existe).
create function app.regalo_persona_propia() returns trigger
language plpgsql
as $$
begin
  if not exists (select 1 from gift_people where id = new.recipient_id and user_id = new.user_id) then
    raise exception 'esa persona no existe' using errcode = '23503';
  end if;
  return new;
end $$;
create trigger gift_dates_persona before insert or update of recipient_id, user_id on gift_dates for each row execute function app.regalo_persona_propia();
create trigger gift_ideas_persona before insert or update of recipient_id, user_id on gift_ideas for each row execute function app.regalo_persona_propia();
create trigger gift_budgets_persona before insert or update of recipient_id, user_id on gift_budgets for each row execute function app.regalo_persona_propia();

-- La foto de una persona o de una idea: una por cosa, en `imagenes` (una vez por huella). Como `tickets` (0054): la tabla no da
-- permisos a `nodo_app`, solo se toca por las funciones de abajo, y quien la ve es solo quien la puso.
create table gift_photos (
  ref_id    uuid primary key,
  user_id   uuid not null references profiles (user_id) on delete cascade,
  huella    text not null references imagenes (huella),
  creada_en timestamptz not null default now()
);
create index gift_photos_huella on gift_photos (huella);
create index gift_photos_persona on gift_photos (user_id);

do $$
declare t text;
begin
  foreach t in array array['gift_people', 'gift_dates', 'gift_ideas', 'gift_budgets', 'gift_photos'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
  end loop;
end $$;

-- Nadie borra personas ni ideas desde la aplicación: se archivan, y la cuenta se lleva sus filas en cascada.
grant select, insert, update on gift_people, gift_ideas to nodo_app;
grant select, insert, update, delete on gift_dates, gift_budgets to nodo_app;
create policy gift_people_own on gift_people for all using (user_id = app.user_id() and app.key_id() is null) with check (user_id = app.user_id() and app.key_id() is null);
create policy gift_dates_own on gift_dates for all using (user_id = app.user_id() and app.key_id() is null) with check (user_id = app.user_id() and app.key_id() is null);
create policy gift_ideas_own on gift_ideas for all using (user_id = app.user_id() and app.key_id() is null) with check (user_id = app.user_id() and app.key_id() is null);
create policy gift_budgets_own on gift_budgets for all using (user_id = app.user_id() and app.key_id() is null) with check (user_id = app.user_id() and app.key_id() is null);

-- ---------------------------------------------------------------- fotos

-- Las huellas que cuentan para el tope de espacio de la persona: lo de antes (0054) y las fotos de regalos.
create or replace function app.fotos_de_persona(p_sin_ticket uuid default null) returns setof text
language sql stable security definer set search_path = public, pg_temp
as $$
  select huella from imagenes_de_registro where user_id = app.user_id() and huella is not null
  union select imagen_huella from vistas_de_enlace where user_id = app.user_id() and imagen_huella is not null
  union select foto_huella from recetas where autor_id = app.user_id() and foto_huella is not null
  union select huella from tickets where user_id = app.user_id() and registro_id is distinct from p_sin_ticket
  union select huella from gift_photos where user_id = app.user_id()
$$;

-- Pone o cambia la foto de una persona o de una idea propias. 'ok', 'no_existe' o 'cuota'. Solo una persona con sesión.
create function app.regalo_foto_poner(p_ref uuid, p_tipo text, p_ancho integer, p_alto integer, p_datos bytea, p_tope bigint) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); h text := encode(sha256(p_datos), 'hex'); usado bigint; ya boolean;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('imagenes:' || me::text, 35));
  if not exists (select 1 from gift_people where id = p_ref and user_id = me and not archived)
     and not exists (select 1 from gift_ideas where id = p_ref and user_id = me and not archived) then return 'no_existe'; end if;
  select h in (select app.fotos_de_persona()) into ya;
  if not ya then
    select coalesce(sum(i.tamano), 0) into usado from imagenes i where i.huella in (select app.fotos_de_persona());
    if usado + octet_length(p_datos) > p_tope then return 'cuota'; end if;
  end if;
  insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values (h, p_tipo, p_ancho, p_alto, octet_length(p_datos), p_datos) on conflict (huella) do nothing;
  insert into gift_photos (ref_id, user_id, huella) values (p_ref, me, h)
  on conflict (ref_id) do update set huella = excluded.huella, creada_en = now();
  return 'ok';
end $$;

create function app.regalo_foto_de(p_ref uuid) returns table (huella text, tipo text, ancho integer, alto integer, datos bytea)
language sql stable security definer set search_path = public, pg_temp
as $$
  select i.huella, i.tipo, i.ancho, i.alto, i.datos
  from gift_photos f join imagenes i on i.huella = f.huella
  where f.ref_id = p_ref and f.user_id = app.user_id() and app.key_id() is null
$$;

create function app.regalo_foto_quitar(p_ref uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  delete from gift_photos where ref_id = p_ref and user_id = app.user_id();
  return found;
end $$;

-- Las personas e ideas propias que tienen foto, para pintarlas sin pedirlas una por una.
create function app.regalo_fotos_propias() returns table (ref_id uuid, huella text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select ref_id, huella from gift_photos where user_id = app.user_id() and app.key_id() is null
$$;

-- La limpieza de fotos huérfanas (0054) no borra una huella que una foto de regalo usa.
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
    and not exists (select 1 from gift_photos f where f.huella = i.huella);
  get diagnostics a = row_count;
  delete from imagenes_pedidas where en < p_now - interval '2 hours';
  get diagnostics b = row_count;
  delete from vistas_pedidas where en < p_now - interval '2 hours';
  get diagnostics c = row_count;
  delete from ubicar_pedidas where en < p_now - interval '2 hours';
  get diagnostics d = row_count;
  return a + b + c + d;
end $$;
