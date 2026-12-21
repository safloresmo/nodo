-- Exportar los datos propios, borrar la cuenta de verdad y acceso de soporte registrado (docs/adr/0003, docs/plan/fase-6.md).
-- Lo que sale de una cuenta al borrarla pasa por app.purge_person_data, que también reaplica infra/purgas.sql al restaurar
-- un respaldo: el cuerpo de esa función debe ser el mismo en los dos sitios (lo vigila packages/db/test/cuenta.test.ts).

-- ---------------------------------------------------------------- persona eliminada

-- Lo que una persona escribió en áreas de otras no se borra: pasa a esta cuenta única, que el libro y los registros nombran
-- «Persona eliminada». Una sola para todas, para que nadie pueda reconocer cuál de las personas eliminadas fue.
insert into profiles (user_id, username, name) values ('00000000-0000-0000-0000-00000000de1e', 'persona_eliminada', 'Persona eliminada')
on conflict do nothing;

create function app.deleted_person() returns uuid
language sql immutable
as $$ select '00000000-0000-0000-0000-00000000de1e'::uuid $$;

drop policy profiles_read on profiles;
create policy profiles_read on profiles for select
  using (user_id = app.user_id() or app.shares_workspace(user_id) or (user_id = app.deleted_person() and app.user_id() is not null));

alter table profiles add column deletion_requested_at timestamptz;
alter table profiles add column deletion_purge_at timestamptz;
-- espacios compartidos que la persona eligió eliminar junto con su cuenta
alter table profiles add column deletion_workspaces uuid[] not null default '{}';
create index profiles_purge_due on profiles (deletion_purge_at) where deletion_purge_at is not null;

-- Lista de purgas: ahora también cuentas ('persona') y espacios eliminados con ellas ('espacio').
alter table purges drop constraint if exists purges_kind_check;
alter table purges add constraint purges_kind_check check (kind in ('area', 'persona', 'espacio'));

