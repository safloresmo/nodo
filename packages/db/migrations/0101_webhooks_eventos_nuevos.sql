-- Tres avisos más para los webhooks: tarea hecha, cargo pagado y fallo de una sincronización.
alter table webhook_endpoints drop constraint webhook_endpoints_eventos_check;
alter table webhook_endpoints add constraint webhook_endpoints_eventos_check
  check (cardinality(eventos) between 1 and 7 and eventos <@ array['creado', 'cambiado', 'archivado', 'vence', 'tarea_hecha', 'cargo_pagado', 'sync_fallo']);

-- Tarea hecha y cargo pagado salen del libro, igual que los avisos de registros.
create or replace function app.schedule_webhook_jobs(p_now timestamptz) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is not null then raise exception 'solo el proceso de trabajos' using errcode = '42501'; end if;
  insert into jobs (kind, user_id, key, run_at)
  select 'webhook_leer', e.user_id, 'leer:' || e.id || ':' || gen_random_uuid(), p_now
  from webhook_endpoints e
  where e.disabled_at is null and e.secret_enc is not null and app.account_active(e.user_id)
    and ((e.eventos && array['creado', 'cambiado', 'archivado', 'tarea_hecha', 'cargo_pagado']
          and exists (select 1 from ledger l where l.area_id = e.area_id and l.target_type = 'record' and l.at >= e.since and (e.last_ledger is null or l.id > e.last_ledger)))
         or ('vence' = any (e.eventos) and (e.checked_at is null or e.checked_at <= p_now - interval '1 hour')))
    and not exists (select 1 from jobs j where j.kind = 'webhook_leer' and j.user_id = e.user_id and j.key like 'leer:' || e.id || ':%' and j.state in ('pending', 'running'))
  on conflict (kind, user_id, key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Un fallo de sincronización avisa una sola vez: al primer fallo seguido y cuando la conexión pasa a «con error»,
-- no en cada reintento. La entrega se deja aquí mismo, con la llave de la conexión, a los webhooks de su área.
create or replace function app.connection_sync_result(p_id uuid, p_ok boolean, p_position jsonb, p_error text, p_max_failures integer) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c connections; avisar boolean; nuevo text; e record; d uuid;
begin
  select * into c from connections where id = p_id and user_id = app.user_id() and status <> 'desconectada' for update;
  if not found or (app.key_id() is not null and c.key_id is distinct from app.key_id()) then raise exception 'conexión no encontrada' using errcode = 'P0002'; end if;
  if p_ok then
    update connections set failures = 0, last_error = null, status = case when status = 'reautorizar' then status else 'activa' end, last_sync_at = now(), position = coalesce(p_position, position) where id = p_id;
  else
    nuevo := case when c.status = 'reautorizar' then c.status when c.failures + 1 >= p_max_failures then 'con_error' else c.status end;
    update connections set failures = failures + 1, last_error = left(p_error, 300), status = nuevo where id = p_id;
    avisar := c.failures = 0 or (nuevo = 'con_error' and c.status <> 'con_error');
    if avisar and c.area_id is not null then
      for e in select id, user_id from webhook_endpoints
               where area_id = c.area_id and user_id = c.user_id and disabled_at is null and secret_enc is not null and 'sync_fallo' = any (eventos) and app.account_active(user_id) loop
        insert into webhook_deliveries (endpoint_id, clave, evento, meta)
        values (e.id, 'sync:' || p_id || ':' || (extract(epoch from clock_timestamp()) * 1000)::bigint, 'sincronizacion.fallo',
                jsonb_build_object('ocurrido', now(), 'conexion', jsonb_build_object('id', p_id, 'servicio', c.connector_id, 'nombre', c.name), 'fallos', c.failures + 1, 'estado', nuevo, 'error', left(p_error, 200)))
        on conflict (endpoint_id, clave) do nothing returning id into d;
        if d is not null then insert into jobs (kind, user_id, key, run_at, max_attempts) values ('webhook', e.user_id, 'entrega:' || d, now(), 5); end if;
      end loop;
    end if;
  end if;
end $$;
