-- Casa: el primer módulo pensado para dos o más personas. Lo que la base impone para que ninguna vía de escritura
-- (la web, un agente, un importador) deje un reparto que no suma, un turno de alguien sin acceso o dinero entre
-- personas que no están en el área. Los errores propios llevan el SQLSTATE NI001 (invalido) y NI003 (sin_permiso).

-- Quién tiene acceso a un área y con qué nivel: quien administra el espacio (siempre define) y quien tiene concesión.
-- Solo responde a quien ya puede leer el área; es la lista de personas con las que se reparte.
create function app.area_people(p_area uuid) returns table (user_id uuid, name text, username text, level access_level, since timestamptz)
language sql stable security definer set search_path = public, pg_temp
as $$
  select m.user_id, p.name, p.username,
         case when m.role in ('owner', 'admin') then 'define'::access_level else g.level end,
         m.since
  from areas a
  join memberships m on m.workspace_id = a.workspace_id
  join profiles p on p.user_id = m.user_id
  left join area_grants g on g.area_id = a.id and g.user_id = m.user_id
  where a.id = p_area and app.can(p_area, 'read')
    and (m.role in ('owner', 'admin') or g.level is not null)
$$;

-- Lo mismo para una sola persona, sin comprobar quién pregunta: solo la llaman los disparadores.
create function app.has_area_access(p_area uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from areas a
    join memberships m on m.workspace_id = a.workspace_id and m.user_id = p_user
    where a.id = p_area
      and (m.role in ('owner', 'admin') or exists (select 1 from area_grants g where g.area_id = a.id and g.user_id = p_user))
  )
$$;
revoke all on function app.has_area_access(uuid, uuid) from public;

