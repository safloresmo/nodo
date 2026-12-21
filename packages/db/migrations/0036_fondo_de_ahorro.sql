-- Fondo de ahorro de nómina en Trabajo: su configuración con vigencia (porcentajes, tope, mes y día de entrega) y sus entregas, más el
-- enlace de un empleo con la cuenta de Finanzas que lo representa. Lo que la base impone para que ninguna vía de escritura deje un
-- porcentaje fuera de 0 a 100, vigencias que se encimen, una fecha de entrega que no existe, dos entregas el mismo día o dos empleos
-- con la misma cuenta. No hay cifras legales aquí. Los errores propios llevan el SQLSTATE NI001 (invalido).

create index records_trabajo_fondo_cuenta on records ((data ->> 'fondo_cuenta')) where data ? 'fondo_cuenta' and not archived;

create function app.check_work_fund() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; emp record; k text; mes int; dia int;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'trabajo' or c.key not in ('fondos_de_ahorro', 'entregas_de_fondo', 'empleos') then return new; end if;
  if new.archived then return new; end if;

  if c.key = 'empleos' then
    if (d ->> 'fondo_cuenta') is null then return new; end if;
    if (d ->> 'fondo_cuenta') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'la cuenta del fondo es el id de una cuenta de Finanzas' using errcode = 'NI001';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('trabajo:fondo_cuenta:' || (d ->> 'fondo_cuenta'), 0));
    if exists (select 1 from records r join collections ec on ec.id = r.collection_id and ec.key = 'empleos' and ec.owner_module = 'trabajo'
               where not r.archived and r.id <> new.id and r.data ->> 'fondo_cuenta' = d ->> 'fondo_cuenta') then
      raise exception 'esa cuenta de Finanzas ya es el fondo de otro empleo' using errcode = 'NI001';
    end if;
    return new;
  end if;

  select r.id, r.data ->> 'moneda' as moneda into emp from records r
    join collections ec on ec.id = r.collection_id and ec.key = 'empleos' and ec.owner_module = 'trabajo'
    where r.id = (d ->> 'empleo')::uuid and r.area_id = new.area_id and not r.archived;
  if not found then
    raise exception 'el fondo de ahorro es de un empleo que no existe en esta área' using errcode = 'NI001';
  end if;
  if d ->> 'moneda' is distinct from emp.moneda then
    raise exception 'la moneda del fondo (%) debe ser la de su empleo (%)', coalesce(d ->> 'moneda', 'ninguna'), emp.moneda using errcode = 'NI001';
  end if;

  if c.key = 'fondos_de_ahorro' then
    if (d ->> 'desde') is null then
      raise exception 'la configuración del fondo dice desde cuándo rige' using errcode = 'NI001';
    end if;
    if (d ->> 'hasta') is not null and (d ->> 'hasta')::date < (d ->> 'desde')::date then
      raise exception 'la configuración del fondo no puede terminar antes de empezar' using errcode = 'NI001';
    end if;
    foreach k in array array['porcentaje_trabajador', 'porcentaje_empresa'] loop
      continue when (d ->> k) is null;
      if jsonb_typeof(d -> k) <> 'number' or (d ->> k)::numeric < 0 or (d ->> k)::numeric > 100 then
        raise exception 'el % va de 0 a 100', replace(k, '_', ' ') using errcode = 'NI001';
      end if;
    end loop;
    if coalesce((d ->> 'empresa_iguala')::boolean, false) and (d ->> 'porcentaje_empresa') is not null then
      raise exception 'la empresa o iguala lo del trabajador o pone un porcentaje, no las dos cosas' using errcode = 'NI001';
    end if;
    perform app.work_cents(d, 'tope_anual', 0, 10000000000000, 'el tope anual');
    mes := (d ->> 'entrega_mes')::int;
    dia := (d ->> 'entrega_dia')::int;
    if mes is not null and (mes < 1 or mes > 12) then
      raise exception 'el mes de entrega va de 1 a 12' using errcode = 'NI001';
    end if;
    if dia is not null then
      if mes is null then
        raise exception 'el día de entrega necesita su mes' using errcode = 'NI001';
      end if;
      if dia < 1 or dia > extract(day from (make_date(2024, mes, 1) + interval '1 month - 1 day'))::int then
        raise exception 'el mes % no tiene día %', mes, dia using errcode = 'NI001';
      end if;
    end if;
    -- una configuración vigente por fecha: dos del mismo empleo no se encimen
    perform pg_advisory_xact_lock(hashtextextended('trabajo:fondos:' || (d ->> 'empleo'), 0));
    if exists (select 1 from records r
               where r.collection_id = new.collection_id and not r.archived and r.id <> new.id and r.data ->> 'empleo' = d ->> 'empleo'
                 and (r.data ->> 'desde')::date <= coalesce((d ->> 'hasta')::date, 'infinity'::date)
                 and coalesce((r.data ->> 'hasta')::date, 'infinity'::date) >= (d ->> 'desde')::date) then
      raise exception 'ya hay una configuración del fondo vigente en esas fechas para este empleo' using errcode = 'NI001';
    end if;

  else
    if (d ->> 'fecha') is null then
      raise exception 'una entrega del fondo dice la fecha' using errcode = 'NI001';
    end if;
    perform app.work_cents(d, 'monto', 1, 10000000000000, 'lo recibido del fondo');
    if (d ->> 'monto') is null then
      raise exception 'una entrega del fondo dice cuánto se recibió' using errcode = 'NI001';
    end if;
    if (d ->> 'ingreso_finanzas') is not null and (d ->> 'ingreso_finanzas') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'el ingreso de Finanzas es el id de un movimiento' using errcode = 'NI001';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('trabajo:entregas:' || (d ->> 'empleo'), 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
               and ((r.data ->> 'empleo' = d ->> 'empleo' and r.data ->> 'fecha' = d ->> 'fecha')
                 or ((d ->> 'ingreso_finanzas') is not null and r.data ->> 'ingreso_finanzas' = d ->> 'ingreso_finanzas'))) then
      raise exception 'esa entrega ya está registrada (mismo empleo y fecha, o el mismo ingreso de Finanzas)' using errcode = 'NI001';
    end if;
  end if;
  return new;
end $$;
create trigger records_4_work_fund before insert or update on records for each row execute function app.check_work_fund();