-- Una cuenta con el borrado pedido no entra por llave, conexión OAuth, widget ni trabajo: solo por sesión, y la API ahí
-- solo le deja ver su estado, exportar y cancelar.
create function app.account_active(p_user uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select not exists (select 1 from profiles where user_id = p_user and deletion_requested_at is not null) $$;

create or replace function app.key_for_token(p_hash text) returns table (out_key uuid, out_user uuid)
language plpgsql security definer set search_path = public, pg_temp
as $$
declare k agent_keys;
begin
  select * into k from agent_keys
  where token_hash = p_hash and kind = 'llave' and revoked_at is null and (expires_at is null or expires_at > now())
    and app.account_active(user_id);
  if not found then return; end if;
  if k.last_used_at is null or k.last_used_at < now() - interval '1 minute' then
    update agent_keys set last_used_at = now() where id = k.id;
  end if;
  out_key := k.id;
  out_user := k.user_id;
  return next;
end $$;

create or replace function app.oauth_key_for(p_user uuid, p_client text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare k agent_keys;
begin
  select * into k from agent_keys
  where user_id = p_user and client_id = p_client and kind = 'oauth'
    and revoked_at is null and (expires_at is null or expires_at > now()) and app.account_active(p_user);
  if not found then return null; end if;
  if k.last_used_at is null or k.last_used_at < now() - interval '1 minute' then
    update agent_keys set last_used_at = now() where id = k.id;
  end if;
  return k.id;
end $$;

create or replace function app.widget_for_token(p_hash text)
returns table (out_id uuid, out_key uuid, out_user uuid, out_dashboard uuid, out_block text, out_nombre text, out_area text)
language plpgsql security definer set search_path = public, pg_temp
as $$
declare w widgets; k agent_keys;
begin
  select * into k from agent_keys
  where token_hash = p_hash and kind = 'widget' and revoked_at is null and (expires_at is null or expires_at > now())
    and app.account_active(user_id);
  if not found then return; end if;
  select * into w from widgets where key_id = k.id;
  if not found then return; end if;
  if w.last_used_at is null or w.last_used_at < now() - interval '1 minute' then
    update widgets set last_used_at = now(), uses = uses + 1 where id = w.id;
    update agent_keys set last_used_at = now() where id = k.id;
  end if;
  out_id := w.id; out_key := k.id; out_user := k.user_id; out_dashboard := w.dashboard_id;
  out_block := w.block_id; out_nombre := w.nombre;
  out_area := (select name from areas where id = w.area_id);
  return next;
end $$;

-- Sin resumen de la mañana ni sincronizaciones para una cuenta con el borrado pedido.
create or replace function app.due_notifications(p_now timestamptz) returns table (user_id uuid, dia date)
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
  where p.deletion_requested_at is null
    and exists (select 1 from pg_timezone_names n where n.name = p.timezone)
    and exists (select 1 from push_subscriptions x where x.user_id = p.user_id and x.failures < 5)
    and not ('resumen' = any (coalesce(s.apagados, '{}')))
    and l.seg >= l.hora and l.seg < l.hora + 21600
    and not exists (select 1 from jobs j where j.kind = 'resumen' and j.user_id = p.user_id and j.key = 'resumen:' || l.dia);
end $$;

create or replace function app.schedule_sync_jobs(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  insert into jobs (kind, user_id, key, run_at)
  select 'sincronizar', c.user_id, 'sync:' || c.id::text || ':' || (extract(epoch from p_now)::bigint / (c.sync_every * 60))::text, p_now
  from connections c
  where c.status = 'activa' and c.sync_every is not null and c.key_id is not null and c.area_id is not null and c.secret_enc is not null
    and app.account_active(c.user_id)
    and (c.last_sync_at is null or c.last_sync_at <= p_now - make_interval(mins => c.sync_every))
    and not exists (select 1 from jobs j where j.kind = 'sincronizar' and j.user_id = c.user_id and j.key like 'sync:' || c.id::text || ':%' and j.state in ('pending', 'running'))
  on conflict (kind, user_id, key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------- acceso de soporte (ADR 0003)

-- Solo con el consentimiento previo de la persona: la dueña de un espacio concede el acceso (a todo lo suyo, a un espacio o a
-- una sola área) por unas horas (24 por omisión, 7 días como mucho) y solo entonces el operador abre una sesión de soporte
-- dentro de esa concesión, con motivo. Solo lectura, nunca con llave: lo impone app.can, que además mira que la concesión
-- siga vigente en cada lectura (revocarla corta al instante). Cada acción del operador queda contada en support_reads.
create table support_grants (
  id           uuid primary key default uuidv7(),
  granted_by   uuid not null references profiles on delete cascade,
  -- nulo: todos los espacios de los que es dueña la persona en el momento de leer
  workspace_id uuid references workspaces on delete cascade,
  area_id      uuid,
  note         text check (length(note) <= 200),
  granted_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  check (expires_at > granted_at and expires_at <= granted_at + interval '7 days 1 minute'),
  check (area_id is null or workspace_id is not null),
  foreign key (area_id, workspace_id) references areas (id, workspace_id) on delete cascade on update cascade
);
create index support_grants_by on support_grants (granted_by, granted_at desc);

create table support_sessions (
  id           uuid primary key default uuidv7(),
  grant_id     uuid not null references support_grants on delete cascade,
  workspace_id uuid not null references workspaces on delete cascade,
  area_id      uuid,
  operator_id  uuid not null references profiles on delete cascade,
  reason       text not null check (length(btrim(reason)) between 1 and 200),
  opened_at    timestamptz not null default now(),
  expires_at   timestamptz not null,
  closed_at    timestamptz,
  closed_by    text check (closed_by in ('operador', 'dueno')),
  check (expires_at > opened_at and expires_at <= opened_at + interval '24 hours 1 minute'),
  foreign key (area_id, workspace_id) references areas (id, workspace_id) on delete cascade on update cascade
);
create index support_sessions_open on support_sessions (operator_id) where closed_at is null;
create index support_sessions_ws on support_sessions (workspace_id, opened_at desc);

-- Una fila por sesión, acción y minuto, con cuántas veces: el registro no crece sin tope.
create table support_reads (
  session_id uuid not null references support_sessions on delete cascade,
  action     text not null check (length(action) <= 80),
  minute     timestamptz not null,
  n          integer not null default 1,
  primary key (session_id, action, minute)
);

alter table support_grants enable row level security;
alter table support_grants force row level security;
alter table support_sessions enable row level security;
alter table support_sessions force row level security;
alter table support_reads enable row level security;
alter table support_reads force row level security;
-- se leen (quien administra el espacio y el propio operador); se escriben solo por las funciones de abajo
grant select on support_grants, support_sessions, support_reads to nodo_app;
-- quien concede lo ve; el operador ve las vigentes con app.support_grants_overview, no la tabla
create policy support_grants_read on support_grants for select using (app.key_id() is null and granted_by = app.user_id());
create policy support_sessions_read on support_sessions for select
  using (app.key_id() is null and (app.is_admin(workspace_id) or operator_id = app.user_id()));
create policy support_reads_read on support_reads for select
  using (app.key_id() is null and exists (select 1 from support_sessions s where s.id = session_id and (app.is_admin(s.workspace_id) or s.operator_id = app.user_id())));

-- Una concesión vigente que cubre ese espacio (y esa área, si la concesión es de una sola) de una persona que lo posee.
create function app.support_grant_covers(g support_grants, ws uuid, area uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select g.revoked_at is null and g.expires_at > now()
    and exists (select 1 from workspaces w where w.id = ws and w.owner_id = g.granted_by)
    and (g.workspace_id is null or g.workspace_id = ws)
    and (g.area_id is null or g.area_id = area)
$$;

create function app.support_can_read(area uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select app.key_id() is null and app.is_operator() and exists (
    select 1 from support_sessions s
    join areas a on a.workspace_id = s.workspace_id
    join support_grants g on g.id = s.grant_id
    where a.id = area and not a.archived and s.operator_id = app.user_id()
      and s.closed_at is null and s.expires_at > now() and (s.area_id is null or s.area_id = a.id)
      and app.support_grant_covers(g, a.workspace_id, a.id))
$$;

-- Lo mismo que en 0012, más la lectura del operador con soporte vigente; nunca escritura ni definición.
create or replace function app.can(area uuid, wanted access_level) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select (
    exists (
      select 1
      from areas a
      join memberships m on m.workspace_id = a.workspace_id and m.user_id = app.user_id()
      where a.id = area
        and (m.role in ('owner', 'admin')
             or (not a.archived
                 and exists (select 1 from area_grants g
                             where g.area_id = a.id and g.user_id = m.user_id and g.level >= wanted)))
    ) and (app.key_id() is null
           or (coalesce(app.key_cap(area) >= wanted, false) and not exists (select 1 from areas where id = area and archived)))
  ) or (wanted = 'read' and app.support_can_read(area))
$$;

-- La persona concede (la dueña del espacio; sin espacio, todo lo suyo) y puede revocar al instante.
create function app.grant_support(p_ws uuid, p_area uuid, p_hours integer, p_note text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); gid uuid;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  if p_ws is null and p_area is not null then raise exception 'para un área dime también su espacio' using errcode = 'NI001'; end if;
  if p_ws is not null and (select owner_id from workspaces where id = p_ws) is distinct from me then
    raise exception 'solo la dueña de un espacio concede acceso a él' using errcode = '42501';
  end if;
  if p_area is not null and not exists (select 1 from areas where id = p_area and workspace_id = p_ws) then
    raise exception 'esa área no existe en ese espacio' using errcode = 'P0002';
  end if;
  if p_hours is null or p_hours < 1 or p_hours > 168 then raise exception 'el acceso dura de 1 hora a 7 días' using errcode = 'NI001'; end if;
  insert into support_grants (granted_by, workspace_id, area_id, note, expires_at) values (me, p_ws, p_area, p_note, now() + make_interval(hours => p_hours)) returning id into gid;
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason)
  select w.id, p_area, me, 'support_grant', 'support', gid, jsonb_build_object('hasta', now() + make_interval(hours => p_hours), 'horas', p_hours, 'area', p_area),
         coalesce(p_note, 'concede acceso de soporte')
  from workspaces w where w.id = coalesce(p_ws, (select id from workspaces where owner_id = me and kind = 'personal'));
  return gid;
end $$;

-- Revocar: la concesión deja de valer y sus sesiones se cierran en la misma transacción.
create function app.revoke_support(p_grant uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); g support_grants; s record;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into g from support_grants where id = p_grant and granted_by = me for update;
  if not found or g.revoked_at is not null then return false; end if;
  update support_grants set revoked_at = now() where id = p_grant;
  for s in update support_sessions set closed_at = now(), closed_by = 'dueno' where grant_id = p_grant and closed_at is null returning workspace_id, area_id, id loop
    insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason)
    values (s.workspace_id, s.area_id, me, 'support_close', 'support', s.id, 'revoca el acceso de soporte');
  end loop;
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason)
  select w.id, g.area_id, me, 'support_revoke', 'support', p_grant, 'revoca el acceso de soporte'
  from workspaces w where w.id = coalesce(g.workspace_id, (select id from workspaces where owner_id = me and kind = 'personal'));
  return true;
end $$;

-- El operador abre una sesión dentro de una concesión vigente; sin ella, la misma negativa que cualquier otra cuenta.
create function app.open_support(p_ws uuid, p_area uuid, p_reason text, p_hours integer) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); sid uuid; hasta timestamptz; g support_grants; sesion_area uuid;
begin
  if me is null or not app.is_operator() then raise exception 'solo el operador de la instancia' using errcode = '42501'; end if;
  if not exists (select 1 from workspaces where id = p_ws) then raise exception 'ese espacio no existe' using errcode = 'P0002'; end if;
  if p_area is not null and not exists (select 1 from areas where id = p_area and workspace_id = p_ws) then
    raise exception 'esa área no existe en ese espacio' using errcode = 'P0002';
  end if;
  if p_hours is null or p_hours < 1 or p_hours > 24 then raise exception 'el soporte dura de 1 a 24 horas' using errcode = 'NI001'; end if;
  -- la concesión vigente más larga que cubre lo pedido (si pide todo el espacio, la concesión no puede ser de una sola área)
  select x.* into g from support_grants x
  where x.revoked_at is null and x.expires_at > now() and exists (select 1 from workspaces w where w.id = p_ws and w.owner_id = x.granted_by)
    and (x.workspace_id is null or x.workspace_id = p_ws)
    and (x.area_id is null or x.area_id = p_area)
  order by x.expires_at desc limit 1;
  if not found then raise exception 'esa persona no ha concedido acceso de soporte' using errcode = '42501'; end if;
  sesion_area := p_area;
  update support_sessions set closed_at = now(), closed_by = 'operador' where operator_id = me and workspace_id = p_ws and closed_at is null;
  hasta := least(now() + make_interval(hours => p_hours), g.expires_at);
  insert into support_sessions (grant_id, workspace_id, area_id, operator_id, reason, expires_at) values (g.id, p_ws, sesion_area, me, p_reason, hasta) returning id into sid;
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason)
  values (p_ws, sesion_area, me, 'support_open', 'support', sid, jsonb_build_object('hasta', hasta, 'horas', p_hours, 'area', sesion_area, 'concesion', g.id), p_reason);
  return sid;
end $$;

-- Lo que el operador puede pedir hoy: las concesiones vigentes, con los nombres que necesita (no ve esos espacios por la seguridad por filas).
create function app.support_grants_overview() returns table (id uuid, granted_by text, workspace_id uuid, workspace text, area_id uuid, area text, note text, granted_at timestamptz, expires_at timestamptz, revoked_at timestamptz)
language sql stable security definer set search_path = public, pg_temp
as $$
  select g.id, p.name, g.workspace_id, case when w.id is null then null when w.kind = 'personal' then 'Personal' else w.name end, g.area_id, a.name, g.note, g.granted_at, g.expires_at, g.revoked_at
  from support_grants g
  join profiles p on p.user_id = g.granted_by
  left join workspaces w on w.id = g.workspace_id
  left join areas a on a.id = g.area_id
  where app.key_id() is null and (g.granted_by = app.user_id() or (app.is_operator() and g.revoked_at is null and g.expires_at > now()))
  order by g.granted_at desc
  limit 100
$$;

-- La cierra el operador que la abrió o quien administra el espacio: al instante.
create function app.close_support(p_id uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); s support_sessions; quien text;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into s from support_sessions where id = p_id and closed_at is null for update;
  if not found then return false; end if;
  if s.operator_id = me then quien := 'operador';
  elsif app.is_admin(s.workspace_id) then quien := 'dueno';
  else return false; end if;
  update support_sessions set closed_at = now(), closed_by = quien where id = p_id;
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason)
  values (s.workspace_id, s.area_id, me, 'support_close', 'support', p_id, case quien when 'dueno' then 'cierra el soporte' else 'termina el soporte' end);
  return true;
