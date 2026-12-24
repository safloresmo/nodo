-- Estudio: lo que la base impone para que ninguna vía de escritura (la web, una llave, un importador) deje un libro sin páginas o con más
-- páginas leídas que las suyas, un estado o una calificación que no existen, dos libros iguales (mismo título y autor), una lectura, una
-- frase o una lección que cuelgan de algo que no existe o está archivado, o un libro o una materia archivados con lo suyo vivo. Solo
-- añade: no cambia tablas, permisos ni registros, y no revisa las colecciones que ya traía la plantilla genérica (materias, entregas,
-- apuntes, sesiones). Los errores propios llevan el SQLSTATE NI001 (invalido).

create function app.check_estudio_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; padre record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'estudio' then return new; end if;
  -- lo archivado no se revisa; al restaurar el registro vuelve a pasar por aquí
  if new.archived then return new; end if;

  if c.key = 'libros' then
    if jsonb_typeof(d -> 'paginas') is distinct from 'number' or (d ->> 'paginas') !~ '^[0-9]+$' or (d ->> 'paginas')::numeric < 1 or (d ->> 'paginas')::numeric > 20000 then
      raise exception 'un libro lleva sus páginas: un entero de 1 a 20000' using errcode = 'NI001';
    end if;
    if d ? 'leidas' and jsonb_typeof(d -> 'leidas') <> 'null' then
      if jsonb_typeof(d -> 'leidas') <> 'number' or (d ->> 'leidas') !~ '^[0-9]+$' or (d ->> 'leidas')::numeric > (d ->> 'paginas')::numeric then
        raise exception 'las páginas leídas son un entero que no pasa de las páginas del libro' using errcode = 'NI001';
      end if;
    end if;
    if (d ->> 'estado') is not null and (d ->> 'estado') not in ('Por leer', 'Leyendo', 'Leído', 'Abandonado') then
      raise exception 'el estado «%» no existe', d ->> 'estado' using errcode = 'NI001';
    end if;
    if d ? 'calificacion' and jsonb_typeof(d -> 'calificacion') <> 'null'
       and (jsonb_typeof(d -> 'calificacion') <> 'number' or (d ->> 'calificacion') !~ '^[1-5]$') then
      raise exception 'la calificación de un libro va de 1 a 5' using errcode = 'NI001';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('estudio:libro:' || new.area_id || ':' || lower(btrim(coalesce(d ->> 'titulo', ''))) || ':' || lower(btrim(coalesce(d ->> 'autor', ''))), 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
               and lower(btrim(r.data ->> 'titulo')) = lower(btrim(d ->> 'titulo'))
               and lower(btrim(coalesce(r.data ->> 'autor', ''))) = lower(btrim(coalesce(d ->> 'autor', '')))) then
      raise exception 'ya hay un libro con ese título y ese autor' using errcode = 'NI001';
    end if;
    return new;
  end if;

  if c.key = 'lecturas' then
    select r.archived into padre from records r where r.id = (d ->> 'libro')::uuid and r.area_id = new.area_id;
    if not found or padre.archived then
      raise exception 'el libro de esta lectura no existe o está archivado' using errcode = 'NI001';
    end if;
    if jsonb_typeof(d -> 'paginas') is distinct from 'number' or (d ->> 'paginas') !~ '^[0-9]+$' or (d ->> 'paginas')::numeric < 1 or (d ->> 'paginas')::numeric > 20000 then
      raise exception 'una lectura lleva las páginas leídas: un entero de 1 a 20000' using errcode = 'NI001';
    end if;
  elsif c.key = 'frases' then
    select r.archived into padre from records r where r.id = (d ->> 'libro')::uuid and r.area_id = new.area_id;
    if not found or padre.archived then
      raise exception 'el libro de esta frase no existe o está archivado' using errcode = 'NI001';
    end if;
  elsif c.key = 'lecciones' then
    select r.archived into padre from records r where r.id = (d ->> 'materia')::uuid and r.area_id = new.area_id;
    if not found or padre.archived then
      raise exception 'la materia de esta lección no existe o está archivada' using errcode = 'NI001';
    end if;
  end if;
  return new;
end $$;
create trigger records_8_estudio before insert or update on records for each row execute function app.check_estudio_record();

-- Al confirmar: un libro no se archiva con lecturas o frases vivas, ni una materia con lecciones vivas. Se revisa al final, así que una
-- sola operación puede archivar el libro y todo lo suyo en cualquier orden.
create function app.check_estudio_tree() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'estudio' or c.key not in ('libros', 'materias') then return null; end if;
  if c.key = 'libros' and exists (select 1 from records r join collections rc on rc.id = r.collection_id
                                  where r.area_id = new.area_id and not r.archived and rc.owner_module = 'estudio' and rc.key in ('lecturas', 'frases') and r.data ->> 'libro' = new.id::text) then
    raise exception 'el libro aún tiene lecturas o frases vivas: se archiva con todo lo suyo' using errcode = 'NI001';
  end if;
  if c.key = 'materias' and exists (select 1 from records r join collections rc on rc.id = r.collection_id
                                    where r.area_id = new.area_id and not r.archived and rc.owner_module = 'estudio' and rc.key = 'lecciones' and r.data ->> 'materia' = new.id::text) then
    raise exception 'la materia aún tiene lecciones vivas: se archivan con ella' using errcode = 'NI001';
  end if;
  return null;
end $$;
create constraint trigger records_6_estudio_tree after update on records
  deferrable initially deferred for each row
  when (new.archived and not old.archived)
  execute function app.check_estudio_tree();

create index if not exists records_estudio_del_libro on records ((data ->> 'libro')) where data ? 'libro' and not archived;
create index if not exists records_estudio_de_la_materia on records ((data ->> 'materia')) where data ? 'materia' and not archived;

-- Convertir un área de Estudio hecha con la plantilla genérica en el área del módulo: marca sus colecciones como del módulo (la
-- aplicación no puede escribir esa columna). Quien administra el espacio, nunca con llave. Devuelve cuántas marcó.
create function app.estudio_adopt(p_area uuid, p_keys text[]) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform 1 from areas a where a.id = p_area and a.module = 'estudio' and app.is_admin(a.workspace_id);
  if not found then raise exception 'convertir un área de Estudio exige administrar su espacio' using errcode = '42501'; end if;
  update collections set owner_module = 'estudio'
  where area_id = p_area and key = any(p_keys) and owner_module is null and not archived;
  get diagnostics n = row_count;
  return n;
end $$;

-- Lo contrario, para deshacer una conversión: las colecciones vuelven a ser del área. Un módulo no suelta sus colecciones desde la
-- aplicación: este es el único camino, y solo para quien administra. Se apagan los disparadores solo durante esa sentencia.
create function app.estudio_release_area(p_area uuid) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform 1 from areas a where a.id = p_area and a.module = 'estudio' and app.is_admin(a.workspace_id);
  if not found then raise exception 'deshacer la conversión exige administrar el espacio del área' using errcode = '42501'; end if;
  perform set_config('session_replication_role', 'replica', true);
  update collections set owner_module = null, module_writes_only = false where area_id = p_area and owner_module = 'estudio';
  get diagnostics n = row_count;
  perform set_config('session_replication_role', 'origin', true);
  return n;
end $$;
