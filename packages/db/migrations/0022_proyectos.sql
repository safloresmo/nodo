-- Proyectos: lo que la base impone para que ninguna vía de escritura (la web, un agente, un importador) deje un avance fuera de
-- rango, una tarea que depende de sí misma o de una que da la vuelta, ni un proyecto archivado con tareas vivas. Los errores
-- propios llevan el SQLSTATE NI001 (invalido).

create function app.check_project_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; v text; dep text; ciclo boolean; con_hijas boolean;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'proyectos' then return new; end if;
  -- lo archivado no se revisa; al restaurar el registro vuelve a pasar por aquí
  if new.archived then return new; end if;

  if c.key = 'proyectos' then
    if jsonb_typeof(d -> 'avance') = 'number' and ((d ->> 'avance')::numeric < 0 or (d ->> 'avance')::numeric > 100) then
      raise exception 'el avance va de 0 a 100' using errcode = 'NI001';
    end if;
    if (d ->> 'inicio') is not null and (d ->> 'objetivo') is not null and (d ->> 'objetivo')::date < (d ->> 'inicio')::date then
      raise exception 'la fecha objetivo no puede ser anterior al inicio' using errcode = 'NI001';
    end if;
  elsif c.key = 'tareas' then
    v := d ->> 'depende_de';
    -- una tarea no cambia de proyecto mientras otras esperan a ella: la dependencia es de un mismo proyecto
    if tg_op = 'UPDATE' and (old.data ->> 'proyecto') is distinct from (d ->> 'proyecto') then
      select exists (select 1 from records r where r.area_id = new.area_id and not r.archived and r.data ->> 'depende_de' = new.id::text) into con_hijas;
      if con_hijas then
        raise exception 'otras tareas esperan a esta: no puede cambiar de proyecto' using errcode = 'NI001';
      end if;
    end if;
    if v is not null and (tg_op = 'INSERT' or (old.data ->> 'depende_de') is distinct from v or (old.data ->> 'proyecto') is distinct from (d ->> 'proyecto')) then
      if v = new.id::text then
        raise exception 'una tarea no puede depender de sí misma' using errcode = 'NI001';
      end if;
      -- dos personas que cierran la vuelta a la vez se turnan: la segunda ya ve lo que escribió la primera
      perform pg_advisory_xact_lock(hashtextextended('proyectos:dependencias:' || new.area_id, 0));
      select r.data ->> 'proyecto' into dep from records r where r.id = v::uuid;
      if dep is distinct from (d ->> 'proyecto') then
        raise exception 'una tarea solo depende de otra del mismo proyecto' using errcode = 'NI001';
      end if;
      -- se sigue la cadena desde aquello de lo que depende: si llega a esta tarea, se cierra la vuelta
      with recursive cadena(id, paso) as (
        select v::uuid, 1
        union all
        select (r.data ->> 'depende_de')::uuid, c2.paso + 1
        from cadena c2 join records r on r.id = c2.id
        where r.data ->> 'depende_de' is not null and not r.archived and c2.paso < 500
      )
      select exists (select 1 from cadena where id = new.id) into ciclo;
      if ciclo then
        raise exception 'esa dependencia daría la vuelta: la tarea terminaría esperándose a sí misma' using errcode = 'NI001';
      end if;
    end if;
  elsif c.key = 'bitacora' then
    -- lo anotado ya pasó (la zona de quien escribe puede ir un día adelante)
    if (d ->> 'fecha')::date > current_date + 2 then
      raise exception 'la fecha % es futura: la bitácora cuenta lo que ya pasó', d ->> 'fecha' using errcode = 'NI001';
    end if;
  end if;
  return new;
end $$;
create trigger records_4_project before insert or update on records for each row execute function app.check_project_record();

-- Al confirmar: un proyecto no se archiva con tareas, hitos o bitácora vivos, ni una tarea con otras vivas que esperan a ella.
-- Se revisa al final, así que una sola operación puede archivar el árbol entero en cualquier orden.
create function app.check_project_tree() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'proyectos' then return null; end if;
  if c.key = 'proyectos' and exists (select 1 from records r where r.area_id = new.area_id and not r.archived and r.data ->> 'proyecto' = new.id::text) then
    raise exception 'el proyecto aún tiene tareas, hitos o anotaciones vivas: se archiva con todo lo suyo' using errcode = 'NI001';
  end if;
  if c.key = 'tareas' and exists (select 1 from records r where r.area_id = new.area_id and not r.archived and r.data ->> 'depende_de' = new.id::text) then
    raise exception 'otra tarea espera a esta: quita la dependencia antes de archivarla' using errcode = 'NI001';
  end if;
  return null;
end $$;
create constraint trigger records_6_project_tree after update on records
  deferrable initially deferred for each row
  when (new.archived and not old.archived)
  execute function app.check_project_tree();

create index records_proyectos_proyecto on records ((data ->> 'proyecto')) where data ? 'proyecto' and not archived;
create index records_proyectos_depende on records ((data ->> 'depende_de')) where data ? 'depende_de' and not archived;

-- Convertir un área genérica de Proyectos en el área del módulo: marca sus colecciones como del módulo (la aplicación no puede
-- escribir esa columna). Quien administra el espacio, nunca con llave. Devuelve cuántas marcó.
create function app.proyectos_adopt(p_area uuid, p_keys text[]) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform 1 from areas a where a.id = p_area and a.module = 'proyectos' and app.is_admin(a.workspace_id);
  if not found then raise exception 'convertir un área de Proyectos exige administrar su espacio' using errcode = '42501'; end if;
  update collections set owner_module = 'proyectos'
  where area_id = p_area and key = any(p_keys) and owner_module is null and not archived;
  get diagnostics n = row_count;
  return n;
end $$;

-- Lo contrario, para deshacer una conversión: las colecciones vuelven a ser del área. Un módulo no suelta sus colecciones desde
-- la aplicación: este es el único camino, y solo para quien administra. Se apagan los disparadores solo durante esa sentencia.
create function app.proyectos_release_area(p_area uuid) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform 1 from areas a where a.id = p_area and a.module = 'proyectos' and app.is_admin(a.workspace_id);
  if not found then raise exception 'deshacer la conversión exige administrar el espacio del área' using errcode = '42501'; end if;
  perform set_config('session_replication_role', 'replica', true);
  update collections set owner_module = null, module_writes_only = false where area_id = p_area and owner_module = 'proyectos';
  get diagnostics n = row_count;
  perform set_config('session_replication_role', 'origin', true);
  return n;
end $$;
