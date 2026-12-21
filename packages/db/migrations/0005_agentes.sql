-- Acceso de agentes: llaves con tope por área. El actor pasa a ser persona + llave; la llave
-- nunca da más que la persona: el permiso efectivo es el menor de los dos y lo calculan las
-- mismas funciones app.* que ya usan las políticas, así que casi ninguna política cambia.

create table agent_keys (
  id           uuid primary key default uuidv7(),
  user_id      uuid not null references profiles,
  name         text not null check (length(btrim(name)) between 1 and 40),
  kind         text not null check (kind in ('llave', 'oauth')),
  -- solo el sha-256 de la llave; la llave en claro se muestra una vez y no se guarda
  token_hash   text unique,
  prefix       text,
  client_id    text,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz,
  revoked_at   timestamptz,
  last_used_at timestamptz,
  check ((kind = 'llave') = (token_hash is not null and prefix is not null)),
  check ((kind = 'oauth') = (client_id is not null))
);
create unique index agent_keys_name on agent_keys (user_id, lower(name)) where revoked_at is null;
create unique index agent_keys_client on agent_keys (user_id, client_id) where revoked_at is null;

create table key_grants (
  key_id       uuid not null references agent_keys on delete cascade,
  area_id      uuid not null,
  workspace_id uuid not null,
  level        access_level not null,
  primary key (key_id, area_id),
  foreign key (area_id, workspace_id) references areas (id, workspace_id) on delete cascade
);

-- La llave en curso: la fija withActor() junto con app.user_id().
create function app.key_id() returns uuid
language sql stable
as $$ select nullif(current_setting('app.key_id', true), '')::uuid $$;

alter table ledger add column key_id uuid references agent_keys default app.key_id();
create index ledger_key on ledger (key_id, id desc) where key_id is not null;

-- Nivel de la llave en curso en un área; null si no la tiene, no es de quien actúa, caducó o se revocó.
create function app.key_cap(area uuid) returns access_level
language sql stable security definer set search_path = public, pg_temp
as $$
  select g.level
  from key_grants g join agent_keys k on k.id = g.key_id
  where g.key_id = app.key_id() and g.area_id = area and k.user_id = app.user_id()
    and k.revoked_at is null and (k.expires_at is null or k.expires_at > now())
$$;

create or replace function app.can(area uuid, wanted access_level) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from areas a
    join memberships m on m.workspace_id = a.workspace_id and m.user_id = app.user_id()
    where a.id = area
      and (m.role in ('owner', 'admin')
           or exists (select 1 from area_grants g
                      where g.area_id = a.id and g.user_id = m.user_id and g.level >= wanted))
  ) and (app.key_id() is null or coalesce(app.key_cap(area) >= wanted, false))
$$;

-- Con llave nadie administra: se es «member» de los espacios donde la llave tiene alguna área, y de ningún otro.
create or replace function app.role_in(ws uuid) returns member_role
language sql stable security definer set search_path = public, pg_temp
as $$
  select case
    when app.key_id() is null then m.role
    when exists (select 1 from key_grants g join agent_keys k on k.id = g.key_id
                 where g.key_id = app.key_id() and g.workspace_id = ws and k.user_id = m.user_id
                   and k.revoked_at is null and (k.expires_at is null or k.expires_at > now()))
      then 'member'::member_role
  end
  from memberships m where m.workspace_id = ws and m.user_id = app.user_id()
$$;

create or replace function app.is_operator() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select app.key_id() is null and coalesce((select is_operator from profiles where user_id = app.user_id()), false) $$;

create or replace function app.shares_workspace(other uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from memberships mine
    join memberships theirs using (workspace_id)
    where mine.user_id = app.user_id() and theirs.user_id = other
      and (app.key_id() is null or app.role_in(mine.workspace_id) is not null)
  )
$$;

-- Una nota de clase «regla» solo la escribe una persona.
create function app.is_rule(coll uuid, data jsonb) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce(data ->> 'clase' = 'regla', false) and exists (select 1 from collections where id = coll and key = 'notas') $$;

-- Para la API, antes de que haya actor: de una llave vigente da su id y su dueño, y anota el uso
-- (como mucho una vez por minuto). Nada más.
create function app.key_for_token(p_hash text) returns table (out_key uuid, out_user uuid)
language plpgsql security definer set search_path = public, pg_temp
as $$
declare k agent_keys;
begin
  select * into k from agent_keys
  where token_hash = p_hash and revoked_at is null and (expires_at is null or expires_at > now());
  if not found then return; end if;
  if k.last_used_at is null or k.last_used_at < now() - interval '1 minute' then
    update agent_keys set last_used_at = now() where id = k.id;
  end if;
  out_key := k.id;
  out_user := k.user_id;
  return next;
end $$;

