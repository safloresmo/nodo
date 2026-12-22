-- Inventario de Casa: lo que hay en la casa, por cuarto. Las colecciones nuevas son de Casa (cosas, papeles, arreglos) y solo las
-- escriben sus acciones. Esta migración solo añade: no cambia tablas, permisos ni registros. Pone dos reglas que valen por cualquier
-- vía (cuartos, tipos y estados que existen; una garantía y un deseo no se ligan a dos cosas) y deja que la foto de una cosa o de un
-- papel use el camino de la foto del ticket (0054, 0058, 0060): la misma tabla, el mismo tope y la misma limpieza.
-- Los errores propios llevan el SQLSTATE NI001 (invalido).

create function app.check_inventario_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; n int; campo text;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'casa' or c.key not in ('cosas', 'papeles', 'arreglos') then return new; end if;
  if new.archived then return new; end if;

  if c.key = 'cosas' then
    if (d ->> 'cuarto') is not null and (d ->> 'cuarto') not in ('Cocina', 'Baño', 'Recámara', 'Sala', 'Comedor', 'Lavandería', 'Patio', 'Toda la casa', 'Otro') then
      raise exception 'el cuarto «%» no existe', d ->> 'cuarto' using errcode = 'NI001';
    end if;
    if (d ->> 'tipo') is not null and (d ->> 'tipo') not in ('Refrigerador', 'Estufa', 'Cafetera', 'Licuadora', 'Televisión', 'Mesa', 'Lavadora', 'Cama', 'Sillón', 'Computadora', 'Herramienta', 'Bicicleta', 'Otro') then
      raise exception 'el tipo «%» no existe', d ->> 'tipo' using errcode = 'NI001';
    end if;
    if (d ->> 'estado') is not null and (d ->> 'estado') not in ('Tengo', 'Dada', 'Vendida') then
      raise exception 'el estado «%» no existe: usa Tengo, Dada o Vendida', d ->> 'estado' using errcode = 'NI001';
    end if;
    foreach campo in array array['costo', 'vendida_en'] loop
      continue when not (d ? campo) or jsonb_typeof(d -> campo) = 'null';
      if jsonb_typeof(d -> campo) <> 'number' or (d ->> campo)::numeric < 0 or (d ->> campo)::numeric <> round((d ->> campo)::numeric) then
        raise exception 'el campo «%» va en centavos enteros, desde cero', campo using errcode = 'NI001';
      end if;
    end loop;
    -- una garantía (un vencimiento) pertenece a una sola cosa, y un deseo comprado se trae una sola vez
    if (d ->> 'garantia') is not null then
      perform pg_advisory_xact_lock(hashtextextended('casa:garantia:' || (d ->> 'garantia'), 0));
      select count(*) into n from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id and r.data ->> 'garantia' = d ->> 'garantia';
      if n > 0 then raise exception 'esa garantía ya es de otra cosa' using errcode = 'NI001'; end if;
    end if;
    if (d ->> 'deseado') is not null then
      perform pg_advisory_xact_lock(hashtextextended('casa:deseado:' || (d ->> 'deseado'), 0));
      select count(*) into n from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id and r.data ->> 'deseado' = d ->> 'deseado';
      if n > 0 then raise exception 'ese deseo ya está en el inventario' using errcode = 'NI001'; end if;
    end if;
    return new;
  end if;

  if c.key = 'papeles' then
    if (d ->> 'tipo') is not null and (d ->> 'tipo') not in ('Recibo', 'Manual', 'Garantía', 'Otro') then
      raise exception 'el papel «%» no existe: usa Recibo, Manual, Garantía u Otro', d ->> 'tipo' using errcode = 'NI001';
    end if;
    if (d ->> 'enlace') is not null and ((d ->> 'enlace') !~ '^https?://[^[:space:]]+$' or length(d ->> 'enlace') > 2000) then
      raise exception 'el enlace debe empezar con http:// o https://' using errcode = 'NI001';
    end if;
    return new;
  end if;

  if (d ? 'costo') and jsonb_typeof(d -> 'costo') <> 'null' and (jsonb_typeof(d -> 'costo') <> 'number' or (d ->> 'costo')::numeric < 0 or (d ->> 'costo')::numeric <> round((d ->> 'costo')::numeric)) then
    raise exception 'el costo va en centavos enteros, desde cero' using errcode = 'NI001';
  end if;
  return new;
end $$;
create trigger records_5_inventario before insert or update on records for each row execute function app.check_inventario_record();

-- La foto de una cosa o de un papel usa el camino de la foto del ticket. Conserva lo que ya permitía: un movimiento de Finanzas (0054) y, desde la 0063, un grupo de Finanzas,
-- un auto (0058) y una medicina (0060). AGREGA: una cosa (casa, cosas) y un papel (casa, papeles) del Inventario. Quien la sube y quien la ve
-- se decide como siempre: leer el área para verla, escribir para ponerla o quitarla, nunca una llave.
create or replace function app.ticket_poner(p_registro uuid, p_tipo text, p_ancho integer, p_alto integer, p_datos bytea, p_tope bigint) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); h text := encode(sha256(p_datos), 'hex'); r records; usado bigint; ya boolean;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('imagenes:' || me::text, 35));
  select * into r from records where id = p_registro;
  if not found or r.archived or not app.can(r.area_id, 'read') then return 'no_existe'; end if;
  if not exists (select 1 from collections c where c.id = r.collection_id and ((c.owner_module = 'finanzas' and c.key in ('movimientos', 'grupos')) or (c.owner_module = 'auto' and c.key = 'autos') or (c.owner_module = 'salud' and c.key = 'medicinas') or (c.owner_module = 'casa' and c.key in ('cosas', 'papeles')))) then return 'no_existe'; end if;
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

-- Qué cosas y papeles del Inventario de un área tienen foto (solo si quien llama puede leer el área). No da los bytes: esos solo
-- salen por app.ticket_de, a una persona con sesión.
create function app.fotos_de_inventario(p_area uuid) returns setof uuid
language sql stable security definer set search_path = public, pg_temp
as $$
  select t.registro_id
  from tickets t join records r on r.id = t.registro_id join collections c on c.id = r.collection_id
  where r.area_id = p_area and not r.archived and c.owner_module = 'casa' and c.key in ('cosas', 'papeles')
    and app.user_id() is not null and app.can(p_area, 'read')
$$;
