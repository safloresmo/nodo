-- Deseados: lo que la base impone para que ninguna vía de escritura (la web, un agente, un importador) deje un monto que no es un
-- entero de centavos, un estado que contradice la casilla «comprado», un enlace que no es https, un precio visto en otra moneda que
-- su deseo, ni un deseo archivado con precios vivos. Los errores propios llevan el SQLSTATE NI001 (invalido).

create function app.check_wish_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; k text; imp text; est text; m text; hay boolean;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'deseados' then return new; end if;
  -- lo archivado no se revisa; al restaurar el registro vuelve a pasar por aquí
  if new.archived then return new; end if;

  -- cada monto es un entero de centavos mayor que cero (lo apartado puede ser cero)
  for k in select unnest(case c.key
      when 'deseados' then array['precio', 'normal', 'ahorrado', 'precio_pagado']
      when 'precios' then array['precio']
      when 'presupuestos' then array['monto']
      else array[]::text[] end) loop
    continue when not (d ? k) or jsonb_typeof(d -> k) = 'null';
    imp := d ->> k;
    if jsonb_typeof(d -> k) <> 'number' or imp !~ '^[0-9]+$' then
      raise exception 'el monto «%» debe ser un entero de centavos', k using errcode = 'NI001';
    end if;
    if imp::numeric = 0 and k <> 'ahorrado' then
      raise exception 'el monto «%» debe ser mayor que cero', k using errcode = 'NI001';
    end if;
    if imp::numeric > 10000000000000 then
      raise exception 'el monto «%» pasa del tope de 100 mil millones', k using errcode = 'NI001';
    end if;
  end loop;
  if (d ->> 'moneda') is not null and (d ->> 'moneda') not in ('MXN', 'USD') then
    raise exception 'la moneda «%» no existe: usa MXN o USD', d ->> 'moneda' using errcode = 'NI001';
  end if;

  if c.key = 'deseados' then
    est := d ->> 'estado';
    if est is not null and est not in ('Deseado', 'Apartado', 'Comprado', 'Descartado') then
      raise exception 'el estado «%» no existe', est using errcode = 'NI001';
    end if;
    -- la casilla de la plantilla y el estado dicen lo mismo: se cambian juntos (la acción «comprado» lo hace)
    if est is not null and coalesce((d ->> 'comprado')::boolean, false) is distinct from (est = 'Comprado') then
      raise exception 'la casilla «comprado» y el estado «%» se contradicen: cámbialos juntos', est using errcode = 'NI001';
    end if;
    -- una dirección de tienda: solo https y sin usuario ni contraseña; se guarda como texto y nadie la visita desde aquí
    if (d ->> 'enlace') is not null and (length(d ->> 'enlace') > 2000 or (d ->> 'enlace') !~ '^https://[^[:space:]/?#@]+([/?#][^[:space:]]*)?$') then
      raise exception 'el enlace debe ser una dirección https completa, sin espacios ni usuario' using errcode = 'NI001';
    end if;
    -- lo que ya se hizo no está en el futuro (la zona de quien escribe puede ir un día adelante)
    for k in select unnest(array['revisado', 'comprado_el']) loop
      if (d ->> k) is not null and (d ->> k)::date > current_date + 2 then
        raise exception 'la fecha de «%» es futura: ya pasó', k using errcode = 'NI001';
      end if;
    end loop;
    -- los precios vistos van en la moneda del deseo: cambiarla con precios vivos los volvería otra cosa
    if tg_op = 'UPDATE' and (old.data ->> 'moneda') is distinct from (d ->> 'moneda') then
      select exists (select 1 from records r where r.area_id = new.area_id and not r.archived and r.data ->> 'deseado' = new.id::text) into hay;
      if hay then
        raise exception 'este deseo ya tiene precios vistos: su moneda no cambia' using errcode = 'NI001';
      end if;
    end if;
  elsif c.key = 'precios' then
    if (d ->> 'fecha')::date > current_date + 2 then
      raise exception 'la fecha del precio es futura: se anota lo que ya viste' using errcode = 'NI001';
    end if;
    select coalesce(r.data ->> 'moneda', 'MXN') into m from records r where r.id = (d ->> 'deseado')::uuid;
    if (d ->> 'moneda') is distinct from m then
      raise exception 'el precio visto va en la moneda del deseo (%)', m using errcode = 'NI001';
    end if;
    -- un precio por deseo, día y tienda: anotar otra vez lo corrige, no lo duplica
    perform pg_advisory_xact_lock(hashtextextended('deseados:precio:' || (d ->> 'deseado') || ':' || (d ->> 'fecha') || ':' || coalesce(d ->> 'tienda', ''), 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
               and r.data ->> 'deseado' = d ->> 'deseado' and r.data ->> 'fecha' = d ->> 'fecha' and coalesce(r.data ->> 'tienda', '') = coalesce(d ->> 'tienda', '')) then
      raise exception 'ya hay un precio de ese deseo, ese día y esa tienda: corrígelo en vez de repetirlo' using errcode = 'NI001';
    end if;
  elsif c.key = 'presupuestos' then
    perform pg_advisory_xact_lock(hashtextextended('deseados:presupuesto:' || new.area_id || ':' || (d ->> 'desde') || ':' || (d ->> 'moneda'), 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
               and r.data ->> 'desde' = d ->> 'desde' and r.data ->> 'moneda' = d ->> 'moneda') then
      raise exception 'ya hay un presupuesto en esa moneda que rige desde ese día: corrígelo en vez de repetirlo' using errcode = 'NI001';
    end if;
  end if;
  return new;
end $$;
create trigger records_4_wish before insert or update on records for each row execute function app.check_wish_record();

-- Al confirmar: un deseo no se archiva con precios vistos vivos. Se revisa al final, así que una sola operación puede archivar
-- el deseo y sus precios en cualquier orden.
create function app.check_wish_tree() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'deseados' or c.key <> 'deseados' then return null; end if;
  if exists (select 1 from records r where r.area_id = new.area_id and not r.archived and r.data ->> 'deseado' = new.id::text) then
    raise exception 'el deseo aún tiene precios vistos vivos: se archiva con todo lo suyo' using errcode = 'NI001';
  end if;
  return null;
end $$;
create constraint trigger records_6_wish_tree after update on records
  deferrable initially deferred for each row
  when (new.archived and not old.archived)
  execute function app.check_wish_tree();

create index records_deseados_deseado on records ((data ->> 'deseado')) where data ? 'deseado' and not archived;

-- Convertir un área genérica de Deseados en el área del módulo: marca sus colecciones como del módulo (la aplicación no puede
-- escribir esa columna). Quien administra el espacio, nunca con llave. Devuelve cuántas marcó.
create function app.deseados_adopt(p_area uuid, p_keys text[]) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform 1 from areas a where a.id = p_area and a.module = 'deseados' and app.is_admin(a.workspace_id);
  if not found then raise exception 'convertir un área de Deseados exige administrar su espacio' using errcode = '42501'; end if;
  update collections set owner_module = 'deseados'
  where area_id = p_area and key = any(p_keys) and owner_module is null and not archived;
  get diagnostics n = row_count;
  return n;
end $$;

-- Lo contrario, para deshacer una conversión: las colecciones vuelven a ser del área. Un módulo no suelta sus colecciones desde
-- la aplicación: este es el único camino, y solo para quien administra. Se apagan los disparadores solo durante esa sentencia.
create function app.deseados_release_area(p_area uuid) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform 1 from areas a where a.id = p_area and a.module = 'deseados' and app.is_admin(a.workspace_id);
  if not found then raise exception 'deshacer la conversión exige administrar el espacio del área' using errcode = '42501'; end if;
  perform set_config('session_replication_role', 'replica', true);
  update collections set owner_module = null, module_writes_only = false where area_id = p_area and owner_module = 'deseados';
  get diagnostics n = row_count;
  perform set_config('session_replication_role', 'origin', true);
  return n;
end $$;
