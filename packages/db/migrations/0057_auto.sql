-- Auto: lo que la base impone para que ninguna vía de escritura (la web, una llave, un importador) deje un monto que no es un entero
-- de centavos, una moneda distinta a la del auto, una energía que el motor no usa, kilómetros con batería en un auto que no es
-- enchufable, una batería que termina con menos de la que empezó, dos placas para un auto, un servicio sin periodo ni un auto
-- archivado con cargas, gastos, servicios, trámites o placa vivos. Solo añade: no cambia tablas, permisos ni registros. Los errores
-- propios llevan el SQLSTATE NI001 (invalido).

create function app.check_auto_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; k text; imp text; a record; hay boolean;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'auto' then return new; end if;
  -- lo archivado no se revisa; al restaurar el registro vuelve a pasar por aquí
  if new.archived then return new; end if;

  -- cada monto es un entero de centavos y no pasa del tope de 100 mil millones
  for k in select unnest(case c.key
      when 'autos' then array['tarifa_luz']
      when 'cargas' then array['costo']
      when 'gastos' then array['costo']
      when 'tramites' then array['costo']
      else array[]::text[] end) loop
    continue when not (d ? k) or jsonb_typeof(d -> k) = 'null';
    imp := d ->> k;
    if jsonb_typeof(d -> k) <> 'number' or imp !~ '^[0-9]+$' then
      raise exception 'el monto «%» debe ser un entero de centavos', k using errcode = 'NI001';
    end if;
    if imp::numeric > 10000000000000 then
      raise exception 'el monto «%» pasa del tope de 100 mil millones', k using errcode = 'NI001';
    end if;
    if imp::numeric = 0 and (c.key = 'gastos' or k = 'tarifa_luz') then
      raise exception 'el monto «%» debe ser mayor que cero', k using errcode = 'NI001';
    end if;
  end loop;
  if (d ->> 'moneda') is not null and (d ->> 'moneda') not in ('MXN', 'USD') then
    raise exception 'la moneda «%» no existe: usa MXN o USD', d ->> 'moneda' using errcode = 'NI001';
  end if;

  if c.key = 'autos' then
    if (d ->> 'motor') is not null and (d ->> 'motor') not in ('Gasolina', 'Diésel', 'Híbrido', 'Híbrido enchufable', 'Eléctrico') then
      raise exception 'el motor «%» no existe', d ->> 'motor' using errcode = 'NI001';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('auto:nombre:' || new.area_id || ':' || lower(btrim(coalesce(d ->> 'nombre', ''))), 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
               and lower(btrim(r.data ->> 'nombre')) = lower(btrim(d ->> 'nombre'))) then
      raise exception 'ya hay un auto con ese nombre' using errcode = 'NI001';
    end if;
    -- las cargas y los gastos van en la moneda del auto: cambiarla con ellos vivos los volvería otra cosa
    if tg_op = 'UPDATE' and (old.data ->> 'moneda') is distinct from (d ->> 'moneda') then
      select exists (select 1 from records r where r.area_id = new.area_id and not r.archived and r.data ->> 'auto' = new.id::text and r.data ? 'costo' and jsonb_typeof(r.data -> 'costo') = 'number') into hay;
      if hay then
        raise exception 'este auto ya tiene gastos: su moneda no cambia' using errcode = 'NI001';
      end if;
    end if;
    return new;
  end if;

  -- todo lo demás cuelga de un auto vivo del mismo área, y va en su moneda
  select r.data, r.archived into a from records r where r.id = (d ->> 'auto')::uuid and r.area_id = new.area_id;
  if not found or a.archived then
    raise exception 'el auto de este registro no existe o está archivado' using errcode = 'NI001';
  end if;
  if (d ->> 'moneda') is not null and (d ->> 'moneda') is distinct from (a.data ->> 'moneda') and c.key in ('cargas', 'gastos', 'tramites') then
    raise exception 'este registro va en la moneda del auto (%)', a.data ->> 'moneda' using errcode = 'NI001';
  end if;

  if c.key = 'cargas' then
    if (d ->> 'energia') not in ('Gasolina', 'Diésel', 'Carga en casa', 'Carga pública') then
      raise exception 'la energía «%» no existe', d ->> 'energia' using errcode = 'NI001';
    end if;
    if (d ->> 'energia') = 'Diésel' and (a.data ->> 'motor') is distinct from 'Diésel' then
      raise exception 'el diésel solo va en un auto de motor Diésel' using errcode = 'NI001';
    end if;
    if (d ->> 'energia') = 'Gasolina' and (a.data ->> 'motor') = any (array['Diésel', 'Eléctrico']) then
      raise exception 'la gasolina no va en un auto de motor %', a.data ->> 'motor' using errcode = 'NI001';
    end if;
    if (d ->> 'energia') in ('Carga en casa', 'Carga pública') and (a.data ->> 'motor') not in ('Eléctrico', 'Híbrido enchufable') then
      raise exception 'una carga eléctrica solo va en un eléctrico o en un enchufable' using errcode = 'NI001';
    end if;
    if (d ->> 'cantidad') is not null and (jsonb_typeof(d -> 'cantidad') <> 'number' or (d ->> 'cantidad')::numeric <= 0) then
      raise exception 'la cantidad (litros o kWh) debe ser mayor que cero' using errcode = 'NI001';
    end if;
    if (d ->> 'bateria_ini') is not null and (d ->> 'bateria_fin') is not null and (d ->> 'bateria_fin')::numeric < (d ->> 'bateria_ini')::numeric then
      raise exception 'la batería terminó con menos de la que empezó' using errcode = 'NI001';
    end if;
    if (d ->> 'km_bateria') is not null and (a.data ->> 'motor') is distinct from 'Híbrido enchufable' then
      raise exception 'los km con batería solo son de un híbrido enchufable' using errcode = 'NI001';
    end if;
  elsif c.key = 'gastos' then
    if (d ->> 'que') not in ('Lavado', 'Estacionamiento', 'Casetas', 'Reparación', 'Servicio', 'Seguro', 'Verificación', 'Tenencia', 'Multa', 'Otro') then
      raise exception 'el gasto «%» no existe', d ->> 'que' using errcode = 'NI001';
    end if;
  elsif c.key = 'servicios' then
    if (d ->> 'cada_km') is null and (d ->> 'cada_meses') is null then
      raise exception 'un servicio dice cada cuántos km o cada cuántos meses toca' using errcode = 'NI001';
    end if;
  elsif c.key = 'tramites' then
    if (d ->> 'tipo') not in ('Seguro', 'Verificación', 'Tenencia', 'Licencia', 'Otro') then
      raise exception 'el tipo de trámite «%» no existe', d ->> 'tipo' using errcode = 'NI001';
    end if;
    if (d ->> 'estado') not in ('Pendiente', 'Pagado', 'No le toca') then
      raise exception 'el estado «%» no existe', d ->> 'estado' using errcode = 'NI001';
    end if;
  elsif c.key = 'placas' then
    perform pg_advisory_xact_lock(hashtextextended('auto:placa:' || (d ->> 'auto'), 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id and r.data ->> 'auto' = d ->> 'auto') then
      raise exception 'ese auto ya tiene placa: cámbiala en vez de repetirla' using errcode = 'NI001';
    end if;
  end if;
  return new;
end $$;
create trigger records_8_auto before insert or update on records for each row execute function app.check_auto_record();

-- Al confirmar: un auto no se archiva con cargas, gastos, servicios, trámites o placa vivos. Se revisa al final, así que una sola
-- operación puede archivar el auto y todo lo suyo en cualquier orden.
create function app.check_auto_tree() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'auto' or c.key <> 'autos' then return null; end if;
  if exists (select 1 from records r where r.area_id = new.area_id and not r.archived and r.data ->> 'auto' = new.id::text) then
    raise exception 'el auto aún tiene cargas, gastos, servicios, trámites o placa vivos: se archiva con todo lo suyo' using errcode = 'NI001';
  end if;
  return null;
end $$;
create constraint trigger records_6_auto_tree after update on records
  deferrable initially deferred for each row
  when (new.archived and not old.archived)
  execute function app.check_auto_tree();

create index records_auto_del_auto on records ((data ->> 'auto')) where data ? 'auto' and not archived;
