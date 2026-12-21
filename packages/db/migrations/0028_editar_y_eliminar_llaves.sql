-- Editar llaves y conexiones de agentes después de creadas, rotar el secreto y eliminar de verdad.
-- Eliminar una llave borra su secreto, sus topes y sus permisos. Si el libro (o el historial de usos de una conexión)
-- la nombra, la fila de agent_keys se queda como ficha mínima: sin secreto, sin cliente, sin caducidad ni permisos,
-- con deleted_at, fuera de todas las listas y muerta para siempre. Así lo que hizo sigue leyéndose «llave · persona»
-- y sigue pudiéndose deshacer, sin claves foráneas colgando. Si nada la nombra, la fila se borra entera.

alter table agent_keys add column deleted_at timestamptz;

do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'agent_keys'::regclass and contype = 'c'
             and (pg_get_constraintdef(oid) ~ 'token_hash' or pg_get_constraintdef(oid) ~ 'client_id') loop
    execute format('alter table agent_keys drop constraint %I', c.conname);
  end loop;
end $$;
alter table agent_keys add constraint agent_keys_secret_check
  check (deleted_at is not null or (kind in ('llave', 'widget')) = (token_hash is not null and prefix is not null));
alter table agent_keys add constraint agent_keys_client_check
  check (deleted_at is not null or (kind = 'oauth') = (client_id is not null));
alter table agent_keys add constraint agent_keys_deleted_check
  check (deleted_at is null or (revoked_at is not null and token_hash is null and prefix is null and client_id is null and expires_at is null));

-- ---------------------------------------------------------------- topes que se pueden cambiar

grant update (level), delete on key_grants to nodo_app;
create policy key_grants_edit on key_grants for update
  using (app.key_id() is null and exists (select 1 from agent_keys k where k.id = key_id and k.user_id = app.user_id()
                                          and k.kind in ('llave', 'oauth') and k.revoked_at is null and k.deleted_at is null))
  with check (app.key_id() is null and app.can(area_id, level)
              and exists (select 1 from agent_keys k where k.id = key_id and k.user_id = app.user_id()
                          and k.kind in ('llave', 'oauth') and k.revoked_at is null and k.deleted_at is null));
create policy key_grants_remove on key_grants for delete
  using (app.key_id() is null and exists (select 1 from agent_keys k where k.id = key_id and k.user_id = app.user_id()));

-- ---------------------------------------------------------------- editar y rotar

-- Nombre y caducidad de una llave o conexión vigente; p_name null deja el nombre, p_set_expiry dice si se toca la caducidad.
create function app.update_key(p_key uuid, p_name text, p_set_expiry boolean, p_expires timestamptz) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  update agent_keys
  set name = coalesce(p_name, name), expires_at = case when p_set_expiry then p_expires else expires_at end
  where id = p_key and user_id = app.user_id() and kind in ('llave', 'oauth') and revoked_at is null and deleted_at is null;
  return found;
end $$;

-- Secreto nuevo: el anterior deja de valer en la misma transacción. Permisos, nombre e historial no se tocan.
create function app.rotate_key(p_key uuid, p_hash text, p_prefix text) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  update agent_keys set token_hash = p_hash, prefix = p_prefix, last_used_at = null
  where id = p_key and user_id = app.user_id() and kind = 'llave' and revoked_at is null and deleted_at is null;
  return found;
end $$;

-- ---------------------------------------------------------------- eliminar

-- Quita todo lo de una llave y la borra, o la deja como ficha mínima si el libro o un uso de conexión la nombran.
create function app.purge_key(p_key uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  delete from key_grants where key_id = p_key;
  delete from key_space_grants where key_id = p_key;
  delete from key_connections where key_id = p_key;
  if exists (select 1 from ledger where key_id = p_key) or exists (select 1 from connection_uses where key_id = p_key) then
    update agent_keys
    set deleted_at = now(), revoked_at = coalesce(revoked_at, now()), token_hash = null, prefix = null, client_id = null, expires_at = null
    where id = p_key;
  else
    delete from agent_keys where id = p_key;
  end if;
end $$;
revoke execute on function app.purge_key(uuid) from public;

-- Elimina una llave o una conexión de agente. Devuelve su cliente OAuth y si ya no le queda ninguna conexión, para que la
-- API borre también sus tokens y, si procede, el cliente registrado (viven en el esquema de autenticación).
create function app.delete_key(p_key uuid) returns table (out_client text, out_last_client boolean)
language plpgsql security definer set search_path = public, pg_temp
as $$
declare k agent_keys;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into k from agent_keys
  where id = p_key and user_id = app.user_id() and kind in ('llave', 'oauth') and deleted_at is null for update;
  if not found then return; end if;
  perform app.purge_key(p_key);
  out_client := k.client_id;
  out_last_client := k.client_id is not null and not exists (select 1 from agent_keys where client_id = k.client_id and deleted_at is null);
  return next;
end $$;

create function app.delete_widget(p_widget uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare w widgets;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into w from widgets where id = p_widget and owner_id = app.user_id() for update;
  if not found then return false; end if;
  delete from widgets where id = p_widget;
  perform app.purge_key(w.key_id);
  return true;
end $$;

-- Elimina una conexión con un servicio: el secreto, los permisos de agentes, el historial de usos, las sincronizaciones
-- pendientes y su llave de conector. Lo que ya trajo a las áreas se queda.
create function app.delete_connection(p_id uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c connections;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into c from connections where id = p_id and user_id = app.user_id() for update;
  if not found then return false; end if;
  delete from jobs where kind = 'sincronizar' and user_id = c.user_id and key like 'sync:' || p_id::text || ':%' and state in ('pending', 'running');
  delete from connections where id = p_id;
  if c.key_id is not null then perform app.purge_key(c.key_id); end if;
  return true;
end $$;
