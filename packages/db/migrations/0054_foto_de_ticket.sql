-- La foto del ticket de un movimiento de Finanzas (docs/adr/0014-imagenes.md, «Foto del ticket»). Una foto por movimiento, en
-- `imagenes` (una vez por huella). La tabla no da permisos ni políticas a `nodo_app`: solo se toca por las funciones de abajo.
-- `user_id` es quien la subió y a quien se le cuenta el espacio.

create table tickets (
  registro_id uuid primary key references records (id) on delete cascade,
  user_id     uuid not null references profiles (user_id) on delete cascade,
  huella      text not null references imagenes (huella),
  creada_en   timestamptz not null default now()
);
create index tickets_huella on tickets (huella);
create index tickets_persona on tickets (user_id);
alter table tickets enable row level security;
alter table tickets force row level security;

-- ---------------------------------------------------------------- el espacio que ocupa una persona

-- Las huellas que cuentan para el tope de espacio de la persona con sesión: fotos de sus registros, miniaturas de sus enlaces,
-- fotos de sus recetas y fotos de ticket. `p_sin_ticket` deja fuera el ticket de ese movimiento (el que se va a cambiar).
create function app.fotos_de_persona(p_sin_ticket uuid default null) returns setof text
language sql stable security definer set search_path = public, pg_temp
as $$
  select huella from imagenes_de_registro where user_id = app.user_id() and huella is not null
  union select imagen_huella from vistas_de_enlace where user_id = app.user_id() and imagen_huella is not null
  union select foto_huella from recetas where autor_id = app.user_id() and foto_huella is not null
  union select huella from tickets where user_id = app.user_id() and registro_id is distinct from p_sin_ticket
$$;

-- Foto de un campo de imagen (0035), ahora con el espacio de las demás fotos de la persona.
create or replace function app.imagen_guardar(p_registro uuid, p_campo text, p_url text, p_tipo text, p_ancho integer, p_alto integer, p_datos bytea, p_tope bigint) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  me uuid := app.user_id(); h text := encode(sha256(p_datos), 'hex'); fila imagenes_de_registro; usado bigint; ya boolean;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('imagenes:' || me::text, 35));
  select * into fila from imagenes_de_registro where registro_id = p_registro and campo = p_campo for update;
  if not found or fila.user_id <> me or fila.url <> p_url or fila.estado <> 'pendiente' then return 'obsoleta'; end if;
  select h in (select app.fotos_de_persona()) into ya;
  if not ya then
    select coalesce(sum(i.tamano), 0) into usado from imagenes i where i.huella in (select app.fotos_de_persona());
    if usado + octet_length(p_datos) > p_tope then
      update imagenes_de_registro set estado = 'fallo', actualizada_en = now(),
        motivo = format('Ya usas %s MB de fotos y el tope por persona es %s MB. Quita fotos que no necesites y reintenta.', round(usado / 1048576.0), round(p_tope / 1048576.0))
      where registro_id = p_registro and campo = p_campo;
      return 'cuota';
    end if;
  end if;
  insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values (h, p_tipo, p_ancho, p_alto, octet_length(p_datos), p_datos) on conflict (huella) do nothing;
  update imagenes_de_registro set estado = 'lista', huella = h, motivo = null, actualizada_en = now() where registro_id = p_registro and campo = p_campo;
  return 'ok';
end $$;

-- Miniatura de un enlace (0044), con el mismo conteo.
create or replace function app.vista_guardar(p_registro uuid, p_campo text, p_url text, p_titulo text, p_sitio text, p_tipo text, p_ancho integer, p_alto integer, p_datos bytea, p_tope bigint) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  me uuid := app.user_id(); fila vistas_de_enlace; h text; usado bigint; ya boolean;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('imagenes:' || me::text, 35));
  select * into fila from vistas_de_enlace where registro_id = p_registro and campo = p_campo for update;
  if not found or fila.user_id <> me or fila.url <> p_url or fila.estado <> 'pendiente' then return 'obsoleta'; end if;
  if p_datos is not null then
    h := encode(sha256(p_datos), 'hex');
    select h in (select app.fotos_de_persona()) into ya;
    if not ya then
      select coalesce(sum(i.tamano), 0) into usado from imagenes i where i.huella in (select app.fotos_de_persona());
      if usado + octet_length(p_datos) > p_tope then h := null; end if;
    end if;
    if h is not null then
      insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values (h, p_tipo, p_ancho, p_alto, octet_length(p_datos), p_datos) on conflict (huella) do nothing;
    end if;
  end if;
  update vistas_de_enlace set estado = 'lista', titulo = p_titulo, sitio = p_sitio, imagen_huella = h, motivo = null, actualizada_en = now()
  where registro_id = p_registro and campo = p_campo;
  return 'ok';
