-- Lo que un agente pide y espera a una persona: antes vivía en memoria (10 minutos y se perdía al reiniciar). Dura 3 días.
-- La persona, con su sesión, ve sus solicitudes y las aprueba o las rechaza; no puede crearlas ni cambiar lo que dicen.
-- Una llave no lee la tabla: solo llama a app.ask_approval, que gasta la aprobación de esa llamada exacta o la deja pedida.
-- Una fila no cambia nunca salvo approved_at: si cambia algo de lo leído al pedirla, nace otra con otro id. Así, aprobar un id
-- aprueba justo lo que se vio.

create table approval_requests (
  id          uuid primary key default uuidv7(),
  user_id     uuid not null references profiles on delete cascade,
  key_id      uuid not null references agent_keys on delete cascade,
  area_id     uuid references areas on delete cascade,
  action      text not null,
  input_hash  text not null check (input_hash ~ '^[0-9a-f]{64}$'),
  -- para mostrarla; lo que se aprueba es input_hash. json y no jsonb: conserva el orden y admite cualquier texto
  input       json not null,
  summary     text not null,
  amount      bigint not null,
  state       jsonb not null,
  -- lo que decía la solicitud a la que esta reemplaza porque algo cambió: {state, summary, amount}
  previous    jsonb,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '3 days',
  approved_at timestamptz,
  unique (key_id, action, input_hash)
);
create index approval_requests_user on approval_requests (user_id);
create index approval_requests_area on approval_requests (area_id);

alter table approval_requests enable row level security;
alter table approval_requests force row level security;
grant select, delete, update (approved_at) on approval_requests to nodo_app;
create policy approval_requests_own on approval_requests for all
  using (user_id = app.user_id() and app.key_id() is null)
  with check (user_id = app.user_id() and app.key_id() is null);

-- Con la llave en curso: out_ok dice que una persona aprobó esta llamada y nada cambió desde entonces; la aprobación se borra en la
-- misma transacción que la acción, así que dos llamadas a la vez esperan turno y solo una la gasta, y si la acción falla no se pierde.
create function app.ask_approval(p_action text, p_area uuid, p_hash text, p_input json, p_summary text, p_amount bigint, p_state jsonb)
returns table (out_id uuid, out_ok boolean, out_previous jsonb)
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); k uuid := app.key_id(); r approval_requests;
begin
  if not exists (select 1 from agent_keys where id = k and user_id = me and revoked_at is null and (expires_at is null or expires_at > now())) then
    raise exception 'esa llave ya no vale' using errcode = 'NI003';
  end if;
  delete from approval_requests where key_id = k and expires_at <= now();
  select * into r from approval_requests where key_id = k and action = p_action and input_hash = p_hash for update;
  if found then
    if r.state = p_state and r.summary = p_summary and r.amount = p_amount then
      if r.approved_at is not null then delete from approval_requests where id = r.id; end if;
      return query select r.id, r.approved_at is not null, r.previous;
      return;
    end if;
    delete from approval_requests where id = r.id;
    out_previous := jsonb_build_object('state', r.state, 'summary', r.summary, 'amount', r.amount);
  end if;
  -- a lo más 20 por llave: cede su lugar la más vieja, antes las que nadie ha aprobado. Una llave no desplaza lo de otra
  delete from approval_requests where id in (
    select id from approval_requests where key_id = k order by approved_at is not null, created_at, id
    limit greatest(0, (select count(*) from approval_requests where key_id = k) - 19));
  insert into approval_requests (user_id, key_id, area_id, action, input_hash, input, summary, amount, state, previous)
  values (me, k, p_area, p_action, p_hash, p_input, p_summary, p_amount, p_state, out_previous)
  on conflict (key_id, action, input_hash) do nothing;
  select a.id into out_id from approval_requests a where a.key_id = k and a.action = p_action and a.input_hash = p_hash;
  out_ok := false;
  return next;
end $$;

-- La de la 0014, más las solicitudes vencidas.
create or replace function app.prune_jobs(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a integer; b integer; c integer; d integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  delete from jobs where (state = 'done' and finished_at < p_now - interval '7 days') or (state = 'failed' and finished_at < p_now - interval '30 days');
  get diagnostics a = row_count;
  delete from push_sent where dia < (p_now - interval '14 days')::date;
  get diagnostics b = row_count;
  delete from connection_uses where at < p_now - interval '90 days';
  get diagnostics c = row_count;
  delete from approval_requests where expires_at <= p_now;
  get diagnostics d = row_count;
  return a + b + c + d;
end $$;
