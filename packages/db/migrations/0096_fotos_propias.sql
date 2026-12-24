-- La foto propia de una mascota, de un deseo y de una planta usa el camino de la foto del ticket (0054, 0065, 0083). Conserva todo
-- lo que ya permitía y AGREGA esas tres colecciones. Quien la sube y quien la ve se decide como siempre: leer el área para verla,
-- escribir para ponerla, nunca una llave.
create or replace function app.ticket_poner(p_registro uuid, p_tipo text, p_ancho integer, p_alto integer, p_datos bytea, p_tope bigint) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); h text := encode(sha256(p_datos), 'hex'); r records; usado bigint; ya boolean;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('imagenes:' || me::text, 35));
  select * into r from records where id = p_registro;
  if not found or r.archived or not app.can(r.area_id, 'read') then return 'no_existe'; end if;
  if not exists (select 1 from collections c where c.id = r.collection_id and ((c.owner_module = 'finanzas' and c.key in ('movimientos', 'grupos')) or (c.owner_module = 'auto' and c.key = 'autos') or (c.owner_module = 'salud' and c.key = 'medicinas') or (c.owner_module = 'casa' and c.key in ('cosas', 'papeles', 'cuidados_plantas', 'plantas')) or (c.owner_module = 'mascotas' and c.key = 'mascotas') or (c.owner_module = 'deseados' and c.key = 'deseados'))) then return 'no_existe'; end if;
  if not app.can(r.area_id, 'write') then return 'sin_permiso'; end if;
  select h in (select app.fotos_de_persona(p_registro)) into ya;
  if not ya then
    select coalesce(sum(i.tamano), 0) into usado from imagenes i where i.huella in (select app.fotos_de_persona(p_registro));
    if usado + octet_length(p_datos) > p_tope then return 'cuota'; end if;
  end if;
  insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values (h, p_tipo, p_ancho, p_alto, octet_length(p_datos), p_datos) on conflict (huella) do nothing;
  insert into tickets (registro_id, user_id, huella) values (p_registro, me, h)
  on conflict (registro_id) do update set user_id = excluded.user_id, huella = excluded.huella, creada_en = now();
  return 'ok';
end $$;
