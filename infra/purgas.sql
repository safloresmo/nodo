-- Vuelve a borrar lo que se eliminó a propósito después de un respaldo (docs/adr/0003, «Borrado y respaldos»).
-- Lo corre infra/restaurar.sh con `psql -1 -v lista=<líneas «area|<id>|<fecha>», «persona|…» o «espacio|…»>`, tras restaurar
-- y antes de abrir el servicio. No depende de las funciones de las migraciones 0012 ni 0019: el respaldo puede ser anterior.
-- Debe dejar lo mismo que app.delete_area (0012) y app.purge_person_data (0019): mantenerlos al día juntos.

create table if not exists purges (
  kind      text not null check (kind in ('area', 'persona', 'espacio')),
  target_id uuid not null,
  at        timestamptz not null default now(),
  primary key (kind, target_id)
);
alter table purges enable row level security;
alter table purges force row level security;
-- una tabla de antes de la 0019 solo conoce las áreas
alter table purges drop constraint if exists purges_kind_check;
alter table purges add constraint purges_kind_check check (kind in ('area', 'persona', 'espacio'));

-- La lista de fuera de la base (purgas.txt, que viaja con los respaldos) puede traer más que la del propio respaldo.
insert into purges (kind, target_id, at)
select s[1], s[2]::uuid, s[3]::timestamptz
from (select string_to_array(l, '|') as s from unnest(string_to_array(:'lista', E'\n')) l where l <> '') x
on conflict do nothing;

do $$
declare p record; keys uuid[]; t text; n int := 0;
begin
  for p in select target_id from purges where kind = 'area' loop
    select coalesce(array_agg(distinct x.key_id), '{}') into keys from (
      select key_id from widgets where area_id = p.target_id
      union select kg.key_id from key_grants kg join agent_keys k on k.id = kg.key_id where kg.area_id = p.target_id and k.kind = 'widget'
    ) x;
    delete from widgets where area_id = p.target_id;
    delete from agent_keys where kind = 'widget' and id = any(keys);
    foreach t in array array['invitations', 'access_invites'] loop
      execute format($f$
        update %1$I i set grants = g.nuevas,
               revoked_at = case when i.accepted_at is null and i.revoked_at is null and i.role = 'member' and jsonb_array_length(g.nuevas) = 0 then now() else i.revoked_at end
        from (select id, coalesce((select jsonb_agg(x) from jsonb_array_elements(grants) x where x ->> 'area' <> $1::text), '[]'::jsonb) as nuevas
              from %1$I where grants @> jsonb_build_array(jsonb_build_object('area', $1::text))) g
        where g.id = i.id $f$, t) using p.target_id;
    end loop;
    if exists (select 1 from areas where id = p.target_id) then
      delete from areas where id = p.target_id;
      n := n + 1;
    end if;
  end loop;
  raise notice 'purgas: % áreas volvieron a borrarse', n;
end $$;

-- Las cuentas: «Persona eliminada» (la que hereda lo que escribieron), la función con la que se borra a cada una
-- (el mismo texto que la migración 0019) y su aplicación a cada cuenta de la lista. La función se queda en la base; la
-- migración 0019 la vuelve a crear si el respaldo es anterior a ella.
insert into profiles (user_id, username, name)
select '00000000-0000-0000-0000-00000000de1e', 'persona_eliminada', 'Persona eliminada' where exists (select 1 from purges where kind = 'persona')
on conflict do nothing;

create or replace function app.purge_person_data(p_user uuid, p_delete_ws uuid[]) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s constant uuid := '00000000-0000-0000-0000-00000000de1e';
  w record; heir uuid; uname text; mail text; keys uuid[];