end $$;

-- El ejecutor de acciones la llama en cada acción: si quien actúa es un operador con soporte abierto, queda contada.
create function app.support_note(p_action text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id();
begin
  if me is null or app.key_id() is not null then return; end if;
  if not exists (select 1 from support_sessions where operator_id = me and closed_at is null and expires_at > now()) then return; end if;
  insert into support_reads (session_id, action, minute)
  select s.id, left(p_action, 80), date_trunc('minute', now())
  from support_sessions s where s.operator_id = me and s.closed_at is null and s.expires_at > now()
  on conflict (session_id, action, minute) do update set n = support_reads.n + 1;
end $$;

-- Las sesiones que ve quien llama (las que abrió, si es operador, y las de espacios que administra), con los nombres: el
-- operador no ve el espacio ni el área por la seguridad por filas, y lo que necesita saber para trabajar es solo esto.
create function app.support_overview() returns table (id uuid, workspace_id uuid, workspace text, area_id uuid, area text, operator text, reason text, opened_at timestamptz, expires_at timestamptz, closed_at timestamptz, closed_by text, reads bigint)
language sql stable security definer set search_path = public, pg_temp
as $$
  select s.id, s.workspace_id, case when w.kind = 'personal' then 'Personal' else w.name end, s.area_id, a.name, p.name, s.reason, s.opened_at, s.expires_at, s.closed_at, s.closed_by,
         coalesce((select sum(r.n) from support_reads r where r.session_id = s.id), 0)::bigint
  from support_sessions s
  join workspaces w on w.id = s.workspace_id
  join profiles p on p.user_id = s.operator_id
  left join areas a on a.id = s.area_id
  where app.key_id() is null and (s.operator_id = app.user_id() or app.is_admin(s.workspace_id))
  order by s.opened_at desc
  limit 100
$$;

-- ---------------------------------------------------------------- exportar los datos propios

-- Un archivo por exportación, en disco, cifrado con su propia clave (aquí, sin permiso de lectura para la aplicación: solo
-- sale por app.export_claim, una vez). Caduca a las 24 horas; borrar la fila deja el archivo sin clave.
create table export_files (
  id            uuid primary key default uuidv7(),
  user_id       uuid not null references profiles (user_id) on delete cascade,
  state         text not null default 'pending' check (state in ('pending', 'ready', 'downloaded', 'failed', 'expired')),
  requested_at  timestamptz not null default now(),
  ready_at      timestamptz,
  expires_at    timestamptz,
  downloaded_at timestamptz,
  size          bigint check (size >= 0),
  sha256        text check (length(sha256) = 64),
  file_key      bytea check (length(file_key) = 32),
  error         text check (length(error) <= 120)
);
create index export_files_user on export_files (user_id, requested_at desc);
alter table export_files enable row level security;
alter table export_files force row level security;
grant select (id, user_id, state, requested_at, ready_at, expires_at, downloaded_at, size, sha256, error) on export_files to nodo_app;
create policy export_files_own on export_files for select using (user_id = app.user_id() and app.key_id() is null);

-- Constancia en el libro del espacio personal: quién, qué y cuándo; nunca el contenido.
create function app.export_note(p_action text, p_id uuid, p_reason text) returns void
language sql security definer set search_path = public, pg_temp
as $$
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason)
  select w.id, null, app.user_id(), p_action, 'export', p_id, p_reason from workspaces w where w.owner_id = app.user_id() and w.kind = 'personal'
