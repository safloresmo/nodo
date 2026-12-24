-- Ver y jugar: lo que la base impone para que ninguna vía de escritura (la web, una llave, un importador) deje un tipo o un estado que
-- no existen, un rato sin minutos, dos títulos con el mismo nombre, un rato de un título que no existe o un título archivado con ratos
-- vivos. La plataforma no se revisa aquí: su lista es de la persona («opciones_propias»). Solo añade: no cambia tablas, permisos ni
-- registros. Los errores propios llevan el SQLSTATE NI001 (invalido).

create function app.check_ver_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; t record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'ver' then return new; end if;
  -- lo archivado no se revisa; al restaurar el registro vuelve a pasar por aquí
  if new.archived then return new; end if;

  if c.key = 'titulos' then
    if (d ->> 'tipo') not in ('Serie', 'Película', 'Juego') then
      raise exception 'el tipo «%» no existe', d ->> 'tipo' using errcode = 'NI001';
    end if;
    if (d ->> 'estado') not in ('Quiero ver', 'Viendo', 'En pausa', 'Terminado', 'Lo dejé') then
      raise exception 'el estado «%» no existe', d ->> 'estado' using errcode = 'NI001';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('ver:nombre:' || new.area_id || ':' || lower(btrim(coalesce(d ->> 'nombre', ''))), 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
               and lower(btrim(r.data ->> 'nombre')) = lower(btrim(d ->> 'nombre'))) then
      raise exception 'ya hay un título con ese nombre' using errcode = 'NI001';
    end if;
    return new;
  end if;

  -- un rato cuelga de un título vivo del mismo área
  select r.archived into t from records r where r.id = (d ->> 'titulo')::uuid and r.area_id = new.area_id;
  if not found or t.archived then
    raise exception 'el título de este rato no existe o está archivado' using errcode = 'NI001';
  end if;
  if jsonb_typeof(d -> 'minutos') <> 'number' or (d ->> 'minutos') !~ '^[0-9]+$' or (d ->> 'minutos')::numeric not between 1 and 1440 then
    raise exception 'los minutos de un rato son un entero de 1 a 1440' using errcode = 'NI001';
  end if;
  return new;
end $$;
create trigger records_8_ver before insert or update on records for each row execute function app.check_ver_record();

-- Al confirmar: un título no se archiva con ratos vivos. Se revisa al final, así que una sola operación puede archivar el título y
-- sus ratos en cualquier orden.
create function app.check_ver_tree() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'ver' or c.key <> 'titulos' then return null; end if;
  if exists (select 1 from records r where r.area_id = new.area_id and not r.archived and r.data ->> 'titulo' = new.id::text) then
    raise exception 'el título aún tiene ratos vivos: se archiva con todo lo suyo' using errcode = 'NI001';
  end if;
  return null;
end $$;
create constraint trigger records_6_ver_tree after update on records
  deferrable initially deferred for each row
  when (new.archived and not old.archived)
  execute function app.check_ver_tree();
