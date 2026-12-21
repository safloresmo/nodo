-- OAuth de los conectores (docs/adr/0010-credenciales-de-conectores.md, ampliado).
-- Una conexión puede guardar tokens de OAuth en vez de una llave pegada: sigue siendo `secret_enc`, cifrado por el
-- servidor, y sigue sin leerse con select. Lo nuevo: las credenciales de la aplicación que el operador registra en cada
-- servicio (cifradas igual), las autorizaciones en curso (`state` de un solo uso atado a la sesión), el estado
-- «reautorizar» y lo mínimo para reconocer a la persona en un aviso del servicio.

alter table connections drop constraint connections_status_check;
alter table connections add constraint connections_status_check check (status in ('activa', 'con_error', 'desconectada', 'reautorizar'));
alter table connections add column credential text not null default 'llave' check (credential in ('llave', 'oauth2', 'oauth1'));
-- quién es la persona en el servicio (no es un secreto): con él se reconoce un aviso del servicio
alter table connections add column external_id text check (length(external_id) <= 80);
alter table connections add column account text check (length(account) <= 80);
create index connections_external on connections (connector_id, external_id) where external_id is not null and status <> 'desconectada';
grant select (credential, external_id, account) on connections to nodo_app;

-- ---------------------------------------------------------------- la aplicación del operador en cada servicio

create table connector_apps (
  connector_id   text primary key check (connector_id ~ '^[a-z][a-z0-9_]{1,31}$'),
  -- el identificador de cliente se ve en la dirección de autorización: no es un secreto
  client_id      text not null check (length(client_id) between 1 and 200),
  secret_enc     bytea not null,
  secret_version text not null check (length(secret_version) <= 16),
  last_four      text check (length(last_four) <= 4),
  updated_by     uuid references profiles (user_id) on delete set null,
  updated_at     timestamptz not null default now()
);
alter table connector_apps enable row level security;
alter table connector_apps force row level security;
grant select (connector_id, client_id, last_four, updated_at) on connector_apps to nodo_app;
create policy connector_apps_read on connector_apps for select using (app.user_id() is not null and app.key_id() is null);

-- Cambiar de aplicación invalida lo autorizado con la anterior: esas conexiones piden volver a autorizar.
create function app.connector_apps_invalidate(p_connector text) returns void
language sql security definer set search_path = public, pg_temp
as $$
  update connections set status = 'reautorizar', secret_enc = null, secret_version = null, last_four = null,
         last_error = 'cambió la aplicación del servicio: vuelve a autorizar tu cuenta'
  where connector_id = p_connector and credential in ('oauth2', 'oauth1') and status <> 'desconectada'
$$;
revoke execute on function app.connector_apps_invalidate(text) from public;

