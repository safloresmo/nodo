-- Widgets de Nodo: además del enlace de un bloque, un enlace de una clase de la lista cerrada (los siete del iPhone),
-- atado a una persona y a un área (Tu día lee todas las suyas). Aditiva: los enlaces que ya existen no cambian.
-- «con_importes» y «con_medicinas» valen para los tamaños de inicio; en la pantalla de bloqueo el servidor nunca los manda.

alter table widgets add column clase text check (clase in ('puedes', 'dia', 'toma', 'pagos', 'super', 'comida', 'auto'));
alter table widgets add column con_importes boolean not null default false;
alter table widgets add column con_medicinas boolean not null default false;
alter table widgets alter column dashboard_id drop not null;
alter table widgets alter column block_id drop not null;
alter table widgets add constraint widgets_forma check (
  (clase is null and dashboard_id is not null and block_id is not null)
  or (clase is not null and dashboard_id is null and block_id is null)
);

drop function app.widget_for_token(text);
create function app.widget_for_token(p_hash text)
returns table (out_id uuid, out_key uuid, out_user uuid, out_dashboard uuid, out_block text, out_nombre text, out_area text,
               out_clase text, out_area_id uuid, out_importes boolean, out_medicinas boolean)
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
  out_clase := w.clase; out_area_id := w.area_id; out_importes := w.con_importes; out_medicinas := w.con_medicinas;
  return next;
end $$;
