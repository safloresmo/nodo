-- Vista previa de los enlaces (campo de tipo «enlace», docs/adr/0014-imagenes.md): título, sitio y miniatura de la página a la que
-- apunta el valor. Un trabajo en segundo plano la lee (con las defensas de red de las fotos), baja la miniatura a `imagenes`
-- (una vez por contenido) y la API la sirve desde el propio servidor. Ninguna tabla tiene permisos ni políticas para `nodo_app`.
--   vistas_de_enlace  la vista de cada campo de cada registro y su estado
--   vistas_pedidas    cada lectura pedida, para los topes por hora (se barre sola)

create table vistas_de_enlace (
  registro_id    uuid not null references records (id) on delete cascade,
  campo          text not null,
  user_id        uuid not null references profiles (user_id) on delete cascade,
  url            text not null check (length(url) <= 2000),
  estado         text not null check (estado in ('pendiente', 'lista', 'fallo')),
  titulo         text check (length(titulo) <= 200),
  sitio          text check (length(sitio) <= 80),
  imagen_huella  text references imagenes (huella),
  motivo         text check (length(motivo) <= 200),
  pedida_en      timestamptz not null default now(),
  actualizada_en timestamptz not null default now(),
  primary key (registro_id, campo)
);
create index vistas_de_enlace_huella on vistas_de_enlace (imagen_huella) where imagen_huella is not null;
create index vistas_de_enlace_persona on vistas_de_enlace (user_id);

create table vistas_pedidas (
  user_id  uuid not null references profiles (user_id) on delete cascade,
  llave_id uuid,
  en       timestamptz not null default now()
);
create index vistas_pedidas_persona on vistas_pedidas (user_id, en);

