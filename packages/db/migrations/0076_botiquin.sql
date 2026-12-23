-- Botiquín (Salud): lo que la base impone para que ninguna vía de escritura (la web, una llave, un importador) deje un tipo, una forma,
-- una unidad o un lugar que no existen, una cantidad negativa o con más de medio de precisión, una caducidad que no es AAAA-MM, una
-- medicina que no es de esta área, una cosa con cantidad propia que además cuenta con la de Medicinas, ni dos cosas vivas con el mismo
-- nombre y la misma caducidad. Solo añade: no cambia tablas, permisos ni registros. Los errores propios llevan el SQLSTATE NI001 (invalido).

create function app.check_botiquin_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; h text; n int;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'salud' or c.key <> 'botiquin' then return new; end if;
  -- lo archivado no se revisa; al restaurar el registro vuelve a pasar por aquí
  if new.archived then return new; end if;

  if (d ->> 'tipo') is null or (d ->> 'tipo') not in ('Medicamento', 'Curación', 'Instrumento', 'Otro') then
    raise exception 'el tipo «%» no existe', d ->> 'tipo' using errcode = 'NI001';
  end if;
  if (d ->> 'forma') is not null and (d ->> 'forma') not in ('Redonda', 'Ovalada', 'Cápsula', 'Perla', 'Jarabe', 'Venda', 'Gasa', 'Curita', 'Pomada', 'Frasco', 'Termómetro', 'Otra') then
    raise exception 'la forma «%» no existe', d ->> 'forma' using errcode = 'NI001';
  end if;
  if (d ->> 'unidad') is not null and (d ->> 'unidad') not in ('piezas', 'ml', 'cajas') then
    raise exception 'la unidad «%» no existe', d ->> 'unidad' using errcode = 'NI001';
  end if;
  if (d ->> 'lugar') is not null and (d ->> 'lugar') not in ('Baño', 'Cocina', 'Recámara', 'Mochila', 'Otro') then
    raise exception 'el lugar «%» no existe', d ->> 'lugar' using errcode = 'NI001';
  end if;
  for h in select unnest(array['cantidad', 'minimo']) loop
    continue when not (d ? h) or jsonb_typeof(d -> h) = 'null';
    if jsonb_typeof(d -> h) <> 'number' or (d ->> h)::numeric < 0 or (d ->> h)::numeric > 1000 or (d ->> h)::numeric * 2 <> round((d ->> h)::numeric * 2) then
      raise exception '«%» es un número de 0 a 1000, de medio en medio', h using errcode = 'NI001';
    end if;
  end loop;
  if (d ->> 'caducidad') is not null and (d ->> 'caducidad') !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'la caducidad va como AAAA-MM' using errcode = 'NI001';
  end if;
  if (d ->> 'abierto_el') is not null and (d ->> 'abierto_el') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'la fecha de apertura va como AAAA-MM-DD' using errcode = 'NI001';
  end if;
  if (d ->> 'medicina') is not null then
    if (d ->> 'cantidad') is not null then
      raise exception 'una medicina que ya tomas cuenta con la cantidad de Medicinas: no lleva cantidad propia' using errcode = 'NI001';
    end if;
    if not exists (select 1 from records r join collections k on k.id = r.collection_id
      where r.id = (d ->> 'medicina')::uuid and r.area_id = new.area_id and not r.archived and k.owner_module = 'salud' and k.key = 'medicinas' and not k.archived) then
      raise exception 'la medicina de esta cosa no existe o está archivada' using errcode = 'NI001';
    end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('salud:botiquin:' || new.area_id::text, 0));
  select count(*) into n from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
    and lower(r.data ->> 'nombre') = lower(d ->> 'nombre') and coalesce(r.data ->> 'caducidad', '') = coalesce(d ->> 'caducidad', '')
    and coalesce(r.data ->> 'medicina', '') = coalesce(d ->> 'medicina', '');
  if n > 0 then
    raise exception 'ya hay una cosa con ese nombre y esa caducidad: súmale la cantidad' using errcode = 'NI001';
  end if;
  return new;
end $$;
create trigger records_5_botiquin before insert or update on records for each row execute function app.check_botiquin_record();
