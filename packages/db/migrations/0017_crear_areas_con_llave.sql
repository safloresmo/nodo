-- Permiso expreso de una llave de agente o conexión OAuth: crear áreas en un espacio. Apagado por omisión, por espacio,
-- y lo da solo quien administra ese espacio. Con llave nadie administra (app.is_admin es falso), así que el alta de
-- áreas por una llave pasa por app.create_area_as_key, que exige el permiso y da a la llave `define` en el área nueva,
-- nunca más que su persona: la persona debe seguir administrando el espacio para que la llave cree o use nada.

create table key_space_grants (
  key_id       uuid not null references agent_keys on delete cascade,
  workspace_id uuid not null references workspaces on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (key_id, workspace_id)
);
alter table key_space_grants enable row level security;
alter table key_space_grants force row level security;

-- Una llave no ve ni toca sus propios permisos; la persona los da (si administra el espacio) y los quita.
grant select, insert, delete on key_space_grants to nodo_app;
create policy key_space_read on key_space_grants for select
  using (app.key_id() is null and exists (select 1 from agent_keys k where k.id = key_id and k.user_id = app.user_id()));
create policy key_space_add on key_space_grants for insert
  with check (app.key_id() is null and app.is_admin(workspace_id)
              and exists (select 1 from agent_keys k where k.id = key_id and k.user_id = app.user_id() and k.revoked_at is null));
create policy key_space_remove on key_space_grants for delete
  using (app.key_id() is null and exists (select 1 from agent_keys k where k.id = key_id and k.user_id = app.user_id()));

-- La persona administra el espacio y, si actúa una llave, esa llave tiene el permiso (vigente) en él.
create function app.can_create_area(ws uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from memberships m where m.workspace_id = ws and m.user_id = app.user_id() and m.role in ('owner', 'admin'))
     and (app.key_id() is null or exists (
           select 1 from key_space_grants g join agent_keys k on k.id = g.key_id
           where g.key_id = app.key_id() and g.workspace_id = ws and k.user_id = app.user_id()
             and k.revoked_at is null and (k.expires_at is null or k.expires_at > now())))
$$;

-- Para responder con el código justo: ni la persona ni su llave saben de un espacio ajeno («no_existe»); en uno propio al que
-- la llave no llega, tampoco; con permiso a medias, «sin_permiso».
create function app.area_creation_state(ws uuid) returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select case
    when app.user_id() is null or not exists (select 1 from memberships where workspace_id = ws and user_id = app.user_id()) then 'no_existe'
    when app.key_id() is not null
         and not exists (select 1 from key_grants where key_id = app.key_id() and workspace_id = ws)
         and not exists (select 1 from key_space_grants where key_id = app.key_id() and workspace_id = ws) then 'no_existe'
    when app.can_create_area(ws) then 'ok'
    else 'sin_permiso'
  end
$$;

create function app.create_area_as_key(p_ws uuid, p_module text, p_name text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare k uuid := app.key_id(); a uuid;
begin
  if k is null then raise exception 'esta puerta es solo de las llaves' using errcode = 'NI003'; end if;
  if not app.can_create_area(p_ws) then
    raise exception 'esta llave no puede crear áreas en este espacio: su persona debe administrarlo y darle el permiso «crear áreas en este espacio» al crear la llave o la conexión' using errcode = 'NI003';
  end if;
  if p_module <> 'libre' then raise exception 'una llave solo crea áreas «libres», sin la lógica de un módulo' using errcode = 'NI003'; end if;
  insert into areas (workspace_id, module, name) values (p_ws, p_module, p_name) returning id into a;
  insert into key_grants (key_id, area_id, workspace_id, level) values (k, a, p_ws, 'define');
  return a;
end $$;

-- Los espacios donde la llave en curso puede crear áreas, para «quien_soy».
create function app.key_space_permissions() returns table (workspace_id uuid)
language sql stable security definer set search_path = public, pg_temp
as $$
  select g.workspace_id from key_space_grants g join agent_keys k on k.id = g.key_id
  where g.key_id = app.key_id() and k.user_id = app.user_id() and k.revoked_at is null and (k.expires_at is null or k.expires_at > now())
$$;