$$;
revoke execute on function app.export_note(text, uuid, text) from public;

create function app.request_export() returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); eid uuid;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  if exists (select 1 from export_files where user_id = me and state = 'pending') then
    raise exception 'ya hay una exportación en curso' using errcode = 'NI002';
  end if;
  if (select count(*) from export_files where user_id = me and requested_at > now() - interval '24 hours') >= 3 then
    raise exception 'hasta 3 exportaciones por día: espera un poco' using errcode = 'NI002';
  end if;
  insert into export_files (user_id) values (me) returning id into eid;
  insert into jobs (kind, user_id, key, run_at) values ('exportar', me, 'exportar:' || eid::text, now());
  perform app.export_note('export_request', eid, 'pide exportar sus datos');
  return eid;
end $$;

-- Lo llama el trabajo, como la persona: el archivo ya está escrito y cerrado.
create function app.export_ready(p_id uuid, p_size bigint, p_sha text, p_key bytea, p_ttl interval) returns timestamptz
language plpgsql security definer set search_path = public, pg_temp
as $$
declare hasta timestamptz := now() + least(p_ttl, interval '24 hours');
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  update export_files set state = 'ready', ready_at = now(), expires_at = hasta, size = p_size, sha256 = p_sha, file_key = p_key, error = null
  where id = p_id and user_id = app.user_id() and state = 'pending';
  if not found then raise exception 'esa exportación no existe' using errcode = 'P0002'; end if;
  -- el archivo se borra solo a su hora
  insert into jobs (kind, user_id, key, run_at) values ('limpiar_exportacion', app.user_id(), 'limpiar:' || p_id::text, hasta) on conflict do nothing;
  return hasta;
