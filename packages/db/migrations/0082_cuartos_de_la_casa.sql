-- Los cuartos de la casa se eligen por casa. Cada casa guarda los suyos en la colección «cuartos» de Casa (un registro por cuarto:
-- nombre, dibujo y lugar); sin ella o sin registros vale la lista de siempre, así que nadie nota nada. Aquí solo se añade: las cosas y
-- los quehaceres dejan de ver el cuarto como una lista fija de la colección y la base lo revisa contra la lista de ESA casa, solo cuando
-- el cuarto cambia (lo ya guardado conserva su cuarto) y no al deshacer: un lote que renombra un cuarto se deshace entero.
-- Los errores propios llevan el SQLSTATE NI001 (invalido).

create function app.cuartos_de(p_area uuid) returns text[]
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(
    (select array_agg(r.data ->> 'nombre' order by (r.data ->> 'orden')::int, r.id)
       from records r join collections c on c.id = r.collection_id
      where c.area_id = p_area and c.key = 'cuartos' and c.owner_module = 'casa' and not c.archived and not r.archived),
    array['Cocina', 'Baño', 'Recámara', 'Sala', 'Comedor', 'Lavandería', 'Patio', 'Toda la casa', 'Otro']);
$$;

create function app.check_cuarto_de_la_casa(p_area uuid, p_nuevo text, p_antes text, p_op text) returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare lista text[];
begin
  if p_nuevo is null or coalesce(current_setting('nodo.undo_of', true), '') <> '' then return; end if;
  if p_op = 'UPDATE' and p_antes is not distinct from p_nuevo then return; end if;
  lista := app.cuartos_de(p_area);
  if not (p_nuevo = any (lista)) then
    raise exception 'el cuarto «%» no existe en esta casa: los que hay son %', p_nuevo, array_to_string(lista, ', ') using errcode = 'NI001';
  end if;
end $$;

create or replace function app.check_inventario_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; n int; campo text;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'casa' or c.key not in ('cosas', 'papeles', 'arreglos') then return new; end if;
  if new.archived then return new; end if;

  if c.key = 'cosas' then
    perform app.check_cuarto_de_la_casa(new.area_id, d ->> 'cuarto', case when tg_op = 'UPDATE' then old.data ->> 'cuarto' end, tg_op);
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

create function app.check_cuartos_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record; n int;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'casa' or c.key not in ('quehaceres', 'cuartos') or new.archived then return new; end if;
  if c.key = 'quehaceres' then
    perform app.check_cuarto_de_la_casa(new.area_id, new.data ->> 'cuarto', case when tg_op = 'UPDATE' then old.data ->> 'cuarto' end, tg_op);
    return new;
  end if;
  if coalesce(current_setting('nodo.undo_of', true), '') <> '' then return new; end if;
  if length(btrim(coalesce(new.data ->> 'nombre', ''))) not between 1 and 40 then
    raise exception 'el nombre de un cuarto lleva de 1 a 40 letras' using errcode = 'NI001';
  end if;
  if coalesce(new.data ->> 'tipo', '') not in ('cocina', 'bano', 'recamara', 'sala', 'comedor', 'sala_comedor', 'lavado', 'patio', 'estudio', 'cochera', 'pasillo', 'otro') then
    raise exception 'el dibujo «%» del cuarto no existe', new.data ->> 'tipo' using errcode = 'NI001';
  end if;
  select count(*) into n from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id;
  if n >= 20 then raise exception 'una casa tiene hasta 20 cuartos' using errcode = 'NI001'; end if;
  return new;
end $$;
create trigger records_5_cuartos before insert or update on records for each row execute function app.check_cuartos_record();

-- «cuarto» deja de ser una lista fija en el esquema de las cosas y los quehaceres: una colección de módulo no deja cambiar un campo
-- suyo, así que el guardia se apaga solo durante estas sentencias (como en la 0068)
select set_config('session_replication_role', 'replica', true);
update collections
set schema = schema #- '{campos,cuarto,opciones}', version = version + 1
where owner_module = 'casa' and key in ('cosas', 'quehaceres') and schema #> '{campos,cuarto,opciones}' is not null;
select set_config('session_replication_role', 'origin', true);