-- El nombre de quien aparece en lo que Casa guarda, aunque ya no tenga acceso: un saldo o un turno viejo sigue diciendo
-- quién fue. Solo de las personas que ya están en el área o que aparecen en sus registros, y solo para quien puede leerla.
create function app.person_names(p_area uuid, p_ids uuid[]) returns table (user_id uuid, name text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select p.user_id, p.name from profiles p
  where app.can(p_area, 'read') and coalesce(array_length(p_ids, 1), 0) <= 50 and p.user_id = any(p_ids)
    and (app.has_area_access(p_area, p.user_id)
         or exists (select 1 from records r join collections c on c.id = r.collection_id
                    where r.area_id = p_area and c.owner_module = 'casa' and r.data::text like '%' || p.user_id::text || '%'))
$$;

-- Un campo de persona guarda el id de alguien con acceso al área.
create function app.house_person(p_area uuid, p_who text, p_what text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if p_who is null then return; end if;
  if p_who !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or not app.has_area_access(p_area, p_who::uuid) then
    raise exception '«%» debe ser una persona con acceso al área', p_what using errcode = 'NI001';
  end if;
end $$;
revoke all on function app.house_person(uuid, text, text) from public;

-- Invariantes por registro de las colecciones de Casa (collections.owner_module = 'casa').
create function app.check_house_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record; k text; v text; imp text;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'casa' then return new; end if;

  -- cada campo de persona se revisa al crear y cuando cambia: lo que quedó de antes no se vuelve a juzgar
  for k in select unnest(case c.key
      when 'quehaceres' then array['responsable_id']
      when 'gastos' then array['pago']
      when 'partes' then array['persona']
      when 'liquidaciones' then array['de', 'a']
      when 'ausencias' then array['persona']
      when 'hechos' then array['persona']
      when 'super' then array['comprado_por']
      else array[]::text[] end) loop
    v := new.data ->> k;
    if tg_op = 'INSERT' or (old.data ->> k) is distinct from v then
      perform app.house_person(new.area_id, v, k);
    end if;
  end loop;

  if c.key = 'quehaceres' then
    if jsonb_typeof(new.data -> 'rotacion') = 'array' and (tg_op = 'INSERT' or (old.data -> 'rotacion') is distinct from (new.data -> 'rotacion')) then
      for v in select jsonb_array_elements_text(new.data -> 'rotacion') loop
        if tg_op = 'INSERT' or not coalesce(old.data -> 'rotacion', '[]'::jsonb) ? v then
          perform app.house_person(new.area_id, v, 'rotacion');
        end if;
      end loop;
    end if;
    -- cada cuánto toca y entre quiénes rota lo decide quien define el área; quien tiene datos añade y hace
    if coalesce(current_setting('nodo.casa_reconcile', true), '') <> 'on' and (
         (tg_op = 'INSERT' and ((new.data ->> 'cada_dias') is not null or jsonb_typeof(new.data -> 'rotacion') = 'array'))
         or (tg_op = 'UPDATE' and (coalesce(new.data -> 'rotacion', 'null'::jsonb) is distinct from coalesce(old.data -> 'rotacion', 'null'::jsonb)
                                    or (new.data ->> 'cada_dias') is distinct from (old.data ->> 'cada_dias')))) then
      if not app.can(new.area_id, 'define') then
        raise exception 'cada cuánto toca un quehacer y entre quiénes rota lo decide quien define el área' using errcode = 'NI003';
      end if;
    end if;
  elsif c.key in ('gastos', 'liquidaciones') and not new.archived then
    imp := new.data ->> 'monto';
    if coalesce(jsonb_typeof(new.data -> 'monto'), '') <> 'number' or imp !~ '^[0-9]+$' or imp::numeric = 0 then
      raise exception 'el monto debe ser un entero de centavos mayor que cero' using errcode = 'NI001';
    end if;
    if imp::numeric > 10000000000000 then
      raise exception 'el monto pasa del tope de 100 mil millones de pesos' using errcode = 'NI001';
    end if;
    if c.key = 'liquidaciones' and (new.data ->> 'de') is not distinct from (new.data ->> 'a') then
      raise exception 'una liquidación es de una persona a otra, no a sí misma' using errcode = 'NI001';
    end if;
    if c.key = 'gastos' and (new.data ->> 'pago') is null then
      raise exception 'un gasto compartido dice quién pagó' using errcode = 'NI001';
    end if;
  elsif c.key = 'partes' and not new.archived then
    imp := new.data ->> 'monto';
    if coalesce(jsonb_typeof(new.data -> 'monto'), '') <> 'number' or imp !~ '^[0-9]+$' or imp::numeric = 0 then
      raise exception 'la parte de cada persona es un entero de centavos mayor que cero' using errcode = 'NI001';
    end if;
    if (new.data ->> 'persona') is null then
      raise exception 'una parte dice de quién es' using errcode = 'NI001';
    end if;
  elsif c.key = 'ausencias' and (new.data ->> 'desde') > (new.data ->> 'hasta') then
    raise exception 'una ausencia termina el mismo día en que empieza o después' using errcode = 'NI001';
  end if;
  return new;
end $$;
create trigger records_4_house before insert or update on records for each row execute function app.check_house_record();

-- Al confirmar: las partes vivas de un gasto suman su monto al centavo (y no hay partes sin gasto vivo). Un gasto y sus
-- partes se escriben uno por uno; solo el conjunto final tiene que cuadrar.
create function app.check_house_shares() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record; gid uuid; g record; parts bigint; n int;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'casa' or c.key not in ('gastos', 'partes') then return null; end if;
  gid := case c.key when 'gastos' then new.id else (new.data ->> 'gasto')::uuid end;
  if gid is null then return null; end if;
  -- dos escrituras sobre el mismo gasto se turnan
  perform pg_advisory_xact_lock(hashtextextended('gasto:' || gid::text, 0));
  select archived, data into g from records where id = gid;
  if not found then return null; end if;
  select coalesce(sum((r.data ->> 'monto')::bigint), 0), count(*) into parts, n
  from records r join collections pc on pc.id = r.collection_id
  where pc.owner_module = 'casa' and pc.key = 'partes' and r.area_id = new.area_id and not r.archived and r.data ->> 'gasto' = gid::text;
  if g.archived then
    if n > 0 then raise exception 'un gasto archivado no deja partes vivas: se archivan juntos' using errcode = 'NI001'; end if;
    return null;
  end if;
  if n = 0 then
    raise exception 'un gasto compartido necesita su reparto: regístralo con «registrar_gasto»' using errcode = 'NI001';
  end if;
  if parts <> (g.data ->> 'monto')::bigint then
    raise exception 'el reparto suma % centavos y el gasto es de % centavos: tienen que sumar lo mismo', parts, (g.data ->> 'monto')::bigint using errcode = 'NI001';
  end if;
  return null;
end $$;
create constraint trigger records_6_house_shares after insert or update on records
  deferrable initially deferred for each row
  when (new.data ? 'pago' or new.data ? 'gasto')
  execute function app.check_house_shares();

-- Un quehacer no queda asignado a quien ya no tiene acceso al área: su turno se libera y sale de la rotación, con su
-- renglón en el libro. Sirve a quien sale, a quien retiran y a un área que cambia de espacio.
create function app.casa_reconcile(p_area uuid) returns void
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
    if (r.data ->> 'responsable_id') is not null and not app.has_area_access(p_area, (r.data ->> 'responsable_id')::uuid) then
      nuevo := jsonb_set(nuevo, '{responsable_id}', 'null'::jsonb);
    end if;
    if jsonb_typeof(r.data -> 'rotacion') = 'array' then
      keep := coalesce((select jsonb_agg(x) from jsonb_array_elements_text(r.data -> 'rotacion') x where app.has_area_access(p_area, x::uuid)), '[]'::jsonb);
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
revoke all on function app.casa_reconcile(uuid) from public;

create function app.casa_on_access_end() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a uuid;
begin
  if tg_table_name = 'area_grants' then
    perform app.casa_reconcile(old.area_id);
  else
    for a in select id from areas where workspace_id = old.workspace_id and module = 'casa' loop
      perform app.casa_reconcile(a);
    end loop;
  end if;
  return null;
end $$;
create trigger area_grants_casa after delete on area_grants for each row execute function app.casa_on_access_end();
create trigger memberships_casa after delete on memberships for each row execute function app.casa_on_access_end();
create trigger memberships_casa_role after update of role on memberships
  for each row when (old.role in ('owner', 'admin') and new.role = 'member') execute function app.casa_on_access_end();

-- Convertir un área genérica de Casa en el área del módulo: marca sus colecciones como del módulo (la aplicación no puede
-- escribir esa columna). Quien administra el espacio, nunca con llave. Devuelve cuántas marcó.
create function app.casa_adopt(p_area uuid, p_keys text[], p_money text[]) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform 1 from areas a where a.id = p_area and a.module = 'casa' and app.is_admin(a.workspace_id);
  if not found then raise exception 'convertir un área de Casa exige administrar su espacio' using errcode = '42501'; end if;
  update collections set owner_module = 'casa', module_writes_only = (key = any(p_money))
  where area_id = p_area and key = any(p_keys) and owner_module is null and not archived;
  get diagnostics n = row_count;
  return n;
end $$;

-- Lo contrario, para deshacer una conversión: las colecciones vuelven a ser del área. Un módulo no suelta sus colecciones
-- desde la aplicación: este es el único camino, y solo para quien administra. Se apagan los disparadores solo durante
-- esa sentencia.
create function app.casa_release_area(p_area uuid) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform 1 from areas a where a.id = p_area and a.module = 'casa' and app.is_admin(a.workspace_id);
  if not found then raise exception 'deshacer la conversión exige administrar el espacio del área' using errcode = '42501'; end if;
  perform set_config('session_replication_role', 'replica', true);
  update collections set owner_module = null, module_writes_only = false where area_id = p_area and owner_module = 'casa';
  get diagnostics n = row_count;
  perform set_config('session_replication_role', 'origin', true);
  return n;
end $$;
