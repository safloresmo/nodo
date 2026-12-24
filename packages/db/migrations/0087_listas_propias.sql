-- Una persona puede cambiar la lista de opciones de un campo de módulo que la declara propia («opciones_propias»): el
-- resto del campo sigue siendo del módulo. Con la lista de lugares del súper de Casa empieza.
create or replace function app.check_collection_owner() returns trigger
language plpgsql
as $$
declare k text;
begin
  if old.owner_module is null then return new; end if;
  if new.owner_module is distinct from old.owner_module or new.key <> old.key then
    raise exception 'la colección «%» es de un módulo: no cambia de clave', old.key using errcode = 'NI001';
  end if;
  if old.module_writes_only and not new.module_writes_only then
    raise exception 'la colección «%» es de un módulo: sigue siendo solo de sus acciones con una llave', old.key using errcode = 'NI001';
  end if;
  if new.archived and not old.archived then
    raise exception 'la colección «%» es de un módulo: no se archiva', old.key using errcode = 'NI001';
  end if;
  for k in select jsonb_object_keys(old.schema -> 'campos') loop
    if (new.schema -> 'campos' -> k) is distinct from (old.schema -> 'campos' -> k)
       and not (
         coalesce((old.schema -> 'campos' -> k ->> 'opciones_propias')::boolean, false)
         and coalesce((new.schema -> 'campos' -> k ->> 'opciones_propias')::boolean, false)
         and (old.schema -> 'campos' -> k) - 'opciones' = (new.schema -> 'campos' -> k) - 'opciones'
       ) then
      raise exception 'el campo «%» es de un módulo y no se puede cambiar; sí se pueden añadir campos', k using errcode = 'NI001';
    end if;
  end loop;
  return new;
end $$;

-- las colecciones de súper que ya existen: su «lugar» deja cambiar la lista
alter table collections disable trigger collections_owner;
update collections
   set schema = jsonb_set(schema, '{campos,lugar,opciones_propias}', 'true'::jsonb)
 where owner_module = 'casa' and key = 'super' and schema -> 'campos' -> 'lugar' is not null;
alter table collections enable trigger collections_owner;