begin
  select username into uname from profiles where user_id = p_user;

  -- 1. espacios que posee: el personal y los que eligió eliminar (o donde no queda nadie) se borran con todo; en los demás
  -- pasa la propiedad a quien administra desde hace más (nunca queda un espacio sin dueño)
  for w in select id, kind from workspaces where owner_id = p_user loop
    if w.kind = 'personal' or w.id = any (coalesce(p_delete_ws, '{}'))
       or not exists (select 1 from memberships m where m.workspace_id = w.id and m.user_id <> p_user and not m.guest) then
      select coalesce(array_agg(key_id), '{}') into keys from widgets where workspace_id = w.id;
      delete from widgets where workspace_id = w.id;
      delete from agent_keys where id = any (keys);
      delete from workspaces where id = w.id;
      insert into purges (kind, target_id) values ('espacio', w.id) on conflict do nothing;
    else
      select m.user_id into heir from memberships m
      where m.workspace_id = w.id and m.user_id <> p_user and not m.guest
      order by (m.role = 'admin') desc, m.since, m.user_id limit 1;
      update workspaces set owner_id = heir where id = w.id;
      update memberships set role = 'owner' where workspace_id = w.id and user_id = heir;
      insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, before, after, reason)
      values (w.id, null, s, 'transfer', 'workspace', w.id, jsonb_build_object('owner', s), jsonb_build_object('owner', heir), 'cuenta eliminada');
    end if;
  end loop;

  -- 2. constancia en los espacios compartidos donde seguía: sin nombre, sin nada de la persona
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason)
  select m.workspace_id, null, s, 'delete_account', 'person', s, 'cuenta eliminada'
  from memberships m join workspaces z on z.id = m.workspace_id
  where m.user_id = p_user and not m.guest and z.kind = 'shared';

  -- 3. lo que escribió en áreas de otras personas se queda, sin su identidad
  update ledger set key_id = null where key_id in (select id from agent_keys where user_id = p_user);
  update records set created_by = s where created_by = p_user;
  update ledger set before = replace(before::text, p_user::text, s::text)::jsonb where before::text like '%' || p_user::text || '%';
  update ledger set after = replace(after::text, p_user::text, s::text)::jsonb where after::text like '%' || p_user::text || '%';
  if uname is not null then
    update ledger set after = jsonb_set(after, '{para}', '"persona eliminada"') where action in ('invite_user', 'cancel_invite') and after ->> 'para' = uname;
  end if;
  update ledger set target_id = s where target_id = p_user;
  update ledger set actor_user_id = s where actor_user_id = p_user;
  update invitations set accepted_by = s where accepted_by = p_user;
  delete from invitations where invited_by = p_user and accepted_at is null;
  update invitations set invited_by = s where invited_by = p_user;
  update instance_invites set created_by = s where created_by = p_user;
  if to_regclass('public.access_invites') is not null then
    delete from access_invites where invitee_id = p_user or (invitee_username = uname and accepted_at is null);
    delete from access_invites where invited_by = p_user and accepted_at is null and declined_at is null and revoked_at is null;
    update access_invites set invited_by = s where invited_by = p_user;
  end if;

  -- 4. sus accesos a lo ajeno
  delete from area_grants where user_id = p_user;
  delete from memberships where user_id = p_user;

  -- 5. sus widgets, conexiones (con su secreto cifrado) y llaves; las conexiones antes que las llaves por la llave propia de cada una
  select coalesce(array_agg(key_id), '{}') into keys from widgets where owner_id = p_user;
  delete from widgets where owner_id = p_user;
  delete from agent_keys where id = any (keys);
  if to_regclass('public.connections') is not null then delete from connections where user_id = p_user; end if;
  delete from agent_keys where user_id = p_user;

  -- 6. la cuenta de acceso: sesiones, cuentas, passkeys, clientes y tokens de OAuth caen con el usuario
  if to_regclass('auth."user"') is not null then
    execute 'select email from auth."user" where id::text = $1' into mail using p_user::text;
    execute 'delete from auth."user" where id::text = $1' using p_user::text;
    if to_regclass('auth.verification') is not null then
      execute 'delete from auth.verification where value = $1 or (identifier = any ($2))' using p_user::text, array[mail, lower(mail)];
    end if;
  end if;

  -- 7. el perfil y, por cascada, avisos, dispositivos, preferencias, trabajos, exportaciones y soporte
  delete from profiles where user_id = p_user;
end $$;
revoke execute on function app.purge_person_data(uuid, uuid[]) from public;

do $$
declare p record; n int := 0;
begin
  for p in select target_id from purges where kind = 'persona' loop
    if exists (select 1 from profiles where user_id = p.target_id) or exists (select 1 from workspaces where owner_id = p.target_id) then
      perform app.purge_person_data(p.target_id, array(select target_id from purges where kind = 'espacio'));
      n := n + 1;
    end if;
  end loop;
  raise notice 'purgas: % cuentas volvieron a borrarse', n;
end $$;
