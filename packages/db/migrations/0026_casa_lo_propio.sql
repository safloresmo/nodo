-- «Cada quien anota lo suyo» vale por cualquier vía, con sesión o con llave (revisión de seguridad 3, M1 y B1), y lo que
-- esa revisión dejó abierto en el borrado de cuentas, la búsqueda de nombres y los avisos.

-- ---------------------------------------------------------------- reglas de persona declaradas por el módulo
-- Una colección de un módulo declara qué escribe solo la propia persona. `own_rules` es un objeto con cualquiera de:
--   soloCreador      editar, archivar o restaurar lo hace quien lo creó
--   filaDe           campo cuya persona es dueña de la fila: se crea a su nombre y solo ella la cambia
--   soloPropio       campos que, al escribirse, guardan a la propia persona (o nadie)
--   alMenosUno       grupos de campos donde al menos uno es la propia persona (una liquidación: quien paga o quien recibe)
--   cedible          campos que solo cambia quien los tiene (un turno); uno libre solo lo toma quien lo pide para sí
--   relacionPropia   campos que apuntan a un registro que creó la propia persona (las partes de su gasto)
-- Quien define el área corrige lo de cualquiera (queda en el libro con su nombre y su motivo). Las acciones del propio
-- módulo se rigen por su código en lo de los campos (un quehacer hecho pasa el turno, «por» registra a nombre de otra
-- persona); quien deshace lo que él mismo escribió vuelve a como estaba. Con llave, «la persona» es la dueña de la llave.
alter table collections add column own_rules jsonb not null default '{}'::jsonb;
alter table collections add constraint collections_own_rules check (own_rules = '{}'::jsonb or (owner_module is not null and jsonb_typeof(own_rules) = 'object'));

-- Lo declara Casa; el mismo texto está en modules/casa/src/esquema.ts y una prueba compara los dos.
create function app.casa_own_rules(p_key text) returns jsonb
language sql immutable
as $$
  select case p_key
    when 'gastos' then '{"soloCreador": true, "soloPropio": ["pago"]}'::jsonb
    when 'partes' then '{"soloCreador": true, "relacionPropia": ["gasto"]}'::jsonb
    when 'liquidaciones' then '{"soloCreador": true, "alMenosUno": [["de", "a"]]}'::jsonb
    when 'ausencias' then '{"filaDe": "persona"}'::jsonb
    when 'hechos' then '{"filaDe": "persona"}'::jsonb
    when 'quehaceres' then '{"cedible": ["responsable_id"], "soloPropio": ["ultimo_por"]}'::jsonb
    when 'super' then '{"soloPropio": ["comprado_por"]}'::jsonb
    else '{}'::jsonb end
$$;

-- lo que ya existe en producción
update collections set own_rules = app.casa_own_rules(key) where owner_module = 'casa';
-- una ausencia con llave solo la escribe la acción del módulo (que ya exige que sea de quien la anota)
update collections set module_writes_only = true where owner_module = 'casa' and key = 'ausencias';

-- Quien deshace un renglón suyo vuelve el registro a como estaba: lo fija `undo` en la transacción.
create function app.undoing_own() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from ledger l where l.id::text = nullif(current_setting('nodo.undo_of', true), '') and l.actor_user_id = app.user_id())
$$;

