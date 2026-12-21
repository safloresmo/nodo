-- Imágenes de los registros (campo de tipo «imagen», docs/adr/0014-imagenes.md). El valor del campo es la dirección https de
-- origen; un trabajo en segundo plano la baja una vez, comprueba que es una imagen y la guarda aquí, y la API la sirve desde el
-- propio servidor. Tres tablas, ninguna con permisos ni políticas para `nodo_app`: solo se tocan por las funciones de abajo.
--   imagenes              los bytes, una sola vez por contenido (huella sha-256) para toda la instalación
--   imagenes_de_registro  qué imagen tiene cada campo de cada registro, en qué estado y de quién es el espacio que ocupa
--   imagenes_pedidas      cada descarga pedida, para los topes por hora (se barre sola)

create table imagenes (
  huella      text primary key check (huella ~ '^[0-9a-f]{64}$'),
  tipo        text not null check (tipo in ('image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif')),
  ancho       integer not null check (ancho between 1 and 8192),
  alto        integer not null check (alto between 1 and 8192),
  tamano      integer not null check (tamano between 1 and 5242880),
  datos       bytea not null check (octet_length(datos) = tamano),
  creada_en   timestamptz not null default now()
);

create table imagenes_de_registro (
  registro_id    uuid not null references records (id) on delete cascade,
  campo          text not null,
  -- quien pidió la descarga: a quien se le cuenta el espacio y de quien es el trabajo
  user_id        uuid not null references profiles (user_id) on delete cascade,
  llave_id       uuid,
  url            text not null check (length(url) <= 2000),
  huella         text references imagenes (huella),
  estado         text not null check (estado in ('pendiente', 'lista', 'fallo')),
  motivo         text check (length(motivo) <= 200),
  pedida_en      timestamptz not null default now(),
  actualizada_en timestamptz not null default now(),
  primary key (registro_id, campo),
  check ((estado = 'lista') = (huella is not null))
);
create index imagenes_de_registro_huella on imagenes_de_registro (huella) where huella is not null;
create index imagenes_de_registro_persona on imagenes_de_registro (user_id);

create table imagenes_pedidas (
  user_id  uuid not null references profiles (user_id) on delete cascade,
  llave_id uuid,
  en       timestamptz not null default now()
);
create index imagenes_pedidas_persona on imagenes_pedidas (user_id, en);

