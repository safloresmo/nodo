-- Compartir con cuentas que ya existen: invitaciones directas con aceptación, acceso a una sola área sin ser
-- miembro del espacio, retirar acceso sin dejar llaves vivas, transferir un espacio y mover un área de uno a otro.
-- Todo lo que cambia quién entra o sale pasa por funciones: la aplicación no inserta membresías a mano.

-- Un invitado entra a áreas sueltas: es miembro solo para la base (sin eso no hay concesiones que valgan),
-- pero no ve a los demás miembros ni el resto del espacio. Una columna y no un valor nuevo del tipo de rol:
-- así ninguna política ni función existente cambia de significado.
alter table memberships add column guest boolean not null default false;
alter table memberships add constraint memberships_guest_member check (not guest or role = 'member');
alter table invitations add column guest boolean not null default false;
alter table invitations add constraint invitations_guest_member check (not guest or role = 'member');

create function app.is_guest(ws uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select guest from memberships where workspace_id = ws and user_id = app.user_id()), false) $$;

-- Un invitado solo ve su propia fila; quien administra, todas; un miembro, las de los miembros (no las de invitados).
drop policy memberships_read on memberships;
create policy memberships_read on memberships for select
  using (user_id = app.user_id() or app.is_admin(workspace_id)
         or (app.is_member(workspace_id) and not guest and not app.is_guest(workspace_id)));

-- Quién ve el nombre de quién: un invitado, solo el de quien administra el espacio y el de quien comparte alguna de sus áreas.
create or replace function app.shares_workspace(other uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from memberships mine
    join memberships theirs using (workspace_id)
    where mine.user_id = app.user_id() and theirs.user_id = other
      and (app.key_id() is null or app.role_in(mine.workspace_id) is not null)
      and (not mine.guest
           or theirs.role in ('owner', 'admin')
           or exists (select 1 from area_grants a join area_grants b on b.area_id = a.area_id
                      where a.workspace_id = mine.workspace_id and a.user_id = mine.user_id and b.user_id = other))
  )
$$;

-- Más de una persona con acceso a esta área: la pantalla pone la autoría solo donde hay con quién compartir.
create function app.area_shared(area uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select app.can(area, 'read') and (
    select count(*) from areas a join memberships m on m.workspace_id = a.workspace_id
    where a.id = area and (m.role in ('owner', 'admin') or exists (select 1 from area_grants g where g.area_id = a.id and g.user_id = m.user_id))
  ) > 1
$$;

-- El enlace de invitación acepta también a un invitado: si ya lo era de ese espacio, solo suma el área.
create or replace function app.accept_invitation(p_token_hash text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); inv invitations; cur memberships; n integer := 0;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into inv from invitations where token_hash = p_token_hash for update;
  if not found or inv.accepted_at is not null or inv.revoked_at is not null or inv.expires_at <= now() then
    raise exception 'invitación no encontrada' using errcode = 'P0002';
  end if;
  select * into cur from memberships where workspace_id = inv.workspace_id and user_id = me;
  if found then
    if not (cur.guest and inv.guest) then raise exception 'ya es miembro' using errcode = '23505'; end if;
  else
    insert into memberships (workspace_id, user_id, role, guest) values (inv.workspace_id, me, inv.role, inv.guest);
  end if;
  if inv.role = 'member' then
    insert into area_grants (area_id, workspace_id, user_id, level)
    select distinct on (a.id) a.id, a.workspace_id, me, (g.value ->> 'level')::access_level
    from jsonb_array_elements(inv.grants) g
    join areas a on a.id = (g.value ->> 'area')::uuid and a.workspace_id = inv.workspace_id and not a.archived
    order by a.id, (g.value ->> 'level')::access_level desc
    on conflict (area_id, user_id) do update set level = greatest(area_grants.level, excluded.level);
    get diagnostics n = row_count;
  end if;
  -- un enlace de invitado cuya área ya no está en este espacio (se movió o se eliminó) no deja una membresía vacía
  if inv.guest and n = 0 then raise exception 'invitación no encontrada' using errcode = 'P0002'; end if;
  update invitations set accepted_by = me, accepted_at = now() where id = inv.id;
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason)
  values (inv.workspace_id, null, me, 'accept', 'invitation', inv.id, jsonb_build_object('role', inv.role, 'guest', inv.guest), 'invitación aceptada');
  return inv.workspace_id;