do $$
declare t text;
begin
  foreach t in array array['vistas_de_enlace', 'vistas_pedidas'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
  end loop;
end $$;

-- Mapas y rutas no se piden: son páginas que se arman con JavaScript y no dicen nada.
create function app.enlace_sin_vista(p_url text) returns boolean
language sql immutable
as $$
  select p_url ~* '^https://([a-z0-9-]+\.)*(maps\.app\.goo\.gl|goo\.gl/maps|waze\.com)(/|\?|$)'
      or p_url ~* '^https://([a-z0-9-]+\.)*google\.[a-z.]+/maps'
$$;

-- Anota que este campo tiene esta dirección y pide la lectura. Topes: 120 por hora por persona y 60 por llave; pasado uno, el campo
-- queda con su motivo. Nunca lanza por un tope: guardar un registro no depende de esto.
create function app.vista_solicitar(p_registro uuid, p_campo text, p_url text) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  me uuid := app.user_id(); llave uuid := app.key_id();
  por_que text; nuevo text := 'pendiente';
begin
  if me is null then return null; end if;
  -- solo quien puede escribir el registro pide su vista (hoy solo la pide el disparador, que ya cumple esto)
  if not exists (select 1 from records r where r.id = p_registro and app.can(r.area_id, 'write')) then return null; end if;
  if (select count(*) from vistas_pedidas where user_id = me and en > now() - interval '1 hour') >= 120 then
    por_que := 'Se pidieron demasiadas vistas de enlaces en esta hora (el máximo es 120). Prueba de nuevo más tarde.';
  elsif llave is not null and (select count(*) from vistas_pedidas where llave_id = llave and en > now() - interval '1 hour') >= 60 then
    por_que := 'Esta llave de agente ya pidió 60 vistas de enlaces en esta hora, el máximo. Prueba de nuevo más tarde.';
  elsif (select count(*) from jobs where kind = 'vista' and state in ('pending', 'running')) >= 500 then
    por_que := 'Hay muchas vistas de enlaces en espera. Prueba de nuevo en un rato.';
  end if;
  if por_que is not null then nuevo := 'fallo'; end if;
  insert into vistas_de_enlace (registro_id, campo, user_id, url, estado, motivo)
  values (p_registro, p_campo, me, p_url, nuevo, por_que)
  on conflict (registro_id, campo) do update
    set user_id = excluded.user_id, url = excluded.url, estado = excluded.estado, titulo = null, sitio = null, imagen_huella = null,
        motivo = excluded.motivo, pedida_en = now(), actualizada_en = now();
  if nuevo = 'pendiente' then
    insert into vistas_pedidas (user_id, llave_id) values (me, llave);
    insert into jobs (kind, user_id, key, run_at) values ('vista', me, 'vista:' || p_registro, now())
    on conflict (kind, user_id, key) do update
      set state = 'pending', run_at = excluded.run_at, attempts = 0, locked_until = null, last_error = null, finished_at = null
      where jobs.state in ('done', 'failed');
  end if;
  return nuevo;
end $$;

-- Al guardar un registro: cada campo de enlace cuyo valor cambió se encarga; uno que se vació (o que es de mapas) se suelta. Un
-- fallo aquí se traga: la vista es un adorno del registro y nunca debe impedir guardarlo.
create function app.vistas_del_registro() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare k text; v text; actual text; campos text[];
begin
  if app.user_id() is null then return new; end if;
  select array_agg(e.key) into campos from collections c, jsonb_each(c.schema -> 'campos') e where c.id = new.collection_id and e.value ->> 'tipo' = 'enlace';
  if campos is null then return new; end if;
  begin
    foreach k in array campos loop
      v := nullif(new.data ->> k, '');
      if v is not null and app.enlace_sin_vista(v) then v := null; end if;
      select url into actual from vistas_de_enlace where registro_id = new.id and campo = k;
      if v is null then
        delete from vistas_de_enlace where registro_id = new.id and campo = k;
      elsif actual is distinct from v then
        perform app.vista_solicitar(new.id, k, v);
      end if;
    end loop;
  exception when others then
    raise warning 'vistas: no se pudo anotar una vista (%)', sqlstate;
  end;
  return new;
end $$;

create trigger records_vistas after insert or update of data on records
  for each row execute function app.vistas_del_registro();

-- ---------------------------------------------------------------- lo que hace el trabajo (corre como la persona que pidió)

create function app.vistas_pendientes(p_registro uuid) returns table (campo text, url text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select v.campo, v.url from vistas_de_enlace v
  where v.registro_id = p_registro and v.user_id = app.user_id() and app.key_id() is null and v.estado = 'pendiente'
  order by v.campo
$$;

-- Deja la vista lista. Con bytes, los guarda una vez por huella y respeta el tope de espacio por persona (si no cabe, la vista
-- queda lista sin miniatura). Responde 'ok' u 'obsoleta' (el valor cambió mientras se leía).
create function app.vista_guardar(p_registro uuid, p_campo text, p_url text, p_titulo text, p_sitio text, p_tipo text, p_ancho integer, p_alto integer, p_datos bytea, p_tope bigint) returns text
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
    select exists (select 1 from imagenes_de_registro where user_id = me and huella = h union all select 1 from vistas_de_enlace where user_id = me and imagen_huella = h) into ya;
    if not ya then
      select coalesce(sum(i.tamano), 0) into usado from imagenes i where i.huella in
        (select huella from imagenes_de_registro where user_id = me and huella is not null union select imagen_huella from vistas_de_enlace where user_id = me and imagen_huella is not null);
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

create function app.vista_fallar(p_registro uuid, p_campo text, p_url text, p_motivo text) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  update vistas_de_enlace set estado = 'fallo', motivo = left(regexp_replace(p_motivo, '[[:cntrl:]]+', ' ', 'g'), 200), actualizada_en = now()
  where registro_id = p_registro and campo = p_campo and url = p_url and user_id = app.user_id() and estado = 'pendiente';
  return found;
end $$;

-- ---------------------------------------------------------------- lo que ve quien mira el registro (lo decide app.can)

create function app.vista_estado(p_registro uuid, p_campo text)
returns table (estado text, titulo text, sitio text, huella text, tipo text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select v.estado, v.titulo, v.sitio, v.imagen_huella, i.tipo
  from vistas_de_enlace v join records r on r.id = v.registro_id left join imagenes i on i.huella = v.imagen_huella
  where v.registro_id = p_registro and v.campo = p_campo and app.user_id() is not null and app.can(r.area_id, 'read')
$$;

create function app.vista_imagen(p_registro uuid, p_campo text) returns table (huella text, tipo text, datos bytea)
language sql stable security definer set search_path = public, pg_temp
as $$
  select i.huella, i.tipo, i.datos
  from vistas_de_enlace v join records r on r.id = v.registro_id join imagenes i on i.huella = v.imagen_huella
  where v.registro_id = p_registro and v.campo = p_campo and v.estado = 'lista' and app.user_id() is not null and app.can(r.area_id, 'read')
$$;

-- ---------------------------------------------------------------- limpieza: la huella se queda mientras una foto o una vista la nombre

create or replace function app.imagenes_limpiar(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a integer; b integer; c integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  delete from imagenes i where i.creada_en < p_now - interval '1 day'
    and not exists (select 1 from imagenes_de_registro g where g.huella = i.huella)
    and not exists (select 1 from vistas_de_enlace v where v.imagen_huella = i.huella);
  get diagnostics a = row_count;
  delete from imagenes_pedidas where en < p_now - interval '2 hours';
  get diagnostics b = row_count;
  delete from vistas_pedidas where en < p_now - interval '2 hours';
  get diagnostics c = row_count;
  return a + b + c;
end $$;
