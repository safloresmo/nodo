-- Trabajo: lo que la base impone para que ninguna vía de escritura (la web, un agente, una importación) deje un turno que se
-- encima con otro del mismo empleo, una salida antes de la entrada, dinero que no sea un entero de centavos con la moneda
-- de su empleo, dos tarifas vigentes el mismo día o reglas de horas extra que se pisan. Las colecciones del módulo tienen
-- owner_module = 'trabajo'; los errores propios llevan el SQLSTATE NI001 (invalido).

create index records_trabajo_empleo on records ((data ->> 'empleo')) where data ? 'empleo' and not archived;
create index records_trabajo_entrada on records ((data ->> 'entrada')) where data ? 'entrada' and not archived;

-- Un campo de centavos: entero entre dos topes, o ausente.
create function app.work_cents(p_data jsonb, p_key text, p_min numeric, p_max numeric, p_what text) returns void
language plpgsql immutable
as $$
begin
  if p_data -> p_key is null or jsonb_typeof(p_data -> p_key) = 'null' then return; end if;
  if (case when jsonb_typeof(p_data -> p_key) <> 'number' or (p_data ->> p_key) !~ '^-?[0-9]+$' then true
           else (p_data ->> p_key)::numeric < p_min or (p_data ->> p_key)::numeric > p_max end) then
    raise exception '%: debe ser un entero de centavos entre % y %', p_what, p_min, p_max using errcode = 'NI001';
  end if;
end $$;

create function app.work_hhmm(p text) returns boolean
language sql immutable
as $$ select p ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' $$;

create function app.work_days_ok(p jsonb) returns boolean
language sql immutable
as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) > 0
         and not exists (select 1 from jsonb_array_elements_text(p) x
                         where lower(x) not in ('lunes', 'martes', 'miércoles', 'miercoles', 'jueves', 'viernes', 'sábado', 'sabado', 'domingo'))
$$;

