-- Viajes: lo que la base impone para que ninguna vía de escritura (la web, una llave, un importador) deje un monto que no es un entero de
-- centavos, una moneda que no existe, un estado o un tipo fuera de la lista, un regreso antes de la salida, una cantidad sin sentido,
-- un día fuera del viaje, o un viaje archivado con paradas, equipaje o gastos vivos. Solo añade: no cambia tablas, permisos ni registros
-- (las áreas de Viajes de la plantilla genérica no tienen colecciones de este módulo y no pasan por aquí). Los errores propios llevan
-- el SQLSTATE NI001 (invalido).

create function app.check_viajes_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; k text; imp text; v record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'viajes' then return new; end if;
  -- lo archivado no se revisa; al restaurar el registro vuelve a pasar por aquí
  if new.archived then return new; end if;

  for k in select unnest(case c.key
      when 'viajes' then array['presupuesto']
      when 'itinerario' then array['costo']
      when 'gastos' then array['monto']
      else array[]::text[] end) loop
    continue when not (d ? k) or jsonb_typeof(d -> k) = 'null';
    imp := d ->> k;
    if jsonb_typeof(d -> k) <> 'number' or imp !~ '^[0-9]+$' then
      raise exception 'el monto «%» debe ser un entero de centavos', k using errcode = 'NI001';
    end if;
    if imp::numeric > 10000000000000 then
      raise exception 'el monto «%» pasa del tope de 100 mil millones', k using errcode = 'NI001';
    end if;
    if imp::numeric = 0 and c.key = 'gastos' then
      raise exception 'el monto «%» debe ser mayor que cero', k using errcode = 'NI001';
    end if;
  end loop;
  if (d ->> 'moneda') is not null and (d ->> 'moneda') not in ('MXN', 'USD') then
    raise exception 'la moneda «%» no existe: usa MXN o USD', d ->> 'moneda' using errcode = 'NI001';
  end if;

  if c.key = 'viajes' then
    if (d ->> 'estado') not in ('Soñado', 'Planeando', 'Reservado', 'En curso', 'Hecho') then
      raise exception 'el estado «%» no existe', d ->> 'estado' using errcode = 'NI001';
    end if;
    if (d ->> 'tipo_destino') is not null and (d ->> 'tipo_destino') not in ('Playa', 'Ciudad', 'Montaña', 'Pueblo', 'Bosque', 'Nieve') then
      raise exception 'el destino «%» no es de los que hay', d ->> 'tipo_destino' using errcode = 'NI001';
    end if;
    if (d ->> 'salida') is not null and (d ->> 'regreso') is not null and (d ->> 'regreso') < (d ->> 'salida') then
      raise exception 'el regreso no puede ser antes de la salida' using errcode = 'NI001';
    end if;
    -- la moneda de un viaje con gastos o costos no cambia: lo anotado dejaría de ser lo que era
    if tg_op = 'UPDATE' and (old.data ->> 'moneda') is distinct from (d ->> 'moneda') and exists (
         select 1 from records r where r.area_id = new.area_id and not r.archived and r.data ->> 'viaje' = new.id::text and (r.data ? 'monto' or jsonb_typeof(r.data -> 'costo') = 'number')) then
      raise exception 'este viaje ya tiene gastos o costos: su moneda no cambia' using errcode = 'NI001';
    end if;
    return new;
  end if;

  -- todo lo demás cuelga de un viaje vivo del mismo área
  select r.data, r.archived into v from records r where r.id = (d ->> 'viaje')::uuid and r.area_id = new.area_id;
  if not found or v.archived then
    raise exception 'el viaje de este registro no existe o está archivado' using errcode = 'NI001';
  end if;

  if c.key = 'itinerario' then
    if (d ->> 'tipo') not in ('vuelo', 'autobús', 'tren', 'auto', 'hospedaje', 'comida', 'actividad', 'otro') then
      raise exception 'el tipo de parada «%» no existe', d ->> 'tipo' using errcode = 'NI001';
    end if;
    if (d ->> 'hora') is not null and (d ->> 'hora') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'la hora va como HH:MM' using errcode = 'NI001';
    end if;
    if (v.data ->> 'salida') is not null and (d ->> 'dia') < (v.data ->> 'salida') then
      raise exception 'ese día queda antes de que empiece el viaje' using errcode = 'NI001';
    end if;
    if (v.data ->> 'regreso') is not null and (d ->> 'dia') > (v.data ->> 'regreso') then
      raise exception 'ese día queda después de que termina el viaje' using errcode = 'NI001';
    end if;
    if (d ->> 'moneda') is distinct from (v.data ->> 'moneda') then
      raise exception 'la parada va en la moneda del viaje (%)', v.data ->> 'moneda' using errcode = 'NI001';
    end if;
  elsif c.key = 'equipaje' then
    if (d ->> 'categoria') not in ('Ropa', 'Documentos', 'Aseo', 'Electrónica', 'Salud', 'Otro') then
      raise exception 'la categoría «%» no existe', d ->> 'categoria' using errcode = 'NI001';
    end if;
    if (d ->> 'cantidad') is not null and (jsonb_typeof(d -> 'cantidad') <> 'number' or (d ->> 'cantidad')::numeric < 1) then
      raise exception 'la cantidad debe ser al menos 1' using errcode = 'NI001';
    end if;
  elsif c.key = 'gastos' then
    if (d ->> 'categoria') not in ('Transporte', 'Hospedaje', 'Comida', 'Actividades', 'Compras', 'Otro') then
      raise exception 'la categoría «%» no existe', d ->> 'categoria' using errcode = 'NI001';
    end if;
  end if;
  return new;
end $$;
create trigger records_8_viajes before insert or update on records for each row execute function app.check_viajes_record();

-- Al confirmar: un viaje no se archiva con paradas, equipaje o gastos vivos. Se revisa al final, así que una sola operación puede
-- archivar el viaje y todo lo suyo en cualquier orden.
create function app.check_viajes_tree() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'viajes' or c.key <> 'viajes' then return null; end if;
  if exists (select 1 from records r where r.area_id = new.area_id and not r.archived and r.data ->> 'viaje' = new.id::text) then
    raise exception 'el viaje aún tiene paradas, equipaje o gastos vivos: se archiva con todo lo suyo' using errcode = 'NI001';
  end if;
  return null;
end $$;
create constraint trigger records_6_viajes_tree after update on records
  deferrable initially deferred for each row
  when (new.archived and not old.archived)
  execute function app.check_viajes_tree();

create index records_viajes_del_viaje on records ((data ->> 'viaje')) where data ? 'viaje' and not archived;