end $$;

create function app.export_failed(p_id uuid, p_error text) returns void
language sql security definer set search_path = public, pg_temp
as $$
  update export_files set state = 'failed', error = left(regexp_replace(coalesce(p_error, ''), '[[:cntrl:]]+', ' ', 'g'), 120), file_key = null
  where id = p_id and user_id = app.user_id() and app.key_id() is null and state = 'pending'
$$;

-- Bajarla es de un solo uso y de su dueña: entrega la clave una vez y deja la exportación «downloaded».
create function app.export_claim(p_id uuid) returns table (out_key bytea, out_size bigint, out_sha text)
language plpgsql security definer set search_path = public, pg_temp
as $$
declare e export_files;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into e from export_files where id = p_id and user_id = app.user_id() for update;
  if not found or e.state <> 'ready' or e.expires_at <= now() then return; end if;
  update export_files set state = 'downloaded', downloaded_at = now(), file_key = null where id = p_id;
  perform app.export_note('export_download', p_id, 'baja su exportación');
  out_key := e.file_key; out_size := e.size; out_sha := e.sha256;
  return next;
end $$;

-- El archivo ya se borró (a su hora, o tras bajarlo): sin clave y sin estado de «listo».
create function app.export_discard(p_id uuid) returns void
language sql security definer set search_path = public, pg_temp
as $$
  update export_files set state = case when state = 'downloaded' then state else 'expired' end, file_key = null
  where id = p_id and user_id = app.user_id() and app.key_id() is null and state in ('ready', 'downloaded', 'pending')
