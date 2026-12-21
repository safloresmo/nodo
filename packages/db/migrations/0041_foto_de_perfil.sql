-- Una foto decorativa por cuenta. La API solo expone operaciones con actor de sesión.
create table fotos_de_perfil (
  user_id uuid primary key references profiles(user_id) on delete cascade,
  tipo text not null check (tipo in ('image/webp', 'image/jpeg')),
  huella text not null check (huella ~ '^[0-9a-f]{64}$'),
  datos bytea not null check (octet_length(datos) between 1 and 204800),
  cambiada_en timestamptz not null default now()
);
create table fotos_de_perfil_cambios (user_id uuid not null references profiles(user_id) on delete cascade, en timestamptz not null default now());
alter table fotos_de_perfil enable row level security;
alter table fotos_de_perfil force row level security;
alter table fotos_de_perfil_cambios enable row level security;
alter table fotos_de_perfil_cambios force row level security;
create policy foto_perfil_propietaria on fotos_de_perfil
  using (user_id = app.user_id() and app.key_id() is null)
  with check (user_id = app.user_id() and app.key_id() is null);
create policy foto_perfil_cambios_propietaria on fotos_de_perfil_cambios
  using (user_id = app.user_id() and app.key_id() is null)
  with check (user_id = app.user_id() and app.key_id() is null);
grant select, insert, update, delete on fotos_de_perfil to nodo_app;
grant select, insert on fotos_de_perfil_cambios to nodo_app;

create function app.foto_perfil_cambiar(p_tipo text, p_huella text, p_datos bytea) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare me uuid := app.user_id();
begin
  if me is null or app.key_id() is not null then raise exception 'sin permiso' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('foto-perfil:' || me::text, 41));
  delete from fotos_de_perfil_cambios where user_id=me and en<=now()-interval '1 hour';
  if exists(select 1 from fotos_de_perfil_cambios where user_id=me and en>now()-interval '1 hour') then return 'limite'; end if;
  insert into fotos_de_perfil_cambios(user_id) values(me);
  insert into fotos_de_perfil(user_id,tipo,huella,datos) values(me,p_tipo,p_huella,p_datos)
  on conflict(user_id) do update set tipo=excluded.tipo,huella=excluded.huella,datos=excluded.datos,cambiada_en=now();
  return 'ok';
end $$;

create function app.foto_perfil_quitar() returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare me uuid := app.user_id();
begin
  if me is null or app.key_id() is not null then raise exception 'sin permiso' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('foto-perfil:' || me::text, 41));
  delete from fotos_de_perfil_cambios where user_id=me and en<=now()-interval '1 hour';
  if exists(select 1 from fotos_de_perfil_cambios where user_id=me and en>now()-interval '1 hour') then return 'limite'; end if;
  if not exists(select 1 from fotos_de_perfil where user_id=me) then return 'ok'; end if;
  insert into fotos_de_perfil_cambios(user_id) values(me);
  delete from fotos_de_perfil where user_id = me;
  return 'ok';
end $$;

create function app.foto_perfil_de(p_usuario uuid) returns table(tipo text, huella text, datos bytea)
language sql stable security definer set search_path = public, pg_temp as $$
  select f.tipo, f.huella, f.datos from fotos_de_perfil f
  where f.user_id = p_usuario and app.user_id() is not null and app.key_id() is null
    and (f.user_id = app.user_id() or exists (
      select 1 from memberships mia join memberships mella using(workspace_id)
      where mia.user_id = app.user_id() and mella.user_id = p_usuario
    ) or exists (
      select 1 from area_grants ga join area_grants gb using(area_id)
      where ga.user_id = app.user_id() and gb.user_id = p_usuario
    ));
$$;
