-- Conexiones con servicios externos (docs/adr/0010-credenciales-de-conectores.md).
-- Una conexión es de una persona: el servicio, un nombre, el secreto que pegó (cifrado por el servidor antes de llegar
-- aquí: la base nunca ve la llave en claro ni tiene la clave) y, si el servicio sincroniza, una llave propia de clase
-- «conector» con tope de escritura solo en su área, para que el libro diga «Hevy · Ana».
-- nodo_app no puede leer la columna cifrada ni escribirla: solo pasa por las funciones de abajo, que revisan quién pide.

alter table agent_keys drop constraint agent_keys_kind_check;
alter table agent_keys add constraint agent_keys_kind_check check (kind in ('llave', 'oauth', 'widget', 'conector'));

create table connections (
  id              uuid primary key default uuidv7(),
  user_id         uuid not null references profiles (user_id) on delete cascade,
  connector_id    text not null check (connector_id ~ '^[a-z][a-z0-9_]{1,31}$'),
  name            text not null check (length(btrim(name)) between 1 and 40),
  -- el área donde escribe una sincronización; sin ella, la conexión solo sirve para llamar al servicio. Si el área se
  -- elimina, la conexión se va con ella y su secreto con ella (0012); mover el área de espacio no la toca: no lleva workspace_id
  area_id         uuid references areas (id) on delete cascade,
  key_id          uuid unique references agent_keys,
  settings        jsonb not null default '{}',
  status          text not null default 'activa' check (status in ('activa', 'con_error', 'desconectada')),
  -- cada cuántos minutos le toca sincronizar; null si el servicio no sincroniza
  sync_every      integer check (sync_every between 5 and 10080),
  -- hasta dónde se leyó del servicio
  position        jsonb,
  last_sync_at    timestamptz,
  failures        integer not null default 0,
  last_error      text check (length(last_error) <= 300),
  tested_at       timestamptz,
  tested_ok       boolean,
  -- lo único que se muestra de la llave
  last_four       text check (length(last_four) <= 4),
  secret_enc      bytea,
  -- huella de la clave del servidor con la que se cifró (para rotarla)
  secret_version  text check (length(secret_version) <= 16),
  created_at      timestamptz not null default now(),
  disconnected_at timestamptz,
  check (status <> 'desconectada' or (secret_enc is null and last_four is null))
);
create unique index connections_name on connections (user_id, lower(name)) where status <> 'desconectada';
create index connections_due on connections (last_sync_at) where status = 'activa' and sync_every is not null;

-- Qué llaves de agente pueden usar qué conexión. Por omisión, ninguna.
create table key_connections (
  key_id        uuid not null references agent_keys on delete cascade,
  connection_id uuid not null references connections on delete cascade,
  user_id       uuid not null references profiles (user_id) on delete cascade,
  created_at    timestamptz not null default now(),
  primary key (key_id, connection_id)
);

-- Cada uso de una conexión: quién, cuál, qué operación y cómo salió. Nunca la llave ni lo que contestó el servicio.
create table connection_uses (
  id            uuid primary key default uuidv7(),
  connection_id uuid not null references connections on delete cascade,
  user_id       uuid not null,
  key_id        uuid references agent_keys,
  operation     text not null check (length(operation) <= 60),
  effect        text not null check (effect in ('lee', 'escribe')),
  ok            boolean not null,
  status        integer,
  ms            integer,
  bytes         integer,
  error         text check (length(error) <= 200),
  at            timestamptz not null default now()
);
create index connection_uses_conn on connection_uses (connection_id, at desc);
create index connection_uses_key on connection_uses (key_id, at desc) where key_id is not null;

-- Al borrarse una conexión (también en cascada), su llave de conector deja de valer.
create function app.connection_deleted() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if old.key_id is not null then update agent_keys set revoked_at = now() where id = old.key_id and revoked_at is null and user_id = old.user_id and kind = 'conector'; end if;
  return old;
end $$;
create trigger connections_deleted after delete on connections for each row execute function app.connection_deleted();

