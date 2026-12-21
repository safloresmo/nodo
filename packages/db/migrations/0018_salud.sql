-- Las reglas de los registros de Salud (colecciones con owner_module = 'salud'). Valen por cualquier vía de escritura,
-- también la de los conectores: unidades y rangos plausibles, un pesaje por instante y origen, lo que llega de un servicio
-- lleva huella, las calorías cuadran con los macros y un ejercicio o una serie no sobrevive a su entrenamiento.

create index records_salud_entreno on records ((data ->> 'entreno')) where data ? 'entreno' and not archived;
create index records_salud_ejercicio on records ((data ->> 'ejercicio')) where data ? 'ejercicio' and not archived;

create function app.check_health_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data;
  k numeric; f date; e numeric; m text; org text; tope numeric; piso numeric; gk numeric;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'salud' then return new; end if;
  -- lo archivado no se revisa; al restaurar el registro vuelve a pasar por aquí
  if new.archived then return new; end if;

  org := coalesce(d ->> 'origen', 'manual');
  if d ? 'origen' and org not in ('manual', 'withings', 'apple_salud', 'hevy', 'fatsecret', 'yo', 'otro') then
    raise exception 'el origen «%» no existe', org using errcode = 'NI001';
  end if;
  -- lo que trae un servicio se identifica con su huella: sin ella un reintento lo duplicaría
  if org in ('withings', 'apple_salud', 'hevy', 'fatsecret') and new.fingerprint is null then
    raise exception 'un registro que viene de «%» lleva huella, para que traerlo otra vez no lo duplique', org using errcode = 'NI001';
  end if;

  -- las fechas de lo vivido no están en el futuro (la zona de quien escribe puede ir un día adelante)
  f := coalesce(d ->> 'fecha', d ->> 'dia')::date;
  if c.key in ('pesajes', 'entrenos', 'comidas', 'metricas', 'habitos') and f > current_date + 2 then
    raise exception 'la fecha % es futura: lo registrado ya pasó', f using errcode = 'NI001';
  end if;

  -- el instante de una medida o de un entrenamiento va en UTC y cae en su fecha (o a un día de ella, por la zona)
  if c.key in ('pesajes', 'entrenos') then
    for m in select x from unnest(array[d ->> 'medido_en', d ->> 'inicio']) as x where x is not null loop
      if m !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$' then
        raise exception 'el instante «%» va en UTC, como AAAA-MM-DDTHH:MM:SSZ', m using errcode = 'NI001';
      end if;
      if abs(substring(m from 1 for 10)::date - f) > 1 then
        raise exception 'el instante % no cae en la fecha % ni a un día de ella', m, f using errcode = 'NI001';
      end if;
    end loop;
  end if;

  if c.key = 'pesajes' then
    k := (d ->> 'kilos')::numeric;
    if k is null or k < 20 or k > 400 then
      raise exception 'el peso va en kilos, entre 20 y 400' using errcode = 'NI001';
    end if;
    -- composición: lo que pesa cada parte cabe en el peso (con 2 % de margen por el redondeo de la báscula)
    gk := (d ->> 'grasa_kg')::numeric;
    if coalesce(gk, 0) + coalesce((d ->> 'musculo')::numeric, 0) + coalesce((d ->> 'hueso')::numeric, 0) > k * 1.02 then
      raise exception 'la masa grasa, la muscular y la ósea suman más que el peso: ¿van en kilos?' using errcode = 'NI001';
    end if;
    if coalesce((d ->> 'agua')::numeric, 0) > k then
      raise exception 'el agua corporal no puede pesar más que el cuerpo' using errcode = 'NI001';
    end if;
    if gk is not null and (d ->> 'grasa') is not null and abs(gk - k * (d ->> 'grasa')::numeric / 100) > greatest(1.0, k * 0.03) then
      raise exception 'la grasa en kilos (%) y en por ciento (%) no coinciden con el peso', gk, d ->> 'grasa' using errcode = 'NI001';
    end if;
    -- un pesaje por instante y origen (sin hora, un solo pesaje del día por origen)
    perform pg_advisory_xact_lock(hashtextextended('salud:peso:' || new.collection_id || (d ->> 'fecha') || coalesce(d ->> 'medido_en', '') || org, 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
               and r.data ->> 'fecha' = d ->> 'fecha' and coalesce(r.data ->> 'medido_en', '') = coalesce(d ->> 'medido_en', '')
               and coalesce(r.data ->> 'origen', 'manual') = org) then
      raise exception 'ya hay un pesaje de ese instante y ese origen: si pesaste dos veces el mismo día, anota la hora de cada uno' using errcode = 'NI001';
    end if;

  elsif c.key = 'entrenos' then
    if d ->> 'inicio' is not null then
      perform pg_advisory_xact_lock(hashtextextended('salud:entreno:' || new.collection_id || (d ->> 'inicio') || org, 0));
      if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
                 and r.data ->> 'inicio' = d ->> 'inicio' and coalesce(r.data ->> 'origen', 'manual') = org) then
        raise exception 'ya hay un entrenamiento que empezó en ese instante y viene del mismo origen' using errcode = 'NI001';
      end if;
    end if;

  elsif c.key = 'ejercicios' then
    perform pg_advisory_xact_lock(hashtextextended('salud:ejercicio:' || (d ->> 'entreno'), 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
               and r.data ->> 'entreno' = d ->> 'entreno' and r.data ->> 'orden' = d ->> 'orden') then
      raise exception 'el entrenamiento ya tiene un ejercicio en ese lugar (orden %)', d ->> 'orden' using errcode = 'NI001';
    end if;

  elsif c.key = 'series' then
    if (d ->> 'peso_kg') is null and (d ->> 'repeticiones') is null and (d ->> 'duracion_seg') is null and (d ->> 'distancia_m') is null then
      raise exception 'una serie necesita repeticiones, peso, duración o distancia' using errcode = 'NI001';
    end if;
    if coalesce((d ->> 'peso_kg')::numeric, 0) > 1000 or coalesce((d ->> 'repeticiones')::numeric, 0) > 1000 then
      raise exception 'el peso de una serie va en kilos (hasta 1000) y las repeticiones hasta 1000' using errcode = 'NI001';
    end if;
    if (d ->> 'rpe') is not null and ((d ->> 'rpe')::numeric not between 1 and 10 or (d ->> 'rpe')::numeric * 2 <> round((d ->> 'rpe')::numeric * 2)) then
      raise exception 'el esfuerzo percibido (RPE) va de 1 a 10, en pasos de medio punto' using errcode = 'NI001';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('salud:serie:' || (d ->> 'ejercicio'), 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
               and r.data ->> 'ejercicio' = d ->> 'ejercicio' and r.data ->> 'orden' = d ->> 'orden') then
      raise exception 'el ejercicio ya tiene una serie en ese lugar (orden %)', d ->> 'orden' using errcode = 'NI001';
    end if;

  elsif c.key = 'comidas' then
    if coalesce((d ->> 'calorias')::numeric, 0) > 20000 then
      raise exception 'las calorías de una comida van en kcal, hasta 20 000' using errcode = 'NI001';
    end if;
    if greatest(coalesce((d ->> 'proteina')::numeric, 0), coalesce((d ->> 'carbohidratos')::numeric, 0), coalesce((d ->> 'grasa')::numeric, 0)) > 2000 then
      raise exception 'los macros van en gramos, hasta 2000' using errcode = 'NI001';
    end if;
    -- Atwater: 4 kcal por gramo de proteína o carbohidrato y 9 de grasa. Con los tres macros y las calorías, que no
    -- se alejen más de lo que explican la fibra y el alcohol; un 4x de diferencia es casi siempre kJ en vez de kcal
    if (d ->> 'calorias') is not null and (d ->> 'proteina') is not null and (d ->> 'carbohidratos') is not null and (d ->> 'grasa') is not null then
      e := 4 * (d ->> 'proteina')::numeric + 4 * (d ->> 'carbohidratos')::numeric + 9 * (d ->> 'grasa')::numeric;
      if (d ->> 'calorias')::numeric < e * 0.6 - 60 or (d ->> 'calorias')::numeric > e * 1.5 + 60 then
        raise exception 'las calorías (%) no cuadran con los macros (proteína y carbohidratos × 4 + grasa × 9 = %): ¿están en kcal?', d ->> 'calorias', round(e) using errcode = 'NI001';
      end if;
    end if;
    -- el total del día de un servicio es uno por día y origen
    if d ->> 'momento' = 'Día' then
      perform pg_advisory_xact_lock(hashtextextended('salud:dia:' || new.collection_id || (d ->> 'fecha') || org, 0));
      if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
                 and r.data ->> 'momento' = 'Día' and r.data ->> 'fecha' = d ->> 'fecha' and coalesce(r.data ->> 'origen', 'manual') = org) then
        raise exception 'ya hay un total del día para esa fecha y ese origen' using errcode = 'NI001';
      end if;
    end if;

  elsif c.key = 'metricas' then
    perform pg_advisory_xact_lock(hashtextextended('salud:metricas:' || new.collection_id || (d ->> 'fecha') || org, 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
               and r.data ->> 'fecha' = d ->> 'fecha' and coalesce(r.data ->> 'origen', 'manual') = org) then
      raise exception 'ya hay medidas de ese día y ese origen: se corrigen en vez de repetirlas' using errcode = 'NI001';
    end if;

  elsif c.key = 'habitos' then
    perform pg_advisory_xact_lock(hashtextextended('salud:habitos:' || new.collection_id || (d ->> 'dia'), 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id and r.data ->> 'dia' = d ->> 'dia') then
      raise exception 'ya hay un renglón de hábitos para ese día: se marca en él' using errcode = 'NI001';
    end if;

  elsif c.key = 'agenda' then
    if (d ->> 'hora') is not null and (d ->> 'hora') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'la hora va como HH:MM, de 00:00 a 23:59' using errcode = 'NI001';
    end if;

  elsif c.key = 'metas' then
    -- cada tipo de meta tiene su unidad y su rango plausible
    select (case d ->> 'tipo'
              when 'peso' then 20 when 'calorias' then 500 when 'proteina' then 0 when 'carbohidratos' then 0 when 'grasa' then 0
              when 'fuerza_semana' then 1 when 'pasos' then 500 when 'sueno_horas' then 3 end),
           (case d ->> 'tipo'
              when 'peso' then 400 when 'calorias' then 10000 when 'proteina' then 1500 when 'carbohidratos' then 1500 when 'grasa' then 1500
              when 'fuerza_semana' then 7 when 'pasos' then 100000 when 'sueno_horas' then 14 end)
      into piso, tope;
    if tope is null then
      raise exception 'el tipo de meta «%» no existe', d ->> 'tipo' using errcode = 'NI001';
    end if;
    foreach m in array array['valor', 'inicio'] loop
      continue when (d ->> m) is null;
      if (d ->> m)::numeric < piso or (d ->> m)::numeric > tope then
        raise exception 'una meta de % va entre % y % (kg, kcal, g, días de fuerza por semana, pasos u horas según el tipo): «%» vale %', d ->> 'tipo', piso, tope, m, d ->> m using errcode = 'NI001';
      end if;
    end loop;
    if (d ->> 'valor') is null then
      raise exception 'una meta necesita su valor' using errcode = 'NI001';
    end if;
    if (d ->> 'desde') is not null and (d ->> 'hasta') is not null and (d ->> 'hasta')::date < (d ->> 'desde')::date then
      raise exception 'la meta no puede terminar antes de empezar' using errcode = 'NI001';
    end if;
    if (d ->> 'desde') is not null then
      perform pg_advisory_xact_lock(hashtextextended('salud:meta:' || new.collection_id || (d ->> 'tipo') || (d ->> 'desde'), 0));
      if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
                 and r.data ->> 'tipo' = d ->> 'tipo' and r.data ->> 'desde' = d ->> 'desde') then
        raise exception 'ya hay una meta de % que empieza ese día: cámbiala en vez de repetirla', d ->> 'tipo' using errcode = 'NI001';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger records_4_health before insert or update on records for each row execute function app.check_health_record();

-- Un entrenamiento no se archiva con ejercicios vivos ni un ejercicio con series vivas: se revisa al confirmar, así que
-- una sola operación puede archivar el árbol entero, de las series hacia arriba o al revés.
create function app.check_health_tree() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'salud' then return null; end if;
  if c.key = 'entrenos' and exists (select 1 from records r where not r.archived and r.data ? 'entreno' and r.data ->> 'entreno' = new.id::text and r.area_id = new.area_id) then
    raise exception 'el entrenamiento aún tiene ejercicios vivos: se archiva con todo lo suyo' using errcode = 'NI001';
  end if;
  if c.key = 'ejercicios' and exists (select 1 from records r where not r.archived and r.data ? 'ejercicio' and r.data ->> 'ejercicio' = new.id::text and r.area_id = new.area_id) then
    raise exception 'el ejercicio aún tiene series vivas: se archiva con todas sus series' using errcode = 'NI001';
  end if;
  return null;
end $$;
create constraint trigger records_6_health_tree after update on records
  deferrable initially deferred for each row
  when (new.archived and not old.archived)
  execute function app.check_health_tree();