$$;

-- Para limpiar y para el tope de disco: solo el proceso de trabajos, sin datos de nadie.
create function app.export_live() returns table (id uuid, size bigint)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  return query select e.id, coalesce(e.size, 0) from export_files e where e.state = 'ready' and e.expires_at > now();
end $$;

-- ---------------------------------------------------------------- borrar la cuenta

create function app.account_state() returns table (requested_at timestamptz, purge_at timestamptz, delete_workspaces uuid[])
language sql stable security definer set search_path = public, pg_temp
as $$
  select deletion_requested_at, deletion_purge_at, deletion_workspaces from profiles where user_id = app.user_id() and app.key_id() is null
$$;

-- Pedir el borrado: desactiva la cuenta ahora y fija el día en que un trabajo la borra de verdad (30 días).
-- p_plan dice qué pasa con cada espacio compartido que la persona posee y tiene más gente: pasarlo a un miembro o
-- eliminarlo. Un espacio donde no hay nadie más se elimina solo. El personal siempre se borra con todo.
create function app.request_account_deletion(p_plan jsonb) returns timestamptz
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); w record; item jsonb; dele uuid[] := '{}'; due timestamptz := now() + interval '30 days';
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform 1 from profiles where user_id = me for update;
  if exists (select 1 from profiles where user_id = me and deletion_requested_at is not null) then
    raise exception 'ya pediste borrar esta cuenta' using errcode = 'NI001';
  end if;
  if app.is_operator() and not exists (select 1 from profiles o where o.is_operator and o.user_id <> me and o.deletion_requested_at is null) then
    raise exception 'eres el único operador de esta instancia: nombra a otro antes de borrar tu cuenta' using errcode = 'NI001';
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_plan, '[]'::jsonb)) x
             where not exists (select 1 from workspaces z where z.id::text = x ->> 'espacio' and z.owner_id = me and z.kind = 'shared')) then
    raise exception 'el plan nombra un espacio que no es tuyo o no es compartido' using errcode = 'NI001';
  end if;
  for w in select z.id, z.name from workspaces z where z.owner_id = me and z.kind = 'shared' order by z.created_at loop
    if not exists (select 1 from memberships m where m.workspace_id = w.id and m.user_id <> me and not m.guest) then
      dele := dele || w.id;
      continue;
    end if;
    select x into item from jsonb_array_elements(coalesce(p_plan, '[]'::jsonb)) x where x ->> 'espacio' = w.id::text limit 1;
    if item is null then
      raise exception 'decide qué pasa con el espacio «%»: pásalo a otra persona o elige eliminarlo', w.name using errcode = 'NI001';
    elsif item ->> 'accion' = 'transferir' then
      perform app.transfer_workspace(w.id, (item ->> 'a')::uuid, 'pasa la propiedad antes de borrar su cuenta');
    elsif item ->> 'accion' = 'eliminar' then
      dele := dele || w.id;
      insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason)
      values (w.id, null, me, 'delete_workspace_scheduled', 'workspace', w.id, jsonb_build_object('se_borra', due), 'eligió eliminar este espacio al borrar su cuenta');
    else
      raise exception 'de cada espacio se dice transferir o eliminar' using errcode = 'NI001';
    end if;
  end loop;

  update profiles set deletion_requested_at = now(), deletion_purge_at = due, deletion_workspaces = dele where user_id = me;
  -- sin sesiones (entra de nuevo solo para cancelar) ni tokens de OAuth; los trabajos pendientes esperan, salvo exportar
  if to_regclass('auth.session') is not null then execute 'delete from auth.session where "userId"::text = $1' using me::text; end if;
  if to_regclass('auth."oauthAccessToken"') is not null then execute 'delete from auth."oauthAccessToken" where "userId"::text = $1' using me::text; end if;
  if to_regclass('auth."oauthRefreshToken"') is not null then execute 'delete from auth."oauthRefreshToken" where "userId"::text = $1' using me::text; end if;
  update jobs set run_at = 'infinity' where user_id = me and state = 'pending' and kind not in ('exportar', 'limpiar_exportacion');
  return due;
