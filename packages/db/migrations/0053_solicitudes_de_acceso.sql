-- Quien no tiene código puede pedir una cuenta desde la página pública. Solo lo ve quien administra la instalación.

create table access_requests (
  id          uuid primary key default uuidv7(),
  name        text not null check (length(name) between 1 and 80),
  email       text not null check (length(email) between 3 and 254 and email ~ $r$^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$$r$),
  note        text check (length(note) <= 500),
  created_at  timestamptz not null default now(),
  answered_at timestamptz,
  invite_id   uuid references instance_invites on delete set null
);
create unique index access_requests_email on access_requests (lower(email));

alter table access_requests enable row level security;
alter table access_requests force row level security;

-- nodo_app no inserta directo: la única entrada sin cuenta es app.request_access
grant select, delete on access_requests to nodo_app;
grant update (answered_at, invite_id) on access_requests to nodo_app;
create policy access_requests_read on access_requests for select using (app.is_operator());
create policy access_requests_answer on access_requests for update using (app.is_operator()) with check (app.is_operator());
create policy access_requests_remove on access_requests for delete using (app.is_operator());

-- Un correo repetido no cambia nada ni se dice: quien pregunta no puede averiguar quién pidió acceso.
-- Falso solo si ya hay 200 sin responder, para que un robot no llene la base.
create function app.request_access(p_name text, p_email text, p_note text) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtext('access_requests'));
  if (select count(*) from access_requests where answered_at is null) >= 200 then return false; end if;
  insert into access_requests (name, email, note) values (p_name, p_email, p_note) on conflict (lower(email)) do nothing;
  return true;
end $$;
revoke all on function app.request_access(text, text, text) from public;
grant execute on function app.request_access(text, text, text) to nodo_app;
