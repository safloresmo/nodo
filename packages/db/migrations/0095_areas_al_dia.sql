-- Qué huella de su módulo aplicó la puesta al día automática en cada área. Solo la tocan las dos funciones de abajo.
create table area_al_dia (
  area_id uuid primary key references areas on delete cascade,
  huella  text not null check (length(huella) <= 64),
  hecha   timestamptz not null default now()
);
alter table area_al_dia enable row level security;
alter table area_al_dia force row level security;

-- A quién le toca la puesta al día: cada área viva cuya huella (por módulo; '' vale para los que no la traen) no es la ya aplicada.
-- El trabajo corre con la persona dueña del espacio, que define en todas sus áreas.
create function app.schedule_area_updates(p_now timestamptz, p_huellas jsonb) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  insert into jobs (kind, user_id, key, run_at)
  select 'area_al_dia', w.owner_id, a.id::text || ':' || h.v, p_now
  from areas a
  join workspaces w on w.id = a.workspace_id
  cross join lateral (select coalesce(p_huellas ->> a.module, p_huellas ->> '') as v) h
  left join area_al_dia d on d.area_id = a.id
  where not a.archived and a.module <> 'libre' and h.v is not null and d.huella is distinct from h.v
  on conflict (kind, user_id, key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Anota la huella aplicada; solo quien define el área (el trabajo corre como ella).
create function app.mark_area_updated(p_area uuid, p_huella text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null or not app.can(p_area, 'define') then raise exception 'sin permiso' using errcode = '42501'; end if;
  insert into area_al_dia (area_id, huella) values (p_area, p_huella)
  on conflict (area_id) do update set huella = excluded.huella, hecha = now();
end $$;