end $$;

-- Invitaciones a una cuenta que ya existe, con aceptación. area_id nulo: al espacio entero.
-- invitee_id queda nulo cuando el nombre no existe: la fila se ve igual para quien invita y nunca se liga a nadie,
-- así que quien se registre después con ese nombre no recibe nada.
create table access_invites (
  id               uuid primary key default uuidv7(),
  workspace_id     uuid not null references workspaces on delete cascade,
  area_id          uuid,
  invited_by       uuid not null references profiles,
  invitee_id       uuid references profiles,
  invitee_username text not null check (invitee_username ~ '^[a-z0-9_]{3,30}$'),
  role             member_role not null check (role in ('admin', 'member')),
  level            access_level,
  -- [{"area": "<uuid>", "level": "read|write|define"}]; solo cuenta para el rol member de un espacio entero
  grants           jsonb not null default '[]' check (jsonb_typeof(grants) = 'array'),
  expires_at       timestamptz not null,
  accepted_at      timestamptz,
  declined_at      timestamptz,
  revoked_at       timestamptz,
  created_at       timestamptz not null default now(),
  foreign key (area_id, workspace_id) references areas (id, workspace_id) on delete cascade,
  check ((area_id is null) = (level is null)),
  check (area_id is null or role = 'member')
);
create index access_invites_workspace on access_invites (workspace_id, created_at desc);
create index access_invites_invitee on access_invites (invitee_id) where invitee_id is not null;
create index access_invites_by on access_invites (invited_by, created_at desc);
-- una sola pendiente por persona y destino; las caducadas se retiran al volver a invitar
create unique index access_invites_pending on access_invites (workspace_id, coalesce(area_id, '00000000-0000-0000-0000-000000000000'::uuid), invitee_username)
  where accepted_at is null and declined_at is null and revoked_at is null;

alter table access_invites enable row level security;
alter table access_invites force row level security;
-- solo se lee: crear, responder y cancelar son funciones
grant select on access_invites to nodo_app;
create policy access_invites_read on access_invites for select using (app.is_admin(workspace_id));

-- Mover un área cambia su workspace_id: toda llave foránea que lo lleve junto con el área lo sigue sola.
do $$
declare c record;
begin
  for c in
    select con.conrelid::regclass as tbl, con.conname, pg_get_constraintdef(con.oid) as def
    from pg_constraint con
    where con.contype = 'f' and con.connamespace = 'public'::regnamespace
      and con.confrelid in ('public.areas'::regclass, 'public.collections'::regclass)
      and con.confupdtype <> 'c'
      and exists (select 1 from unnest(con.confkey) k join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k where a.attname = 'workspace_id')
  loop
    execute format('alter table %s drop constraint %I', c.tbl, c.conname);
    execute format('alter table %s add constraint %I %s', c.tbl, c.conname, regexp_replace(c.def, '( (NOT )?DEFERRABLE.*)?$', ' ON UPDATE CASCADE\1'));
  end loop;
end $$;