alter table connections enable row level security;
alter table connections force row level security;
alter table key_connections enable row level security;
alter table key_connections force row level security;
alter table connection_uses enable row level security;
alter table connection_uses force row level security;

-- Sin select a secret_enc: ni «select *» ni «returning *» funcionan, a propósito.
grant select (id, user_id, connector_id, name, area_id, key_id, settings, status, sync_every, position, last_sync_at, failures, last_error,
              tested_at, tested_ok, last_four, secret_version, created_at, disconnected_at) on connections to nodo_app;
grant insert (id, user_id, connector_id, name, area_id, key_id, settings, sync_every) on connections to nodo_app;
grant update (tested_at, tested_ok) on connections to nodo_app;

-- La persona ve las suyas; una llave de agente solo las que se le dieron, y la propia del conector, la suya.
create policy connections_read on connections for select using (
  user_id = app.user_id()
  and (app.key_id() is null
       or key_id = app.key_id()
       or exists (select 1 from key_connections k where k.key_id = app.key_id() and k.connection_id = connections.id)));
-- la llave de conector y el área que nombra son de quien inserta: ni la llave ni el área de otra persona
create policy connections_add on connections for insert with check (
  user_id = app.user_id() and app.key_id() is null
  and (key_id is null or exists (select 1 from agent_keys k where k.id = key_id and k.user_id = app.user_id() and k.kind = 'conector'))
  and (area_id is null or app.can(area_id, 'write')));
create policy connections_edit on connections for update using (user_id = app.user_id() and app.key_id() is null) with check (user_id = app.user_id() and app.key_id() is null);

grant select, insert, delete on key_connections to nodo_app;
create policy key_connections_read on key_connections for select using (user_id = app.user_id() and (app.key_id() is null or key_id = app.key_id()));
create policy key_connections_add on key_connections for insert with check (
  user_id = app.user_id() and app.key_id() is null
  and exists (select 1 from connections c where c.id = connection_id and c.user_id = app.user_id() and c.status <> 'desconectada')
  and exists (select 1 from agent_keys k where k.id = key_id and k.user_id = app.user_id() and k.kind in ('llave', 'oauth')));
create policy key_connections_remove on key_connections for delete using (user_id = app.user_id() and app.key_id() is null);

grant select on connection_uses to nodo_app;
create policy connection_uses_read on connection_uses for select using (user_id = app.user_id() and app.key_id() is null);

-- ---------------------------------------------------------------- el secreto

