-- Invitaciones por enlace. El token en claro nunca se guarda: solo su sha-256 en hexadecimal.

create table invitations (
  id           uuid primary key default uuidv7(),
  workspace_id uuid not null references workspaces on delete cascade,
  invited_by   uuid not null references profiles,
  role         member_role not null check (role <> 'owner'),
  -- [{"area": "<uuid>", "level": "read|write|define"}]; solo cuenta para el rol member
  grants       jsonb not null default '[]' check (jsonb_typeof(grants) = 'array'),
  token_hash   text not null unique,
  email        text,
  expires_at   timestamptz not null,
  accepted_by  uuid references profiles,
  accepted_at  timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz not null default now()
);
create index invitations_workspace on invitations (workspace_id, created_at desc);

alter table invitations enable row level security;
alter table invitations force row level security;

grant select, insert on invitations to nodo_app;
grant update (revoked_at) on invitations to nodo_app;
create policy invitations_read on invitations for select using (app.is_admin(workspace_id));
create policy invitations_add on invitations for insert with check (app.is_admin(workspace_id) and invited_by = app.user_id());
create policy invitations_edit on invitations for update using (app.is_admin(workspace_id));

-- Quien se va de un espacio borra sus propias concesiones; 0001 solo dejaba a quien administra.
create policy grants_leave on area_grants for delete using (user_id = app.user_id());

-- Para el registro, cuando todavía no hay actor. No dice nada más que sí o no.
create function app.invitation_open(p_token_hash text) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from invitations
    where token_hash = p_token_hash and accepted_at is null and revoked_at is null and expires_at > now()
  )
$$;

-- Inexistente, caducada, revocada o usada dan el mismo error (P0002) para no dar pistas.
create function app.accept_invitation(p_token_hash text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); inv invitations;
begin
  if me is null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into inv from invitations where token_hash = p_token_hash for update;
  if not found or inv.accepted_at is not null or inv.revoked_at is not null or inv.expires_at <= now() then
    raise exception 'invitación no encontrada' using errcode = 'P0002';
  end if;
  if exists (select 1 from memberships where workspace_id = inv.workspace_id and user_id = me) then
    raise exception 'ya es miembro' using errcode = '23505';
  end if;

  insert into memberships (workspace_id, user_id, role) values (inv.workspace_id, me, inv.role);
  if inv.role = 'member' then
    -- solo áreas de este espacio y vigentes; si hay una repetida gana la primera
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