-- Invitar. Responde lo mismo exista o no el nombre: hace las mismas operaciones y deja el mismo renglón.
-- El tope por hora cuenta también las canceladas, para que no se pueda tantear nombres cancelando.
create function app.invite_user(p_ws uuid, p_area uuid, p_username text, p_role member_role, p_level access_level, p_grants jsonb, p_days int, p_reason text)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); u text := lower(btrim(p_username)); target uuid; cur memberships; new_id uuid;
begin
  if me is null or app.key_id() is not null or not app.is_admin(p_ws) then raise exception 'solo quien administra' using errcode = '42501'; end if;
  if (select count(*) from access_invites where invited_by = me and created_at > now() - interval '1 hour') >= 30 then
    raise exception 'demasiadas invitaciones en una hora: espera un rato' using errcode = 'NI002';
  end if;
  if u !~ '^[a-z0-9_]{3,30}$' then raise exception 'un nombre de usuario son de 3 a 30 letras minúsculas, números o guion bajo' using errcode = 'NI001'; end if;
  if u = (select username from profiles where user_id = me) then raise exception 'no puedes invitarte a ti' using errcode = 'NI001'; end if;
  if p_area is not null and not exists (select 1 from areas where id = p_area and workspace_id = p_ws and not archived) then
    raise exception 'esa área no existe en este espacio' using errcode = 'NI001';
  end if;

  -- esto solo contesta con lo que quien administra ya ve en la lista de miembros
  select user_id into target from profiles where username = u;
  if target is not null then
    select * into cur from memberships where workspace_id = p_ws and user_id = target;
    if found then
      if cur.role in ('owner', 'admin') then raise exception 'esa persona ya administra el espacio' using errcode = 'NI001'; end if;
      if p_area is not null then
        if exists (select 1 from area_grants where area_id = p_area and user_id = target and level >= p_level) then
          raise exception 'esa persona ya tiene ese acceso al área' using errcode = 'NI001';
        end if;
      elsif p_role = 'member' and not cur.guest then
        raise exception 'esa persona ya es miembro: cambia sus permisos desde Miembros' using errcode = 'NI001';
      end if;
    end if;
  end if;

  update access_invites set revoked_at = now()
  where workspace_id = p_ws and area_id is not distinct from p_area and invitee_username = u
    and accepted_at is null and declined_at is null and revoked_at is null and expires_at <= now();
  insert into access_invites (workspace_id, area_id, invited_by, invitee_id, invitee_username, role, level, grants, expires_at)
  values (p_ws, p_area, me, target, u, p_role, p_level, coalesce(p_grants, '[]'), now() + make_interval(days => least(greatest(p_days, 1), 90)))
  returning id into new_id;
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason)
  values (p_ws, null, me, 'invite_user', 'invitation', new_id,
          jsonb_build_object('para', u, 'area', p_area, 'role', p_role, 'level', p_level, 'grants', coalesce(p_grants, '[]')), p_reason);
  return new_id;
end $$;

-- Las invitaciones que me hicieron, con los nombres que necesito para decidir: yo todavía no veo ese espacio.
create function app.my_invitations()
returns table (id uuid, workspace text, area_id uuid, area text, role member_role, level access_level, grants jsonb, by_name text, by_username text, expires_at timestamptz, created_at timestamptz)
language sql stable security definer set search_path = public, pg_temp
as $$
  select i.id,
         case when w.kind = 'personal' then 'Personal de ' || o.name else w.name end,
         i.area_id, a.name, i.role, i.level,
         coalesce((select jsonb_agg(jsonb_build_object('area', x.id, 'nombre', x.name, 'level', g.value ->> 'level') order by x.name)
                   from jsonb_array_elements(i.grants) g
                   join areas x on x.id = (g.value ->> 'area')::uuid and x.workspace_id = i.workspace_id and not x.archived), '[]'),
         p.name, p.username, i.expires_at, i.created_at
  from access_invites i
  join workspaces w on w.id = i.workspace_id
  join profiles o on o.user_id = w.owner_id
  join profiles p on p.user_id = i.invited_by
  left join areas a on a.id = i.area_id
  where app.key_id() is null and i.invitee_id = app.user_id()
    and i.accepted_at is null and i.declined_at is null and i.revoked_at is null and i.expires_at > now()
  order by i.id desc
$$;