create function app.connector_app_set(p_connector text, p_client text, p_enc bytea, p_version text, p_last_four text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare antes text;
begin
  if app.user_id() is null or app.key_id() is not null or not app.is_operator() then raise exception 'solo el operador' using errcode = '42501'; end if;
  select client_id into antes from connector_apps where connector_id = p_connector;
  insert into connector_apps (connector_id, client_id, secret_enc, secret_version, last_four, updated_by)
  values (p_connector, p_client, p_enc, p_version, p_last_four, app.user_id())
  on conflict (connector_id) do update set client_id = excluded.client_id, secret_enc = excluded.secret_enc,
    secret_version = excluded.secret_version, last_four = excluded.last_four, updated_by = excluded.updated_by, updated_at = now();
  if antes is not null and antes <> p_client then perform app.connector_apps_invalidate(p_connector); end if;
end $$;

create function app.connector_app_clear(p_connector text) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null or not app.is_operator() then raise exception 'solo el operador' using errcode = '42501'; end if;
  delete from connector_apps where connector_id = p_connector;
  if not found then return false; end if;
  perform app.connector_apps_invalidate(p_connector);
  return true;
end $$;

-- Lo único que entrega el cifrado de la aplicación: al servidor, para iniciar una autorización, canjearla o renovarla.
create function app.connector_app_use(p_connector text)
returns table (out_client text, out_secret bytea, out_version text)
language sql stable security definer set search_path = public, pg_temp
as $$ select client_id, secret_enc, secret_version from connector_apps where connector_id = p_connector and app.user_id() is not null $$;

-- Para verificar un aviso del servicio (sin persona): solo el proceso del servidor, sin actor.
create function app.connector_app_for_notice(p_connector text)
returns table (out_client text, out_secret bytea, out_version text)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is not null then raise exception 'solo el proceso del servidor' using errcode = '42501'; end if;
  return query select client_id, secret_enc, secret_version from connector_apps where connector_id = p_connector;
end $$;

create function app.connector_apps_to_rekey(p_version text)
returns table (out_connector text, out_secret bytea, out_version text)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  return query select connector_id, secret_enc, secret_version from connector_apps where secret_version is distinct from p_version;
end $$;

create function app.connector_app_rekey(p_connector text, p_old text, p_enc bytea, p_new text) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  update connector_apps set secret_enc = p_enc, secret_version = p_new where connector_id = p_connector and secret_version = p_old;
  return found;
end $$;

-- ---------------------------------------------------------------- autorizaciones en curso

-- Una por cada vez que alguien pulsa «Conectar con…». `state_hash` es el sha-256 del `state` (o del token de petición en
-- OAuth 1.0a): el `state` en claro solo existe en la dirección que se le dio a la persona. Atada a su sesión, de un solo
-- uso y de 10 minutos.
create table oauth_requests (
  id             uuid primary key default uuidv7(),
  user_id        uuid not null references profiles (user_id) on delete cascade,
  connector_id   text not null check (connector_id ~ '^[a-z][a-z0-9_]{1,31}$'),
  -- volver a autorizar una conexión que ya existe (o pasar una de llave a OAuth) en vez de crear otra
  connection_id  uuid references connections (id) on delete cascade,
  state_hash     text not null unique,
  session_hash   text not null,
  -- el verificador de PKCE o el secreto del token de petición: cifrado, nunca en claro
  verifier_enc   bytea,
  verifier_ver   text check (length(verifier_ver) <= 16),
  area_id        uuid references areas (id) on delete cascade,
  name           text check (length(name) <= 40),
  settings       jsonb not null default '{}',
  -- adónde se vuelve en la web: una ruta propia, nunca una dirección
  back           text not null check (back ~ '^/[A-Za-z0-9/_-]{0,80}$'),
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null,
  used_at        timestamptz
);
create index oauth_requests_user on oauth_requests (user_id, created_at desc);
alter table oauth_requests enable row level security;
alter table oauth_requests force row level security;
grant insert (id, user_id, connector_id, connection_id, state_hash, session_hash, verifier_enc, verifier_ver, area_id, name, settings, back, expires_at) on oauth_requests to nodo_app;
create policy oauth_requests_add on oauth_requests for insert with check (
  user_id = app.user_id() and app.key_id() is null
  and (connection_id is null or exists (select 1 from connections c where c.id = connection_id and c.user_id = app.user_id()))
  and (area_id is null or app.can(area_id, 'write')));
-- sin select ni delete: lo que se lee, se lee consumiéndolo, y lo vencido lo barre la función de abajo

-- Las autorizaciones vencidas de quien actúa, una hora después de vencer.
create function app.oauth_sweep() returns void
language sql security definer set search_path = public, pg_temp
as $$ delete from oauth_requests where user_id = app.user_id() and app.key_id() is null and expires_at < now() - interval '1 hour' $$;

create function app.oauth_pending() returns integer
language sql stable security definer set search_path = public, pg_temp
as $$ select count(*)::integer from oauth_requests where user_id = app.user_id() and used_at is null and expires_at > now() $$;

-- Consume el `state`: lo marca usado en el mismo paso en que lo lee, así que una segunda vuelta con el mismo no encuentra nada.
create function app.oauth_consume(p_hash text)
returns table (out_id uuid, out_connector text, out_connection uuid, out_session text, out_verifier bytea, out_verifier_ver text, out_area uuid, out_name text, out_settings jsonb, out_back text)
language sql security definer set search_path = public, pg_temp
as $$
  update oauth_requests set used_at = now()
  where state_hash = p_hash and used_at is null and expires_at > now() and user_id = app.user_id() and app.key_id() is null
  returning id, connector_id, connection_id, session_hash, verifier_enc, verifier_ver, area_id, name, settings, back
$$;

-- ---------------------------------------------------------------- guardar y renovar tokens

-- Los tokens de una autorización nueva (o repetida): solo la persona. La conexión vuelve a estar activa.
create function app.connection_oauth_store(p_id uuid, p_enc bytea, p_version text, p_credential text, p_account text, p_external text) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  update connections set secret_enc = p_enc, secret_version = p_version, credential = p_credential, last_four = null,
         account = left(p_account, 80), external_id = left(p_external, 80), status = 'activa', failures = 0, last_error = null
  where id = p_id and user_id = app.user_id() and status <> 'desconectada';
  return found;
end $$;

-- El candado de renovación de una conexión: quien actúa debe poder usarla (la persona, su llave de sincronización o un
-- agente al que se la dieron). Dura hasta que cierra la transacción.
create function app.connection_refresh_lock(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from app.connection_use(p_id)) then perform pg_advisory_xact_lock(hashtextextended(p_id::text, 27)); end if;
end $$;

-- Cambia los tokens solo si siguen siendo los que se leyeron: dos renovaciones a la vez no se pisan.
create function app.connection_oauth_swap(p_id uuid, p_old bytea, p_enc bytea, p_version text) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from app.connection_use(p_id)) then return false; end if;
  update connections set secret_enc = p_enc, secret_version = p_version where id = p_id and secret_enc = p_old and status <> 'desconectada';
  return found;