do $$
declare t text;
begin
  foreach t in array array['imagenes', 'imagenes_de_registro', 'imagenes_pedidas'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- pedir una descarga

-- Anota que este campo de este registro tiene esta dirección y pide al proceso de trabajos que la baje. Respeta los topes
-- (60 por hora por persona, 30 por hora por llave de agente y 500 trabajos en espera en toda la instalación); pasado uno, el
-- campo queda con su motivo y quien lo ve puede reintentar más tarde. Nunca lanza por un tope: guardar un registro no depende de esto.
create function app.imagen_solicitar(p_registro uuid, p_campo text, p_url text) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  me uuid := app.user_id(); llave uuid := app.key_id();
  por_que text; nuevo text := 'pendiente';
begin
  if me is null then return null; end if;
  if (select count(*) from imagenes_pedidas where user_id = me and en > now() - interval '1 hour') >= 60 then
    por_que := 'Se pidieron demasiadas fotos en esta hora (el máximo es 60). Prueba de nuevo más tarde.';
  elsif llave is not null and (select count(*) from imagenes_pedidas where llave_id = llave and en > now() - interval '1 hour') >= 30 then
    por_que := 'Esta llave de agente ya pidió 30 fotos en esta hora, el máximo. Prueba de nuevo más tarde.';
  elsif (select count(*) from jobs where kind = 'imagen' and state in ('pending', 'running')) >= 500 then
    por_que := 'Hay muchas fotos en espera. Prueba de nuevo en un rato.';
  end if;
  if por_que is not null then nuevo := 'fallo'; end if;
  insert into imagenes_de_registro (registro_id, campo, user_id, llave_id, url, huella, estado, motivo)
  values (p_registro, p_campo, me, llave, p_url, null, nuevo, por_que)
  on conflict (registro_id, campo) do update
    set user_id = excluded.user_id, llave_id = excluded.llave_id, url = excluded.url, huella = null, estado = excluded.estado,
        motivo = excluded.motivo, pedida_en = now(), actualizada_en = now();
  if nuevo = 'pendiente' then
    insert into imagenes_pedidas (user_id, llave_id) values (me, llave);
    insert into jobs (kind, user_id, key, run_at) values ('imagen', me, 'imagen:' || p_registro, now())
    on conflict (kind, user_id, key) do update
      set state = 'pending', run_at = excluded.run_at, attempts = 0, locked_until = null, last_error = null, finished_at = null
      where jobs.state in ('done', 'failed');
  end if;
  return nuevo;
end $$;

-- Al guardar un registro: cada campo de imagen cuya dirección cambió se encarga; uno que se vació se suelta. Un fallo aquí se
-- traga: la imagen es un adorno del registro y nunca debe impedir guardarlo.
create function app.imagenes_del_registro() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare k text; v text; actual text; campos text[];
begin
  if app.user_id() is null then return new; end if;
  select array_agg(e.key) into campos from collections c, jsonb_each(c.schema -> 'campos') e where c.id = new.collection_id and e.value ->> 'tipo' = 'imagen';
  if campos is null then return new; end if;
  begin
    foreach k in array campos loop
      v := nullif(new.data ->> k, '');
      select url into actual from imagenes_de_registro where registro_id = new.id and campo = k;
      if v is null then
        delete from imagenes_de_registro where registro_id = new.id and campo = k;
      elsif actual is distinct from v then
        perform app.imagen_solicitar(new.id, k, v);
      end if;
    end loop;
  exception when others then
    raise warning 'imagenes: no se pudo anotar una imagen (%)', sqlstate;
  end;
  return new;
end $$;

create trigger records_imagenes after insert or update of data on records
  for each row execute function app.imagenes_del_registro();

-- ---------------------------------------------------------------- lo que hace el trabajo (corre como la persona que pidió)

create function app.imagenes_pendientes(p_registro uuid) returns table (campo text, url text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select g.campo, g.url from imagenes_de_registro g
  where g.registro_id = p_registro and g.user_id = app.user_id() and app.key_id() is null and g.estado = 'pendiente'
  order by g.campo
$$;

-- Guarda los bytes (una vez por huella) y deja el campo listo. `p_tope` es el espacio que cabe por persona, en bytes: lo que ya
-- ocupa (las imágenes distintas de sus campos) más esta no puede pasarlo. Responde 'ok', 'obsoleta' (la dirección cambió
-- mientras se bajaba) o 'cuota'.
create function app.imagen_guardar(p_registro uuid, p_campo text, p_url text, p_tipo text, p_ancho integer, p_alto integer, p_datos bytea, p_tope bigint) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  me uuid := app.user_id(); h text := encode(sha256(p_datos), 'hex'); fila imagenes_de_registro; usado bigint; ya boolean;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  -- una persona a la vez: dos descargas simultáneas no deben ver el mismo espacio usado y pasar las dos el tope
  perform pg_advisory_xact_lock(hashtextextended('imagenes:' || me::text, 35));
  select * into fila from imagenes_de_registro where registro_id = p_registro and campo = p_campo for update;
  if not found or fila.user_id <> me or fila.url <> p_url or fila.estado <> 'pendiente' then return 'obsoleta'; end if;
  select exists (select 1 from imagenes_de_registro where user_id = me and huella = h) into ya;
  if not ya then
    select coalesce(sum(i.tamano), 0) into usado from imagenes i where i.huella in (select huella from imagenes_de_registro where user_id = me and huella is not null);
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

create function app.imagen_fallar(p_registro uuid, p_campo text, p_url text, p_motivo text) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  update imagenes_de_registro set estado = 'fallo', motivo = left(regexp_replace(p_motivo, '[[:cntrl:]]+', ' ', 'g'), 200), actualizada_en = now()
  where registro_id = p_registro and campo = p_campo and url = p_url and user_id = app.user_id() and estado = 'pendiente';
  return found;
end $$;

-- ---------------------------------------------------------------- lo que ve quien mira el registro

-- Quien puede leer el registro (por sesión o por llave: lo decide app.can) ve el estado de su imagen; nadie más, aunque
-- conozca el id del registro o la huella de lo guardado.
create function app.imagen_estado(p_registro uuid, p_campo text)
returns table (estado text, motivo text, huella text, tipo text, ancho integer, alto integer)
language sql stable security definer set search_path = public, pg_temp
as $$
  select g.estado, g.motivo, g.huella, i.tipo, i.ancho, i.alto
  from imagenes_de_registro g join records r on r.id = g.registro_id left join imagenes i on i.huella = g.huella
  where g.registro_id = p_registro and g.campo = p_campo and app.user_id() is not null and app.can(r.area_id, 'read')
$$;

create function app.imagen_de(p_registro uuid, p_campo text) returns table (huella text, tipo text, datos bytea)
language sql stable security definer set search_path = public, pg_temp
as $$
  select i.huella, i.tipo, i.datos
  from imagenes_de_registro g join records r on r.id = g.registro_id join imagenes i on i.huella = g.huella
  where g.registro_id = p_registro and g.campo = p_campo and g.estado = 'lista' and app.user_id() is not null and app.can(r.area_id, 'read')
$$;

-- «Reintentar»: quien puede escribir en el registro vuelve a pedir la descarga de lo que dice el campo. Sirve con un fallo, con
-- una descarga que lleva demasiado atascada y con un campo que nunca tuvo fila. Responde 'pendiente', 'lista', 'fallo' (un tope)
-- o 'nada'.
create function app.imagen_reintentar(p_registro uuid, p_campo text) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare r records; v text; g imagenes_de_registro;
begin
  if app.user_id() is null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into r from records where id = p_registro;
  if not found or not app.can(r.area_id, 'write') then return 'nada'; end if;
  if not exists (select 1 from collections c, jsonb_each(c.schema -> 'campos') e where c.id = r.collection_id and e.key = p_campo and e.value ->> 'tipo' = 'imagen') then return 'nada'; end if;
  v := nullif(r.data ->> p_campo, '');
  if v is null then return 'nada'; end if;
  select * into g from imagenes_de_registro where registro_id = p_registro and campo = p_campo;
  if found and g.url = v and (g.estado = 'lista' or (g.estado = 'pendiente' and g.actualizada_en > now() - interval '15 minutes')) then return g.estado; end if;
  return app.imagen_solicitar(p_registro, p_campo, v);
end $$;

-- ---------------------------------------------------------------- limpieza (sin actor, la corre el proceso de trabajos)

-- Las imágenes que ningún campo usa ya (se cambió o se quitó la foto, se borró el área o la cuenta) se borran pasado un día, por
-- si un deshacer las vuelve a necesitar; y las anotaciones de los topes, pasadas las dos horas.
create function app.imagenes_limpiar(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a integer; b integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  delete from imagenes i where i.creada_en < p_now - interval '1 day' and not exists (select 1 from imagenes_de_registro g where g.huella = i.huella);
  get diagnostics a = row_count;
  delete from imagenes_pedidas where en < p_now - interval '2 hours';
  get diagnostics b = row_count;
  return a + b;
end $$;

-- ---------------------------------------------------------------- Deseados: la foto de cada deseo y su galería
-- Un área de Deseados que ya es del módulo recibe el campo «foto» (de imagen, opcional) y el tablero «Galería», sin tocar un solo
-- registro ni nada de lo que la persona haya cambiado: el campo solo se añade si falta, al final del orden, y el tablero solo si
-- ningún tablero del área tiene ya un bloque «galeria». Lo mismo (y con el mismo texto) lo hacen `crear_deseados` y
-- `convertir_deseados` en las áreas nuevas (modules/deseados/src/esquema.ts y tableros.ts; una prueba compara los dos).
update collections
set schema = jsonb_set(
      jsonb_set(schema, '{campos,foto}', '{"tipo": "imagen", "etiqueta": "Foto"}'::jsonb),
      '{orden}', coalesce(schema -> 'orden', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(schema -> 'campos') k)) || '"foto"'::jsonb),
    version = version + 1
where owner_module = 'deseados' and key = 'deseados' and not (schema -> 'campos' ? 'foto');

insert into dashboards (workspace_id, area_id, name, definition)
select c.workspace_id, c.area_id, 'Galería',
       jsonb_build_object('bloques', jsonb_build_array(jsonb_build_object(
         'id', 'galeria', 'tipo', 'galeria', 'ancho', 12,
         'opciones', jsonb_build_object(
           'titulo', 'Lo que quiero', 'coleccion', c.id::text, 'campo_imagen', 'foto', 'campo_titulo', 'cosa',
           'campos', jsonb_build_array('precio', 'tienda'), 'campo_enlace', 'enlace',
           'filtro', jsonb_build_array(jsonb_build_object('campo', 'estado', 'op', 'igual', 'valor', 'Deseado')), 'limite', 24))))
from collections c
join areas a on a.id = c.area_id and not a.archived
where c.owner_module = 'deseados' and c.key = 'deseados' and not c.archived
  and not exists (select 1 from dashboards d where d.area_id = c.area_id and exists (select 1 from jsonb_array_elements(d.definition -> 'bloques') b where b ->> 'id' = 'galeria'));
