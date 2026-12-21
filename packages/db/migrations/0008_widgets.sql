-- Enlaces de widget: una llave de clase «widget», de solo lectura y atada a un bloque de un tablero.
-- Es una fila de agent_keys (hash, caducidad, revocación y tope por área ya existen) más una fila de widgets
-- que dice a qué bloque sirve. Solo el punto público /w/<token> la usa; en la API y en /mcp no sirve.

alter table agent_keys drop constraint agent_keys_kind_check;
alter table agent_keys add constraint agent_keys_kind_check check (kind in ('llave', 'oauth', 'widget'));
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'agent_keys'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ~ 'token_hash' loop
    execute format('alter table agent_keys drop constraint %I', c.conname);
  end loop;
end $$;
alter table agent_keys add constraint agent_keys_secret_check
  check ((kind in ('llave', 'widget')) = (token_hash is not null and prefix is not null));

create table widgets (
  id           uuid primary key default uuidv7(),
  workspace_id uuid not null,
  area_id      uuid not null,
  owner_id     uuid not null references profiles (user_id),
  dashboard_id uuid not null references dashboards,
  -- el id del bloque dentro de la definición del tablero
  block_id     text not null,
  nombre       text not null check (length(btrim(nombre)) between 1 and 60),
  key_id       uuid not null unique references agent_keys,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  uses         integer not null default 0,
  foreign key (area_id, workspace_id) references areas (id, workspace_id)
);
create index widgets_owner on widgets (owner_id);

alter table widgets enable row level security;
alter table widgets force row level security;
grant select, insert, delete on widgets to nodo_app;
create policy widgets_read on widgets for select using (owner_id = app.user_id() and app.key_id() is null);
create policy widgets_add on widgets for insert
  with check (owner_id = app.user_id() and app.key_id() is null and app.can(area_id, 'read'));
create policy widgets_remove on widgets for delete using (owner_id = app.user_id() and app.key_id() is null);

-- Una llave de API y MCP nunca es un widget, aunque su texto lo pareciera.
create or replace function app.key_for_token(p_hash text) returns table (out_key uuid, out_user uuid)
language plpgsql security definer set search_path = public, pg_temp
as $$
declare k agent_keys;
begin
  select * into k from agent_keys
  where token_hash = p_hash and kind = 'llave' and revoked_at is null and (expires_at is null or expires_at > now());
  if not found then return; end if;
  if k.last_used_at is null or k.last_used_at < now() - interval '1 minute' then
    update agent_keys set last_used_at = now() where id = k.id;
  end if;
  out_key := k.id;
  out_user := k.user_id;
  return next;
end $$;

-- Para /w/<token>, antes de que haya actor: el widget de un enlace vigente y nada más. Anota el uso
-- (como mucho una vez por minuto). Un enlace falso, caducado o revocado no devuelve filas.
create function app.widget_for_token(p_hash text)
returns table (out_id uuid, out_key uuid, out_user uuid, out_dashboard uuid, out_block text, out_nombre text, out_area text)
language plpgsql security definer set search_path = public, pg_temp
as $$
declare w widgets; k agent_keys;
begin
  select * into k from agent_keys
  where token_hash = p_hash and kind = 'widget' and revoked_at is null and (expires_at is null or expires_at > now());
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
