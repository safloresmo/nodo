-- Casa solo trata como persona a una cuenta con acceso al área o con una invitación vigente a su cuenta. Las anotaciones
-- de «miembros» que llegaron de otra aplicación se conservan sin cuenta hasta que alguien las empareja o las archiva.

-- Cuentas con invitación vigente a esta área que todavía no entran. Solo la llaman las funciones de abajo: no se concede.
-- Una invitación por enlace no tiene `invitee_id`: no identifica a nadie y no cuenta.
create function app.house_pending(p_area uuid) returns table(user_id uuid, level access_level, since timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select i.invitee_id, i.level, i.created_at
  from access_invites i
  where i.area_id = p_area and i.invitee_id is not null and i.accepted_at is null and i.declined_at is null
    and i.revoked_at is null and i.expires_at > now() and not app.has_area_access(p_area, i.invitee_id)
$$;
revoke all on function app.house_pending(uuid) from public;

create function app.house_known(p_area uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select app.has_area_access(p_area, p_user) or exists (select 1 from app.house_pending(p_area) h where h.user_id = p_user)
$$;
revoke all on function app.house_known(uuid, uuid) from public;

-- Un campo de persona guarda el id de una cuenta con acceso o con invitación vigente (antes, solo con acceso).
create or replace function app.house_person(p_area uuid, p_who text, p_what text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if p_who is null then return; end if;
  if p_who !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception '«%» debe ser una cuenta con acceso al área o con una invitación vigente', p_what using errcode = 'NI001';
  end if;
  if not app.house_known(p_area, p_who::uuid) then
    -- Una liquidación puede cerrar una deuda histórica de quien salió; no autoriza otros campos de persona.
    if p_what not in ('de', 'a') or not exists (
      select 1 from records r join collections c on c.id = r.collection_id
      where r.area_id = p_area and c.owner_module = 'casa' and c.key in ('gastos', 'partes', 'liquidaciones')
        and p_who = any(array[r.data ->> 'pago', r.data ->> 'persona', r.data ->> 'de', r.data ->> 'a'])
    ) then
      raise exception '«%» debe ser una cuenta con acceso al área o con una invitación vigente', p_what using errcode = 'NI001';
    end if;
    if not exists (
      select 1 from records r join collections c on c.id = r.collection_id
      where r.area_id = p_area and c.owner_module = 'casa' and c.key in ('gastos', 'partes', 'liquidaciones') and not r.archived
      group by coalesce(r.data ->> 'moneda', 'MXN')
      having sum(case
        when c.key = 'gastos' and r.data ->> 'pago' = p_who then (r.data ->> 'monto')::numeric
        when c.key = 'partes' and r.data ->> 'persona' = p_who then -(r.data ->> 'monto')::numeric
        when c.key = 'liquidaciones' and r.data ->> 'de' = p_who then (r.data ->> 'monto')::numeric
        when c.key = 'liquidaciones' and r.data ->> 'a' = p_who then -(r.data ->> 'monto')::numeric
        else 0 end) <> 0
    ) then
      raise exception '«%» ya no tiene un saldo pendiente que liquidar', p_what using errcode = 'NI001';
    end if;
  end if;
end $$;

-- «miembros» (lo que quedó de otra aplicación) ya no crea personas: solo las acciones de Casa lo cambian, y una fila viva
-- apunta a una cuenta. Las filas sin cuenta que ya existen no se tocan: se quedan como «anotada sin cuenta».
create function app.check_house_member() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare c record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'casa' or c.key <> 'miembros' then return new; end if;
  -- mover el área de espacio o cualquier cambio que no toque el contenido
  if tg_op = 'UPDATE' and new.data = old.data and new.archived = old.archived then return new; end if;
  if app.undoing_own() then return new; end if;
  if coalesce(current_setting('nodo.module', true), '') <> 'casa' then
    raise exception '«miembros» solo se cambia con acciones de Casa' using errcode = 'NI003';
  end if;
  -- deshacer un emparejamiento o un archivo devuelve la fila a como estaba, aunque la deshaga otra persona
  if coalesce(current_setting('nodo.undo_of', true), '') <> '' then return new; end if;
  if not new.archived then
    if (new.data ->> 'persona') is null then
      raise exception 'una persona de la casa es una cuenta: empareja esta anotación con una o archívala' using errcode = 'NI001';
    end if;
    perform app.house_person(new.area_id, new.data ->> 'persona', 'persona');
  end if;
  return new;
end $$;
create trigger records_8_house_member before insert or update on records for each row execute function app.check_house_member();

-- La colección de anotaciones que ya hay en un área de Casa convertida pasa a ser del módulo: se le añade el campo de la
-- cuenta y deja de pedir los campos que Casa no conoce, como hace «convertir_area». Los registros no cambian. Un área sin
-- convertir la adopta «convertir_area» cuando se convierta.
do $$
declare c record; campos jsonb; orden jsonb;
begin
  for c in
    select m.id, m.schema from collections m
    where m.key = 'miembros' and m.owner_module is null and not m.archived
      and coalesce(m.schema #>> '{campos,persona,tipo}', 'texto') = 'texto'
      and exists (select 1 from areas a where a.id = m.area_id and a.module = 'casa')
      and exists (select 1 from collections q where q.area_id = m.area_id and q.key = 'quehaceres' and q.owner_module = 'casa')
  loop
    campos := coalesce((select jsonb_object_agg(k, v - 'requerido') from jsonb_each(c.schema -> 'campos') e(k, v)), '{}'::jsonb);
    if not campos ? 'persona' then
      campos := campos || '{"persona": {"tipo": "texto", "etiqueta": "Cuenta de la persona", "oculto": true}}'::jsonb;
    end if;
    orden := coalesce(c.schema -> 'orden', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(c.schema -> 'campos') k));
    if not orden @> '"persona"'::jsonb then orden := orden || '"persona"'::jsonb; end if;
    update collections set owner_module = 'casa', module_writes_only = true, own_rules = '{}'::jsonb, version = version + 1,
           schema = jsonb_set(jsonb_set(c.schema, '{campos}', campos), '{orden}', orden)
    where id = c.id;
  end loop;
end $$;

-- Las cuentas con invitación vigente, para mostrarlas como «invitadas» a quien puede leer el área.
create function app.house_invited_people(p_area uuid)
returns table(user_id uuid, name text, username text, level access_level, since timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.user_id, p.name, p.username, h.level, h.since
  from app.house_pending(p_area) h join profiles p on p.user_id = h.user_id
  where app.can(p_area, 'read')
$$;
revoke all on function app.house_invited_people(uuid) from public;
grant execute on function app.house_invited_people(uuid) to nodo_app;

-- Quien ya no tiene acceso ni invitación sale de los turnos y las rotaciones, con su renglón en el libro. Lo que dice el
-- dinero (gastos, partes, liquidaciones) no se toca: es historia y el saldo sigue visible.
create or replace function app.casa_reconcile(p_area uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare r record; actor uuid; nuevo jsonb; keep jsonb;
begin
  if not exists (select 1 from areas where id = p_area) then return; end if;
  actor := coalesce(app.user_id(), (select w.owner_id from areas a join workspaces w on w.id = a.workspace_id where a.id = p_area));
  perform set_config('nodo.casa_reconcile', 'on', true);
  for r in select rec.id, rec.data, rec.version, rec.workspace_id
           from records rec join collections c on c.id = rec.collection_id
           where rec.area_id = p_area and c.owner_module = 'casa' and c.key = 'quehaceres' and not rec.archived loop
    nuevo := r.data;
    if (r.data ->> 'responsable_id') is not null and not app.house_known(p_area, (r.data ->> 'responsable_id')::uuid) then
      nuevo := jsonb_set(nuevo, '{responsable_id}', 'null'::jsonb);
    end if;
    if jsonb_typeof(r.data -> 'rotacion') = 'array' then
      keep := coalesce((select jsonb_agg(x) from jsonb_array_elements_text(r.data -> 'rotacion') x where app.house_known(p_area, x::uuid)), '[]'::jsonb);
      nuevo := jsonb_set(nuevo, '{rotacion}', case when jsonb_array_length(keep) = 0 then 'null'::jsonb else keep end);
    end if;
    if nuevo is distinct from r.data then
      update records set data = nuevo, version = version + 1, updated_at = now() where id = r.id;
      insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, before, after, reason)
      values (r.workspace_id, p_area, actor, 'update', 'record', r.id,
              jsonb_build_object('data', r.data, 'version', r.version, 'archived', false),
              jsonb_build_object('data', nuevo, 'version', r.version + 1, 'archived', false),
              'alguien dejó de tener acceso al área: su turno quedó sin asignar');
    end if;
  end loop;
  perform set_config('nodo.casa_reconcile', '', true);
end $$;

-- Una invitación que se cancela o se rechaza también libera los turnos de esa cuenta. Una que vence sola no avisa: sus
-- turnos se liberan la próxima vez que alguien deje el área o se cancele otra invitación.
create function app.casa_on_invite_end() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app.casa_reconcile(new.area_id);
  return null;
end $$;
create trigger access_invites_casa after update of revoked_at, declined_at on access_invites
  for each row when (new.area_id is not null and ((old.revoked_at is null and new.revoked_at is not null) or (old.declined_at is null and new.declined_at is not null)))
  execute function app.casa_on_invite_end();
