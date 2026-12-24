-- Plantas de Casa: cada planta vive en un cuarto de la casa y se cuida con lo que la persona va diciendo. Las colecciones nuevas
-- (plantas, cuidados_plantas, salidas_plantas) las crea Casa y solo las escriben sus acciones. Esta migración solo añade: no cambia
-- tablas, permisos ni registros. Pone las reglas que valen por cualquier vía (tipos, tierra e intervalos que existen, el cuarto de
-- la casa, las personas con acceso) y deja que la foto de un cuidado use el camino de la foto del ticket (0054, 0065).
-- Los errores propios llevan el SQLSTATE NI001 (invalido).

create function app.check_plantas_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record; d jsonb := new.data; campo text;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'casa' or c.key not in ('plantas', 'cuidados_plantas', 'salidas_plantas') or new.archived then return new; end if;
  if coalesce(current_setting('nodo.undo_of', true), '') <> '' then return new; end if;

  if c.key = 'plantas' then
    if length(btrim(coalesce(d ->> 'nombre', ''))) not between 1 and 60 then
      raise exception 'el nombre de una planta lleva de 1 a 60 letras' using errcode = 'NI001';
    end if;
    if coalesce(d ->> 'tipo', '') not in ('suculenta', 'cactus', 'colgante', 'hoja_grande', 'hierba', 'flor', 'arbol') then
      raise exception 'el tipo de planta «%» no existe', d ->> 'tipo' using errcode = 'NI001';
    end if;
    if (d ->> 'tierra_ultima') is not null and (d ->> 'tierra_ultima') not in ('seca', 'bien', 'humeda') then
      raise exception 'la tierra «%» no existe: usa seca, bien o humeda', d ->> 'tierra_ultima' using errcode = 'NI001';
    end if;
    foreach campo in array array['cada_dias', 'cada_dias_inicial'] loop
      continue when not (d ? campo) or jsonb_typeof(d -> campo) = 'null';
      if jsonb_typeof(d -> campo) <> 'number' or (d ->> campo)::numeric <> round((d ->> campo)::numeric) or (d ->> campo)::numeric not between 1 and 90 then
        raise exception 'los días de riego van de 1 a 90, enteros' using errcode = 'NI001';
      end if;
    end loop;
    if jsonb_typeof(d -> 'cada_dias') is distinct from 'number' then
      raise exception 'una planta dice cada cuántos días se riega' using errcode = 'NI001';
    end if;
    if (d ? 'abono_cada_dias') and jsonb_typeof(d -> 'abono_cada_dias') <> 'null' and (jsonb_typeof(d -> 'abono_cada_dias') <> 'number' or (d ->> 'abono_cada_dias')::numeric <> round((d ->> 'abono_cada_dias')::numeric) or (d ->> 'abono_cada_dias')::numeric not between 7 and 365) then
      raise exception 'el abono va de 7 a 365 días, enteros' using errcode = 'NI001';
    end if;
    perform app.check_cuarto_de_la_casa(new.area_id, d ->> 'cuarto', case when tg_op = 'UPDATE' then old.data ->> 'cuarto' end, tg_op);
    return new;
  end if;

  if c.key = 'cuidados_plantas' then
    if coalesce(d ->> 'tipo', '') not in ('riego', 'abono', 'trasplante', 'foto') then
      raise exception 'el cuidado «%» no existe: usa riego, abono, trasplante o foto', d ->> 'tipo' using errcode = 'NI001';
    end if;
    if (d ->> 'tierra') is not null and (d ->> 'tierra') not in ('seca', 'bien', 'humeda') then
      raise exception 'la tierra «%» no existe: usa seca, bien o humeda', d ->> 'tierra' using errcode = 'NI001';
    end if;
    if tg_op = 'INSERT' or (old.data ->> 'persona') is distinct from (d ->> 'persona') then
      perform app.house_person(new.area_id, d ->> 'persona', 'persona');
    end if;
    return new;
  end if;

  if (d ->> 'desde') > (d ->> 'hasta') then
    raise exception 'una salida termina el mismo día en que empieza o después' using errcode = 'NI001';
  end if;
  if (d ->> 'riega') is null then
    raise exception 'una salida dice quién riega' using errcode = 'NI001';
  end if;
  foreach campo in array array['persona', 'riega'] loop
    if tg_op = 'INSERT' or (old.data ->> campo) is distinct from (d ->> campo) then
      perform app.house_person(new.area_id, d ->> campo, campo);
    end if;
  end loop;
  return new;
end $$;
create trigger records_5_plantas before insert or update on records for each row execute function app.check_plantas_record();

-- La foto de un renglón de cuidado usa el camino de la foto del ticket. Conserva lo que ya permitía (un movimiento y un grupo de
-- Finanzas, un auto, una medicina, una cosa y un papel del Inventario) y AGREGA el cuidado de una planta (casa, cuidados_plantas).
-- Quien la sube y quien la ve se decide como siempre: leer el área para verla, escribir para ponerla, nunca una llave.
create or replace function app.ticket_poner(p_registro uuid, p_tipo text, p_ancho integer, p_alto integer, p_datos bytea, p_tope bigint) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); h text := encode(sha256(p_datos), 'hex'); r records; usado bigint; ya boolean;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('imagenes:' || me::text, 35));
  select * into r from records where id = p_registro;
  if not found or r.archived or not app.can(r.area_id, 'read') then return 'no_existe'; end if;
  if not exists (select 1 from collections c where c.id = r.collection_id and ((c.owner_module = 'finanzas' and c.key in ('movimientos', 'grupos')) or (c.owner_module = 'auto' and c.key = 'autos') or (c.owner_module = 'salud' and c.key = 'medicinas') or (c.owner_module = 'casa' and c.key in ('cosas', 'papeles', 'cuidados_plantas')))) then return 'no_existe'; end if;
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

-- Qué cuidados de plantas de un área tienen foto (solo si quien llama puede leer el área). No da los bytes: esos solo salen por
-- app.ticket_de, a una persona con sesión.
create function app.fotos_de_plantas(p_area uuid) returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select t.registro_id
  from tickets t join records r on r.id = t.registro_id join collections c on c.id = r.collection_id
  where r.area_id = p_area and not r.archived and c.owner_module = 'casa' and c.key = 'cuidados_plantas'
    and app.user_id() is not null and app.can(p_area, 'read')
$$;
