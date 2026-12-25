-- Un webhook puede avisar solo de ciertas colecciones del área (por su clave); sin lista, de todas.
alter table webhook_endpoints add column colecciones text[]
  check (colecciones is null or (cardinality(colecciones) between 1 and 20 and array_position(colecciones, null) is null));
grant select (colecciones), insert (colecciones) on webhook_endpoints to nodo_app;

drop function app.webhook_cursor(uuid);
create function app.webhook_cursor(p_id uuid)
returns table (out_area uuid, out_eventos text[], out_contenido boolean, out_since timestamptz, out_ledger uuid, out_checked timestamptz, out_colecciones text[])
language sql stable security definer set search_path = public, pg_temp
as $$
  select e.area_id, e.eventos, e.con_contenido, e.since, e.last_ledger, e.checked_at, e.colecciones
  from webhook_endpoints e
  where e.id = p_id and e.user_id = app.user_id() and (app.key_id() is null or e.key_id = app.key_id())
    and e.disabled_at is null and app.account_active(e.user_id)
$$;
grant execute on function app.webhook_cursor(uuid) to nodo_app;
