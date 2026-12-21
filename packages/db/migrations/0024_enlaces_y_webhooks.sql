-- Enlaces públicos de solo lectura a un tablero y webhooks de salida (docs/adr/0013-enlaces-publicos-y-webhooks.md).
-- Los dos usan el mismo mecanismo que los widgets: una fila de agent_keys con tope de lectura en un área, sin que
-- la aplicación o /mcp la acepten, más una fila propia que dice qué sirve. Nada aquí toca app.purge_person_data:
-- todo cae por cascada con la llave, el área o la persona.

-- ---------------------------------------------------------------- enlaces públicos

create table public_links (
  id           uuid primary key default uuidv7(),
  workspace_id uuid not null,
  area_id      uuid not null,
  owner_id     uuid not null references profiles (user_id) on delete cascade,
  dashboard_id uuid not null references dashboards on delete cascade,
  key_id       uuid not null unique references agent_keys on delete cascade,
  titulo       text not null check (length(btrim(titulo)) between 1 and 80),
  -- ids de los bloques del tablero que se ven; nada más sale
  blocks       text[] not null check (cardinality(blocks) between 1 and 40),
  con_montos   boolean not null default false,
  con_autores  boolean not null default false,
  -- scrypt de una contraseña corta, o null si el enlace no la pide
  pass_hash    text,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  opens        integer not null default 0,
  foreign key (area_id, workspace_id) references areas (id, workspace_id) on update cascade on delete cascade
);
create index public_links_owner on public_links (owner_id);

-- Cuántas veces se abrió cada día; nunca una dirección ni nada de quien lo abre.
create table public_link_days (
  link_id uuid not null references public_links on delete cascade,
  day     date not null,
  opens   integer not null default 0,
  primary key (link_id, day)
);

alter table public_links enable row level security;
alter table public_links force row level security;
alter table public_link_days enable row level security;
alter table public_link_days force row level security;

-- Crear pide definir el área; ver y revocar es de quien lo creó, y una llave de agente no ve nada de esto.
grant select, insert, delete on public_links to nodo_app;
create policy public_links_read on public_links for select using (owner_id = app.user_id() and app.key_id() is null);
create policy public_links_add on public_links for insert
  with check (owner_id = app.user_id() and app.key_id() is null and app.can(area_id, 'define'));
create policy public_links_remove on public_links for delete using (owner_id = app.user_id() and app.key_id() is null);

grant select on public_link_days to nodo_app;
create policy public_link_days_read on public_link_days for select
  using (app.key_id() is null and exists (select 1 from public_links l where l.id = link_id));

-- Para /e/<token>, antes de que haya actor: el enlace vigente y nada más. Un token falso, revocado o caducado, y un
-- enlace cuya persona ya no define el área (o borró su cuenta), no devuelven filas: los casos son indistinguibles.
create function app.public_link_for_token(p_hash text)
returns table (out_id uuid, out_key uuid, out_user uuid, out_dashboard uuid, out_titulo text, out_blocks text[], out_montos boolean, out_autores boolean, out_pass text)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare l public_links; k agent_keys;
begin
  select * into k from agent_keys
  where token_hash = p_hash and kind = 'enlace' and revoked_at is null and (expires_at is null or expires_at > now())
    and app.account_active(user_id);
  if not found then return; end if;
  select * into l from public_links where key_id = k.id;
  if not found then return; end if;
  if not exists (
    select 1 from areas a join memberships m on m.workspace_id = a.workspace_id and m.user_id = l.owner_id
    where a.id = l.area_id and not a.archived
      and (m.role in ('owner', 'admin')
           or exists (select 1 from area_grants g where g.area_id = a.id and g.user_id = m.user_id and g.level >= 'define'))
  ) then return; end if;
  out_id := l.id; out_key := k.id; out_user := k.user_id; out_dashboard := l.dashboard_id; out_titulo := l.titulo;
  out_blocks := l.blocks; out_montos := l.con_montos; out_autores := l.con_autores; out_pass := l.pass_hash;
  return next;
end $$;