end $$;

create function app.cancel_account_deletion() returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); p profiles;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  select * into p from profiles where user_id = me for update;
  if p.deletion_requested_at is null then return false; end if;
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason)
  select w, null, me, 'delete_workspace_cancelled', 'workspace', w, 'canceló el borrado de su cuenta' from unnest(p.deletion_workspaces) w
  where exists (select 1 from workspaces where id = w);
  update profiles set deletion_requested_at = null, deletion_purge_at = null, deletion_workspaces = '{}' where user_id = me;
  delete from jobs where user_id = me and kind = 'borrar_cuenta';
  update jobs set run_at = now() where user_id = me and run_at = 'infinity';
  return true;
end $$;

-- A quién le toca el borrado definitivo: una vez cumplido su plazo. Un intento que falló se reintenta pasada una hora.
create function app.schedule_account_jobs(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  insert into jobs (kind, user_id, key, run_at)
  select 'borrar_cuenta', p.user_id, 'borrar', p_now from profiles p where p.deletion_purge_at <= p_now
  on conflict (kind, user_id, key) do update set state = 'pending', attempts = 0, run_at = p_now, locked_until = null, finished_at = null
  where jobs.state = 'failed' and jobs.finished_at < p_now - interval '1 hour';
  get diagnostics n = row_count;
  return n;
end $$;

-- Lo que se lleva el trabajo de borrar. Se quita todo lo de la persona de la base y de sus áreas, y lo que escribió
-- en lo ajeno pasa a «Persona eliminada». Entra con p_delete_ws los espacios compartidos que ella eligió eliminar. Se puede
-- repetir sin daño: lo que ya se fue no se vuelve a tocar. El mismo texto vive en infra/purgas.sql.
-- >>> cuerpo
create or replace function app.purge_person_data(p_user uuid, p_delete_ws uuid[]) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s constant uuid := '00000000-0000-0000-0000-00000000de1e';
  w record; heir uuid; uname text; mail text; keys uuid[];
begin
  select username into uname from profiles where user_id = p_user;

  -- 1. espacios que posee: el personal y los que eligió eliminar (o donde no queda nadie) se borran con todo; en los demás
  -- pasa la propiedad a quien administra desde hace más (nunca queda un espacio sin dueño)
  for w in select id, kind from workspaces where owner_id = p_user loop
    if w.kind = 'personal' or w.id = any (coalesce(p_delete_ws, '{}'))
       or not exists (select 1 from memberships m where m.workspace_id = w.id and m.user_id <> p_user and not m.guest) then
      select coalesce(array_agg(key_id), '{}') into keys from widgets where workspace_id = w.id;
      delete from widgets where workspace_id = w.id;
      delete from agent_keys where id = any (keys);
      delete from workspaces where id = w.id;
      insert into purges (kind, target_id) values ('espacio', w.id) on conflict do nothing;
    else
      select m.user_id into heir from memberships m
      where m.workspace_id = w.id and m.user_id <> p_user and not m.guest
      order by (m.role = 'admin') desc, m.since, m.user_id limit 1;
      update workspaces set owner_id = heir where id = w.id;
      update memberships set role = 'owner' where workspace_id = w.id and user_id = heir;
      insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, before, after, reason)
      values (w.id, null, s, 'transfer', 'workspace', w.id, jsonb_build_object('owner', s), jsonb_build_object('owner', heir), 'cuenta eliminada');
    end if;
  end loop;

  -- 2. constancia en los espacios compartidos donde seguía: sin nombre, sin nada de la persona
  insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason)
  select m.workspace_id, null, s, 'delete_account', 'person', s, 'cuenta eliminada'
  from memberships m join workspaces z on z.id = m.workspace_id
  where m.user_id = p_user and not m.guest and z.kind = 'shared';

  -- 3. lo que escribió en áreas de otras personas se queda, sin su identidad
  update ledger set key_id = null where key_id in (select id from agent_keys where user_id = p_user);
  update records set created_by = s where created_by = p_user;
  update ledger set before = replace(before::text, p_user::text, s::text)::jsonb where before::text like '%' || p_user::text || '%';
  update ledger set after = replace(after::text, p_user::text, s::text)::jsonb where after::text like '%' || p_user::text || '%';
  if uname is not null then
    update ledger set after = jsonb_set(after, '{para}', '"persona eliminada"') where action in ('invite_user', 'cancel_invite') and after ->> 'para' = uname;
  end if;
  update ledger set target_id = s where target_id = p_user;
  update ledger set actor_user_id = s where actor_user_id = p_user;
  update invitations set accepted_by = s where accepted_by = p_user;
  delete from invitations where invited_by = p_user and accepted_at is null;
  update invitations set invited_by = s where invited_by = p_user;
  update instance_invites set created_by = s where created_by = p_user;
  if to_regclass('public.access_invites') is not null then
    delete from access_invites where invitee_id = p_user or (invitee_username = uname and accepted_at is null);
    delete from access_invites where invited_by = p_user and accepted_at is null and declined_at is null and revoked_at is null;
    update access_invites set invited_by = s where invited_by = p_user;
  end if;

  -- 4. sus accesos a lo ajeno
  delete from area_grants where user_id = p_user;
  delete from memberships where user_id = p_user;

  -- 5. sus widgets, conexiones (con su secreto cifrado) y llaves; las conexiones antes que las llaves por la llave propia de cada una
  select coalesce(array_agg(key_id), '{}') into keys from widgets where owner_id = p_user;
  delete from widgets where owner_id = p_user;
  delete from agent_keys where id = any (keys);
  if to_regclass('public.connections') is not null then delete from connections where user_id = p_user; end if;
  delete from agent_keys where user_id = p_user;

  -- 6. la cuenta de acceso: sesiones, cuentas, passkeys, clientes y tokens de OAuth caen con el usuario
  if to_regclass('auth."user"') is not null then
    execute 'select email from auth."user" where id::text = $1' into mail using p_user::text;
    execute 'delete from auth."user" where id::text = $1' using p_user::text;
    if to_regclass('auth.verification') is not null then
      execute 'delete from auth.verification where value = $1 or (identifier = any ($2))' using p_user::text, array[mail, lower(mail)];
    end if;
  end if;

  -- 7. el perfil y, por cascada, avisos, dispositivos, preferencias, trabajos, exportaciones y soporte
  delete from profiles where user_id = p_user;
