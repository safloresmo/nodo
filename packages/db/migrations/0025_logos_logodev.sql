-- Logotipos con logo.dev (conector de la librería de APIs). Cada logotipo se pide una sola vez y se guarda aquí; lo
-- que cambia: se sabe de qué fuente salió (para no bajarlo de calidad), el trabajo puede abrir la conexión de logo.dev
-- (la de la persona o, si no tiene, la del operador) y hay un modo de volver a buscar una marca.

-- Lo guardado de una clave, con la fuente: «servicio» es logo.dev (o la clave pública de entorno), «sitio» el icono del sitio.
drop function app.logo_get(text, timestamptz);
create function app.logo_get(p_clave text, p_now timestamptz)
returns table (tipo text, imagen bytea, hallado boolean, vencido boolean, fuente text)
language sql stable security definer set search_path = public, pg_temp
as $$ select l.tipo, l.imagen, l.hallado, l.vence_en <= p_now, l.fuente from logos l where l.clave = p_clave $$;

drop function app.logo_mine(text, timestamptz);
create function app.logo_mine(p_clave text, p_now timestamptz)
returns table (tipo text, imagen bytea, hallado boolean, vencido boolean, fuente text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select l.tipo, l.imagen, l.hallado, l.vence_en <= p_now, l.fuente from logos l
  where l.clave = p_clave and app.user_id() is not null and app.key_id() is null
    and exists (select 1 from jobs j where j.kind = 'logo' and j.user_id = app.user_id() and j.key = 'logo:' || p_clave and j.state in ('done', 'failed'))
$$;

-- La renovación que falló, o que halló algo peor que lo guardado, conserva la imagen y solo mueve el vencimiento.
create function app.logo_keep(p_clave text, p_now timestamptz, p_vigencia interval) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  update logos set vence_en = p_now + p_vigencia where clave = p_clave and hallado;
end $$;

-- «Volver a buscar»: marca como vencido lo guardado de esa clave (se sigue sirviendo mientras se renueva). No más de una
-- vez por hora por clave, para que nadie gaste la cuota del servicio a golpes de botón.
create function app.logo_recheck(p_clave text, p_now timestamptz) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  update logos set vence_en = least(vence_en, p_now) where clave = p_clave and guardado_en <= p_now - interval '1 hour';
  return app.request_logo(p_clave, p_now);
end $$;

-- Al conectar logo.dev el operador: lo que hoy viene de una fuente peor (el icono del sitio) o se buscó y no había se
-- marca vencido repartido en unos días; se renueva al pedirlo, respetando los topes de la cola, sin dejar sin imagen a nadie.
create function app.logo_refresh(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if not app.is_operator() or app.key_id() is not null then return 0; end if;
  update logos set vence_en = p_now + random() * interval '3 days'
  where (not hallado or fuente = 'sitio') and vence_en > p_now + interval '3 days';
  get diagnostics n = row_count;
  return n;
end $$;

-- La conexión de logo.dev que usa el trabajo de logotipos: la de la persona que pidió y, si no tiene, la del operador.
-- Devuelve el cifrado, no la llave (la abre el servidor). Solo mientras la persona tiene un trabajo de logotipo en curso.
create function app.logo_connection()
returns table (out_id uuid, out_user uuid, out_connector text, out_settings jsonb, out_secret bytea, out_version text)
language sql stable security definer set search_path = public, pg_temp
as $$
  select c.id, c.user_id, c.connector_id, c.settings, c.secret_enc, c.secret_version
  from connections c join profiles p on p.user_id = c.user_id
  where app.user_id() is not null and app.key_id() is null
    and exists (select 1 from jobs j where j.kind = 'logo' and j.user_id = app.user_id() and j.state = 'running')
    and c.connector_id = 'logo_dev' and c.status = 'activa' and c.secret_enc is not null
    and (c.user_id = app.user_id() or p.is_operator)
  order by (c.user_id = app.user_id()) desc, c.created_at desc
  limit 1
$$;

-- Para la pantalla de la librería: si esta instancia tiene logo.dev (de su operador) y si la persona tiene el suyo.
create function app.logo_dev_state() returns table (instancia boolean, propia boolean)
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from connections c join profiles p on p.user_id = c.user_id where c.connector_id = 'logo_dev' and c.status = 'activa' and c.secret_enc is not null and p.is_operator),
         exists (select 1 from connections c where c.user_id = app.user_id() and c.connector_id = 'logo_dev' and c.status = 'activa' and c.secret_enc is not null)
  where app.user_id() is not null
$$;