-- Aceptar o rechazar. Inexistente, ajena, vencida, ya respondida o cancelada dan el mismo error (P0002).
create function app.respond_invitation(p_id uuid, p_accept boolean) returns table (out_workspace uuid, out_area uuid)
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); inv access_invites; cur memberships;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into inv from access_invites where id = p_id and invitee_id = me for update;
  if not found or inv.accepted_at is not null or inv.declined_at is not null or inv.revoked_at is not null or inv.expires_at <= now() then
    raise exception 'invitación no encontrada' using errcode = 'P0002';
  end if;
  if not p_accept then
    update access_invites set declined_at = now() where id = inv.id;
    insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason)
    values (inv.workspace_id, null, me, 'decline_invite', 'invitation', inv.id, jsonb_build_object('area', inv.area_id), 'invitación rechazada');
    out_workspace := inv.workspace_id; out_area := inv.area_id;
    return next;
    return;
  end if;
  -- quien invitó debe seguir administrando, y el área seguir ahí
  if not exists (select 1 from memberships where workspace_id = inv.workspace_id and user_id = inv.invited_by and role in ('owner', 'admin'))
     or (inv.area_id is not null and not exists (select 1 from areas where id = inv.area_id and workspace_id = inv.workspace_id and not archived)) then
    raise exception 'invitación no encontrada' using errcode = 'P0002';
  end if;

  select * into cur from memberships where workspace_id = inv.workspace_id and user_id = me;
  if inv.area_id is not null then
    if not found then
      insert into memberships (workspace_id, user_id, role, guest) values (inv.workspace_id, me, 'member', true);
    end if;
    insert into area_grants (area_id, workspace_id, user_id, level) values (inv.area_id, inv.workspace_id, me, inv.level)
    on conflict (area_id, user_id) do update set level = greatest(area_grants.level, excluded.level);
  elsif inv.role = 'admin' then
    if not found then
      insert into memberships (workspace_id, user_id, role) values (inv.workspace_id, me, 'admin');
    elsif cur.role = 'member' then
      update memberships set role = 'admin', guest = false where workspace_id = inv.workspace_id and user_id = me;
    end if;
  else
    if not found then
      insert into memberships (workspace_id, user_id, role) values (inv.workspace_id, me, 'member');
    elsif cur.guest then
      update memberships set guest = false where workspace_id = inv.workspace_id and user_id = me;
    end if;
    insert into area_grants (area_id, workspace_id, user_id, level)
    select distinct on (a.id) a.id, a.workspace_id, me, (g.value ->> 'level')::access_level
    from jsonb_array_elements(inv.grants) g
    join areas a on a.id = (g.value ->> 'area')::uuid and a.workspace_id = inv.workspace_id and not a.archived
    order by a.id, (g.value ->> 'level')::access_level desc
    on conflict (area_id, user_id) do update set level = greatest(area_grants.level, excluded.level);
  end if;
  update access_invites set accepted_at = now() where id = inv.id;
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason)
  values (inv.workspace_id, null, me, 'accept_invite', 'invitation', inv.id,
          jsonb_build_object('role', inv.role, 'area', inv.area_id, 'level', inv.level, 'grants', inv.grants), 'invitación aceptada');
  out_workspace := inv.workspace_id; out_area := inv.area_id;
  return next;
end $$;

create function app.cancel_invite(p_id uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); inv access_invites;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into inv from access_invites where id = p_id for update;
  if not found or not app.is_admin(inv.workspace_id) or inv.accepted_at is not null or inv.declined_at is not null or inv.revoked_at is not null then
    raise exception 'invitación no encontrada' using errcode = 'P0002';
  end if;
  update access_invites set revoked_at = now() where id = inv.id;
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason)
  values (inv.workspace_id, null, me, 'cancel_invite', 'invitation', inv.id, jsonb_build_object('para', inv.invitee_username, 'area', inv.area_id), p_reason);
  return inv.workspace_id;
end $$;

-- Tras quitar o bajar a alguien: sin concesión un invitado deja de ser miembro, y las llaves y conexiones de agente
-- sobre lo que ya no alcanza pierden ese tope (se borra, no solo queda sin efecto: si algún día vuelve a tener acceso,
-- no reviven). Un widget no se toca: ya responde «sin acceso» sin decir por qué, y es de solo lectura.
-- Con acceso que solo baja de nivel no hace falta nada: el tope de una llave ya es el menor de los dos.
create function app.prune_access(p_ws uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null or not (p_user = app.user_id() or app.is_admin(p_ws)) then
    raise exception 'sin permiso' using errcode = '42501';
  end if;
  delete from memberships where workspace_id = p_ws and user_id = p_user and guest
    and not exists (select 1 from area_grants g where g.workspace_id = p_ws and g.user_id = p_user);
  delete from key_grants kg using agent_keys k
  where k.id = kg.key_id and k.kind <> 'widget' and k.user_id = p_user and kg.workspace_id = p_ws
    and not exists (select 1 from memberships m where m.workspace_id = p_ws and m.user_id = p_user
                    and (m.role in ('owner', 'admin') or exists (select 1 from area_grants g where g.area_id = kg.area_id and g.user_id = p_user)));
end $$;

-- El dueño no se va sin dejar a otro: pasa la propiedad a un miembro y queda como administrador.
create function app.transfer_workspace(p_ws uuid, p_to uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); cur memberships;
begin
  if me is null or app.key_id() is not null or app.role_in(p_ws) is distinct from 'owner' then
    raise exception 'solo el dueño' using errcode = '42501';
  end if;
  if (select kind from workspaces where id = p_ws) = 'personal' then raise exception 'el espacio personal no se transfiere' using errcode = 'NI001'; end if;
  if p_to = me then raise exception 'ya eres el dueño' using errcode = 'NI001'; end if;
  select * into cur from memberships where workspace_id = p_ws and user_id = p_to;
  if not found or cur.guest then raise exception 'solo se transfiere a un miembro del espacio, no a un invitado a áreas sueltas' using errcode = 'NI001'; end if;
  update workspaces set owner_id = p_to where id = p_ws;
  update memberships set role = 'owner' where workspace_id = p_ws and user_id = p_to;
  update memberships set role = 'admin' where workspace_id = p_ws and user_id = me;
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, before, after, reason)
  values (p_ws, null, me, 'transfer', 'workspace', p_ws, jsonb_build_object('owner', me), jsonb_build_object('owner', p_to), p_reason);