create function app.check_own_rules() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record; me uuid := app.user_id(); r jsonb; k text; g jsonb; v text; o text;
begin
  -- sin persona (trabajos del sistema) o durante el mantenimiento de Casa no hay a quién comparar
  if me is null or coalesce(current_setting('nodo.casa_reconcile', true), '') = 'on' then return new; end if;
  select owner_module, own_rules into c from collections where id = new.collection_id;
  if c.own_rules = '{}'::jsonb then return new; end if;
  if app.can(new.area_id, 'define') or app.undoing_own() then return new; end if;
  r := c.own_rules;

  if tg_op = 'UPDATE' and coalesce((r ->> 'soloCreador')::boolean, false) and old.created_by is distinct from me then
    raise exception 'esto lo cambia o lo archiva quien lo anotó, o quien define el área' using errcode = 'NI003';
  end if;
  if coalesce(current_setting('nodo.module', true), '') = c.owner_module then return new; end if;

  k := r ->> 'filaDe';
  if k is not null and ((new.data ->> k) is distinct from me::text or (tg_op = 'UPDATE' and (old.data ->> k) is distinct from me::text)) then
    raise exception '«%» es de una persona: la anota ella misma o quien define el área', k using errcode = 'NI003';
  end if;

  for k in select jsonb_array_elements_text(coalesce(r -> 'soloPropio', '[]'::jsonb)) loop
    v := new.data ->> k;
    if v is not null and v <> me::text and (tg_op = 'INSERT' or (old.data ->> k) is distinct from v) then
      raise exception '«%» solo guarda a quien lo anota: a nombre de otra persona lo corrige quien define el área', k using errcode = 'NI003';
    end if;
  end loop;

  for g in select jsonb_array_elements(coalesce(r -> 'alMenosUno', '[]'::jsonb)) loop
    if (tg_op = 'INSERT' or exists (select 1 from jsonb_array_elements_text(g) f where (old.data ->> f) is distinct from (new.data ->> f)))
       and not exists (select 1 from jsonb_array_elements_text(g) f where (new.data ->> f) = me::text) then
      raise exception 'uno de estos campos tiene que ser quien lo anota: %', (select string_agg('«' || f || '»', ', ') from jsonb_array_elements_text(g) f) using errcode = 'NI003';
    end if;
  end loop;

  for k in select jsonb_array_elements_text(coalesce(r -> 'cedible', '[]'::jsonb)) loop
    v := new.data ->> k;
    if tg_op = 'INSERT' then
      if v is not null and v <> me::text then
        raise exception '«%» de otra persona lo asigna quien define el área', k using errcode = 'NI003';
      end if;
    elsif (old.data ->> k) is distinct from v then
      o := old.data ->> k;
      if not (o = me::text or (o is null and (v is null or v = me::text))) then
        raise exception '«%» es de otra persona: lo pasa quien lo tiene o quien define el área', k using errcode = 'NI003';
      end if;
    end if;
  end loop;

  for k in select jsonb_array_elements_text(coalesce(r -> 'relacionPropia', '[]'::jsonb)) loop
    v := new.data ->> k;
    if (tg_op = 'INSERT' or (old.data ->> k) is distinct from v) and v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       and not exists (select 1 from records t where t.id = v::uuid and t.created_by = me) then
      raise exception '«%» apunta a algo que anotó otra persona: solo se añade a lo propio o lo corrige quien define el área', k using errcode = 'NI003';
    end if;
  end loop;
  return new;
end $$;
create trigger records_7_own before insert or update on records for each row execute function app.check_own_rules();

-- Convertir un área genérica de Casa (casa_adopt de 0020, ahora con las reglas de persona que declara el módulo).
create function app.casa_adopt(p_area uuid, p_keys text[], p_money text[], p_rules jsonb) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform 1 from areas a where a.id = p_area and a.module = 'casa' and app.is_admin(a.workspace_id);
  if not found then raise exception 'convertir un área de Casa exige administrar su espacio' using errcode = '42501'; end if;
  update collections set owner_module = 'casa', module_writes_only = (key = any(p_money)), own_rules = coalesce(p_rules -> key, '{}'::jsonb)
  where area_id = p_area and key = any(p_keys) and owner_module is null and not archived;
  get diagnostics n = row_count;
  return n;
end $$;

