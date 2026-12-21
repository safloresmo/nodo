-- Avisos al teléfono (Web Push) y trabajos en segundo plano.
-- Un trabajo actúa como la persona: aquí solo hay funciones que devuelven ids, y quien las usa abre
-- withActor por persona. Las funciones se niegan a correr con un actor puesto, así que una petición
-- de una persona no puede listar a las demás.

create table push_subscriptions (
  id         uuid primary key default uuidv7(),
  user_id    uuid not null references profiles (user_id) on delete cascade,
  endpoint   text not null unique check (endpoint like 'https://%' and length(endpoint) <= 700),
  -- 65 bytes (punto P-256 sin comprimir) y 16 bytes, en base64url sin relleno
  p256dh     text not null check (length(p256dh) = 87),
  auth       text not null check (length(auth) = 22),
  etiqueta   text check (length(etiqueta) <= 60),
  created_at timestamptz not null default now(),
  last_ok_at timestamptz,
  -- rechazos permanentes seguidos; con cinco el dispositivo deja de recibir hasta que se suscriba otra vez
  failures   integer not null default 0
);
create index push_subscriptions_user on push_subscriptions (user_id);

create table push_sent (
  subscription_id uuid not null references push_subscriptions on delete cascade,
  clave           text not null,
  dia             date not null,
  primary key (subscription_id, clave)
);

create table notification_settings (
  user_id    uuid primary key references profiles (user_id) on delete cascade,
  hora       time not null default '07:00',
  apagados   text[] not null default '{}',
  con_montos boolean not null default false,
  updated_at timestamptz not null default now()
);

create table jobs (
  id           uuid primary key default uuidv7(),
  kind         text not null check (kind ~ '^[a-z_]{1,40}$'),
  user_id      uuid not null references profiles (user_id) on delete cascade,
  -- identifica la ventana del trabajo (por ejemplo «resumen:2026-12-14»): una persona no tiene dos con la misma
  key          text not null check (length(key) <= 100),
  state        text not null default 'pending' check (state in ('pending', 'running', 'done', 'failed')),
  run_at       timestamptz not null default now(),
  attempts     integer not null default 0,
  max_attempts integer not null default 4,
  locked_until timestamptz,
  last_error   text check (length(last_error) <= 300),
  created_at   timestamptz not null default now(),
  finished_at  timestamptz,
  unique (kind, user_id, key)
);
create index jobs_due on jobs (run_at) where state in ('pending', 'running');

do $$
declare t text;
begin
  foreach t in array array['push_subscriptions', 'push_sent', 'notification_settings', 'jobs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
  end loop;
end $$;

-- Cada dispositivo es de una persona y una llave de agente no lo ve. Dar de alta un dispositivo pasa por
-- app.push_subscribe: un navegador compartido puede cambiar de dueño.
grant select, delete on push_subscriptions to nodo_app;
grant update (etiqueta, last_ok_at, failures) on push_subscriptions to nodo_app;
create policy push_subscriptions_own_read on push_subscriptions for select using (user_id = app.user_id() and app.key_id() is null);
create policy push_subscriptions_own_edit on push_subscriptions for update using (user_id = app.user_id() and app.key_id() is null);
create policy push_subscriptions_own_remove on push_subscriptions for delete using (user_id = app.user_id() and app.key_id() is null);

grant select, insert, delete on push_sent to nodo_app;
create policy push_sent_own on push_sent for all
  using (app.key_id() is null and exists (select 1 from push_subscriptions s where s.id = subscription_id))
  with check (app.key_id() is null and exists (select 1 from push_subscriptions s where s.id = subscription_id));

grant select, insert, update on notification_settings to nodo_app;
create policy notification_settings_own on notification_settings for all
  using (user_id = app.user_id() and app.key_id() is null)
  with check (user_id = app.user_id() and app.key_id() is null);

-- La persona ve y pide sus propios trabajos; solo el aviso de prueba, que es lo único que puede pedir.
grant select, insert on jobs to nodo_app;
create policy jobs_own_read on jobs for select using (user_id = app.user_id() and app.key_id() is null);
create policy jobs_own_test on jobs for insert
  with check (user_id = app.user_id() and app.key_id() is null and kind = 'prueba' and state = 'pending');

-- ---------------------------------------------------------------- dispositivos

create function app.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_label text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); sub uuid; former uuid;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select id, user_id into sub, former from push_subscriptions where endpoint = p_endpoint;
  if sub is null then
    insert into push_subscriptions (user_id, endpoint, p256dh, auth, etiqueta) values (me, p_endpoint, p_p256dh, p_auth, p_label) returning id into sub;
  else
    -- el navegador es el mismo y ahora lo usa otra cuenta: pasa a ella, sin el historial de la anterior
    if former <> me then delete from push_sent where subscription_id = sub; end if;
    update push_subscriptions set user_id = me, p256dh = p_p256dh, auth = p_auth, etiqueta = coalesce(p_label, etiqueta), failures = 0 where id = sub;
  end if;
  return sub;
end $$;

-- ---------------------------------------------------------------- trabajos