end $$;
-- <<< cuerpo
revoke execute on function app.purge_person_data(uuid, uuid[]) from public;

create function app.purge_account(p_user uuid, p_now timestamptz) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare p profiles;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  select * into p from profiles where user_id = p_user for update;
  if not found or p.deletion_purge_at is null or p.deletion_purge_at > p_now then return false; end if;
  if p.is_operator and not exists (select 1 from profiles o where o.is_operator and o.user_id <> p_user and o.deletion_requested_at is null) then
    raise exception 'es el único operador de la instancia' using errcode = 'NI001';
  end if;
  perform app.purge_person_data(p_user, p.deletion_workspaces);
  insert into purges (kind, target_id) values ('persona', p_user) on conflict do nothing;
  return true;
end $$;

-- Para decirle a la persona, antes de pedir el borrado, que no puede por ser la única operadora de la instancia.
create function app.sole_operator() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select app.is_operator() and not exists (select 1 from profiles o where o.is_operator and o.user_id <> app.user_id() and o.deletion_requested_at is null) $$;

-- ---------------------------------------------------------------- tomas que se cruzan

-- La toma de trabajos podía entregar dos veces el mismo si otra toma lo tomaba y confirmaba entre que esta miraba la
-- lista y lo bloqueaba: el bloqueo solo vuelve a comprobar lo que se pide sobre la propia fila que bloquea, no lo que
-- se calculó antes en otra consulta. Ahora «listo» se exige también en esa fila (misma función que en 0013).
create or replace function app.claim_jobs(p_now timestamptz, p_limit integer, p_lease interval, p_kinds text[])
returns table (id uuid, kind text, user_id uuid, key text, attempts integer)
language plpgsql security definer set search_path = public, pg_temp
as $$
#variable_conflict use_column
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  update jobs j set state = 'failed', last_error = 'se interrumpió en cada intento', finished_at = p_now
  where j.state = 'running' and j.locked_until <= p_now and j.attempts >= j.max_attempts;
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
    where (j.state = 'pending' and j.run_at <= p_now) or (j.state = 'running' and j.locked_until <= p_now)
    order by cand.por_tipo, (cand.ckind = 'logo'), cand.crun
    limit p_limit
    for update of j skip locked
  )
  update jobs j set state = 'running', attempts = j.attempts + 1, locked_until = p_now + p_lease
  from due where j.id = due.id
  returning j.id, j.kind, j.user_id, j.key, j.attempts;
end $$;
