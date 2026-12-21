-- Un campo «enlace» puede pasar a «imagen» (y volver). Al pasar a imagen, cada registro que ya tenía una dirección en ese campo
-- pide su foto, igual que si se acabara de guardar; al volver a enlace, se sueltan las fotos de ese campo. Solo agrega: no toca
-- registros ni definiciones. Un fallo aquí se traga: cambiar la definición nunca depende de las fotos.

create function app.imagenes_al_cambiar_tipo() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare k text; r record;
begin
  if app.user_id() is null then return new; end if;
  for k in
    select n.key from jsonb_each(coalesce(new.schema -> 'campos', '{}')) n
    where n.value ->> 'tipo' = 'imagen' and coalesce(old.schema -> 'campos' -> n.key ->> 'tipo', '') <> 'imagen'
  loop
    for r in select id, data ->> k as v from records where collection_id = new.id and not archived and nullif(data ->> k, '') is not null loop
      begin
        perform app.imagen_solicitar(r.id, k, r.v);
      exception when others then
        raise warning 'imagenes: no se pudo anotar una imagen (%)', sqlstate;
      end;
    end loop;
  end loop;
  begin
    delete from imagenes_de_registro i using records g
    where i.registro_id = g.id and g.collection_id = new.id
      and i.campo in (
        select o.key from jsonb_each(coalesce(old.schema -> 'campos', '{}')) o
        where o.value ->> 'tipo' = 'imagen' and coalesce(new.schema -> 'campos' -> o.key ->> 'tipo', '') <> 'imagen'
      );
  exception when others then
    raise warning 'imagenes: no se pudieron soltar las fotos (%)', sqlstate;
  end;
  return new;
end $$;

create trigger collections_imagenes after update of schema on collections
  for each row execute function app.imagenes_al_cambiar_tipo();
