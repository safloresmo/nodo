-- «Personas»: la gente que le importa a una persona, en círculos según cada cuánto quiere hablarles, con su cumpleaños, lo que hay
-- que recordar de cada una y las veces que hablaron. Es solo de quien lo escribió, también dentro de un espacio compartido, y no
-- cuelga de un área (un área siempre se comparte con quien la comparte). Una llave, una conexión o el operador
-- no lo ven ni lo cambian mientras la persona no abra «Personas» a sus llaves y conexiones (`people_settings`), y aun entonces
-- solo una llave o una conexión OAuth suyas: un widget, un enlace público o un aviso a otra dirección nunca. Nada se lee del
-- teléfono: todo lo escribe la persona. Solo añade tablas y funciones.

-- Quién y cuándo puede ver Personas. Una llave no ve `people_settings` ni `agent_keys`, por eso la pregunta la contesta una función.
create table people_settings (
  user_id      uuid primary key references profiles (user_id) on delete cascade,
  open_to_keys boolean not null default false,
  updated_at   timestamptz not null default now()
);

create function app.personas_visibles() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select app.user_id() is not null and (
    app.key_id() is null
    or (app.key_is_person() and coalesce((select s.open_to_keys from people_settings s where s.user_id = app.user_id()), false))
  )
$$;

create table people (
  id          uuid primary key default uuidv7(),
  user_id     uuid not null references profiles (user_id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 60),
  relation    text check (char_length(relation) <= 40),
  -- cada cuánto quiere hablarle: 0 cada semana, 1 cada mes, 2 cada tres meses, 3 un par de veces al año, 4 sin ritmo
  circle      smallint not null default 2 check (circle between 0 and 4),
  birth_month smallint check (birth_month between 1 and 12),
  birth_day   smallint,
  birth_year  smallint check (birth_year between 1900 and 2200),
  check ((birth_month is null) = (birth_day is null)),
  check (birth_month is null or birth_day between 1 and (array[31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])[birth_month]),
  check (birth_year is null or birth_month is not null),
  tone        smallint not null default 0 check (tone between 0 and 5),
  archived    boolean not null default false,
  version     integer not null default 1 check (version >= 1),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index people_owner on people (user_id) where not archived;

-- Cada vez que hablaron, con una línea de qué. Se pueden quitar: no hay rachas ni cuentas que cuidar.
create table people_talks (
  id        uuid primary key default uuidv7(),
  user_id   uuid not null references profiles (user_id) on delete cascade,
  person_id uuid not null,
  on_day    date not null check (on_day between date '1900-01-01' and date '2200-01-01'),
  note      text check (char_length(note) between 1 and 120),
  created_at timestamptz not null default now(),
  foreign key (person_id) references people (id) on delete cascade
);
create index people_talks_person on people_talks (person_id, on_day desc);

-- Lo que hay que recordar de alguien: sus hijos, lo que no come, lo que le gusta.
create table people_notes (
  id        uuid primary key default uuidv7(),
  user_id   uuid not null references profiles (user_id) on delete cascade,
  person_id uuid not null,
  kind      text not null check (kind in ('familia', 'no_come', 'gusta', 'otro')),
  body      text not null check (char_length(body) between 1 and 200),
  created_at timestamptz not null default now(),
  foreign key (person_id) references people (id) on delete cascade
);
create index people_notes_person on people_notes (person_id);

-- Lo que la persona liga con lo que ya existe en Nodo: «Para regalar», una cuenta entre amigos o quien vive en casa. Solo se liga
-- cuando ella lo pide y cada cosa ajena se liga a una sola persona; allá no se copia nada, solo se guarda a cuál apunta.
create table people_links (
  id        uuid primary key default uuidv7(),
  user_id   uuid not null references profiles (user_id) on delete cascade,
  person_id uuid not null,
  kind      text not null check (kind in ('regalos', 'amigos', 'casa')),
  ref       jsonb not null check (jsonb_typeof(ref) = 'object' and octet_length(ref::text) <= 300),
  created_at timestamptz not null default now(),
  foreign key (person_id) references people (id) on delete cascade,
  unique (person_id, kind),
  unique (user_id, kind, ref)
);

create function app.persona_propia() returns trigger
language plpgsql
as $$
begin
  if not exists (select 1 from people where id = new.person_id and user_id = new.user_id) then
    raise exception 'esa persona no existe' using errcode = '23503';
  end if;
  return new;
end $$;
create trigger people_talks_persona before insert or update of person_id, user_id on people_talks for each row execute function app.persona_propia();
create trigger people_notes_persona before insert or update of person_id, user_id on people_notes for each row execute function app.persona_propia();
create trigger people_links_persona before insert or update of person_id, user_id on people_links for each row execute function app.persona_propia();

do $$
declare t text;
begin
  foreach t in array array['people_settings', 'people', 'people_talks', 'people_notes', 'people_links'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
  end loop;
end $$;

-- Nadie borra personas desde la aplicación: se archivan, y la cuenta se lleva sus filas en cascada.
grant select, insert, update on people, people_settings to nodo_app;
grant select, insert, update, delete on people_talks, people_notes, people_links to nodo_app;
-- Solo la persona, con sesión, cambia si Personas se abre a sus llaves.
create policy people_settings_own on people_settings for all using (user_id = app.user_id() and app.key_id() is null) with check (user_id = app.user_id() and app.key_id() is null);
create policy people_own on people for all using (user_id = app.user_id() and app.personas_visibles()) with check (user_id = app.user_id() and app.personas_visibles());
create policy people_talks_own on people_talks for all using (user_id = app.user_id() and app.personas_visibles()) with check (user_id = app.user_id() and app.personas_visibles());
create policy people_notes_own on people_notes for all using (user_id = app.user_id() and app.personas_visibles()) with check (user_id = app.user_id() and app.personas_visibles());
-- Lo ligado con «Para regalar», cuentas o Casa lo resuelve quien tiene sesión: una llave ve a la persona, no el enlace.
create policy people_links_own on people_links for all using (user_id = app.user_id() and app.key_id() is null) with check (user_id = app.user_id() and app.key_id() is null);