end $$;

-- Mueve un área, con todo lo suyo, a otro espacio, en la misma transacción que la llama. Quien mueve es dueño del
-- espacio de origen y administra el de destino: un administrador no puede sacar un área del alcance del dueño.
-- Quien tenía concesión sobre el área sigue con ella (como invitado si no era miembro del destino); los administradores
-- del espacio de origen que no lo sean del destino la pierden, y con ellos sus llaves (sus widgets responden «sin acceso»).
create function app.move_area(p_area uuid, p_to uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); a areas; t record; u record; from_name text; to_name text;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into a from areas where id = p_area;
  if not found then raise exception 'esa área no existe' using errcode = 'P0002'; end if;
  if app.role_in(a.workspace_id) is distinct from 'owner' or not app.is_admin(p_to) then
    raise exception 'mover un área exige ser dueño del espacio de origen y administrar el de destino' using errcode = '42501';
  end if;
  if a.workspace_id = p_to then raise exception 'el área ya está en ese espacio' using errcode = 'NI001'; end if;
  if a.archived then raise exception 'un área archivada no se mueve: restáurala primero' using errcode = 'NI001'; end if;
  select name into from_name from workspaces where id = a.workspace_id;
  select name into to_name from workspaces where id = p_to;
  -- los enlaces de invitación que nombran el área ya no valen para ella
  perform app.forget_area_in_invites(p_area);

  insert into memberships (workspace_id, user_id, role, guest)
  select p_to, g.user_id, 'member', true from area_grants g where g.area_id = p_area
  on conflict do nothing;
  update areas set workspace_id = p_to where id = p_area;
  -- lo que lleve workspace_id y area_id sin llave foránea que lo siga
  for t in select c.table_name from information_schema.columns c
           join information_schema.columns d on d.table_schema = c.table_schema and d.table_name = c.table_name and d.column_name = 'area_id'
           join information_schema.tables x on x.table_schema = c.table_schema and x.table_name = c.table_name and x.table_type = 'BASE TABLE'
           where c.table_schema = 'public' and c.column_name = 'workspace_id' and c.table_name <> 'areas' loop
    execute format('update %I set workspace_id = $1 where area_id = $2 and workspace_id <> $1', t.table_name) using p_to, p_area;
  end loop;
  update access_invites set revoked_at = now()
  where area_id = p_area and accepted_at is null and declined_at is null and revoked_at is null;

  for u in select distinct x.user_id from (
             select user_id from area_grants where area_id = p_area
             union select k.user_id from key_grants kg join agent_keys k on k.id = kg.key_id where kg.area_id = p_area
             union select owner_id from widgets where area_id = p_area
             union select user_id from memberships where workspace_id = a.workspace_id and guest) x loop
    perform app.prune_access(a.workspace_id, u.user_id);
    perform app.prune_access(p_to, u.user_id);
  end loop;

  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, before, after, reason)
  values (p_to, p_area, me, 'move', 'area', p_area,
          jsonb_build_object('workspace_id', a.workspace_id, 'workspace', from_name), jsonb_build_object('workspace_id', p_to, 'workspace', to_name, 'name', a.name), p_reason),
         (a.workspace_id, null, me, 'move_out', 'area', p_area,
          jsonb_build_object('workspace_id', a.workspace_id, 'workspace', from_name, 'name', a.name), jsonb_build_object('workspace_id', p_to, 'workspace', to_name), p_reason);
end $$;
