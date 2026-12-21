-- Eliminar un área para siempre. Es el segundo paso de dos: primero se archiva (nada se borra) y solo un área
-- archivada se puede eliminar. Borra el área y todo lo suyo en una transacción, deja en el libro del espacio un
-- renglón de constancia sin contenido y anota la eliminación en `purges` para volver a aplicarla al restaurar un respaldo.

-- Archivar de verdad: un área archivada solo la ve quien administra su espacio. Hasta aquí solo salía de las listas;
-- una llave, un widget o una persona con concesión seguían leyéndola por su id.
create or replace function app.can(area uuid, wanted access_level) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from areas a
    join memberships m on m.workspace_id = a.workspace_id and m.user_id = app.user_id()
    where a.id = area
      and (m.role in ('owner', 'admin')
           or (not a.archived
               and exists (select 1 from area_grants g
                           where g.area_id = a.id and g.user_id = m.user_id and g.level >= wanted)))
  ) and (app.key_id() is null
         or (coalesce(app.key_cap(area) >= wanted, false) and not exists (select 1 from areas where id = area and archived)))
$$;

-- Lista de purgas: lo eliminado a propósito que un respaldo viejo todavía contiene. Solo ids y fecha.
-- `kind` crece con la Fase 6 (cuentas). La aplicación no la toca: la escribe `app.delete_area`.
-- «if not exists»: infra/purgas.sql la crea al restaurar un respaldo anterior a esta migración.
create table if not exists purges (
  kind      text not null check (kind in ('area')),
  target_id uuid not null,
  at        timestamptz not null default now(),
  primary key (kind, target_id)
);
alter table purges enable row level security;
alter table purges force row level security;

-- Qué se llevaría el borrado, con los mismos números que se anotan en la constancia. Las notas van aparte
-- porque toda área nace con su colección de notas y contarla como «colección» confundiría.
create function app.area_summary(p_area uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare ws uuid;
begin
  select workspace_id into ws from areas where id = p_area;
  if ws is null or app.user_id() is null or app.key_id() is not null or not app.is_admin(ws) then
    raise exception 'solo quien administra' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'collections', (select count(*) from collections where area_id = p_area and key <> 'notas'),
    'records', (select count(*) from records r join collections c on c.id = r.collection_id where r.area_id = p_area and c.key <> 'notas'),
    'dashboards', (select count(*) from dashboards where area_id = p_area),
    'notes', (select count(*) from records r join collections c on c.id = r.collection_id where r.area_id = p_area and c.key = 'notas'),
    'widgets', (select count(*) from widgets where area_id = p_area),
    'people', (select count(*) from area_grants where area_id = p_area),
    'keys', (select count(*) from key_grants kg join agent_keys k on k.id = kg.key_id where kg.area_id = p_area and k.kind <> 'widget'),
    'invitations', (select count(*) from access_invites where area_id = p_area and accepted_at is null and declined_at is null and revoked_at is null),
    'history', (select count(*) from ledger where area_id = p_area) + (select count(*) from imported_ledger where area_id = p_area)
  );
end $$;

-- Quita el área de las invitaciones por enlace y por cuenta que la nombran en su JSON (no hay llave foránea que lo haga);
-- una pendiente que se queda sin áreas se cancela. Las de un solo área ya se fueron con ella por la llave foránea.
create function app.forget_area_in_invites(p_area uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare t text; ws uuid;
begin
  select workspace_id into ws from areas where id = p_area;
  if app.user_id() is null or app.key_id() is not null or ws is null or app.role_in(ws) is distinct from 'owner' then
    raise exception 'solo el dueño del espacio' using errcode = '42501';
  end if;
  foreach t in array array['invitations', 'access_invites'] loop
    execute format($f$
      update %1$I i set grants = n.g,
             revoked_at = case when i.accepted_at is null and i.revoked_at is null and i.role = 'member' and jsonb_array_length(n.g) = 0 then now() else i.revoked_at end
      from (select id, coalesce((select jsonb_agg(x) from jsonb_array_elements(grants) x where x ->> 'area' <> $1::text), '[]'::jsonb) as g
            from %1$I where grants @> jsonb_build_array(jsonb_build_object('area', $1::text))) n
      where n.id = i.id $f$, t) using p_area;
  end loop;
end $$;

-- Solo las llaman otras funciones (delete_area y move_area): nadie más las pide por su cuenta.
revoke execute on function app.forget_area_in_invites(uuid) from public;

-- Lo que sigue a un área sin llave foránea que lo borre con ella: sus widgets y las llaves de esos widgets.
-- Las demás llaves y conexiones se quedan, sin tope sobre el área (key_grants cae en cascada).
create function app.drop_area_widgets(p_area uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare keys uuid[]; ws uuid;
begin
  select workspace_id into ws from areas where id = p_area;
  if app.user_id() is null or app.key_id() is not null or ws is null or app.role_in(ws) is distinct from 'owner' then
    raise exception 'solo el dueño del espacio' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct x.key_id), '{}') into keys from (
    select key_id from widgets where area_id = p_area
    union select kg.key_id from key_grants kg join agent_keys k on k.id = kg.key_id where kg.area_id = p_area and k.kind = 'widget'
  ) x;
  delete from widgets where area_id = p_area;
  delete from agent_keys where kind = 'widget' and id = any(keys);
end $$;
revoke execute on function app.drop_area_widgets(uuid) from public;

-- Eliminar definitivamente. Solo el dueño del espacio, nunca con llave, y solo un área archivada cuyo nombre se escribe igual.
-- Quien no es miembro recibe «no existe»; un miembro que no es dueño, «sin permiso».
create function app.delete_area(p_area uuid, p_confirm text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); a areas; summary jsonb;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into a from areas where id = p_area for update;
  if not found or app.role_in(a.workspace_id) is null then raise exception 'esa área no existe' using errcode = 'P0002'; end if;
  if app.role_in(a.workspace_id) <> 'owner' then raise exception 'solo el dueño del espacio elimina áreas' using errcode = '42501'; end if;
  if not a.archived then raise exception 'archiva el área antes de eliminarla' using errcode = 'NI001'; end if;
  if btrim(coalesce(p_confirm, '')) <> btrim(a.name) then raise exception 'el nombre escrito no coincide con el del área' using errcode = 'NI001'; end if;

  summary := app.area_summary(p_area);
  perform app.drop_area_widgets(p_area);
  perform app.forget_area_in_invites(p_area);
  -- la constancia vive a nivel de espacio (sin área): nombre, identificador y conteos, nada del contenido
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, before, reason)
  values (a.workspace_id, null, me, 'delete_area', 'area', p_area, jsonb_build_object('name', a.name, 'module', a.module) || summary, p_reason);
  insert into purges (kind, target_id) values ('area', p_area);
  -- el resto cae por «on delete cascade»: concesiones, colecciones, registros, tableros, libro del área,
  -- topes de llaves, invitaciones a esa sola área e historial importado
  delete from areas where id = p_area;
  return summary;
end $$;