end $$;

-- La autorización ya no sirve y renovar no la arregla: se borran los tokens y la persona vuelve a autorizar.
create function app.connection_needs_reauth(p_id uuid, p_error text) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from app.connection_use(p_id)) then return false; end if;
  update connections set status = 'reautorizar', secret_enc = null, secret_version = null, last_four = null, last_error = left(p_error, 300)
  where id = p_id and status <> 'desconectada';
  return found;
end $$;

-- Desconectar borra también a quién pertenecía la conexión en el servicio.
create or replace function app.connection_wipe(p_id uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c connections;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into c from connections where id = p_id and user_id = app.user_id() and status <> 'desconectada' for update;
  if not found then return false; end if;
  update connections set secret_enc = null, secret_version = null, last_four = null, status = 'desconectada', disconnected_at = now(), position = null,
         external_id = null, account = null
  where id = p_id;
  delete from key_connections where connection_id = p_id;
  if c.key_id is not null then update agent_keys set revoked_at = now() where id = c.key_id and revoked_at is null and user_id = c.user_id and kind = 'conector'; end if;
  return true;
end $$;

-- Una conexión que pide volver a autorizar no se reactiva sola: un fallo no la pasa a «con error» ni «sincronizar ahora» la activa.
create or replace function app.connection_sync_result(p_id uuid, p_ok boolean, p_position jsonb, p_error text, p_max_failures integer) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c connections;
begin
  select * into c from connections where id = p_id and user_id = app.user_id() and status <> 'desconectada' for update;
  if not found or (app.key_id() is not null and c.key_id is distinct from app.key_id()) then raise exception 'conexión no encontrada' using errcode = 'P0002'; end if;
  if p_ok then
    update connections set failures = 0, last_error = null, status = case when status = 'reautorizar' then status else 'activa' end, last_sync_at = now(), position = coalesce(p_position, position) where id = p_id;
  else
    update connections set failures = failures + 1, last_error = left(p_error, 300),
                           status = case when status = 'reautorizar' then status when failures + 1 >= p_max_failures then 'con_error' else status end
    where id = p_id;
  end if;
end $$;

create or replace function app.sync_now(p_id uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c connections;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into c from connections where id = p_id and user_id = app.user_id() and status not in ('desconectada', 'reautorizar') and sync_every is not null and area_id is not null and key_id is not null for update;
  if not found then return false; end if;
  update connections set status = 'activa', failures = 0 where id = p_id;
  insert into jobs (kind, user_id, key, run_at)
  values ('sincronizar', c.user_id, 'sync:' || p_id::text || ':ahora:' || (extract(epoch from clock_timestamp()) * 1000)::bigint::text, now())
  on conflict (kind, user_id, key) do nothing;
  return true;
end $$;

-- ---------------------------------------------------------------- avisos del servicio

-- Un aviso verificado de que hay datos nuevos de esa persona del servicio: encola una sincronización de cada conexión suya,
-- a lo más una por minuto y sin apilar. No lleva datos: el cuerpo del aviso solo dice quién.
create function app.notice_sync(p_connector text, p_external text) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso del servidor' using errcode = '42501'; end if;
  insert into jobs (kind, user_id, key, run_at)
  select 'sincronizar', c.user_id, 'sync:' || c.id::text || ':aviso:' || (extract(epoch from now())::bigint / 60)::text, now()
  from connections c
  where c.connector_id = p_connector and c.external_id = p_external and c.status = 'activa' and c.sync_every is not null and c.key_id is not null
    and c.area_id is not null and c.secret_enc is not null
    and not exists (select 1 from jobs j where j.kind = 'sincronizar' and j.user_id = c.user_id and j.key like 'sync:' || c.id::text || ':%' and j.state in ('pending', 'running'))
  on conflict (kind, user_id, key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Las otras conexiones de la misma persona con el mismo servicio y área (una de llave que pasó a OAuth, una desconectada que
-- se volvió a conectar): la sincronización las usa para reconocer lo que ya trajeron y no duplicarlo. La llave de una
-- conexión solo ve la suya, por eso pasa por aquí.
create function app.connection_siblings(p_id uuid) returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select o.id from connections c
  join connections o on o.user_id = c.user_id and o.connector_id = c.connector_id and o.area_id is not distinct from c.area_id and o.id <> c.id
  where c.id = p_id and c.user_id = app.user_id() and (app.key_id() is null or c.key_id = app.key_id())
$$;
