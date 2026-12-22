-- Avisar cuando otra persona agrega algo al súper de una casa compartida. La primera alta programa, para cada persona con
-- acceso al área menos quien la hizo, un trabajo «aviso_altas» que sale 5 minutos después; lo que se agregue mientras tanto
-- entra en ese mismo aviso. La clave lleva el segundo en que empezó la ventana. No cambia tablas, permisos ni registros.
create function app.altas_avisar() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare ventana bigint := floor(extract(epoch from new.created_at));
begin
  if new.archived or coalesce(new.data ->> 'comprado', 'false') = 'true' then return new; end if;
  begin
    insert into jobs (kind, user_id, key, run_at)
    select 'aviso_altas', m.user_id, 'altas:casa:' || a.id || ':' || ventana, to_timestamp(ventana + 305)
    from collections c
    join areas a on a.id = c.area_id
    join memberships m on m.workspace_id = a.workspace_id
    where c.id = new.collection_id and c.key = 'super' and c.owner_module = 'casa' and a.module = 'casa'
      and not c.archived and not a.archived and m.user_id <> new.created_by
      and (m.role in ('owner', 'admin') or exists (select 1 from area_grants g where g.area_id = a.id and g.user_id = m.user_id))
      and exists (select 1 from push_subscriptions s where s.user_id = m.user_id)
      -- con una ventana abierta, esta alta ya va en ese aviso
      and not exists (select 1 from jobs j where j.kind = 'aviso_altas' and j.user_id = m.user_id
                        and j.key like 'altas:casa:' || a.id || ':%' and split_part(j.key, ':', 4)::bigint > ventana - 300)
    on conflict (kind, user_id, key) do nothing;
  exception when others then
    -- el aviso es un extra: un fallo aquí nunca impide guardar
    raise warning 'altas: no se pudo programar un aviso (%)', sqlstate;
  end;
  return new;
end $$;

create trigger records_altas after insert on records
  for each row when (new.data ? 'cosa') execute function app.altas_avisar();