end $$;

-- Foto de una receta (0045), con el mismo conteo.
create or replace function app.receta_foto_poner(p_receta uuid, p_tipo text, p_ancho integer, p_alto integer, p_datos bytea, p_tope bigint) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); h text := encode(sha256(p_datos), 'hex'); usado bigint; ya boolean;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  if not app.recetario_puede('write') then return 'sin_permiso'; end if;
  perform pg_advisory_xact_lock(hashtextextended('imagenes:' || me::text, 35));
  if not exists (select 1 from recetas where id = p_receta and autor_id = me) then return 'no_existe'; end if;
  select h in (select app.fotos_de_persona()) into ya;
  if not ya then
    select coalesce(sum(i.tamano), 0) into usado from imagenes i where i.huella in (select app.fotos_de_persona());
    if usado + octet_length(p_datos) > p_tope then return 'cuota'; end if;
  end if;
  insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values (h, p_tipo, p_ancho, p_alto, octet_length(p_datos), p_datos) on conflict (huella) do nothing;
  update recetas set foto_huella = h where id = p_receta;
  return 'ok';
end $$;

-- ---------------------------------------------------------------- el ticket

-- Pone o cambia la foto del ticket de un movimiento. Responde 'ok', 'no_existe' (no es un movimiento de Finanzas, está archivado o
-- no se puede ver), 'sin_permiso' (se ve, pero no se puede escribir) o 'cuota'. Solo una persona con sesión, nunca una llave.
create function app.ticket_poner(p_registro uuid, p_tipo text, p_ancho integer, p_alto integer, p_datos bytea, p_tope bigint) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); h text := encode(sha256(p_datos), 'hex'); r records; usado bigint; ya boolean;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('imagenes:' || me::text, 35));
  select * into r from records where id = p_registro;
  if not found or r.archived or not app.can(r.area_id, 'read') then return 'no_existe'; end if;
  if not exists (select 1 from collections c where c.id = r.collection_id and c.owner_module = 'finanzas' and c.key = 'movimientos') then return 'no_existe'; end if;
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

create function app.ticket_de(p_registro uuid) returns table (huella text, tipo text, datos bytea)
language sql stable security definer set search_path = public, pg_temp
as $$
  select i.huella, i.tipo, i.datos
  from tickets t join records r on r.id = t.registro_id join imagenes i on i.huella = t.huella
  where t.registro_id = p_registro and app.user_id() is not null and app.can(r.area_id, 'read')
$$;

create function app.ticket_estado(p_registro uuid) returns table (huella text, tipo text, ancho integer, alto integer)
language sql stable security definer set search_path = public, pg_temp
as $$
  select i.huella, i.tipo, i.ancho, i.alto
  from tickets t join records r on r.id = t.registro_id join imagenes i on i.huella = t.huella
  where t.registro_id = p_registro and app.user_id() is not null and app.can(r.area_id, 'read')
$$;

-- Los tickets de un área que la persona puede leer, para la exportación de datos.
create function app.tickets_del_area(p_area uuid) returns table (registro_id uuid, tipo text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select t.registro_id, i.tipo
  from tickets t join records r on r.id = t.registro_id join imagenes i on i.huella = t.huella
  where r.area_id = p_area and app.user_id() is not null and app.can(r.area_id, 'read')
  order by t.registro_id
$$;

-- Quita el ticket. Responde true si había uno y quien llama puede escribir en el movimiento.
create function app.ticket_quitar(p_registro uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare r records;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into r from records where id = p_registro;
  if not found or not app.can(r.area_id, 'write') then return false; end if;
  delete from tickets where registro_id = p_registro;
  return found;
end $$;

-- ---------------------------------------------------------------- limpieza

-- Parte de la versión de 0048 (que ya no miraba la foto de las recetas) y añade los tickets: no se borra una huella que un campo,
-- una vista, una receta o un ticket usan.
create or replace function app.imagenes_limpiar(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a integer; b integer; c integer; d integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  delete from imagenes i where i.creada_en < p_now - interval '1 day'
    and not exists (select 1 from imagenes_de_registro g where g.huella = i.huella)
    and not exists (select 1 from vistas_de_enlace v where v.imagen_huella = i.huella)
    and not exists (select 1 from recetas r where r.foto_huella = i.huella)
    and not exists (select 1 from tickets t where t.huella = i.huella);
  get diagnostics a = row_count;
  delete from imagenes_pedidas where en < p_now - interval '2 hours';
  get diagnostics b = row_count;
  delete from vistas_pedidas where en < p_now - interval '2 hours';
  get diagnostics c = row_count;
  delete from ubicar_pedidas where en < p_now - interval '2 hours';
  get diagnostics d = row_count;
  return a + b + c + d;
end $$;
