-- Núcleo de Nodo. Lo corre el superusuario del servidor; la aplicación entra como nodo_app,
-- que no es dueño de nada y no puede saltarse la seguridad por filas (ADR 0002).

do $$ begin
  -- los roles son del servidor entero, no de una base: puede existir de otra base del mismo servidor
  if not exists (select from pg_roles where rolname = 'nodo_app') then
    create role nodo_app login nosuperuser nobypassrls nocreatedb nocreaterole;
  end if;
end $$;

create schema app;
grant usage on schema app to nodo_app;

create type member_role as enum ('owner', 'admin', 'member');
-- el orden importa: quien tiene un nivel tiene los anteriores
create type access_level as enum ('read', 'write', 'define');

create table profiles (
  user_id    uuid primary key,
  username   text not null unique check (username ~ '^[a-z0-9_]{3,30}$'),
  name       text not null check (length(btrim(name)) > 0),
  timezone   text not null default 'America/Mexico_City',
  locale     text not null default 'es-MX',
  created_at timestamptz not null default now()
);

create table workspaces (
  id         uuid primary key default uuidv7(),
  name       text not null check (length(btrim(name)) > 0),
  kind       text not null check (kind in ('personal', 'shared')),
  owner_id   uuid not null references profiles,
  created_at timestamptz not null default now()
);
create unique index workspaces_one_personal on workspaces (owner_id) where kind = 'personal';

create table memberships (
  workspace_id uuid not null references workspaces on delete cascade,
  user_id      uuid not null references profiles,
  role         member_role not null,
  since        timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table areas (
  id             uuid primary key default uuidv7(),
  workspace_id   uuid not null references workspaces on delete cascade,
  module         text not null,
  module_version integer not null default 1,
  name           text not null check (length(btrim(name)) > 0),
  position       integer not null default 0,
  version        integer not null default 1,
  archived       boolean not null default false,
  created_at     timestamptz not null default now(),
  unique (id, workspace_id)
);

create table area_grants (
  area_id      uuid not null,
  workspace_id uuid not null,
  user_id      uuid not null references profiles,
  level        access_level not null,
  primary key (area_id, user_id),
  foreign key (area_id, workspace_id) references areas (id, workspace_id) on delete cascade
);

create table collections (
  id           uuid primary key default uuidv7(),
  workspace_id uuid not null,
  area_id      uuid not null,
  key          text not null check (key ~ '^[a-z][a-z0-9_]*$'),
  name         text not null check (length(btrim(name)) > 0),
  schema       jsonb not null,
  version      integer not null default 1,
  archived     boolean not null default false,
  created_at   timestamptz not null default now(),
  unique (area_id, key),
  unique (id, area_id, workspace_id),
  foreign key (area_id, workspace_id) references areas (id, workspace_id) on delete cascade
);

-- La llave foránea triple impide escribir un registro que diga pertenecer a un área
-- y cuelgue de una colección de otra.
create table records (
  id            uuid primary key default uuidv7(),
  workspace_id  uuid not null,
  area_id       uuid not null,
  collection_id uuid not null,
  data          jsonb not null,
  version       integer not null default 1,
  archived      boolean not null default false,
  fingerprint   text,
  batch         uuid,
  created_by    uuid not null references profiles,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  foreign key (collection_id, area_id, workspace_id) references collections (id, area_id, workspace_id) on delete cascade
);
create unique index records_fingerprint on records (collection_id, fingerprint) where fingerprint is not null;
create index records_recent on records (collection_id, created_at desc);
create index records_batch on records (batch) where batch is not null;

create table dashboards (
  id           uuid primary key default uuidv7(),
  workspace_id uuid not null,
  area_id      uuid not null,
  name         text not null check (length(btrim(name)) > 0),
  definition   jsonb not null,
  version      integer not null default 1,
  visible      boolean not null default true,
  created_at   timestamptz not null default now(),
  foreign key (area_id, workspace_id) references areas (id, workspace_id) on delete cascade
);

create table ledger (
  id            uuid primary key default uuidv7(),
  workspace_id  uuid not null references workspaces on delete cascade,
  area_id       uuid,
  actor_user_id uuid not null references profiles,
  action        text not null,
  target_type   text not null,
  target_id     uuid not null,
  before        jsonb,
  after         jsonb,
  reason        text not null check (length(btrim(reason)) > 0),
  batch         uuid,
  undoes        uuid references ledger,
  at            timestamptz not null default now(),
  foreign key (area_id, workspace_id) references areas (id, workspace_id) on delete cascade
);
create index ledger_target on ledger (target_id, at desc);
create index ledger_area on ledger (area_id, at desc);

-- Quién actúa: lo fija withActor() al abrir cada transacción. Sin él, nadie.
create function app.user_id() returns uuid
language sql stable
as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

-- Las tres preguntas de permiso. Corren como su dueño (el superusuario) para poder leer
-- memberships y area_grants sin que sus propias políticas las vuelvan a llamar.
create function app.role_in(ws uuid) returns member_role
language sql stable security definer set search_path = public, pg_temp
as $$ select role from memberships where workspace_id = ws and user_id = app.user_id() $$;

create function app.is_member(ws uuid) returns boolean
language sql stable
as $$ select app.role_in(ws) is not null $$;

create function app.is_admin(ws uuid) returns boolean
language sql stable
as $$ select coalesce(app.role_in(ws) in ('owner', 'admin'), false) $$;

create function app.can(area uuid, wanted access_level) returns boolean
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
  )
