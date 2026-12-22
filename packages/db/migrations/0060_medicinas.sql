-- Medicinas (Salud): lo que la base impone para que ninguna vía de escritura (la web, una llave, un importador) deje una forma o un
-- color que no existen, un horario mal escrito, más de seis horarios, días que no son de la semana, un tratamiento que acaba antes de
-- empezar, piezas negativas, una toma de una medicina ajena o de una que ya no existe, ni dos tomas de la misma medicina a la misma
-- hora del mismo día. Además, la foto de la caja cabe en una medicina por el camino de la foto del ticket (0054). Solo añade: no
-- cambia tablas, permisos ni registros. Los errores propios llevan el SQLSTATE NI001 (invalido).

create function app.check_medicinas_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; h text; horas text[] := '{}'; dia text; m record; n int;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'salud' or c.key not in ('medicinas', 'tomas') then return new; end if;
  -- lo archivado no se revisa; al restaurar el registro vuelve a pasar por aquí
  if new.archived then return new; end if;

  if c.key = 'medicinas' then
    if (d ->> 'forma') is not null and (d ->> 'forma') not in ('Redonda', 'Ovalada', 'Cápsula', 'Perla', 'Jarabe', 'Otra') then
      raise exception 'la forma «%» no existe', d ->> 'forma' using errcode = 'NI001';
    end if;
    if (d ->> 'color') is not null and (d ->> 'color') not in ('Blanco', 'Azul', 'Rosa', 'Ámbar', 'Verde', 'Rojo') then
      raise exception 'el color «%» no existe', d ->> 'color' using errcode = 'NI001';
    end if;
    for h in select unnest(array['trae', 'quedan', 'por_toma']) loop
      continue when not (d ? h) or jsonb_typeof(d -> h) = 'null';
      if jsonb_typeof(d -> h) <> 'number' or (d ->> h)::numeric < 0 or (d ->> h)::numeric * 2 <> round((d ->> h)::numeric * 2) then
        raise exception 'las piezas «%» son un número desde cero, en piezas enteras o medias', h using errcode = 'NI001';
      end if;
    end loop;
    if (d ? 'trae') and jsonb_typeof(d -> 'trae') = 'number' and (d ->> 'trae')::numeric <= 0 then
      raise exception 'la caja trae al menos media pieza' using errcode = 'NI001';
    end if;
    if (d ? 'por_toma') and jsonb_typeof(d -> 'por_toma') = 'number' and ((d ->> 'por_toma')::numeric < 0.5 or (d ->> 'por_toma')::numeric > 20) then
      raise exception 'cada toma es de media a veinte piezas' using errcode = 'NI001';
    end if;
    if (d ? 'quedan') and jsonb_typeof(d -> 'quedan') = 'number' and (d ->> 'quedan')::numeric > 1000 then
      raise exception 'lo que queda no pasa de mil piezas' using errcode = 'NI001';
    end if;
    if (d ? 'horarios') and jsonb_typeof(d -> 'horarios') <> 'null' then
      n := case when jsonb_typeof(d -> 'horarios') = 'array' then jsonb_array_length(d -> 'horarios') else 0 end;
      if n not between 1 and 6 then
        raise exception 'una medicina lleva de uno a seis horarios' using errcode = 'NI001';
      end if;
      for h in select jsonb_array_elements_text(d -> 'horarios') loop
        if h !~ '^([01][0-9]|2[0-3]):[0-5][0-9]\|.{1,24}$' then
          raise exception 'el horario «%» va como HH:MM|momento', h using errcode = 'NI001';
        end if;
        if substring(h from 1 for 5) = any (horas) then
          raise exception 'dos horarios a las %', substring(h from 1 for 5) using errcode = 'NI001';
        end if;
        horas := horas || substring(h from 1 for 5);
      end loop;
    end if;
    if (d ? 'dias') and jsonb_typeof(d -> 'dias') <> 'null' then
      n := case when jsonb_typeof(d -> 'dias') = 'array' then jsonb_array_length(d -> 'dias') else 0 end;
      if n not between 1 and 7 then
        raise exception 'los días son de uno a siete de la semana' using errcode = 'NI001';
      end if;
      for dia in select jsonb_array_elements_text(d -> 'dias') loop
        if dia not in ('lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom') then
          raise exception 'el día «%» no existe: usa lun, mar, mié, jue, vie, sáb o dom', dia using errcode = 'NI001';
        end if;
      end loop;
    end if;
    if (d ->> 'desde') is not null and (d ->> 'hasta') is not null and (d ->> 'hasta') < (d ->> 'desde') then
      raise exception 'el tratamiento termina antes de empezar' using errcode = 'NI001';
    end if;
    if (d ->> 'avisar_dias') is not null and ((d ->> 'avisar_dias') !~ '^[0-9]+$' or (d ->> 'avisar_dias')::int > 60) then
      raise exception 'se avisa con hasta 60 días de anticipación' using errcode = 'NI001';
    end if;
    return new;
  end if;

  -- una toma cuelga de una medicina viva de la misma área, a una hora de las de esa medicina, una vez por hora y día
  select r.data, r.archived into m from records r where r.id = (d ->> 'medicina')::uuid and r.area_id = new.area_id
    and r.collection_id = (select id from collections where area_id = new.area_id and owner_module = 'salud' and key = 'medicinas' and not archived);
  if not found or (m.archived and tg_op = 'INSERT') then
    raise exception 'la medicina de esta toma no existe o está archivada' using errcode = 'NI001';
  end if;
  if (d ->> 'hora') is null or (d ->> 'hora') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'la hora de la toma va como HH:MM' using errcode = 'NI001';
  end if;
  if (d ->> 'tomada_en') is not null and (d ->> 'tomada_en') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$' then
    raise exception 'el instante de la toma va en UTC, como AAAA-MM-DDTHH:MM:SSZ' using errcode = 'NI001';
  end if;
  if (d ->> 'cantidad') is not null and ((d ->> 'cantidad')::numeric < 0 or (d ->> 'cantidad')::numeric > 20) then
    raise exception 'la cantidad de una toma va de cero a veinte piezas' using errcode = 'NI001';
  end if;
  if (d ->> 'descontada') is not null and ((d ->> 'descontada')::numeric < 0 or (d ->> 'descontada')::numeric > coalesce((d ->> 'cantidad')::numeric, 0)) then
    raise exception 'no se descuenta más de lo que se tomó' using errcode = 'NI001';
  end if;
  if coalesce((d ->> 'omitida')::boolean, false) and (coalesce((d ->> 'cantidad')::numeric, 0) <> 0 or coalesce((d ->> 'descontada')::numeric, 0) <> 0) then
    raise exception 'una toma omitida no descuenta nada' using errcode = 'NI001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('salud:toma:' || (d ->> 'medicina') || (d ->> 'fecha') || (d ->> 'hora'), 0));
  select count(*) into n from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
    and r.data ->> 'medicina' = d ->> 'medicina' and r.data ->> 'fecha' = d ->> 'fecha' and r.data ->> 'hora' = d ->> 'hora';
  if n > 0 then
    raise exception 'esa toma ya está registrada' using errcode = 'NI001';
  end if;
  return new;
