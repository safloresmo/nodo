-- Tandas (Finanzas): lo que la base impone para que ninguna vía de escritura (la web, una llave, un importador) deje una tanda con una frecuencia
-- o un rol que no existen, un aporte que no es un entero de centavos, números de turno repetidos o salteados, un pago de un número ajeno o de un turno
-- que no existe, ni más dinero puesto en un turno que la aportación. Solo añade: no cambia tablas, permisos ni registros. Los errores propios llevan
-- el SQLSTATE NI001 (invalido). Las colecciones las crea «finanzas.actualizar_area» (o «crear_finanzas» en un área nueva).

create function app.check_tandas_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; t record; l record; n int; pagado numeric; lugares_id uuid;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'finanzas' or c.key not in ('tandas', 'tanda_lugares', 'tanda_pagos') then return new; end if;
  -- lo archivado no se revisa; al restaurarlo vuelve a pasar por aquí
  if new.archived then return new; end if;

  if c.key = 'tandas' then
    if (d ->> 'rol') not in ('participo', 'organizo') then
      raise exception 'una tanda se participa o se organiza' using errcode = 'NI001';
    end if;
    if (d ->> 'frecuencia') not in ('semanal', 'quincenal', 'mensual') then
      raise exception 'una tanda es semanal, quincenal o mensual' using errcode = 'NI001';
    end if;
    if jsonb_typeof(d -> 'aportacion') <> 'number' or (d ->> 'aportacion') !~ '^[0-9]+$' or (d ->> 'aportacion')::numeric < 1 or (d ->> 'aportacion')::numeric > 10000000000 then
      raise exception 'la aportación es un entero de centavos mayor que cero' using errcode = 'NI001';
    end if;
    if (d ->> 'primera_fecha') is null or (d ->> 'primera_fecha') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'el primer turno lleva su fecha AAAA-MM-DD' using errcode = 'NI001';
    end if;
    if (d ->> 'frecuencia') = 'quincenal' and extract(day from (d ->> 'primera_fecha')::date) <> 15
       and (d ->> 'primera_fecha')::date <> (date_trunc('month', (d ->> 'primera_fecha')::date) + interval '1 month - 1 day')::date then
      raise exception 'una tanda quincenal empieza el 15 o el último día del mes' using errcode = 'NI001';
    end if;
    if length(coalesce(d ->> 'nombre', '')) not between 1 and 40 then
      raise exception 'el nombre de la tanda lleva de 1 a 40 letras' using errcode = 'NI001';
    end if;
    -- su cuenta es un préstamo en pesos del área: ahí se lleva lo que se pone y se cobra
    if not exists (select 1 from records r join collections cc on cc.id = r.collection_id
                   where r.id = (d ->> 'cuenta')::uuid and r.area_id = new.area_id and not r.archived and cc.key = 'cuentas' and cc.owner_module = 'finanzas'
                     and r.data ->> 'clase' = 'prestamo' and r.data ->> 'moneda' = 'MXN') then
      raise exception 'la cuenta de una tanda es un préstamo en pesos de esta área' using errcode = 'NI001';
    end if;
    return new;
  end if;

  select * into t from records r where r.id = (d ->> 'tanda')::uuid and r.area_id = new.area_id and not r.archived
    and r.collection_id = (select id from collections where area_id = new.area_id and owner_module = 'finanzas' and key = 'tandas' and not archived);
  if not found then
    raise exception 'la tanda no existe, está archivada o es de otra área' using errcode = 'NI001';
  end if;
  select id into lugares_id from collections where area_id = new.area_id and owner_module = 'finanzas' and key = 'tanda_lugares' and not archived;

  if c.key = 'tanda_lugares' then
    if length(coalesce(d ->> 'nombre', '')) not between 1 and 40 then
      raise exception 'el nombre de un número lleva de 1 a 40 letras' using errcode = 'NI001';
    end if;
    if jsonb_typeof(d -> 'numero') <> 'number' or (d ->> 'numero') !~ '^[0-9]+$' or (d ->> 'numero')::int not between 1 and 60 then
      raise exception 'el número de turno va del 1 al 60' using errcode = 'NI001';
    end if;
    if (d ->> 'entregado') is not null and (d ->> 'entregado') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'el día de la entrega va como AAAA-MM-DD' using errcode = 'NI001';
    end if;
    if tg_op = 'UPDATE' and (old.data ->> 'entregado') is not null and (d ->> 'numero') is distinct from (old.data ->> 'numero') then
      raise exception 'un turno que ya se entregó no cambia de lugar' using errcode = 'NI001';
    end if;
    if tg_op = 'INSERT' then
      select count(*) into n from records r where r.collection_id = new.collection_id and not r.archived and r.data ->> 'tanda' = d ->> 'tanda';
      if n >= 60 then raise exception 'una tanda lleva hasta 60 números' using errcode = 'NI001'; end if;
    end if;
    return new;
  end if;

  -- un pago: de un número de esa tanda, a un turno que existe, y entre todos los de ese turno no pasan de la aportación
  select * into l from records r where r.id = (d ->> 'lugar')::uuid and r.collection_id = lugares_id and r.area_id = new.area_id and not r.archived and r.data ->> 'tanda' = d ->> 'tanda';
  if not found then
    raise exception 'el número de este pago no existe o no es de esta tanda' using errcode = 'NI001';
  end if;
  select count(*) into n from records r where r.collection_id = lugares_id and not r.archived and r.data ->> 'tanda' = d ->> 'tanda';
  if jsonb_typeof(d -> 'turno') <> 'number' or (d ->> 'turno') !~ '^[0-9]+$' or (d ->> 'turno')::int not between 1 and n then
    raise exception 'el turno que se paga va del 1 al %', n using errcode = 'NI001';
  end if;
  if jsonb_typeof(d -> 'monto') <> 'number' or (d ->> 'monto') !~ '^[0-9]+$' or (d ->> 'monto')::numeric < 1 then
    raise exception 'el monto de un pago es un entero de centavos mayor que cero' using errcode = 'NI001';
  end if;
  if (d ->> 'fecha') is null or (d ->> 'fecha') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'el pago lleva su día AAAA-MM-DD' using errcode = 'NI001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('tanda:pago:' || (d ->> 'lugar') || ':' || (d ->> 'turno'), 0));
  select coalesce(sum((r.data ->> 'monto')::numeric), 0) into pagado from records r
    where r.collection_id = new.collection_id and not r.archived and r.id <> new.id and r.data ->> 'lugar' = d ->> 'lugar' and r.data ->> 'turno' = d ->> 'turno';
  if pagado + (d ->> 'monto')::numeric > (t.data ->> 'aportacion')::numeric then
    raise exception 'a ese turno ya le tocan menos: lo puesto no pasa de la aportación' using errcode = 'NI001';
  end if;
  return new;
end $$;
create trigger records_5_tandas before insert or update on records for each row execute function app.check_tandas_record();

-- Los números de una tanda van del 1 al total sin repetirse ni saltarse. Se comprueba al confirmar: subir o bajar un turno cambia dos números en una
-- misma transacción y por un momento se repiten.
create function app.check_tandas_numeros() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record; n int; distintos int; maximo int;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'finanzas' or c.key <> 'tanda_lugares' then return null; end if;
  select count(*), count(distinct (r.data ->> 'numero')::int), coalesce(max((r.data ->> 'numero')::int), 0) into n, distintos, maximo
    from records r where r.collection_id = new.collection_id and not r.archived and r.data ->> 'tanda' = new.data ->> 'tanda';
  if n > 0 and (distintos <> n or maximo <> n) then
    raise exception 'los números de una tanda van del 1 al total, sin repetirse' using errcode = 'NI001';
  end if;
  return null;
end $$;
create constraint trigger records_6_tandas_numeros after insert or update on records
  deferrable initially deferred for each row
  when (new.data ? 'numero' and new.data ? 'tanda')
  execute function app.check_tandas_numeros();

create index records_finanzas_tanda on records ((data ->> 'tanda')) where data ? 'tanda' and not archived;
