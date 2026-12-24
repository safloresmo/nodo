-- Cambios en vivo: cada escritura pasa por el libro, y al terminar la sentencia se avisa por el canal
-- «nodo_cambios» qué áreas se tocaron (solo sus ids, nunca datos). La API lo escucha una vez por proceso y
-- se lo pasa a quien tiene la página abierta y puede leer esa área.
create function app.avisar_cambios() returns trigger
language plpgsql
as $$
declare
  r record;
begin
  for r in select distinct workspace_id, area_id from nuevos loop
    perform pg_notify('nodo_cambios', json_build_object('w', r.workspace_id, 'a', r.area_id)::text);
  end loop;
  return null;
end
$$;

create trigger ledger_avisa after insert on ledger
  referencing new table as nuevos
  for each statement execute function app.avisar_cambios();
