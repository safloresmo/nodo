-- La credencial compartida solo sale cifrada y para el flujo de API; las demás rutas conservan el acceso personal.
create function app.installation_connection_use(p_id uuid)
returns table (out_id uuid, out_user uuid, out_connector text, out_settings jsonb, out_secret bytea, out_version text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select c.id, c.user_id, c.connector_id, c.settings, c.secret_enc, c.secret_version
  from connections c
  join profiles p on p.user_id = c.user_id
  where c.id = p_id and app.user_id() is not null and c.status = 'activa' and c.secret_enc is not null
    and c.connector_id in ('banxico','openexchangerates','openweathermap','logo_dev') and p.is_operator
    and (c.user_id = app.user_id() or not exists (select 1 from connections own where own.user_id = app.user_id() and own.connector_id = c.connector_id and own.status <> 'desconectada' and own.secret_enc is not null))
    and (app.key_id() is null or exists (select 1 from key_connections k join agent_keys a on a.id = k.key_id
      where k.key_id = app.key_id() and k.connection_id = c.id and k.user_id = app.user_id()
        and a.user_id = app.user_id() and a.revoked_at is null and (a.expires_at is null or a.expires_at > now())))
$$;

create or replace function app.connection_lock(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$ begin
  if app.user_id() is null then raise exception 'sin actor' using errcode = '42501'; end if;
  if exists (select 1 from app.connection_use(p_id)) or exists (select 1 from app.installation_connection_use(p_id)) then
    perform pg_advisory_xact_lock(hashtextextended(p_id::text, 14));
  end if;
end $$;

create or replace function app.connection_reserve(p_id uuid, p_operation text, p_effect text) returns uuid
language sql security definer set search_path = public, pg_temp
as $$
  insert into connection_uses (connection_id, user_id, key_id, operation, effect, ok, error)
  select c.id, app.user_id(), app.key_id(), left(p_operation, 60), p_effect, false, 'en curso'
  from connections c where c.id = p_id and (exists (select 1 from app.connection_use(p_id)) or exists (select 1 from app.installation_connection_use(p_id)))
  returning id
$$;

create or replace function app.connection_counts(p_id uuid, p_minute timestamptz, p_day timestamptz)
returns table (conn_minute integer, conn_day integer, key_minute integer)
language sql stable security definer set search_path = public, pg_temp
as $$
  select (count(*) filter (where u.connection_id = p_id and u.at >= p_minute))::integer,
         (count(*) filter (where u.connection_id = p_id and u.at >= p_day))::integer,
         (count(*) filter (where app.key_id() is not null and u.key_id = app.key_id() and u.at >= p_minute))::integer
  from connection_uses u where u.at >= p_day and (u.connection_id = p_id or (app.key_id() is not null and u.user_id = app.user_id() and u.key_id = app.key_id()))
$$;

-- Límite diario propio sobre una conexión compartida, incluso si varias personas usan la misma cuota global.
create or replace function app.shared_connection_count(p_id uuid, p_day timestamptz) returns integer
language sql stable security definer set search_path = public, pg_temp
as $$ select count(*)::integer from connection_uses where connection_id = p_id and user_id = app.user_id() and at >= p_day $$;

-- Devuelve solo el identificador y el nombre al usuario; nunca los datos cifrados.
create function app.installation_connections()
returns table (id uuid, connector_id text, name text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select c.id, c.connector_id, c.name from connections c join profiles p on p.user_id = c.user_id
  where app.user_id() is not null and p.is_operator and c.connector_id in ('banxico','openexchangerates','openweathermap','logo_dev')
    and c.status = 'activa' and c.secret_enc is not null
    and (c.user_id = app.user_id() or not exists (select 1 from connections own where own.user_id = app.user_id() and own.connector_id = c.connector_id and own.status <> 'desconectada' and own.secret_enc is not null))
    and (app.key_id() is null or exists (select 1 from key_connections k where k.connection_id = c.id and k.key_id = app.key_id() and k.user_id = app.user_id()))
$$;

create function app.installation_connection_connector(p_id uuid) returns text
language sql stable security definer set search_path = public, pg_temp
as $$ select c.connector_id from connections c join profiles p on p.user_id = c.user_id
  where app.user_id() is not null and app.key_id() is null and c.id = p_id and p.is_operator and c.status = 'activa' and c.connector_id in ('banxico','openexchangerates','openweathermap','logo_dev') $$;

create function app.permit_installation_connection(p_id uuid, p_key uuid, p_allow boolean) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  if p_allow then
    if not exists (select 1 from connections c join profiles p on p.user_id = c.user_id join agent_keys a on a.id = p_key
      where c.id = p_id and p.is_operator and c.connector_id in ('banxico','openexchangerates','openweathermap','logo_dev')
        and c.status = 'activa' and c.secret_enc is not null and a.user_id = app.user_id() and app.key_id() is null and a.kind in ('llave','oauth') and a.revoked_at is null and (a.expires_at is null or a.expires_at > now())
        and exists (select 1 from key_grants g where g.key_id = p_key and g.level >= 'write')) then return false; end if;
    insert into key_connections(key_id, connection_id, user_id) values (p_key,p_id,app.user_id()) on conflict do nothing;
  else
    if app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
    delete from key_connections where key_id = p_key and connection_id = p_id and user_id = app.user_id();
  end if;
  return true;
end $$;