create function app.check_work_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data;
  m text; k text; ini timestamptz; fin timestamptz; fin_ef timestamptz; dur numeric; otro record; tipo text; desde numeric; hasta numeric; tope numeric;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'trabajo' then return new; end if;
  -- lo archivado no se revisa; al restaurar el registro vuelve a pasar por aquí
  if new.archived then return new; end if;

  -- el dinero de un registro va en la moneda de su empleo
  if c.key in ('turnos', 'tarifas', 'pagos') then
    select r.data ->> 'moneda' into m from records r where r.id = (d ->> 'empleo')::uuid;
    if d ->> 'moneda' is distinct from m then
      raise exception 'la moneda del registro (%) debe ser la de su empleo (%)', coalesce(d ->> 'moneda', 'ninguna'), coalesce(m, 'ninguna') using errcode = 'NI001';
    end if;
  end if;

  if c.key = 'empleos' then
    if d ->> 'moneda' is null or d ->> 'moneda' not in ('MXN', 'USD') then
      raise exception 'la moneda de un empleo es MXN o USD' using errcode = 'NI001';
    end if;
    if (d ->> 'periodo_pago') is not null and d ->> 'periodo_pago' not in ('Semanal', 'Catorcenal', 'Quincenal', 'Mensual') then
      raise exception 'el periodo de pago es semanal, catorcenal, quincenal o mensual' using errcode = 'NI001';
    end if;
    if d ->> 'periodo_pago' = 'Catorcenal' and (d ->> 'ancla_pago') is null then
      raise exception 'un pago catorcenal necesita un día en que empieza un periodo (ancla_pago)' using errcode = 'NI001';
    end if;
    if (d ->> 'ingreso') is not null and (d ->> 'hasta') is not null and (d ->> 'hasta')::date < (d ->> 'ingreso')::date then
      raise exception 'no se puede dejar un empleo antes de entrar a él' using errcode = 'NI001';
    end if;
    if (d ->> 'jornada_horas') is not null and ((d ->> 'jornada_horas')::numeric < 1 or (d ->> 'jornada_horas')::numeric > 24) then
      raise exception 'un día completo dura entre 1 y 24 horas (jornada_horas)' using errcode = 'NI001';
    end if;
    if (d ->> 'medio_dia_horas') is not null and ((d ->> 'medio_dia_horas')::numeric <= 0 or (d ->> 'medio_dia_horas')::numeric > coalesce((d ->> 'jornada_horas')::numeric, 7.5)) then
      raise exception 'el medio día es más de cero horas y no pasa de un día completo (medio_dia_horas)' using errcode = 'NI001';
    end if;
    -- la moneda no cambia con registros que ya la usan: sus importes cambiarían de significado
    if tg_op = 'UPDATE' and (old.data ->> 'moneda') is distinct from (d ->> 'moneda')
       and exists (select 1 from records r where r.area_id = new.area_id and not r.archived and r.data ->> 'empleo' = new.id::text and r.data ? 'moneda') then
      raise exception 'el empleo ya tiene turnos, tarifas o pagos en %: su moneda no cambia', old.data ->> 'moneda' using errcode = 'NI001';
    end if;

  elsif c.key = 'turnos' then
    if d ->> 'estado' is null or d ->> 'estado' not in ('Programado', 'Trabajado', 'Cancelado') then
      raise exception 'el estado de un turno es programado, trabajado o cancelado' using errcode = 'NI001';
    end if;
    if (d ->> 'tipo_dia') is not null and d ->> 'tipo_dia' not in ('Día completo', 'Medio día', 'Por horas') then
      raise exception 'el tipo de día es completo, medio día o por horas' using errcode = 'NI001';
    end if;
    perform app.work_cents(d, 'propinas', 0, 10000000000000, 'las propinas');
    perform app.work_cents(d, 'bono', 0, 10000000000000, 'el bono');
    foreach k in array array['entrada', 'salida'] loop
      continue when (d ->> k) is null;
      if (d ->> k) !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$' then
        raise exception 'la % va en UTC, como 2026-12-14T13:30:00Z', k using errcode = 'NI001';
      end if;
    end loop;
    ini := (d ->> 'entrada')::timestamptz;
    -- la fecha es el día local de la entrada: a lo más a un día del día UTC
    if abs((ini at time zone 'UTC')::date - (d ->> 'fecha')::date) > 1 then
      raise exception 'la entrada % no cae en la fecha % ni a un día de ella', d ->> 'entrada', d ->> 'fecha' using errcode = 'NI001';
    end if;
    if (d ->> 'salida') is null then
      if d ->> 'estado' <> 'Trabajado' then
        raise exception 'solo un turno trabajado puede estar abierto (sin salida): uno programado o cancelado lleva su salida' using errcode = 'NI001';
      end if;
    else
      fin := (d ->> 'salida')::timestamptz;
      if fin <= ini then
        raise exception 'la salida debe ser posterior a la entrada' using errcode = 'NI001';
      end if;
      dur := extract(epoch from fin - ini) / 60;
      if dur > 1440 then
        raise exception 'un turno dura a lo más 24 horas: si fue más, divídelo en dos' using errcode = 'NI001';
      end if;
      if coalesce((d ->> 'descanso_min')::numeric, 0) >= dur then
        raise exception 'el descanso sin pago no puede cubrir todo el turno' using errcode = 'NI001';
      end if;
    end if;
    -- lo trabajado ya pasó (con diez minutos de holgura por relojes distintos)
    if d ->> 'estado' = 'Trabajado' and (ini > now() + interval '10 minutes' or coalesce(fin, ini) > now() + interval '10 minutes') then
      raise exception 'un turno trabajado no puede ser del futuro: si aún falta, regístralo como programado' using errcode = 'NI001';
    end if;
    -- un turno no se encima con otro del mismo empleo; uno abierto termina ahora (a lo más 24 horas después de entrar) y no
    -- hay dos abiertos a la vez
    if d ->> 'estado' <> 'Cancelado' then
      perform pg_advisory_xact_lock(hashtextextended('trabajo:turnos:' || (d ->> 'empleo'), 0));
      fin_ef := coalesce(fin, greatest(ini, least(now(), ini + interval '24 hours')));
      if (d ->> 'salida') is null and exists (select 1 from records r
          where r.collection_id = new.collection_id and not r.archived and r.id <> new.id and r.data ->> 'empleo' = d ->> 'empleo'
            and r.data ->> 'estado' = 'Trabajado' and (r.data ->> 'salida') is null) then
        raise exception 'ya hay un turno abierto de este empleo: ficha su salida o corrígelo antes de abrir otro' using errcode = 'NI001';
      end if;
      select r.id, r.data ->> 'entrada' as entrada, r.data ->> 'salida' as salida into otro
      from records r
      where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
        and r.data ->> 'empleo' = d ->> 'empleo' and r.data ->> 'estado' <> 'Cancelado'
        and (r.data ->> 'entrada')::timestamptz < fin_ef
        and coalesce((r.data ->> 'salida')::timestamptz,
                     greatest((r.data ->> 'entrada')::timestamptz, least(now(), (r.data ->> 'entrada')::timestamptz + interval '24 hours'))) > ini
      limit 1;
      if found then
        raise exception 'se encima con otro turno de este empleo (de % a %)', otro.entrada, coalesce(otro.salida, 'sin salida') using errcode = 'NI001';
      end if;
    end if;

  elsif c.key = 'tarifas' then
    perform app.work_cents(d, 'por_hora', 1, 100000000, 'la tarifa por hora');
    if (d ->> 'por_hora') is null then
      raise exception 'una tarifa necesita su monto por hora' using errcode = 'NI001';
    end if;
    if (d ->> 'hasta') is not null and (d ->> 'hasta')::date < (d ->> 'desde')::date then
      raise exception 'la tarifa no puede terminar antes de empezar' using errcode = 'NI001';
    end if;
    -- una tarifa vigente por fecha: dos del mismo empleo no se encimen
    perform pg_advisory_xact_lock(hashtextextended('trabajo:tarifas:' || (d ->> 'empleo'), 0));
    if exists (select 1 from records r
               where r.collection_id = new.collection_id and not r.archived and r.id <> new.id and r.data ->> 'empleo' = d ->> 'empleo'
                 and (r.data ->> 'desde')::date <= coalesce((d ->> 'hasta')::date, 'infinity'::date)
                 and coalesce((r.data ->> 'hasta')::date, 'infinity'::date) >= (d ->> 'desde')::date) then
      raise exception 'ya hay otra tarifa vigente en esas fechas: termina la anterior (con «hasta») antes de empezar la nueva' using errcode = 'NI001';
    end if;

  elsif c.key = 'pagos' then
    perform app.work_cents(d, 'monto', 1, 10000000000000, 'lo recibido');
    perform app.work_cents(d, 'descuentos', 0, 10000000000000, 'lo descontado');
    if (d ->> 'monto') is null then
      raise exception 'un pago dice cuánto se recibió' using errcode = 'NI001';
    end if;
    if (d ->> 'fecha')::date > current_date + 2 then
      raise exception 'un pago recibido no puede ser del futuro' using errcode = 'NI001';
    end if;
    if (d ->> 'periodo_desde') is not null and (d ->> 'periodo_hasta') is not null and (d ->> 'periodo_hasta')::date < (d ->> 'periodo_desde')::date then
      raise exception 'el periodo que cubre el pago termina antes de empezar' using errcode = 'NI001';
    end if;

  elsif c.key = 'reglas' then
    tipo := d ->> 'tipo';
    if tipo is null or tipo not in ('Horas extra de la semana', 'Horas extra del día', 'Recargo por día de la semana', 'Recargo por día festivo', 'Recargo nocturno') then
      raise exception 'el tipo de regla «%» no existe', coalesce(tipo, '') using errcode = 'NI001';
    end if;
    if (d ->> 'vigente_desde') is not null and (d ->> 'vigente_hasta') is not null and (d ->> 'vigente_hasta')::date < (d ->> 'vigente_desde')::date then
      raise exception 'la regla no puede dejar de regir antes de empezar' using errcode = 'NI001';
    end if;
    if tipo in ('Horas extra de la semana', 'Horas extra del día') then
      tope := case tipo when 'Horas extra de la semana' then 168 else 24 end;
      desde := (d ->> 'desde_horas')::numeric;
      hasta := (d ->> 'hasta_horas')::numeric;
      if desde is null or desde < 0 or desde >= tope then
        raise exception 'las horas extra empiezan en una hora entre 0 y % (desde_horas)', tope using errcode = 'NI001';
      end if;
      if hasta is not null and (hasta <= desde or hasta > tope) then
        raise exception 'el tramo de horas extra termina después de empezar y a lo más en la hora % (hasta_horas)', tope using errcode = 'NI001';
      end if;
      if (d ->> 'multiplicador') is null or (d ->> 'multiplicador')::numeric <= 1 or (d ->> 'multiplicador')::numeric > 10 then
        raise exception 'una hora extra se paga a más de una vez la tarifa y hasta diez (multiplicador)' using errcode = 'NI001';
      end if;
      -- los tramos de un mismo empleo y tipo no se pisan mientras rigen a la vez: una hora no se pagaría dos veces
      perform pg_advisory_xact_lock(hashtextextended('trabajo:reglas:' || (d ->> 'empleo') || tipo, 0));
      if exists (select 1 from records r
                 where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
                   and r.data ->> 'empleo' = d ->> 'empleo' and r.data ->> 'tipo' = tipo
                   and (r.data ->> 'desde_horas')::numeric < coalesce(hasta, 'Infinity'::numeric)
                   and desde < coalesce((r.data ->> 'hasta_horas')::numeric, 'Infinity'::numeric)
                   and coalesce((r.data ->> 'vigente_desde')::date, '-infinity'::date) <= coalesce((d ->> 'vigente_hasta')::date, 'infinity'::date)
                   and coalesce((r.data ->> 'vigente_hasta')::date, 'infinity'::date) >= coalesce((d ->> 'vigente_desde')::date, '-infinity'::date)) then
        raise exception 'ya hay un tramo de horas extra de este tipo que cubre esas horas en las mismas fechas' using errcode = 'NI001';
      end if;
    else
      if (d ->> 'recargo') is null or (d ->> 'recargo')::numeric <= 0 or (d ->> 'recargo')::numeric > 300 then
        raise exception 'un recargo es un por ciento mayor que cero y hasta 300 (recargo)' using errcode = 'NI001';
      end if;
      if tipo = 'Recargo por día de la semana' and not app.work_days_ok(d -> 'dias') then
        raise exception 'un recargo por día de la semana dice qué días (lunes a domingo)' using errcode = 'NI001';
      end if;
      if tipo = 'Recargo nocturno' and (not app.work_hhmm(d ->> 'desde_hora') or not app.work_hhmm(d ->> 'hasta_hora') or (d ->> 'desde_hora') = (d ->> 'hasta_hora')) then
        raise exception 'un recargo nocturno dice de qué hora a qué hora (HH:MM), y no son la misma' using errcode = 'NI001';
      end if;
    end if;

  elsif c.key = 'horarios' then
    if not app.work_days_ok(d -> 'dias') then
      raise exception 'un horario dice en qué días se trabaja (lunes a domingo)' using errcode = 'NI001';
    end if;
    if not app.work_hhmm(d ->> 'entrada') or not app.work_hhmm(d ->> 'salida') or (d ->> 'entrada') = (d ->> 'salida') then
      raise exception 'la entrada y la salida de un horario van como HH:MM y no son la misma' using errcode = 'NI001';
    end if;
    if (d ->> 'desde') is not null and (d ->> 'hasta') is not null and (d ->> 'hasta')::date < (d ->> 'desde')::date then
      raise exception 'el horario no puede terminar antes de empezar' using errcode = 'NI001';
    end if;

  elsif c.key = 'ausencias' then
    if (d ->> 'hasta')::date < (d ->> 'desde')::date then
      raise exception 'una ausencia termina el mismo día en que empieza o después' using errcode = 'NI001';
    end if;
    if (d ->> 'dias') is not null and (d ->> 'dias')::numeric > ((d ->> 'hasta')::date - (d ->> 'desde')::date + 1) then
      raise exception 'no caben % días entre el % y el %', d ->> 'dias', d ->> 'desde', d ->> 'hasta' using errcode = 'NI001';
    end if;

  elsif c.key = 'festivos' then
    perform pg_advisory_xact_lock(hashtextextended('trabajo:festivos:' || new.area_id::text || (d ->> 'fecha'), 0));
    if exists (select 1 from records r
               where r.collection_id = new.collection_id and not r.archived and r.id <> new.id and r.data ->> 'fecha' = d ->> 'fecha'
                 and coalesce(r.data ->> 'empleo', '') = coalesce(d ->> 'empleo', '')) then
      raise exception 'ya hay un día festivo anotado ese día para ese empleo' using errcode = 'NI001';
    end if;
  end if;
  return new;
end $$;
create trigger records_4_work before insert or update on records for each row execute function app.check_work_record();

-- Un empleo no se archiva con turnos, tarifas, reglas, horarios, pagos o ausencias vivos: se revisa al confirmar, así que una
-- sola operación puede archivar el empleo con todo lo suyo.
create function app.check_work_tree() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'trabajo' or c.key <> 'empleos' then return null; end if;
  if exists (select 1 from records r where not r.archived and r.data ? 'empleo' and r.data ->> 'empleo' = new.id::text and r.area_id = new.area_id) then
    raise exception 'el empleo aún tiene turnos, tarifas, reglas, horarios, pagos o ausencias vivos: se archiva con todo lo suyo' using errcode = 'NI001';
  end if;
  return null;
end $$;
create constraint trigger records_6_work_tree after update on records
  deferrable initially deferred for each row
  when (new.archived and not old.archived)
  execute function app.check_work_tree();
