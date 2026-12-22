-- Documentos de una persona (licencia, INE, pasaporte, visa, seguro, tarjeta de circulación y otros): cuándo vencen, cuándo avisar,
-- la lista de lo que hace falta para renovar y el historial de renovaciones. Son solo de quien los anota: ni el espacio, ni quien
-- comparte un área, ni el operador los ven. Solo se guardan los últimos dígitos (hasta 4), nunca el número completo. Una llave
-- no los lee ni los cambia, aunque sea de la misma persona: la de una sola área (la del atajo de pagos) no debe alcanzarlos.
-- Solo añade: dos funciones de validación, una tabla y un índice.

create function app.documento_lista_valida(lista jsonb) returns boolean
language sql immutable
as $$
  select case when jsonb_typeof(lista) = 'array' then
    jsonb_array_length(lista) <= 12 and octet_length(lista::text) <= 4000
    and not exists (
      select 1 from jsonb_array_elements(lista) e
      where jsonb_typeof(e) <> 'object'
        or jsonb_typeof(e -> 'id') is distinct from 'string' or char_length(e ->> 'id') not between 1 and 40
        or jsonb_typeof(e -> 'texto') is distinct from 'string' or char_length(e ->> 'texto') not between 1 and 80
        or (e ? 'detalle' and jsonb_typeof(e -> 'detalle') not in ('null', 'string'))
        or char_length(coalesce(e ->> 'detalle', '')) > 120
        or jsonb_typeof(e -> 'hecho') is distinct from 'boolean'
    )
  else false end
$$;

create function app.documento_historial_valido(historial jsonb) returns boolean
language sql immutable
as $$
  select case when jsonb_typeof(historial) = 'array' then
    jsonb_array_length(historial) <= 30 and octet_length(historial::text) <= 4000
    and not exists (
      select 1 from jsonb_array_elements(historial) e
      where jsonb_typeof(e) <> 'object'
        or coalesce(e ->> 'vencia', '') !~ '^\d{4}-\d{2}-\d{2}$'
        or coalesce(e ->> 'renovado', '') !~ '^\d{4}-\d{2}-\d{2}$'
    )
  else false end
$$;

create table documents (
  id          uuid primary key default uuidv7(),
  user_id     uuid not null references profiles (user_id) on delete cascade,
  kind        text not null check (kind in ('licencia', 'ine', 'pasaporte', 'visa', 'seguro', 'circulacion', 'otro')),
  name        text not null check (char_length(name) between 1 and 60),
  detail      text check (char_length(detail) <= 80),
  last_digits text check (last_digits ~ '^[0-9A-Za-z]{1,4}$'),
  issued_on   date check (issued_on between date '1900-01-01' and date '2200-01-01'),
  expires_on  date not null check (expires_on between date '1900-01-01' and date '2200-01-01'),
  notice_days integer not null default 30 check (notice_days between 1 and 730),
  agenda      boolean not null default false,
  checklist   jsonb not null default '[]' check (app.documento_lista_valida(checklist)),
  history     jsonb not null default '[]' check (app.documento_historial_valido(history)),
  archived    boolean not null default false,
  version     integer not null default 1 check (version >= 1),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (issued_on is null or issued_on <= expires_on)
);

alter table documents enable row level security;
alter table documents force row level security;

-- Nadie borra desde la aplicación: se archiva, y la cuenta se lleva sus filas en cascada.
grant select, insert, update on documents to nodo_app;
create policy documents_own on documents for all
  using (user_id = app.user_id() and app.key_id() is null)
  with check (user_id = app.user_id() and app.key_id() is null);

create index documents_user on documents (user_id, expires_on) where not archived;
