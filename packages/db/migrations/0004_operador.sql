-- Operador de la instancia: la cuenta que puede generar códigos de registro desde la aplicación.
-- Se nombra por SQL de administrador (o con NODO_OPERADOR en migrar.ts): nodo_app no puede tocar la columna.

alter table profiles add column is_operator boolean not null default false;

-- El permiso de lectura pasa a columnas para que ninguna cuenta vea quién es operador.
revoke select on profiles from nodo_app;
grant select (user_id, username, name, timezone, locale, created_at) on profiles to nodo_app;

create function app.is_operator() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select is_operator from profiles where user_id = app.user_id()), false) $$;

create table instance_invites (
  id         uuid primary key default uuidv7(),
  -- solo el sha-256 del código normalizado; el código en claro nunca se guarda
  code_hash  text not null unique,
  created_by uuid not null references profiles,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  max_uses   int not null default 1 check (max_uses > 0),
  uses       int not null default 0 check (uses >= 0),
  revoked_at timestamptz,
  note       text check (length(note) <= 80)
);

alter table instance_invites enable row level security;
alter table instance_invites force row level security;

grant select, insert on instance_invites to nodo_app;
create policy instance_invites_read on instance_invites for select using (app.is_operator());
create policy instance_invites_add on instance_invites for insert with check (app.is_operator() and created_by = app.user_id() and uses = 0 and revoked_at is null);

-- Mayúsculas y sin separadores: «abcd-efgh» y «ABCDEFGH» son el mismo código.
create function app.instance_code_hash(p_code text) returns text
language sql immutable
as $$ select encode(sha256(convert_to(upper(regexp_replace(p_code, '[^A-Za-z0-9]', '', 'g')), 'UTF8')), 'hex') $$;

-- Para el registro, antes de que exista cuenta o actor. No dice nada más que sí o no.
create function app.instance_invite_open(p_code text) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from instance_invites
    where code_hash = app.instance_code_hash(p_code) and revoked_at is null and expires_at > now() and uses < max_uses
  )
$$;

-- Un solo UPDATE condicionado: si dos registros compiten por el último uso, solo uno lo consigue.
-- Inexistente, vencido, agotado o revocado dan el mismo error (P0002).
create function app.consume_instance_invite(p_code text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update instance_invites set uses = uses + 1
  where code_hash = app.instance_code_hash(p_code) and revoked_at is null and expires_at > now() and uses < max_uses;
  if not found then raise exception 'invitación no encontrada' using errcode = 'P0002'; end if;
end $$;

create function app.revoke_instance_invite(p_id uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not app.is_operator() then raise exception 'solo el operador' using errcode = '42501'; end if;
  update instance_invites set revoked_at = now() where id = p_id and revoked_at is null;
  return found;
end $$;