$$;

create function app.shares_workspace(other uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from memberships mine
    join memberships theirs using (workspace_id)
    where mine.user_id = app.user_id() and theirs.user_id = other
  )
$$;

-- Alta de una cuenta: perfil, espacio personal y su membresía, juntos. La llama la capa de
-- autenticación cuando todavía no hay actor.
create function app.register_user(p_user uuid, p_username text, p_name text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare ws uuid;
begin
  insert into profiles (user_id, username, name) values (p_user, p_username, p_name);
  insert into workspaces (name, kind, owner_id) values ('Personal', 'personal', p_user) returning id into ws;
  insert into memberships (workspace_id, user_id, role) values (ws, p_user, 'owner');
  return ws;
end $$;

create function app.create_workspace(p_name text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare ws uuid; me uuid := app.user_id();
begin
  if me is null then raise exception 'sin actor' using errcode = '42501'; end if;
  insert into workspaces (name, kind, owner_id) values (p_name, 'shared', me) returning id into ws;
  insert into memberships (workspace_id, user_id, role) values (ws, me, 'owner');
  return ws;
end $$;

-- Seguridad por filas: activa y forzada en todas.
do $$
declare t text;
begin
  foreach t in array array['profiles','workspaces','memberships','areas','area_grants','collections','records','dashboards','ledger'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
  end loop;
end $$;

grant select on profiles to nodo_app;
grant update (name, timezone, locale) on profiles to nodo_app;
create policy profiles_read on profiles for select using (user_id = app.user_id() or app.shares_workspace(user_id));
create policy profiles_edit on profiles for update using (user_id = app.user_id());

grant select on workspaces to nodo_app;
grant update (name) on workspaces to nodo_app;
create policy workspaces_read on workspaces for select using (app.is_member(id));
create policy workspaces_edit on workspaces for update using (app.is_admin(id));

-- El dueño no se toca desde aquí: ni se nombra otro, ni se degrada, ni se saca.
grant select, insert, delete on memberships to nodo_app;
grant update (role) on memberships to nodo_app;
create policy memberships_read on memberships for select using (app.is_member(workspace_id));
create policy memberships_add on memberships for insert with check (app.is_admin(workspace_id) and role <> 'owner');
create policy memberships_edit on memberships for update using (app.is_admin(workspace_id) and role <> 'owner') with check (role <> 'owner');
create policy memberships_remove on memberships for delete
  using (role <> 'owner' and (app.is_admin(workspace_id) or user_id = app.user_id()));

-- is_admin va primero: al crear un área, la fila nueva aún no es visible para can()
-- y sin esto el RETURNING del propio alta fallaría.
grant select, insert on areas to nodo_app;
grant update (name, position, version, archived, module_version) on areas to nodo_app;
create policy areas_read on areas for select using (app.is_admin(workspace_id) or app.can(id, 'read'));
create policy areas_add on areas for insert with check (app.is_admin(workspace_id));
create policy areas_edit on areas for update using (app.is_admin(workspace_id) or app.can(id, 'define'));

grant select, insert, delete on area_grants to nodo_app;
grant update (level) on area_grants to nodo_app;
create policy grants_read on area_grants for select using (user_id = app.user_id() or app.is_admin(workspace_id));
create policy grants_add on area_grants for insert with check (app.is_admin(workspace_id));
create policy grants_edit on area_grants for update using (app.is_admin(workspace_id));
create policy grants_remove on area_grants for delete using (app.is_admin(workspace_id));

grant select, insert on collections to nodo_app;
grant update (name, schema, version, archived) on collections to nodo_app;
create policy collections_read on collections for select using (app.can(area_id, 'read'));
create policy collections_add on collections for insert with check (app.can(area_id, 'define'));
create policy collections_edit on collections for update using (app.can(area_id, 'define'));

-- No hay permiso de borrar registros: se archivan.
grant select, insert on records to nodo_app;
grant update (data, version, archived, updated_at) on records to nodo_app;
create policy records_read on records for select using (app.can(area_id, 'read'));
create policy records_add on records for insert with check (app.can(area_id, 'write') and created_by = app.user_id());
create policy records_edit on records for update using (app.can(area_id, 'write'));

grant select, insert on dashboards to nodo_app;
grant update (name, definition, version, visible) on dashboards to nodo_app;
create policy dashboards_read on dashboards for select using (app.can(area_id, 'read'));
create policy dashboards_add on dashboards for insert with check (app.can(area_id, 'define'));
create policy dashboards_edit on dashboards for update using (app.can(area_id, 'define'));

-- El libro solo se lee y se añade: sin UPDATE ni DELETE, es inmutable para la aplicación.
grant select, insert on ledger to nodo_app;
create policy ledger_read on ledger for select
  using (case when area_id is null then app.is_admin(workspace_id) else app.can(area_id, 'read') end);
create policy ledger_add on ledger for insert
  with check (actor_user_id = app.user_id() and app.is_member(workspace_id));