end $$;
create trigger records_5_medicinas before insert or update on records for each row execute function app.check_medicinas_record();

create index records_salud_medicina on records ((data ->> 'medicina')) where data ? 'medicina' and not archived;

-- La foto de la caja de una medicina usa el camino de la foto del ticket (0054, 0058): la misma tabla, el mismo tope y la misma limpieza.
-- Solo cambia a qué registros se les puede poner: además de un movimiento de Finanzas y un auto, una medicina de Salud.
create or replace function app.ticket_poner(p_registro uuid, p_tipo text, p_ancho integer, p_alto integer, p_datos bytea, p_tope bigint) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); h text := encode(sha256(p_datos), 'hex'); r records; usado bigint; ya boolean;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('imagenes:' || me::text, 35));
  select * into r from records where id = p_registro;
  if not found or r.archived or not app.can(r.area_id, 'read') then return 'no_existe'; end if;
  if not exists (select 1 from collections c where c.id = r.collection_id and ((c.owner_module = 'finanzas' and c.key = 'movimientos') or (c.owner_module = 'auto' and c.key = 'autos') or (c.owner_module = 'salud' and c.key = 'medicinas'))) then return 'no_existe'; end if;
  if not app.can(r.area_id, 'write') then return 'sin_permiso'; end if;
  select h in (select app.fotos_de_persona(p_registro)) into ya;
  if not ya then
    select coalesce(sum(i.tamano), 0) into usado from imagenes i where i.huella in (select app.fotos_de_persona(p_registro));
    if usado + octet_length(p_datos) > p_tope then return 'cuota'; end if;
  end if;
  insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values (h, p_tipo, p_ancho, p_alto, octet_length(p_datos), p_datos) on conflict (huella) do nothing;
  insert into tickets (registro_id, user_id, huella) values (p_registro, me, h)
  on conflict (registro_id) do update set user_id = excluded.user_id, huella = excluded.huella, creada_en = now();
  return 'ok';
end $$;
