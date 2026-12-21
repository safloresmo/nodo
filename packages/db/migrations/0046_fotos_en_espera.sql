-- Dos arreglos de las fotos (docs/adr/0014-imagenes.md, «Topes de uso»):
--
-- 1. Pasado el tope por hora (60 por persona, 30 por llave), una foto ya no queda en «fallo»: queda pendiente y su descarga
--    se programa para más tarde, una tras otra, al mismo ritmo que el tope (1 por minuto por persona, 1 cada 2 minutos por
--    llave). Así convertir una colección con muchas fotos no deja decenas de «Reintentar». Lo que se programa cuenta en
--    `imagenes_pedidas` a la hora en que se bajará, así que el tope sigue midiendo lo mismo. El tope de toda la instalación
--    (500 trabajos en cola) sigue dejando el campo en «fallo».
-- 2. Las colecciones del módulo Deseados creadas antes de que su campo «foto» fuera de tipo imagen lo tienen como enlace, y un
--    campo de módulo no se cambia desde fuera. Se pasa a imagen aquí (solo el tipo; los valores no cambian) y se pide la foto de
--    cada registro vivo, a nombre del dueño de su espacio.

create or replace function app.imagen_solicitar(p_registro uuid, p_campo text, p_url text) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  me uuid := app.user_id(); llave uuid := app.key_id();
  por_que text; espera text; nuevo text := 'pendiente'; cuando timestamptz := now();
begin
  if me is null then return null; end if;
  if (select count(*) from jobs where kind = 'imagen' and state in ('pending', 'running')) >= 500 then
    por_que := 'Hay muchas fotos en espera. Prueba de nuevo en un rato.';
  elsif (select count(*) from imagenes_pedidas where user_id = me and en > now() - interval '1 hour') >= 60 then
    espera := 'persona';
  elsif llave is not null and (select count(*) from imagenes_pedidas where llave_id = llave and en > now() - interval '1 hour') >= 30 then
    espera := 'llave';
  end if;
  if por_que is not null then nuevo := 'fallo'; end if;
  if espera is not null then
    -- la siguiente vez libre después de la última programada, al ritmo del tope
    cuando := greatest(now(), (select max(en) from imagenes_pedidas where user_id = me))
      + case espera when 'llave' then interval '2 minutes' else interval '1 minute' end;
    por_que := 'En espera: se pidieron muchas fotos en esta hora. Se bajará sola en unos minutos.';
  end if;
  insert into imagenes_de_registro (registro_id, campo, user_id, llave_id, url, huella, estado, motivo)
  values (p_registro, p_campo, me, llave, p_url, null, nuevo, por_que)
  on conflict (registro_id, campo) do update
    set user_id = excluded.user_id, llave_id = excluded.llave_id, url = excluded.url, huella = null, estado = excluded.estado,
        motivo = excluded.motivo, pedida_en = now(), actualizada_en = now();
  if nuevo = 'pendiente' then
    insert into imagenes_pedidas (user_id, llave_id, en) values (me, llave, cuando);
    insert into jobs (kind, user_id, key, run_at) values ('imagen', me, 'imagen:' || p_registro, cuando)
    on conflict (kind, user_id, key) do update
      set state = 'pending', run_at = least(jobs.run_at, excluded.run_at), attempts = 0, locked_until = null, last_error = null, finished_at = null
      where jobs.state in ('done', 'failed', 'pending');
  end if;
  return nuevo;
end $$;

-- ---------------------------------------------------------------- Deseados: «foto» de enlace a imagen

alter table collections disable trigger collections_owner;
update collections
   set schema = jsonb_set(schema, '{campos,foto,tipo}', '"imagen"'), version = version + 1
 where owner_module = 'deseados' and schema -> 'campos' -> 'foto' ->> 'tipo' = 'enlace';
alter table collections enable trigger collections_owner;

insert into imagenes_de_registro (registro_id, campo, user_id, url, estado)
select r.id, 'foto', m.user_id, r.data ->> 'foto', 'pendiente'
  from records r
  join collections c on c.id = r.collection_id and c.owner_module = 'deseados'
  join memberships m on m.workspace_id = r.workspace_id and m.role = 'owner'
 where not r.archived and nullif(r.data ->> 'foto', '') is not null and c.schema -> 'campos' -> 'foto' ->> 'tipo' = 'imagen'
on conflict (registro_id, campo) do nothing;

insert into jobs (kind, user_id, key, run_at)
select 'imagen', g.user_id, 'imagen:' || g.registro_id, now()
  from imagenes_de_registro g
 where g.estado = 'pendiente' and g.huella is null
on conflict (kind, user_id, key) do update
  set state = 'pending', run_at = excluded.run_at, attempts = 0, locked_until = null, last_error = null, finished_at = null
  where jobs.state in ('done', 'failed');