-- Lo que la llave en curso puede decir de sí misma, sin abrir agent_keys.
create function app.key_info() returns table (name text, kind text, expires_at timestamptz, top access_level)
language sql stable security definer set search_path = public, pg_temp
as $$
  select k.name, k.kind, k.expires_at, (select max(g.level) from key_grants g where g.key_id = k.id)
  from agent_keys k
  where k.id = app.key_id() and k.user_id = app.user_id() and k.revoked_at is null and (k.expires_at is null or k.expires_at > now())
$$;

-- Solo el nombre, para pintar el libro a los demás miembros del espacio.
create function app.key_label(p_key uuid) returns text
language sql stable security definer set search_path = public, pg_temp
as $$ select name from agent_keys where id = p_key $$;

alter table agent_keys enable row level security;
alter table agent_keys force row level security;
alter table key_grants enable row level security;
alter table key_grants force row level security;

-- Sin delete: revocar es poner una fecha. Una llave no ve ni toca llaves.
grant select, insert on agent_keys to nodo_app;
grant update (revoked_at) on agent_keys to nodo_app;
create policy agent_keys_read on agent_keys for select using (user_id = app.user_id() and app.key_id() is null);
create policy agent_keys_add on agent_keys for insert with check (user_id = app.user_id() and app.key_id() is null and revoked_at is null);
create policy agent_keys_edit on agent_keys for update using (user_id = app.user_id() and app.key_id() is null);

-- Sin update ni delete. No se da más de lo que se tiene.
grant select, insert on key_grants to nodo_app;
create policy key_grants_read on key_grants for select
  using (app.key_id() is null and exists (select 1 from agent_keys k where k.id = key_id and k.user_id = app.user_id()));
create policy key_grants_add on key_grants for insert
  with check (app.key_id() is null and app.can(area_id, level)
              and exists (select 1 from agent_keys k where k.id = key_id and k.user_id = app.user_id()));

-- El libro anota la llave sola y no se puede falsear.
drop policy ledger_add on ledger;
create policy ledger_add on ledger for insert
  with check (actor_user_id = app.user_id() and app.is_member(workspace_id) and key_id is not distinct from app.key_id());

drop policy records_add on records;
drop policy records_edit on records;
create policy records_add on records for insert
  with check (app.can(area_id, 'write') and created_by = app.user_id() and (app.key_id() is null or not app.is_rule(collection_id, data)));
create policy records_edit on records for update
  using (app.can(area_id, 'write') and (app.key_id() is null or not app.is_rule(collection_id, data)))
  with check (app.can(area_id, 'write') and (app.key_id() is null or not app.is_rule(collection_id, data)));

-- Segunda cerradura: lo que una persona puede hacer sola sobre sí o sobre áreas con «define»
-- queda fuera del alcance de una llave aunque alguna acción olvide marcarse.
drop policy areas_edit on areas;
create policy areas_edit on areas for update using (app.is_admin(workspace_id) or (app.key_id() is null and app.can(id, 'define')));
drop policy profiles_edit on profiles;
create policy profiles_edit on profiles for update using (user_id = app.user_id() and app.key_id() is null);
drop policy memberships_remove on memberships;
create policy memberships_remove on memberships for delete
  using (role <> 'owner' and (app.is_admin(workspace_id) or (user_id = app.user_id() and app.key_id() is null)));
drop policy grants_leave on area_grants;
create policy grants_leave on area_grants for delete using (user_id = app.user_id() and app.key_id() is null);

create or replace function app.create_workspace(p_name text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare ws uuid; me uuid := app.user_id();
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  insert into workspaces (name, kind, owner_id) values (p_name, 'shared', me) returning id into ws;
  insert into memberships (workspace_id, user_id, role) values (ws, me, 'owner');
  return ws;
end $$;

create or replace function app.accept_invitation(p_token_hash text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); inv invitations;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into inv from invitations where token_hash = p_token_hash for update;
  if not found or inv.accepted_at is not null or inv.revoked_at is not null or inv.expires_at <= now() then
    raise exception 'invitación no encontrada' using errcode = 'P0002';
  end if;
  if exists (select 1 from memberships where workspace_id = inv.workspace_id and user_id = me) then
    raise exception 'ya es miembro' using errcode = '23505';
  end if;

  insert into memberships (workspace_id, user_id, role) values (inv.workspace_id, me, inv.role);
  if inv.role = 'member' then
    insert into area_grants (area_id, workspace_id, user_id, level)
    select a.id, a.workspace_id, me, (g.value ->> 'level')::access_level
    from jsonb_array_elements(inv.grants) g
    join areas a on a.id = (g.value ->> 'area')::uuid and a.workspace_id = inv.workspace_id and not a.archived
    on conflict do nothing;
  end if;
  update invitations set accepted_by = me, accepted_at = now() where id = inv.id;
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason)
  values (inv.workspace_id, null, me, 'accept', 'invitation', inv.id, jsonb_build_object('role', inv.role), 'invitación aceptada');
  return inv.workspace_id;
end $$;
