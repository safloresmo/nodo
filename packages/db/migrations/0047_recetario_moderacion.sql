-- Moderación del Recetario y foto por dirección https (docs/adr/0015-recetario-publico.md). Solo agrega.
--   recetas_moderacion  constancia de cada archivado hecho por quien administra la instalación
--   recetas.foto_url    la dirección pedida mientras el proceso de trabajos la baja (queda vacía al terminar)

create table recetas_moderacion (
  receta_id uuid not null references recetas (id) on delete cascade,
  admin_id  uuid not null references profiles (user_id) on delete cascade,
  accion    text not null check (accion in ('archivar')),
  motivo    text not null check (length(btrim(motivo)) between 1 and 300),
  en        timestamptz not null default now()
);
create index recetas_moderacion_receta on recetas_moderacion (receta_id);
alter table recetas_moderacion enable row level security;
alter table recetas_moderacion force row level security;
create policy moderacion_ver on recetas_moderacion for select using (app.es_admin_instalacion());
grant select on recetas_moderacion to nodo_app;

-- Reportes pendientes por receta: nombre, autor, el motivo más repetido y cuántas personas la reportaron.
create function app.recetas_reportadas() returns table (receta_id uuid, nombre text, autor text, motivo text, cuantos integer, ultimo timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not app.es_admin_instalacion() then raise exception 'solo quien administra la instalación' using errcode = '42501'; end if;
  return query
    select r.id, r.nombre, p.name, (select x.motivo from recetas_reportes x where x.receta_id = r.id and not x.atendido group by x.motivo order by count(*) desc, x.motivo limit 1),
           count(*)::integer, max(q.creado)
    from recetas_reportes q join recetas r on r.id = q.receta_id join profiles p on p.user_id = r.autor_id
    where not q.atendido and not r.archivada
    group by r.id, r.nombre, p.name
    order by max(q.creado) desc;
end $$;

-- Archiva la receta reportada, marca sus reportes como atendidos y deja constancia. Responde 'ok' o 'no_existe'.
create function app.receta_archivar_por_reporte(p_receta uuid, p_motivo text) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not app.es_admin_instalacion() then raise exception 'solo quien administra la instalación' using errcode = '42501'; end if;
  if not exists (select 1 from recetas where id = p_receta and not archivada) then return 'no_existe'; end if;
  update recetas set archivada = true where id = p_receta;
  update recetas_reportes set atendido = true where receta_id = p_receta;
  insert into recetas_moderacion (receta_id, admin_id, accion, motivo) values (p_receta, app.user_id(), 'archivar', btrim(p_motivo));
  return 'ok';
end $$;

-- ---------------------------------------------------------------- foto por dirección

alter table recetas add column foto_url text check (length(foto_url) <= 2000 and foto_url ~ '^https://');

-- El autor pide que se baje la foto de una dirección https. Responde 'ok', 'no_existe', 'sin_permiso', 'invalida' o 'tope'.
create function app.receta_foto_pedir(p_receta uuid, p_url text) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id();
begin
  if me is null then raise exception 'sin actor' using errcode = '42501'; end if;
  if not app.recetario_puede('write') then return 'sin_permiso'; end if;
  if p_url is null or length(p_url) > 2000 or p_url !~ '^https://' then return 'invalida'; end if;
  if not exists (select 1 from recetas where id = p_receta and autor_id = me) then return 'no_existe'; end if;
  -- el mismo tope por hora que las fotos de los registros: el servidor no baja direcciones sin límite
  if (select count(*) from imagenes_pedidas where user_id = me and en > now() - interval '1 hour') >= 60 then return 'tope'; end if;
  insert into imagenes_pedidas (user_id, llave_id) values (me, app.key_id());
  update recetas set foto_url = p_url where id = p_receta;
  insert into jobs (kind, user_id, key, run_at) values ('receta_foto', me, 'receta_foto:' || p_receta, now())
  on conflict (kind, user_id, key) do update
    set state = 'pending', run_at = excluded.run_at, attempts = 0, locked_until = null, last_error = null, finished_at = null
    where jobs.state in ('done', 'failed');
  return 'ok';
end $$;

create function app.receta_foto_pendiente(p_receta uuid) returns text
language sql stable security definer set search_path = public, pg_temp
as $$ select foto_url from recetas where id = p_receta and autor_id = app.user_id() and app.key_id() is null $$;

-- El trabajo terminó (con la foto puesta o sin ella): la dirección pedida se suelta si sigue siendo la misma.
create function app.receta_foto_terminar(p_receta uuid, p_url text) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  update recetas set foto_url = null where id = p_receta and autor_id = app.user_id() and foto_url = p_url;
  return found;
end $$;
