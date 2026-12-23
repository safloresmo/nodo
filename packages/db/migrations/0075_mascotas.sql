-- Mascotas: lo que la base impone para que ninguna vía de escritura (la web, una llave, un importador) deje un monto que no es un
-- entero de centavos, una especie, un cuidado o un sexo que no existen, un peso con más de un decimal, un costal sin tamaño ni gramos
-- al día, un cuidado sin fecha de hecho ni de cuándo toca, dos mascotas con el mismo nombre o una mascota archivada con cuidados,
-- pesos o alimento vivos. Solo añade: no cambia tablas, permisos ni registros. Los errores propios llevan el SQLSTATE NI001 (invalido).

create function app.check_mascotas_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; imp text; m record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'mascotas' then return new; end if;
  -- lo archivado no se revisa; al restaurar el registro vuelve a pasar por aquí
  if new.archived then return new; end if;

  if c.key in ('cuidados', 'alimento') and d ? 'costo' and jsonb_typeof(d -> 'costo') <> 'null' then
    imp := d ->> 'costo';
    if jsonb_typeof(d -> 'costo') <> 'number' or imp !~ '^[0-9]+$' then
      raise exception 'el monto «costo» debe ser un entero de centavos' using errcode = 'NI001';
    end if;
    if imp::numeric > 10000000000000 then
      raise exception 'el monto «costo» pasa del tope de 100 mil millones' using errcode = 'NI001';
    end if;
  end if;

  if c.key = 'mascotas' then
    if (d ->> 'especie') not in ('Perro', 'Gato', 'Ave', 'Conejo', 'Pez', 'Reptil', 'Roedor', 'Otra') then
      raise exception 'la especie «%» no existe', d ->> 'especie' using errcode = 'NI001';
    end if;
    if (d ->> 'sexo') is not null and (d ->> 'sexo') not in ('Macho', 'Hembra', 'No sé') then
      raise exception 'el sexo «%» no existe', d ->> 'sexo' using errcode = 'NI001';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('mascotas:nombre:' || new.area_id || ':' || lower(btrim(coalesce(d ->> 'nombre', ''))), 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
               and lower(btrim(r.data ->> 'nombre')) = lower(btrim(d ->> 'nombre'))) then
      raise exception 'ya hay una mascota con ese nombre' using errcode = 'NI001';
    end if;
    return new;
  end if;

  -- todo lo demás cuelga de una mascota viva del mismo área
  select r.archived into m from records r where r.id = (d ->> 'mascota')::uuid and r.area_id = new.area_id;
  if not found or m.archived then
    raise exception 'la mascota de este registro no existe o está archivada' using errcode = 'NI001';
  end if;

  if c.key = 'cuidados' then
    if (d ->> 'que') not in ('Vacuna', 'Desparasitación', 'Baño', 'Uñas', 'Consulta', 'Medicina', 'Otro') then
      raise exception 'el cuidado «%» no existe', d ->> 'que' using errcode = 'NI001';
    end if;
    if (d ->> 'fecha') is null and (d ->> 'siguiente') is null then
      raise exception 'un cuidado dice cuándo se hizo o cuándo toca' using errcode = 'NI001';
    end if;
  elsif c.key = 'pesos' then
    if jsonb_typeof(d -> 'kilos') <> 'number' or (d ->> 'kilos')::numeric <= 0 or (d ->> 'kilos')::numeric * 10 <> trunc((d ->> 'kilos')::numeric * 10) then
      raise exception 'el peso va en kilos, mayor que cero y con un decimal' using errcode = 'NI001';
    end if;
  elsif c.key = 'alimento' then
    if (d ->> 'costal_kg') is null or (d ->> 'costal_kg')::numeric <= 0 or (d ->> 'gramos_dia') is null or (d ->> 'gramos_dia')::numeric <= 0 then
      raise exception 'el costal dice su tamaño y cuántos gramos come al día, mayores que cero' using errcode = 'NI001';
    end if;
  end if;
  return new;
end $$;
create trigger records_8_mascotas before insert or update on records for each row execute function app.check_mascotas_record();

-- Al confirmar: una mascota no se archiva con cuidados, pesos o alimento vivos. Se revisa al final, así que una sola operación puede
-- archivar la mascota y todo lo suyo en cualquier orden.
create function app.check_mascotas_tree() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'mascotas' or c.key <> 'mascotas' then return null; end if;
  if exists (select 1 from records r where r.area_id = new.area_id and not r.archived and r.data ->> 'mascota' = new.id::text) then
    raise exception 'la mascota aún tiene cuidados, pesos o alimento vivos: se archiva con todo lo suyo' using errcode = 'NI001';
  end if;
  return null;
end $$;
create constraint trigger records_6_mascotas_tree after update on records
  deferrable initially deferred for each row
  when (new.archived and not old.archived)
  execute function app.check_mascotas_tree();

create index records_mascotas_de_la_mascota on records ((data ->> 'mascota')) where data ? 'mascota' and not archived;