-- A quién le toca el resumen: tiene un dispositivo vivo, su hora local ya pasó (y no han pasado más de 6 horas:
-- un servidor que estuvo apagado no manda el resumen de la mañana por la noche) y aún no tiene el de ese día.
create function app.due_notifications(p_now timestamptz) returns table (user_id uuid, dia date)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
#variable_conflict use_column
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  return query
  select p.user_id, l.dia
  from profiles p
  left join notification_settings s on s.user_id = p.user_id
  cross join lateral (select (p_now at time zone p.timezone) as loc) t
  cross join lateral (select t.loc::date as dia,
                             extract(epoch from t.loc::time) as seg,
                             extract(epoch from coalesce(s.hora, time '07:00')) as hora) l
  where exists (select 1 from pg_timezone_names n where n.name = p.timezone)
    and exists (select 1 from push_subscriptions x where x.user_id = p.user_id and x.failures < 5)
    and not ('resumen' = any (coalesce(s.apagados, '{}')))
    and l.seg >= l.hora and l.seg < l.hora + 21600
    and not exists (select 1 from jobs j where j.kind = 'resumen' and j.user_id = p.user_id and j.key = 'resumen:' || l.dia);
end $$;

create function app.schedule_jobs(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  insert into jobs (kind, user_id, key, run_at)
  select 'resumen', d.user_id, 'resumen:' || d.dia, p_now from app.due_notifications(p_now) d
  on conflict (kind, user_id, key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Toma trabajos listos con un arrendamiento: dos procesos a la vez nunca reciben el mismo, y uno que murió
-- a medias lo suelta cuando vence su arrendamiento. Cada proceso pide solo los tipos que sabe hacer. Devuelve solo ids.
create function app.claim_jobs(p_now timestamptz, p_limit integer, p_lease interval, p_kinds text[])
returns table (id uuid, kind text, user_id uuid, key text, attempts integer)
language plpgsql security definer set search_path = public, pg_temp
as $$
#variable_conflict use_column
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  update jobs j set state = 'failed', last_error = 'se interrumpió en cada intento', finished_at = p_now
  where j.state = 'running' and j.locked_until <= p_now and j.attempts >= j.max_attempts;
  -- reparto: cada persona tiene a lo más dos trabajos en curso (los que no son logotipos primero); las tomas
  -- recorren los tipos por turnos y, dentro de cada tipo, a las personas por turnos, así que ni un tipo ni una
  -- persona llenan la toma; los logotipos, que dependen de terceros, van al final de cada turno
  return query
  with base as (
    select c.id as cid, c.kind as ckind, c.run_at as crun,
           row_number() over (partition by c.user_id order by (c.kind = 'logo'), c.run_at, c.id) as por_persona,
           row_number() over (partition by c.kind, c.user_id order by c.run_at, c.id) as turno,
           (select count(*) from jobs r where r.user_id = c.user_id and r.state = 'running' and r.locked_until > p_now) as en_curso
    from jobs c
    where c.kind = any (p_kinds)
      and ((c.state = 'pending' and c.run_at <= p_now) or (c.state = 'running' and c.locked_until <= p_now))
  ),
  cand as (
    select b.*, row_number() over (partition by b.ckind order by b.turno, b.crun, b.cid) as por_tipo
    from base b where b.por_persona + b.en_curso <= 2
  ),
  due as (
    select j.id from jobs j join cand on cand.cid = j.id
    order by cand.por_tipo, (cand.ckind = 'logo'), cand.crun
    limit p_limit
    for update of j skip locked
  )
  update jobs j set state = 'running', attempts = j.attempts + 1, locked_until = p_now + p_lease
  from due where j.id = due.id
  returning j.id, j.kind, j.user_id, j.key, j.attempts;
end $$;

-- p_attempt evita que un proceso que perdió su arrendamiento cierre el intento de otro
create function app.finish_job(p_id uuid, p_attempt integer, p_now timestamptz) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  update jobs set state = 'done', locked_until = null, finished_at = p_now, last_error = null
  where id = p_id and state = 'running' and attempts = p_attempt;
  return found;
end $$;

-- Reintenta con espera creciente (1, 5 y 25 minutos) y, agotados los intentos, lo deja «failed» para revisarlo.
create function app.fail_job(p_id uuid, p_attempt integer, p_error text, p_now timestamptz) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  update jobs set
    state = case when attempts >= max_attempts then 'failed' else 'pending' end,
    run_at = p_now + interval '1 minute' * least(power(5, attempts - 1), 360),
    locked_until = null,
    last_error = left(regexp_replace(coalesce(p_error, ''), '[[:cntrl:]]+', ' ', 'g'), 120),
    finished_at = case when attempts >= max_attempts then p_now end
  where id = p_id and state = 'running' and attempts = p_attempt;
  return found;
end $$;

-- Lo que se ve desde fuera: solo cuántos hay.
create function app.job_stats() returns table (pending integer, failed integer)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  return query select (count(*) filter (where state in ('pending', 'running')))::integer, (count(*) filter (where state = 'failed'))::integer from jobs;
end $$;

-- Lo terminado se guarda una semana y lo fallido un mes; las marcas de avisos, dos semanas.
create function app.prune_jobs(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a integer; b integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  delete from jobs where (state = 'done' and finished_at < p_now - interval '7 days') or (state = 'failed' and finished_at < p_now - interval '30 days');
  get diagnostics a = row_count;
  delete from push_sent where dia < (p_now - interval '14 days')::date;
  get diagnostics b = row_count;
  return a + b;
end $$;
