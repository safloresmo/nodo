-- «Compartir esta área como plantilla»: un enlace público a la ESTRUCTURA de un área (colecciones, campos, listas de
-- opciones y tableros), nunca a sus datos. Lo que se comparte es una copia congelada al crear el enlace: la página
-- pública no abre el área ni usa una llave, solo lee esta fila. Quien lo abre ve una vista previa sin cuenta; instalarlo
-- pide sesión y corre el mismo armado que instalar desde un archivo.

create table plantilla_enlaces (
  id           uuid primary key default uuidv7(),
  owner_id     uuid not null references profiles (user_id) on delete cascade,
  workspace_id uuid not null,
  area_id      uuid not null,
  token_hash   text not null unique,
  prefix       text not null,
  titulo       text not null check (length(btrim(titulo)) between 1 and 80),
  -- la definición lista para armar_area, ya sin nada que parezca un dato
  definicion   jsonb not null,
  -- lo que ve quien abre el enlace: nombres y tipos, nada más
  vista        jsonb not null,
  instalaciones integer not null default 0,
  aperturas     integer not null default 0,
  created_at   timestamptz not null default now(),
  foreign key (area_id, workspace_id) references areas (id, workspace_id) on update cascade on delete cascade
);
create index plantilla_enlaces_owner on plantilla_enlaces (owner_id);

create table plantilla_enlace_reportes (
  enlace_id uuid not null references plantilla_enlaces (id) on delete cascade,
  user_id   uuid not null references profiles (user_id) on delete cascade,
  motivo    text not null check (motivo in ('spam', 'ofensivo', 'datos_personales', 'otro')),
  detalle   text check (length(detalle) <= 500),
  creado    timestamptz not null default now(),
  primary key (enlace_id, user_id)
);

alter table plantilla_enlaces enable row level security;
alter table plantilla_enlaces force row level security;
alter table plantilla_enlace_reportes enable row level security;
alter table plantilla_enlace_reportes force row level security;

-- crear pide definir el área; ver y revocar es de quien lo creó; una llave de agente no ve nada de esto
grant select, insert, delete on plantilla_enlaces to nodo_app;
create policy plantilla_enlaces_ver on plantilla_enlaces for select using (owner_id = app.user_id() and app.key_id() is null);
create policy plantilla_enlaces_alta on plantilla_enlaces for insert
  with check (owner_id = app.user_id() and app.key_id() is null and app.can(area_id, 'define'));
create policy plantilla_enlaces_baja on plantilla_enlaces for delete using (owner_id = app.user_id() and app.key_id() is null);

-- el dueño ve los reportes de sus enlaces; quien reporta solo escribe, por la función de abajo
grant select on plantilla_enlace_reportes to nodo_app;
create policy plantilla_reportes_ver on plantilla_enlace_reportes for select
  using (app.key_id() is null and exists (select 1 from plantilla_enlaces e where e.id = enlace_id and e.owner_id = app.user_id()));

-- Para /p/<token> y para instalar: el enlace vigente y nada más. Un token falso o revocado, y un dueño cuya cuenta
-- ya no está, no devuelven filas.
create function app.plantilla_enlace_por_token(p_hash text, p_abierta boolean default false)
returns table (out_id uuid, out_titulo text, out_definicion jsonb, out_vista jsonb, out_instalaciones integer, out_creado timestamptz)
language plpgsql security definer set search_path = public, pg_temp
as $$
declare e plantilla_enlaces;
begin
  select * into e from plantilla_enlaces where token_hash = p_hash and app.account_active(owner_id);
  if not found then return; end if;
  if p_abierta then update plantilla_enlaces set aperturas = aperturas + 1 where id = e.id; end if;
  out_id := e.id; out_titulo := e.titulo; out_definicion := e.definicion; out_vista := e.vista; out_instalaciones := e.instalaciones; out_creado := e.created_at;
  return next;
end $$;

-- Cuenta una instalación; solo con sesión de persona.
create function app.plantilla_enlace_instalada(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin permiso' using errcode = '42501'; end if;
  update plantilla_enlaces set instalaciones = instalaciones + 1 where id = p_id;
end $$;

-- Anota el reporte (uno por persona y enlace). Responde 'ok', 'repetido' o 'no_existe'.
create function app.plantilla_enlace_reportar(p_hash text, p_motivo text, p_detalle text) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); e uuid;
begin
  if me is null or app.key_id() is not null then raise exception 'sin permiso' using errcode = '42501'; end if;
  select id into e from plantilla_enlaces where token_hash = p_hash and app.account_active(owner_id);
  if e is null then return 'no_existe'; end if;
  insert into plantilla_enlace_reportes (enlace_id, user_id, motivo, detalle) values (e, me, p_motivo, p_detalle) on conflict do nothing;
  if not found then return 'repetido'; end if;
  return 'ok';
end $$;

revoke all on function app.plantilla_enlace_por_token(text, boolean), app.plantilla_enlace_instalada(uuid), app.plantilla_enlace_reportar(text, text, text) from public;
grant execute on function app.plantilla_enlace_por_token(text, boolean), app.plantilla_enlace_instalada(uuid), app.plantilla_enlace_reportar(text, text, text) to nodo_app;