-- Deshacer una conversión también suelta las reglas de persona.
create or replace function app.casa_release_area(p_area uuid) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform 1 from areas a where a.id = p_area and a.module = 'casa' and app.is_admin(a.workspace_id);
  if not found then raise exception 'deshacer la conversión exige administrar el espacio del área' using errcode = '42501'; end if;
  perform set_config('session_replication_role', 'replica', true);
  update collections set owner_module = null, module_writes_only = false, own_rules = '{}'::jsonb where area_id = p_area and owner_module = 'casa';
  get diagnostics n = row_count;
  perform set_config('session_replication_role', 'origin', true);
  return n;
end $$;

-- ---------------------------------------------------------------- B8: nombres por igualdad en los campos de persona
-- Antes se buscaba el id como texto dentro de todo el registro (`like`): un uuid pegado en una nota bastaba.
create or replace function app.person_names(p_area uuid, p_ids uuid[]) returns table (user_id uuid, name text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select p.user_id, p.name from profiles p
  where app.can(p_area, 'read') and coalesce(array_length(p_ids, 1), 0) <= 50 and p.user_id = any(p_ids)
    and (app.has_area_access(p_area, p.user_id)
         or exists (select 1 from records r join collections c on c.id = r.collection_id
                    where r.area_id = p_area and c.owner_module = 'casa'
                      and (p.user_id::text = any (array[r.data ->> 'pago', r.data ->> 'persona', r.data ->> 'de', r.data ->> 'a', r.data ->> 'para',
                                                         r.data ->> 'responsable_id', r.data ->> 'ultimo_por', r.data ->> 'comprado_por'])
                           or (jsonb_typeof(r.data -> 'rotacion') = 'array' and (r.data -> 'rotacion') ? p.user_id::text))))
$$;

-- ---------------------------------------------------------------- B5: lo que el borrado de una cuenta deja atrás
-- Al borrar el perfil, su id deja de estar dentro de los datos de los módulos (en Casa, los campos de persona): pasa a
-- «Persona eliminada», la misma que ya firma el libro. Se hace con un disparador para valer también cuando la purga se
-- reaplica al restaurar un respaldo (infra/purgas.sql). Sin los disparadores de registros: no hay persona con quien comparar.
create function app.forget_person_in_records() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare s constant uuid := '00000000-0000-0000-0000-00000000de1e';
begin
  if old.user_id = s then return old; end if;
  perform set_config('session_replication_role', 'replica', true);
  update records r set data = replace(r.data::text, old.user_id::text, s::text)::jsonb
  from collections c
  where c.id = r.collection_id and c.owner_module is not null and r.data::text like '%' || old.user_id::text || '%';
  perform set_config('session_replication_role', 'origin', true);
  return old;
end $$;
create trigger profiles_forget_in_records before delete on profiles for each row execute function app.forget_person_in_records();

-- Un espacio no se pasa a quien ya pidió borrar su cuenta: la purga heredaría el espacio a quien fuera (el primer
-- administrador o, si no hay, el miembro más antiguo). Por lo demás, igual que en 0010.
create or replace function app.transfer_workspace(p_ws uuid, p_to uuid, p_reason text) returns void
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
  if exists (select 1 from profiles where user_id = p_to and deletion_requested_at is not null) then
    raise exception 'esa persona pidió borrar su cuenta: pásalo a otra' using errcode = 'NI001';
  end if;
  update workspaces set owner_id = p_to where id = p_ws;
  update memberships set role = 'owner' where workspace_id = p_ws and user_id = p_to;
  update memberships set role = 'admin' where workspace_id = p_ws and user_id = me;
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, before, after, reason)
  values (p_ws, null, me, 'transfer', 'workspace', p_ws, jsonb_build_object('owner', me), jsonb_build_object('owner', p_to), p_reason);
end $$;

-- ---------------------------------------------------------------- B3 y B8 (segunda parte): avisos
-- Los nombres y lo que cuentan (citas, quehaceres) solo van en la pantalla bloqueada si la persona lo pide.
alter table notification_settings add column con_nombres boolean not null default false;
