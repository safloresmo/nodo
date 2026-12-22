-- «Cómo te sientes» (Salud): el ánimo de cada día, los síntomas que la persona elige y su fuerza, y una nota opcional. Es de lo más
-- sensible que guarda Nodo: lo ve solo quien lo escribió, aunque el área de Salud se comparta, aunque sea dueña o administradora del
-- espacio y aunque sea operadora. Las filas llevan el usuario y la base las abre solo a ese usuario (`user_id = app.user_id()`); con
-- una llave, solo la de esa misma persona y solo en áreas donde la llave tiene permiso (la misma regla de Medicinas). No viven en
-- `records`: ni los tableros, ni los widgets, ni los enlaces públicos, ni la búsqueda, ni el libro de cambios las alcanzan, y quitar
-- un día lo borra de verdad (no queda copia de la nota en el libro). Solo añade: cuatro tablas, tres funciones y tres disparadores.

create table symptoms (
  id         uuid primary key default uuidv7(),
  user_id    uuid not null references profiles (user_id) on delete cascade,
  area_id    uuid not null references areas (id) on delete cascade on update cascade,
  name       text not null check (char_length(name) between 1 and 40),
  position   integer not null default 0 check (position between 0 and 1000),
  archived   boolean not null default false,
  created_at timestamptz not null default now(),
  unique (id, user_id, area_id)
);
-- un nombre vivo por persona y área, sin importar mayúsculas
create unique index symptoms_name on symptoms (user_id, area_id, lower(name)) where not archived;

create table mood_days (
  id         uuid primary key default uuidv7(),
  user_id    uuid not null references profiles (user_id) on delete cascade,
  area_id    uuid not null references areas (id) on delete cascade on update cascade,
  day        date not null check (day between date '2020-01-01' and date '2200-01-01'),
  mood       smallint check (mood between 1 and 5),
  note       text check (char_length(note) between 1 and 500),
  version    integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, area_id, day),
  check (mood is not null or note is not null)
);

create table symptom_days (
  id         uuid primary key default uuidv7(),
  user_id    uuid not null references profiles (user_id) on delete cascade,
  area_id    uuid not null references areas (id) on delete cascade on update cascade,
  symptom_id uuid not null,
  day        date not null check (day between date '2020-01-01' and date '2200-01-01'),
  strength   smallint not null check (strength between 0 and 3),
  updated_at timestamptz not null default now(),
  unique (symptom_id, day),
  -- el síntoma es de la misma persona y del mismo área que el día
  foreign key (symptom_id, user_id, area_id) references symptoms (id, user_id, area_id) on delete cascade on update cascade
);

create table mood_settings (
  user_id  uuid not null references profiles (user_id) on delete cascade,
  area_id  uuid not null references areas (id) on delete cascade on update cascade,
  reminder boolean not null default false,
  primary key (user_id, area_id)
);

create function app.check_symptom() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not new.archived and (tg_op = 'INSERT' or old.archived) and
     (select count(*) from symptoms s where s.user_id = new.user_id and s.area_id = new.area_id and not s.archived and s.id <> new.id) >= 12 then
    raise exception 'hasta 12 síntomas a la vez' using errcode = 'NI001';
  end if;
  return new;
end $$;
create trigger symptoms_check before insert or update on symptoms for each row execute function app.check_symptom();

-- Un día no se anota más allá de mañana (la zona de la persona puede ir un día adelante del servidor).
create function app.check_mood_day() returns trigger
language plpgsql set search_path = public, pg_temp
as $$
begin
  if new.day > (now() at time zone 'UTC')::date + 1 then
    raise exception 'ese día aún no llega' using errcode = 'NI001';
  end if;
  return new;
end $$;
create trigger mood_days_check before insert or update on mood_days for each row execute function app.check_mood_day();
create trigger symptom_days_check before insert or update on symptom_days for each row execute function app.check_mood_day();

-- Con llave, solo la de una llave o una conexión OAuth de la persona: un widget, un enlace público, un webhook o un conector
-- no lo leen aunque su llave tenga el área. Una llave nunca ve `agent_keys`, por eso la pregunta la contesta una función.
create function app.key_is_person() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select app.key_id() is null or exists (select 1 from agent_keys k where k.id = app.key_id() and k.kind in ('llave', 'oauth')) $$;

-- Solo quien lo escribió, y solo con permiso en el área (con llave, el de la llave). Quitar es borrar de verdad.
do $$
declare t text;
begin
  foreach t in array array['symptoms', 'mood_days', 'symptom_days', 'mood_settings'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('grant select, insert, update, delete on %I to nodo_app', t);
    execute format('create policy %I on %I for all using (user_id = app.user_id() and app.key_is_person() and app.can(area_id, ''read'')) with check (user_id = app.user_id() and app.key_is_person() and app.can(area_id, ''write''))', t || '_own', t);
  end loop;
end $$;

create index mood_days_user on mood_days (user_id, area_id, day desc);
create index symptom_days_user on symptom_days (user_id, area_id, day desc);
