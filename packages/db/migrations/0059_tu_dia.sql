-- El plan de cada día de una persona: lo que eligió hacer, en orden, la línea con que lo cerró y cuándo lo planeó y lo cerró.
-- Cada cosa guarda de dónde salió (área y clave del pendiente, sin llave foránea: el plan sigue contando lo que pasó aunque
-- el área se archive o se pierda). Solo añade: una tabla, una función de validación y un índice para leer el libro por persona.

create function app.cosas_del_dia_validas(cosas jsonb) returns boolean
language sql immutable
as $$
  select case when jsonb_typeof(cosas) = 'array' then
    jsonb_array_length(cosas) <= 5 and octet_length(cosas::text) <= 6000
    and not exists (
      select 1 from jsonb_array_elements(cosas) e
      where jsonb_typeof(e) <> 'object'
        or jsonb_typeof(e -> 'id') is distinct from 'string' or char_length(e ->> 'id') not between 1 and 80
        or jsonb_typeof(e -> 'texto') is distinct from 'string' or char_length(e ->> 'texto') not between 1 and 200
    )
  else false end
$$;

create table day_plans (
  user_id    uuid not null references profiles (user_id) on delete cascade,
  day        date not null check (day between date '2000-01-01' and date '2100-01-01'),
  items      jsonb not null default '[]' check (app.cosas_del_dia_validas(items)),
  note       text check (char_length(note) <= 280),
  planned_at timestamptz,
  closed_at  timestamptz,
  version    integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

alter table day_plans enable row level security;
alter table day_plans force row level security;

-- Cada quien ve y escribe lo suyo; una llave de agente no entra en esta versión. No se borra: la cuenta se lleva sus filas en cascada.
grant select, insert, update on day_plans to nodo_app;
create policy day_plans_own on day_plans for all
  using (user_id = app.user_id() and app.key_id() is null)
  with check (user_id = app.user_id() and app.key_id() is null);

create index ledger_actor_at on ledger (actor_user_id, at desc);