-- Anota una apertura (la hace la página al cargar, no cada actualización). Guarda 90 días de cuentas por día.
create function app.public_link_open(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update public_links set last_used_at = now(), opens = opens + 1 where id = p_id;
  insert into public_link_days (link_id, day, opens) values (p_id, current_date, 1)
  on conflict (link_id, day) do update set opens = public_link_days.opens + 1;
  delete from public_link_days where link_id = p_id and day < current_date - 90;
end $$;

-- ---------------------------------------------------------------- webhooks de salida

create table webhook_endpoints (
  id            uuid primary key default uuidv7(),
  user_id       uuid not null references profiles (user_id) on delete cascade,
  workspace_id  uuid not null,
  area_id       uuid not null,
  -- la llave de lectura con la que un trabajo lee el libro del área: si la persona deja de leerla, no sale nada
  key_id        uuid not null unique references agent_keys on delete cascade,
  nombre        text not null check (length(btrim(nombre)) between 1 and 60),
  url           text not null check (url like 'https://%' and length(url) <= 500),
  eventos       text[] not null check (cardinality(eventos) between 1 and 4 and eventos <@ array['creado', 'cambiado', 'archivado', 'vence']),
  -- sin esto el cuerpo lleva solo ids; no se puede cambiar después: para otra cosa, otro webhook
  con_contenido boolean not null default false,
  -- el secreto de la firma, cifrado con la clave de las conexiones (ADR 0010); nodo_app no lo lee
  secret_enc    bytea,
  secret_version text,
  secret_hint   text,
  since         timestamptz not null default now(),
  last_ledger   uuid,
  checked_at    timestamptz,
  -- intentos fallidos seguidos, de todas las entregas; con 10 se apaga
  failures      integer not null default 0,
  disabled_at   timestamptz,
  disabled_reason text check (length(disabled_reason) <= 120),
  created_at    timestamptz not null default now(),
  foreign key (area_id, workspace_id) references areas (id, workspace_id) on update cascade on delete cascade
);
create index webhook_endpoints_user on webhook_endpoints (user_id);

-- Al borrar el área, las filas públicas caen por FK; también se quitan sus llaves de servicio.
create function app.drop_area_public_keys() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  delete from agent_keys where id in (
    select key_id from public_links where area_id = old.id
    union
    select key_id from webhook_endpoints where area_id = old.id
  );
  return old;
end $$;
revoke execute on function app.drop_area_public_keys() from public;
create trigger drop_area_public_keys before delete on areas
for each row execute function app.drop_area_public_keys();

create table webhook_deliveries (
  id            uuid primary key default uuidv7(),
  endpoint_id   uuid not null references webhook_endpoints on delete cascade,
  -- qué la origina: «libro:<id>», «vence:<clave>:<fecha>» o «prueba:<id>»; una sola entrega por cada una
  clave         text not null check (length(clave) <= 200),
  evento        text not null,
  estado        text not null default 'pendiente' check (estado in ('pendiente', 'entregada', 'fallida', 'cancelada')),
  intentos      integer not null default 0,
  ultimo_codigo integer,
  ultimo_error  text check (length(ultimo_error) <= 120),
  ultimo_ms     integer,
  -- solo ids y fechas; el contenido de un registro nunca se guarda aquí
  meta          jsonb not null default '{}',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (endpoint_id, clave)
);
create index webhook_deliveries_endpoint on webhook_deliveries (endpoint_id, id desc);

alter table webhook_endpoints enable row level security;
alter table webhook_endpoints force row level security;
alter table webhook_deliveries enable row level security;
alter table webhook_deliveries force row level security;

grant select (id, user_id, workspace_id, area_id, key_id, nombre, url, eventos, con_contenido, secret_version, secret_hint, since, last_ledger, checked_at, failures, disabled_at, disabled_reason, created_at)
  on webhook_endpoints to nodo_app;
grant insert (id, user_id, workspace_id, area_id, key_id, nombre, url, eventos, con_contenido) on webhook_endpoints to nodo_app;
grant delete on webhook_endpoints to nodo_app;
create policy webhook_endpoints_read on webhook_endpoints for select using (user_id = app.user_id() and app.key_id() is null);
create policy webhook_endpoints_add on webhook_endpoints for insert
  with check (user_id = app.user_id() and app.key_id() is null and app.can(area_id, 'read'));
create policy webhook_endpoints_remove on webhook_endpoints for delete using (user_id = app.user_id() and app.key_id() is null);

grant select on webhook_deliveries to nodo_app;
create policy webhook_deliveries_read on webhook_deliveries for select
  using (app.key_id() is null and exists (select 1 from webhook_endpoints e where e.id = endpoint_id));

create function app.webhook_set_secret(p_id uuid, p_enc bytea, p_version text, p_hint text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  update webhook_endpoints set secret_enc = p_enc, secret_version = p_version, secret_hint = p_hint where id = p_id and user_id = app.user_id();
  if not found then raise exception 'webhook no encontrado' using errcode = 'P0002'; end if;
end $$;

-- Lo que hace falta para decidir qué mirar: sin el secreto. Lo pide la persona o la llave propia del webhook.
create function app.webhook_cursor(p_id uuid)
returns table (out_area uuid, out_eventos text[], out_contenido boolean, out_since timestamptz, out_ledger uuid, out_checked timestamptz)
language sql stable security definer set search_path = public, pg_temp
as $$
  select e.area_id, e.eventos, e.con_contenido, e.since, e.last_ledger, e.checked_at
  from webhook_endpoints e
  where e.id = p_id and e.user_id = app.user_id() and (app.key_id() is null or e.key_id = app.key_id())
    and e.disabled_at is null and app.account_active(e.user_id)
$$;

-- La única lectura del secreto cifrado para firmar: la persona o la llave propia del webhook. El apagado no la impide,
-- para que el botón de prueba siga sirviendo; quien manda decide.
create function app.webhook_use(p_id uuid)
returns table (out_area uuid, out_url text, out_contenido boolean, out_secret bytea, out_version text, out_disabled boolean)
language sql stable security definer set search_path = public, pg_temp
as $$
  select e.area_id, e.url, e.con_contenido, e.secret_enc, e.secret_version, e.disabled_at is not null
  from webhook_endpoints e
  where e.id = p_id and e.user_id = app.user_id() and (app.key_id() is null or e.key_id = app.key_id())
    and e.secret_enc is not null and app.account_active(e.user_id)
$$;

-- Registra una entrega (una por cada origen) y su trabajo. Cinco intentos en total: ahora y a 1, 5, 25 y 125 minutos
-- (el retroceso es el de la cola, ADR 0009). Devuelve null si ya existía.
create function app.webhook_enqueue(p_endpoint uuid, p_clave text, p_evento text, p_meta jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare e webhook_endpoints; d uuid;
begin
  select * into e from webhook_endpoints
  where id = p_endpoint and user_id = app.user_id() and (app.key_id() is null or key_id = app.key_id()) and app.account_active(user_id);
  if not found then raise exception 'webhook no encontrado' using errcode = 'P0002'; end if;
  insert into webhook_deliveries (endpoint_id, clave, evento, meta) values (e.id, p_clave, p_evento, coalesce(p_meta, '{}'))
  on conflict (endpoint_id, clave) do nothing returning id into d;
  if d is null then return null; end if;
  insert into jobs (kind, user_id, key, run_at, max_attempts) values ('webhook', e.user_id, 'entrega:' || d, now(), 5);
  -- lo viejo se va: 30 días y, de lo que queda, las últimas 200
  delete from webhook_deliveries x where x.endpoint_id = e.id and x.id <> d
    and (x.created_at < now() - interval '30 days'
         or x.id not in (select y.id from webhook_deliveries y where y.endpoint_id = e.id order by y.id desc limit 200));
  return d;
end $$;

-- Adelanta hasta dónde se leyó el libro y cuándo se miraron los vencimientos.
create function app.webhook_advance(p_id uuid, p_ledger uuid, p_checked timestamptz) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update webhook_endpoints set last_ledger = coalesce(p_ledger, last_ledger), checked_at = coalesce(p_checked, checked_at)
  where id = p_id and user_id = app.user_id() and (app.key_id() is null or key_id = app.key_id());
end $$;

-- Quién manda una entrega y con qué llave; sin actor, como app.sync_target. Sin filas si ya no hay nada que mandar.
create function app.webhook_target(p_delivery uuid, p_user uuid)
returns table (out_endpoint uuid, out_key uuid, out_estado text, out_evento text, out_meta jsonb)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  return query
  select e.id, e.key_id, d.estado, d.evento, d.meta from webhook_deliveries d join webhook_endpoints e on e.id = d.endpoint_id
  where d.id = p_delivery and e.user_id = p_user;
end $$;

-- Lo que dejó cada intento. Con diez fallos seguidos el webhook se apaga; devuelve true si lo apagó este.
create function app.webhook_result(p_delivery uuid, p_attempt integer, p_ok boolean, p_code integer, p_ms integer, p_error text, p_final boolean) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare e webhook_endpoints; apagado boolean := false;
begin
  select e2.* into e from webhook_deliveries d join webhook_endpoints e2 on e2.id = d.endpoint_id
  where d.id = p_delivery and e2.user_id = app.user_id() and (app.key_id() is null or e2.key_id = app.key_id());
  if not found then raise exception 'entrega no encontrada' using errcode = 'P0002'; end if;
  update webhook_deliveries set intentos = p_attempt, ultimo_codigo = p_code, ultimo_ms = p_ms, updated_at = now(),
    ultimo_error = left(regexp_replace(coalesce(p_error, ''), '[[:cntrl:]]+', ' ', 'g'), 120),
    estado = case when p_ok then 'entregada' when p_final then 'fallida' else 'pendiente' end
  where id = p_delivery;
  if p_ok then
    update webhook_endpoints set failures = 0 where id = e.id and failures <> 0;
  else
    update webhook_endpoints set failures = failures + 1 where id = e.id;
    if e.disabled_at is null and e.failures + 1 >= 10 then
      update webhook_endpoints set disabled_at = now(), disabled_reason = 'diez intentos fallidos seguidos' where id = e.id;
      apagado := true;
    end if;
  end if;
  return apagado;
end $$;

create function app.webhook_cancel(p_delivery uuid, p_motivo text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update webhook_deliveries d set estado = 'cancelada', ultimo_error = left(p_motivo, 120), updated_at = now()
  from webhook_endpoints e
  where d.id = p_delivery and e.id = d.endpoint_id and e.user_id = app.user_id() and (app.key_id() is null or e.key_id = app.key_id());
end $$;

-- Vuelve a encender uno apagado (la persona, desde la pantalla).
create function app.webhook_reenable(p_id uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  update webhook_endpoints set disabled_at = null, disabled_reason = null, failures = 0 where id = p_id and user_id = app.user_id() and disabled_at is not null;
  return found;
end $$;

-- A quién le toca leer el libro: cada webhook encendido con algo nuevo (o cuyos vencimientos llevan una hora sin mirarse).
-- Nunca dos lecturas a la vez del mismo webhook; la cola las pide como mucho una por minuto.
create function app.schedule_webhook_jobs(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  insert into jobs (kind, user_id, key, run_at)
  select 'webhook_leer', e.user_id, 'leer:' || e.id || ':' || gen_random_uuid(), p_now
  from webhook_endpoints e
  where e.disabled_at is null and e.secret_enc is not null and app.account_active(e.user_id)
    and ((e.eventos && array['creado', 'cambiado', 'archivado']
          and exists (select 1 from ledger l where l.area_id = e.area_id and l.target_type = 'record' and l.at >= e.since and (e.last_ledger is null or l.id > e.last_ledger)))
         or ('vence' = any (e.eventos) and (e.checked_at is null or e.checked_at <= p_now - interval '1 hour')))
    and not exists (select 1 from jobs j where j.kind = 'webhook_leer' and j.user_id = e.user_id and j.key like 'leer:' || e.id || ':%' and j.state in ('pending', 'running'))
  on conflict (kind, user_id, key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Quién lee para un webhook (la llave propia); sin actor, como app.sync_target.
create function app.webhook_key(p_id uuid, p_user uuid) returns uuid
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare k uuid;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  select key_id into k from webhook_endpoints where id = p_id and user_id = p_user and disabled_at is null;
  return k;
end $$;

-- Al rotar la clave del servidor, los secretos de los webhooks se vuelven a cifrar igual que los de las conexiones.
create function app.webhooks_to_rekey(p_version text, p_after uuid, p_limit integer)
returns table (out_id uuid, out_user uuid, out_secret bytea, out_version text)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  return query
  select e.id, e.user_id, e.secret_enc, e.secret_version from webhook_endpoints e
  where e.secret_enc is not null and e.secret_version is distinct from p_version and e.id > p_after order by e.id limit p_limit;
end $$;

create function app.webhook_rekey(p_id uuid, p_old text, p_enc bytea, p_new text) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  update webhook_endpoints set secret_enc = p_enc, secret_version = p_new where id = p_id and secret_version = p_old and secret_enc is not null;
  return found;
end $$;