create function app.connection_set_secret(p_id uuid, p_enc bytea, p_version text, p_last_four text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  update connections set secret_enc = p_enc, secret_version = p_version, last_four = p_last_four
  where id = p_id and user_id = app.user_id() and status <> 'desconectada';
  if not found then raise exception 'conexión no encontrada' using errcode = 'P0002'; end if;
end $$;

-- La única lectura del secreto cifrado para llamar al servicio: la persona, la llave propia de la conexión (su
-- sincronización) o una llave de agente a la que la persona se la dio. Devuelve el cifrado, no la llave: quien lo
-- abre es el servidor, que tiene la clave.
create function app.connection_use(p_id uuid)
returns table (out_id uuid, out_user uuid, out_connector text, out_name text, out_settings jsonb, out_secret bytea, out_version text, out_area uuid, out_key uuid, out_position jsonb)
language sql stable security definer set search_path = public, pg_temp
as $$
  select c.id, c.user_id, c.connector_id, c.name, c.settings, c.secret_enc, c.secret_version, c.area_id, c.key_id, c.position
  from connections c
  where c.id = p_id and c.user_id = app.user_id() and c.status <> 'desconectada' and c.secret_enc is not null
    and (app.key_id() is null
         or c.key_id = app.key_id()
         or exists (select 1 from key_connections k join agent_keys a on a.id = k.key_id
                    where k.key_id = app.key_id() and k.connection_id = c.id and a.user_id = c.user_id
                      and a.revoked_at is null and (a.expires_at is null or a.expires_at > now())))
$$;

-- El nombre de la conexión es también el de su llave de conector, que es lo que dice el libro.
create function app.connection_rename(p_id uuid, p_name text) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare k uuid;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  update connections set name = p_name where id = p_id and user_id = app.user_id() and status <> 'desconectada' returning key_id into k;
  if not found then return false; end if;
  if k is not null then update agent_keys set name = p_name where id = k and user_id = app.user_id() and kind = 'conector'; end if;
  return true;
end $$;

-- Desconectar: el secreto se borra de verdad, la llave del conector se revoca y los permisos de agentes se quitan.
-- La fila se queda para que el historial de usos siga teniendo a qué apuntar.
create function app.connection_wipe(p_id uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c connections;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into c from connections where id = p_id and user_id = app.user_id() and status <> 'desconectada' for update;
  if not found then return false; end if;
  update connections set secret_enc = null, secret_version = null, last_four = null, status = 'desconectada', disconnected_at = now(), position = null
  where id = p_id;
  delete from key_connections where connection_id = p_id;
  if c.key_id is not null then update agent_keys set revoked_at = now() where id = c.key_id and revoked_at is null and user_id = c.user_id and kind = 'conector'; end if;
  return true;
end $$;

-- ---------------------------------------------------------------- usos y límites

-- Cuántos usos lleva la conexión en el último minuto y en el último día, y la llave en curso en el último minuto.
create function app.connection_counts(p_id uuid, p_minute timestamptz, p_day timestamptz)
returns table (conn_minute integer, conn_day integer, key_minute integer)
language sql stable security definer set search_path = public, pg_temp
as $$
  select (count(*) filter (where u.connection_id = p_id and u.at >= p_minute))::integer,
         (count(*) filter (where u.connection_id = p_id and u.at >= p_day))::integer,
         (count(*) filter (where app.key_id() is not null and u.key_id = app.key_id() and u.at >= p_minute))::integer
  from connection_uses u
  where u.user_id = app.user_id() and u.at >= p_day
$$;

create function app.connection_log(p_id uuid, p_operation text, p_effect text, p_ok boolean, p_status integer, p_ms integer, p_bytes integer, p_error text) returns void
language sql security definer set search_path = public, pg_temp
as $$
  insert into connection_uses (connection_id, user_id, key_id, operation, effect, ok, status, ms, bytes, error)
  select c.id, c.user_id, app.key_id(), left(p_operation, 60), p_effect, p_ok, p_status, p_ms, p_bytes, left(p_error, 200)
  from connections c where c.id = p_id and c.user_id = app.user_id()
$$;

-- Los topes se cuentan con un bloqueo por conexión que dura hasta que cierra la transacción de quien cuenta: así dos
-- llamadas a la vez no ven el mismo contador. El uso se anota «en curso» en esa misma transacción y se cierra al volver
-- la respuesta; uno que se quedó en curso (el proceso murió) sigue contando.
create function app.connection_lock(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null then raise exception 'sin actor' using errcode = '42501'; end if;
  if exists (select 1 from connections where id = p_id and user_id = app.user_id()) then
    perform pg_advisory_xact_lock(hashtextextended(p_id::text, 14));
  end if;
end $$;

create function app.connection_reserve(p_id uuid, p_operation text, p_effect text) returns uuid
language sql security definer set search_path = public, pg_temp
as $$
  insert into connection_uses (connection_id, user_id, key_id, operation, effect, ok, error)
  select c.id, c.user_id, app.key_id(), left(p_operation, 60), p_effect, false, 'en curso'
  from connections c where c.id = p_id and c.user_id = app.user_id() and app.user_id() is not null
  returning id
$$;

create function app.connection_settle(p_use uuid, p_ok boolean, p_status integer, p_ms integer, p_bytes integer, p_error text) returns void
language sql security definer set search_path = public, pg_temp
as $$
  update connection_uses set ok = p_ok, status = p_status, ms = p_ms, bytes = p_bytes, error = left(p_error, 200)
  where id = p_use and user_id = app.user_id() and not ok and error = 'en curso'
$$;

-- ---------------------------------------------------------------- sincronización

-- Para el trabajo: con qué llave actúa en esa conexión. Solo el proceso de trabajos (sin actor).
create function app.sync_target(p_id uuid, p_user uuid) returns uuid
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare k uuid;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  select key_id into k from connections where id = p_id and user_id = p_user and status <> 'desconectada' and key_id is not null;
  return k;
end $$;

-- Quien actúa es la persona (al probar) o la llave de la propia conexión (al sincronizar).
create function app.connection_sync_result(p_id uuid, p_ok boolean, p_position jsonb, p_error text, p_max_failures integer) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c connections;
begin
  select * into c from connections where id = p_id and user_id = app.user_id() and status <> 'desconectada' for update;
  if not found or (app.key_id() is not null and c.key_id is distinct from app.key_id()) then raise exception 'conexión no encontrada' using errcode = 'P0002'; end if;
  if p_ok then
    update connections set failures = 0, last_error = null, status = 'activa', last_sync_at = now(), position = coalesce(p_position, position) where id = p_id;
  else
    update connections set failures = failures + 1, last_error = left(p_error, 300),
                           status = case when failures + 1 >= p_max_failures then 'con_error' else status end
    where id = p_id;
  end if;
end $$;

-- «Sincronizar ahora»: un trabajo para esta conexión, sin esperar su turno. También la reactiva si estaba con error.
create function app.sync_now(p_id uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c connections;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into c from connections where id = p_id and user_id = app.user_id() and status <> 'desconectada' and sync_every is not null and area_id is not null and key_id is not null for update;
  if not found then return false; end if;
  update connections set status = 'activa', failures = 0 where id = p_id;
  insert into jobs (kind, user_id, key, run_at)
  values ('sincronizar', c.user_id, 'sync:' || p_id::text || ':ahora:' || (extract(epoch from clock_timestamp()) * 1000)::bigint::text, now())
  on conflict (kind, user_id, key) do nothing;
  return true;
end $$;

-- A quién le toca sincronizar: activas, con su cadencia cumplida y sin otro trabajo en curso. Una por ventana.
create function app.schedule_sync_jobs(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  insert into jobs (kind, user_id, key, run_at)
  select 'sincronizar', c.user_id, 'sync:' || c.id::text || ':' || (extract(epoch from p_now)::bigint / (c.sync_every * 60))::text, p_now
  from connections c
  where c.status = 'activa' and c.sync_every is not null and c.key_id is not null and c.area_id is not null and c.secret_enc is not null
    and (c.last_sync_at is null or c.last_sync_at <= p_now - make_interval(mins => c.sync_every))
    and not exists (select 1 from jobs j where j.kind = 'sincronizar' and j.user_id = c.user_id and j.key like 'sync:' || c.id::text || ':%' and j.state in ('pending', 'running'))
  on conflict (kind, user_id, key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------- rotar la clave del servidor

create function app.connections_to_rekey(p_version text, p_after uuid, p_limit integer)
returns table (out_id uuid, out_user uuid, out_connector text, out_secret bytea, out_version text)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  return query
  select c.id, c.user_id, c.connector_id, c.secret_enc, c.secret_version from connections c
  where c.secret_enc is not null and c.secret_version is distinct from p_version and c.id > p_after
  order by c.id limit p_limit;
end $$;

create function app.connection_rekey(p_id uuid, p_old text, p_enc bytea, p_new text) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  update connections set secret_enc = p_enc, secret_version = p_new where id = p_id and secret_version = p_old and secret_enc is not null;
  return found;
end $$;

-- Los usos se guardan 90 días.
create or replace function app.prune_jobs(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a integer; b integer; c integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  delete from jobs where (state = 'done' and finished_at < p_now - interval '7 days') or (state = 'failed' and finished_at < p_now - interval '30 days');
  get diagnostics a = row_count;
  delete from push_sent where dia < (p_now - interval '14 days')::date;
  get diagnostics b = row_count;
  delete from connection_uses where at < p_now - interval '90 days';
  get diagnostics c = row_count;
  return a + b + c;
end $$;
