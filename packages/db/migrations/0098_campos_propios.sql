-- Una persona puede añadir campos propios («propio») a la colección de un módulo y luego cambiarles la etiqueta, las opciones
-- o retirarlos (oculto); los campos del módulo siguen sin tocarse y un campo propio no cambia de tipo ni deja de ser propio.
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
       )
       and not (
         coalesce((old.schema -> 'campos' -> k ->> 'propio')::boolean, false)
         and coalesce((new.schema -> 'campos' -> k ->> 'propio')::boolean, false)
         and old.schema -> 'campos' -> k ->> 'tipo' = new.schema -> 'campos' -> k ->> 'tipo'
       ) then
      raise exception 'el campo «%» es de un módulo y no se puede cambiar; sí se pueden añadir campos', k using errcode = 'NI001';
    end if;
  end loop;
  return new;
end $$;
