-- Logotipos de marcas (bancos, suscripciones, comercios): una sola copia por clave, compartida por todas las
-- cuentas y guardada ya saneada. Ningún dato de una persona vive aquí: la clave es la de una marca del catálogo
-- o un dominio público. La tabla no tiene permisos ni políticas para `nodo_app`: solo se toca por las funciones de abajo.

create table logos (
  clave       text primary key check (clave ~ '^[a-z0-9][a-z0-9.-]{1,80}$'),
  tipo        text check (tipo in ('image/png', 'image/jpeg', 'image/webp', 'image/svg+xml')),
  imagen      bytea check (octet_length(imagen) <= 200000),
  fuente      text check (fuente in ('sitio', 'servicio')),
  -- false: se buscó y no hay; se recuerda un tiempo para no volver a buscarlo en cada petición
  hallado     boolean not null,
  guardado_en timestamptz not null default now(),
  vence_en    timestamptz not null,
  check (hallado = (imagen is not null and tipo is not null))
);

alter table logos enable row level security;
alter table logos force row level security;

-- Lo guardado de una clave, con o sin sesión: nada de lo que hay aquí identifica a nadie.
create function app.logo_get(p_clave text, p_now timestamptz)
returns table (tipo text, imagen bytea, hallado boolean, vencido boolean)
language sql stable security definer set search_path = public, pg_temp
as $$ select l.tipo, l.imagen, l.hallado, l.vence_en <= p_now from logos l where l.clave = p_clave $$;

-- Lo guardado de una clave que esta persona ya pidió: lo que otras cuentas hayan pedido no se ve desde aquí, ni
-- siquiera como diferencia de respuesta (la copia compartida solo ahorra la descarga, no se sirve a quien no la pidió).
-- Un renglón de `jobs` terminado es la prueba de que la pidió: es suyo por la seguridad por filas.
create function app.logo_mine(p_clave text, p_now timestamptz)
returns table (tipo text, imagen bytea, hallado boolean, vencido boolean)
language sql stable security definer set search_path = public, pg_temp
as $$
  select l.tipo, l.imagen, l.hallado, l.vence_en <= p_now from logos l
  where l.clave = p_clave and app.user_id() is not null and app.key_id() is null
    and exists (select 1 from jobs j where j.kind = 'logo' and j.user_id = app.user_id() and j.key = 'logo:' || p_clave and j.state in ('done', 'failed'))
$$;

-- Pide que el proceso de trabajos busque un logotipo. Solo una persona con sesión (una llave de agente no): un
-- trabajo es de una persona. Si ya hay un trabajo de esa clave que terminó, vuelve a ponerse en cola. Cada persona
-- tiene a lo más 10 búsquedas en cola o en curso, y entre todas hay un tope: más allá no se encola y devuelve false.
create function app.request_logo(p_clave text, p_now timestamptz) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id();
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  if p_clave !~ '^[a-z0-9][a-z0-9.-]{1,80}$' then raise exception 'clave no válida' using errcode = '22023'; end if;
  if not exists (select 1 from jobs where kind = 'logo' and user_id = me and key = 'logo:' || p_clave and state in ('pending', 'running')) then
    if (select count(*) from jobs where kind = 'logo' and user_id = me and state in ('pending', 'running')) >= 10
       or (select count(*) from jobs where kind = 'logo' and state in ('pending', 'running')) >= 300 then
      return false;
    end if;
  end if;
  insert into jobs (kind, user_id, key, run_at) values ('logo', me, 'logo:' || p_clave, p_now)
  on conflict (kind, user_id, key) do update
    set state = 'pending', run_at = excluded.run_at, attempts = 0, locked_until = null, last_error = null, finished_at = null
    where jobs.state in ('done', 'failed');
  return true;
end $$;

-- Lo guarda el trabajo (que actúa como la persona que lo pidió). Las cotas son las de la tabla; aquí solo se
-- limpia lo que venció hace mucho.
create function app.logo_put(p_clave text, p_tipo text, p_imagen bytea, p_fuente text, p_now timestamptz, p_vigencia interval)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  delete from logos where vence_en < p_now - interval '60 days';
  insert into logos (clave, tipo, imagen, fuente, hallado, guardado_en, vence_en)
  values (p_clave, p_tipo, p_imagen, p_fuente, p_imagen is not null, p_now, p_now + p_vigencia)
  on conflict (clave) do update
    set tipo = excluded.tipo, imagen = excluded.imagen, fuente = excluded.fuente, hallado = excluded.hallado,
        guardado_en = excluded.guardado_en, vence_en = excluded.vence_en;
end $$;
