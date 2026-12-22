-- Cuentas entre amigos (Finanzas): un viaje, una cena o un depa con gente que no tiene cuenta en Nodo.
-- Solo añade. Tres cosas:
--   1. Las reglas de sus colecciones, para que ninguna vía de escritura deje partes que no suman el gasto, personas ajenas al grupo, un pago de más
--      ni un movimiento de tus cuentas que el grupo todavía necesita. Los errores propios llevan el SQLSTATE NI001 (invalido).
--   2. El enlace público (friend_links) y los avisos de «ya le pagué» (friend_notices). El token es aleatorio y solo se guarda su hash; no es una llave
--      de agente y no abre nada de la API. Quien lo tiene lee SOLO esa cuenta (app.friend_public_view) y solo puede dejar un aviso pendiente
--      (app.friend_notice_add): ninguna tabla se abre al público, todo pasa por esas funciones.
--   3. La foto del grupo usa el camino del ticket (0054): la misma tabla, el mismo tope y la misma limpieza.

-- ---------------------------------------------------------------- reglas de las colecciones

create function app.check_amigos_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; g record; col uuid;
  fecha constant text := '^\d{4}-\d{2}-\d{2}$';
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'finanzas' or c.key not in ('grupos', 'grupo_personas', 'grupo_gastos', 'grupo_partes', 'grupo_pagos') then return new; end if;
  if new.archived then return new; end if;

  if c.key = 'grupos' then
    if length(btrim(coalesce(d ->> 'nombre', ''))) not between 1 and 40 then
      raise exception 'el nombre del grupo lleva de 1 a 40 letras' using errcode = 'NI001';
    end if;
    if ((d ->> 'desde') is not null and (d ->> 'desde') !~ fecha) or ((d ->> 'hasta') is not null and (d ->> 'hasta') !~ fecha) then
      raise exception 'las fechas del grupo van como AAAA-MM-DD' using errcode = 'NI001';
    end if;
    if (d ->> 'desde') is not null and (d ->> 'hasta') is not null and (d ->> 'hasta') < (d ->> 'desde') then
      raise exception 'el grupo no puede terminar antes de empezar' using errcode = 'NI001';
    end if;
    if length(coalesce(d ->> 'nota', '')) > 500 then
      raise exception 'la nota del grupo lleva hasta 500 letras' using errcode = 'NI001';
    end if;
    if not exists (select 1 from records r join collections cc on cc.id = r.collection_id
                   where r.id = (d ->> 'cuenta')::uuid and r.area_id = new.area_id and not r.archived and cc.key = 'cuentas' and cc.owner_module = 'finanzas'
                     and r.data ->> 'clase' = 'prestamo' and r.data ->> 'moneda' = 'MXN') then
      raise exception 'la cuenta del grupo es un préstamo en pesos de esta área' using errcode = 'NI001';
    end if;
    return new;
  end if;

  select r.* into g from records r where r.id = (d ->> 'grupo')::uuid and r.area_id = new.area_id and not r.archived
    and r.collection_id = (select id from collections where area_id = new.area_id and owner_module = 'finanzas' and key = 'grupos' and not archived);
  if not found then
    raise exception 'el grupo no existe, está archivado o es de otra área' using errcode = 'NI001';
  end if;

  if c.key = 'grupo_personas' then
    if length(btrim(coalesce(d ->> 'nombre', ''))) not between 1 and 30 then
      raise exception 'el nombre de una persona lleva de 1 a 30 letras' using errcode = 'NI001';
    end if;
    if jsonb_typeof(d -> 'numero') <> 'number' or (d ->> 'numero') !~ '^[0-9]+$' or (d ->> 'numero')::int not between 1 and 20 then
      raise exception 'el número de una persona va del 1 al 20' using errcode = 'NI001';
    end if;
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id and r.data ->> 'grupo' = d ->> 'grupo'
               and lower(btrim(r.data ->> 'nombre')) = lower(btrim(d ->> 'nombre'))) then
      raise exception 'dos personas del grupo no pueden llamarse igual' using errcode = 'NI001';
    end if;
    if coalesce((d ->> 'tuyo')::boolean, false) and exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
                                                           and r.data ->> 'grupo' = d ->> 'grupo' and coalesce((r.data ->> 'tuyo')::boolean, false)) then
      raise exception 'solo una persona del grupo eres tú' using errcode = 'NI001';
    end if;
    return new;
  end if;

  select id into col from collections where area_id = new.area_id and owner_module = 'finanzas' and key = 'grupo_personas' and not archived;

  if c.key = 'grupo_gastos' then
    if length(btrim(coalesce(d ->> 'concepto', ''))) not between 1 and 60 then
      raise exception 'el gasto lleva un concepto de 1 a 60 letras' using errcode = 'NI001';
    end if;
    if jsonb_typeof(d -> 'monto') <> 'number' or (d ->> 'monto') !~ '^[0-9]+$' or (d ->> 'monto')::numeric < 1 or (d ->> 'monto')::numeric > 10000000000 then
      raise exception 'el monto del gasto es un entero de centavos mayor que cero' using errcode = 'NI001';
    end if;
    if (d ->> 'fecha') is null or (d ->> 'fecha') !~ fecha then
      raise exception 'el gasto lleva su día AAAA-MM-DD' using errcode = 'NI001';
    end if;
    if (d ->> 'division') not in ('igual', 'partes', 'consumo') then
      raise exception 'un gasto se divide por igual, por partes o por consumo' using errcode = 'NI001';
    end if;
    if not exists (select 1 from records r where r.id = (d ->> 'pago')::uuid and r.collection_id = col and not r.archived and r.data ->> 'grupo' = d ->> 'grupo') then
      raise exception 'quien pagó no es una persona de este grupo' using errcode = 'NI001';
    end if;
    return new;
  end if;

  if c.key = 'grupo_partes' then
    if jsonb_typeof(d -> 'monto') <> 'number' or (d ->> 'monto') !~ '^[0-9]+$' then
      raise exception 'lo que le toca a una persona es un entero de centavos, cero o más' using errcode = 'NI001';
    end if;
    if not exists (select 1 from records r where r.id = (d ->> 'persona')::uuid and r.collection_id = col and not r.archived and r.data ->> 'grupo' = d ->> 'grupo') then
      raise exception 'esa persona no es del grupo' using errcode = 'NI001';
    end if;
    if not exists (select 1 from records r where r.id = (d ->> 'gasto')::uuid and r.collection_id = (select id from collections where area_id = new.area_id and owner_module = 'finanzas' and key = 'grupo_gastos' and not archived)
                   and not r.archived and r.data ->> 'grupo' = d ->> 'grupo') then
      raise exception 'ese gasto no es de este grupo' using errcode = 'NI001';
    end if;
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id and r.data ->> 'gasto' = d ->> 'gasto' and r.data ->> 'persona' = d ->> 'persona') then
      raise exception 'una persona entra una sola vez en un gasto' using errcode = 'NI001';
    end if;
    return new;
  end if;

  -- un pago entre dos personas del grupo
  if jsonb_typeof(d -> 'monto') <> 'number' or (d ->> 'monto') !~ '^[0-9]+$' or (d ->> 'monto')::numeric < 1 or (d ->> 'monto')::numeric > 10000000000 then
    raise exception 'el monto de un pago es un entero de centavos mayor que cero' using errcode = 'NI001';
  end if;
  if (d ->> 'de') = (d ->> 'a') then
    raise exception 'nadie se paga a sí mismo' using errcode = 'NI001';
  end if;
  if (select count(*) from records r where r.id in ((d ->> 'de')::uuid, (d ->> 'a')::uuid) and r.collection_id = col and not r.archived and r.data ->> 'grupo' = d ->> 'grupo') <> 2 then
    raise exception 'quien paga y quien recibe son personas de este grupo' using errcode = 'NI001';
  end if;
  if (d ->> 'fecha') is null or (d ->> 'fecha') !~ fecha then
    raise exception 'el pago lleva su día AAAA-MM-DD' using errcode = 'NI001';
  end if;
  if jsonb_typeof(d -> 'movido') = 'number' and ((d ->> 'movido') !~ '^[0-9]+$' or (d ->> 'movido')::numeric > (d ->> 'monto')::numeric) then
    raise exception 'lo que se movió en tus cuentas no pasa del pago' using errcode = 'NI001';
  end if;
  return new;
end $$;
create trigger records_5_amigos before insert or update on records for each row execute function app.check_amigos_record();

-- Al confirmar: las partes de un gasto suman exactamente su monto y los números de las personas van del 1 al total sin saltos.
create function app.check_amigos_sumas() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record; gasto uuid; g record; suma numeric; n int; distintos int; maximo int; grupo text; partes uuid;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'finanzas' then return null; end if;
  if c.key = 'grupo_personas' then
    grupo := new.data ->> 'grupo';
    select count(*), count(distinct (r.data ->> 'numero')::int), coalesce(max((r.data ->> 'numero')::int), 0) into n, distintos, maximo
      from records r where r.collection_id = new.collection_id and not r.archived and r.data ->> 'grupo' = grupo;
    if n > 0 and (distintos <> n or maximo <> n) then
      raise exception 'los números de las personas van del 1 al total, sin repetirse' using errcode = 'NI001';
    end if;
    return null;
  end if;
  if c.key = 'grupo_gastos' then gasto := new.id;
  elsif c.key = 'grupo_partes' then gasto := (new.data ->> 'gasto')::uuid;
  else return null;
  end if;
  select id into partes from collections where area_id = new.area_id and owner_module = 'finanzas' and key = 'grupo_partes' and not archived;
  select * into g from records r where r.id = gasto;
  if not found or g.archived then
    if exists (select 1 from records r where not r.archived and r.collection_id = partes and r.data ->> 'gasto' = gasto::text) then
      raise exception 'un gasto archivado no deja partes vivas' using errcode = 'NI001';
    end if;
    return null;
  end if;
  select coalesce(sum((r.data ->> 'monto')::numeric), 0), count(*) into suma, n from records r
    where not r.archived and r.collection_id = partes and r.data ->> 'gasto' = gasto::text;
  if n = 0 or suma <> (g.data ->> 'monto')::numeric then
    raise exception 'las partes de un gasto suman lo que costó (% contra % centavos)', suma, g.data ->> 'monto' using errcode = 'NI001';
  end if;
  return null;
end $$;
create constraint trigger records_6_amigos_sumas after insert or update on records
  deferrable initially deferred for each row
  when (new.data ? 'grupo')
  execute function app.check_amigos_sumas();

-- Un movimiento de tus cuentas del que vive un gasto o un pago no se archiva por su lado: se quita el gasto o el pago, que lo lleva consigo.
create function app.check_amigos_movimiento() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'finanzas' or c.key <> 'movimientos' then return null; end if;
  if exists (select 1 from records r join collections rc on rc.id = r.collection_id
             where rc.owner_module = 'finanzas' and rc.key in ('grupo_gastos', 'grupo_pagos') and not r.archived and r.area_id = new.area_id
               and new.id::text in (r.data ->> 'mov_gasto', r.data ->> 'mov_banco', r.data ->> 'mov_grupo')) then
    raise exception 'ese movimiento es de una cuenta entre amigos: quita o deshaz el gasto o el pago que lo anotó' using errcode = 'NI001';
  end if;
  return null;
end $$;
create constraint trigger records_7_amigos_movimiento after update on records
  deferrable initially deferred for each row
  when (new.archived and not old.archived)
  execute function app.check_amigos_movimiento();

create index records_finanzas_grupo on records ((data ->> 'grupo')) where data ? 'grupo' and not archived;
create index records_finanzas_grupo_gasto on records ((data ->> 'gasto')) where data ? 'gasto' and data ? 'persona' and not archived;

-- ---------------------------------------------------------------- lo que cada quien lleva

-- Lo que cada persona de un grupo tiene a favor (positivo) o debe (negativo): lo que puso, menos lo que le tocaba, más lo que pagó y menos lo que recibió.
-- Es interna: la usan las funciones de abajo, que ya comprobaron de quién es el grupo.
create function app.friend_balances(p_group uuid) returns table (numero integer, saldo bigint)
language sql stable security definer set search_path = public, pg_temp
as $$
  with g as (select r.area_id from records r where r.id = p_group),
  col as (select c.key, c.id from collections c, g where c.area_id = g.area_id and c.owner_module = 'finanzas' and not c.archived and c.key in ('grupo_personas', 'grupo_gastos', 'grupo_partes', 'grupo_pagos')),
  personas as (select r.id, (r.data ->> 'numero')::int as numero from records r where r.collection_id = (select id from col where key = 'grupo_personas') and not r.archived and r.data ->> 'grupo' = p_group::text),
  puesto as (select (r.data ->> 'pago')::uuid as persona, sum((r.data ->> 'monto')::bigint) as v from records r
             where r.collection_id = (select id from col where key = 'grupo_gastos') and not r.archived and r.data ->> 'grupo' = p_group::text group by 1),
  tocaba as (select (r.data ->> 'persona')::uuid as persona, sum((r.data ->> 'monto')::bigint) as v from records r
             where r.collection_id = (select id from col where key = 'grupo_partes') and not r.archived and r.data ->> 'grupo' = p_group::text group by 1),
  pago as (select (r.data ->> 'de')::uuid as persona, sum((r.data ->> 'monto')::bigint) as v from records r
           where r.collection_id = (select id from col where key = 'grupo_pagos') and not r.archived and r.data ->> 'grupo' = p_group::text group by 1),
  cobro as (select (r.data ->> 'a')::uuid as persona, sum((r.data ->> 'monto')::bigint) as v from records r
            where r.collection_id = (select id from col where key = 'grupo_pagos') and not r.archived and r.data ->> 'grupo' = p_group::text group by 1)
  select p.numero, (coalesce(a.v, 0) - coalesce(b.v, 0) + coalesce(c.v, 0) - coalesce(d.v, 0))::bigint
  from personas p left join puesto a on a.persona = p.id left join tocaba b on b.persona = p.id left join pago c on c.persona = p.id left join cobro d on d.persona = p.id
  order by p.numero
$$;
revoke execute on function app.friend_balances(uuid) from public;

-- ---------------------------------------------------------------- el enlace público y los avisos

create table friend_links (
  id           uuid primary key default uuidv7(),
  workspace_id uuid not null,
  area_id      uuid not null,
  owner_id     uuid not null references profiles (user_id) on delete cascade,
  group_id     uuid not null references records (id) on delete cascade,
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  prefix       text not null,
  -- si quienes abren el enlace pueden avisar que ya pagaron
  notices      boolean not null default true,
  -- el día en que quedaron a mano; 30 días después el enlace deja de abrir. Null mientras alguien deba algo.
  settled_at   timestamptz,
  created_at   timestamptz not null default now(),
  revoked_at   timestamptz,
  last_used_at timestamptz,
  opens        integer not null default 0,
  foreign key (area_id, workspace_id) references areas (id, workspace_id) on update cascade on delete cascade
);
create index friend_links_group on friend_links (group_id);
create index friend_links_owner on friend_links (owner_id);

create table friend_notices (
  id           uuid primary key default uuidv7(),
  workspace_id uuid not null,
  area_id      uuid not null,
  link_id      uuid not null references friend_links (id) on delete cascade,
  group_id     uuid not null references records (id) on delete cascade,
  from_n       integer not null check (from_n between 1 and 20),
  to_n         integer not null check (to_n between 1 and 20 and to_n <> from_n),
  amount       bigint not null check (amount between 1 and 10000000000),
  created_at   timestamptz not null default now(),
  foreign key (area_id, workspace_id) references areas (id, workspace_id) on update cascade on delete cascade
);
-- un aviso pendiente por pareja y grupo
create unique index friend_notices_pair on friend_notices (group_id, from_n, to_n);
create index friend_notices_link on friend_notices (link_id);

alter table friend_links enable row level security;
alter table friend_links force row level security;
alter table friend_notices enable row level security;
alter table friend_notices force row level security;

-- Quien comparte (con permiso de escribir en el área) crea su enlace; solo él lo ve y lo apaga. Una llave de agente no ve nada de esto.
grant select, insert, update (notices, revoked_at) on friend_links to nodo_app;
create policy friend_links_read on friend_links for select using (owner_id = app.user_id() and app.key_id() is null);
create policy friend_links_add on friend_links for insert
  with check (owner_id = app.user_id() and app.key_id() is null and app.can(area_id, 'write')
              and exists (select 1 from records r where r.id = group_id and r.area_id = friend_links.area_id and not r.archived));
create policy friend_links_edit on friend_links for update using (owner_id = app.user_id() and app.key_id() is null) with check (owner_id = app.user_id() and app.key_id() is null);

-- Los avisos los ven y los resuelven las personas que escriben en el área; nadie los crea desde aquí: solo app.friend_notice_add.
grant select, delete on friend_notices to nodo_app;
create policy friend_notices_read on friend_notices for select using (app.key_id() is null and app.can(area_id, 'write'));
create policy friend_notices_remove on friend_notices for delete using (app.key_id() is null and app.can(area_id, 'write'));

-- El enlace vigente de ese hash, o nada: un token falso, uno apagado, uno de una persona que ya no escribe en el área, de una cuenta cerrada o de un grupo
-- archivado dan exactamente lo mismo (nada). Es interna.
create function app.friend_link_live(p_hash text) returns friend_links
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare l friend_links;
begin
  select * into l from friend_links where token_hash = p_hash and revoked_at is null;
  if not found or not app.account_active(l.owner_id) then return null; end if;
  if not exists (select 1 from records r where r.id = l.group_id and not r.archived and r.area_id = l.area_id) then return null; end if;
  if not exists (
    select 1 from areas a join memberships m on m.workspace_id = a.workspace_id and m.user_id = l.owner_id
    where a.id = l.area_id and not a.archived
      and (m.role in ('owner', 'admin') or exists (select 1 from area_grants g where g.area_id = a.id and g.user_id = m.user_id and g.level >= 'write'))
  ) then return null; end if;
  return l;
end $$;
revoke execute on function app.friend_link_live(text) from public;

-- Marca (o desmarca) el día en que un grupo quedó a mano, según lo que lleva cada quien ahora. Interna.
create function app.friend_mark_settled(p_group uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare a_mano boolean;
begin
  select coalesce(bool_and(saldo = 0), false) and exists (
    select 1 from records r join collections c on c.id = r.collection_id
    where r.data ->> 'grupo' = p_group::text and c.key = 'grupo_gastos' and c.owner_module = 'finanzas' and not r.archived)
  into a_mano from app.friend_balances(p_group);
  update friend_links set settled_at = case when a_mano then coalesce(settled_at, now()) else null end
  where group_id = p_group and (settled_at is not null) is distinct from a_mano;
  return a_mano;
end $$;
revoke execute on function app.friend_mark_settled(uuid) from public;

-- Lo que llama la acción de quien escribe tras cada cambio del grupo.
create function app.friend_settle_check(p_group uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if app.user_id() is null then raise exception 'sin actor' using errcode = '42501'; end if;
  if not exists (select 1 from records r where r.id = p_group and app.can(r.area_id, 'write')) then return false; end if;
  return app.friend_mark_settled(p_group);
end $$;

-- Para /c/<token>: lo que ve quien abre el enlace, y nada más. Personas, gastos, partes y pagos con números de orden (nunca ids de registros), el nombre de
-- quien comparte tal como lo escribió en el grupo, y los avisos pendientes por pareja. Sin correo, cuentas, saldos, área ni otros grupos. Devuelve null si el
-- enlace no vale (falso, apagado, vencido o de un grupo que ya no está), sin decir cuál.
create function app.friend_public_view(p_hash text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare l friend_links; g records; salida jsonb; a_mano boolean;
begin
  l := app.friend_link_live(p_hash);
  if l.id is null then return null; end if;
  a_mano := app.friend_mark_settled(l.group_id);
  select * into l from friend_links where id = l.id;
  if l.settled_at is not null and l.settled_at < now() - interval '30 days' then return null; end if;
  select * into g from records where id = l.group_id;
  select jsonb_build_object(
    'nombre', g.data ->> 'nombre',
    'desde', g.data ->> 'desde',
    'hasta', g.data ->> 'hasta',
    'nota', g.data ->> 'nota',
    'avisos', l.notices,
    'foto', exists (select 1 from tickets t where t.registro_id = g.id),
    'a_mano', a_mano,
    'personas', coalesce((select jsonb_agg(jsonb_build_object('n', (r.data ->> 'numero')::int, 'nombre', r.data ->> 'nombre', 'organiza', coalesce((r.data ->> 'tuyo')::boolean, false)) order by (r.data ->> 'numero')::int)
                          from records r join collections c on c.id = r.collection_id
                          where c.key = 'grupo_personas' and c.owner_module = 'finanzas' and c.area_id = g.area_id and not r.archived and r.data ->> 'grupo' = g.id::text), '[]'::jsonb),
    'gastos', coalesce((select jsonb_agg(jsonb_build_object(
                'concepto', x.data ->> 'concepto', 'monto', (x.data ->> 'monto')::bigint, 'fecha', x.data ->> 'fecha', 'division', x.data ->> 'division',
                'compartido', (x.data ->> 'compartido')::bigint,
                'pago', (select (p.data ->> 'numero')::int from records p where p.id = (x.data ->> 'pago')::uuid),
                'partes', coalesce((select jsonb_agg(jsonb_build_object('n', (p.data ->> 'numero')::int, 'monto', (q.data ->> 'monto')::bigint, 'unidades', (q.data ->> 'unidades')::int, 'pedido', (q.data ->> 'pedido')::bigint) order by (p.data ->> 'numero')::int)
                                    from records q join records p on p.id = (q.data ->> 'persona')::uuid
                                    where q.collection_id = (select id from collections where area_id = g.area_id and owner_module = 'finanzas' and key = 'grupo_partes' and not archived)
                                      and not q.archived and q.data ->> 'gasto' = x.id::text), '[]'::jsonb)
              ) order by x.data ->> 'fecha', x.id)
              from records x join collections c on c.id = x.collection_id
              where c.key = 'grupo_gastos' and c.owner_module = 'finanzas' and c.area_id = g.area_id and not x.archived and x.data ->> 'grupo' = g.id::text), '[]'::jsonb),
    'pagos', coalesce((select jsonb_agg(jsonb_build_object('de', (pd.data ->> 'numero')::int, 'a', (pa.data ->> 'numero')::int, 'monto', (x.data ->> 'monto')::bigint, 'fecha', x.data ->> 'fecha') order by x.data ->> 'fecha', x.id)
              from records x join collections c on c.id = x.collection_id
              join records pd on pd.id = (x.data ->> 'de')::uuid join records pa on pa.id = (x.data ->> 'a')::uuid
              where c.key = 'grupo_pagos' and c.owner_module = 'finanzas' and c.area_id = g.area_id and not x.archived and x.data ->> 'grupo' = g.id::text), '[]'::jsonb),
    'pendientes', coalesce((select jsonb_agg(jsonb_build_object('de', n.from_n, 'a', n.to_n) order by n.from_n, n.to_n) from friend_notices n where n.group_id = g.id), '[]'::jsonb)
  ) into salida;
  return salida;
end $$;

-- «Ya le pagué»: lo único que escribe quien abre el enlace. Solo deja un aviso pendiente (sin texto, sin monto elegido por quien avisa): la persona que
-- comparte lo confirma en Nodo, y hasta entonces ningún saldo cambia. Responde 'ok', 'repetido' (ya había uno pendiente de esa pareja),
-- 'apagado' (el enlace no admite avisos), 'limite' (demasiados pendientes), 'invalido' (la pareja o el monto no cuadran con lo que se debe)
-- o 'no_existe' (el enlace no vale). El monto es lo que propone el servidor y aquí se limita a lo que de verdad debe quien paga y le deben a quien recibe.
create function app.friend_notice_add(p_hash text, p_from integer, p_to integer, p_amount bigint) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare l friend_links; debe bigint; le_deben bigint; hecho integer;
begin
  l := app.friend_link_live(p_hash);
  if l.id is null then return 'no_existe'; end if;
  perform pg_advisory_xact_lock(hashtextextended('friend:' || l.group_id::text, 0));
  select * into l from friend_links where id = l.id;
  if l.settled_at is not null and l.settled_at < now() - interval '30 days' then return 'no_existe'; end if;
  if not l.notices then return 'apagado'; end if;
  if p_from is null or p_to is null or p_amount is null or p_from = p_to or p_from not between 1 and 20 or p_to not between 1 and 20 or p_amount < 1 then return 'invalido'; end if;
  select saldo into debe from app.friend_balances(l.group_id) where numero = p_from;
  select saldo into le_deben from app.friend_balances(l.group_id) where numero = p_to;
  if debe is null or le_deben is null or debe >= 0 or le_deben <= 0 or p_amount > -debe or p_amount > le_deben then return 'invalido'; end if;
  if (select count(*) from friend_notices where group_id = l.group_id) >= 20 then return 'limite'; end if;
  insert into friend_notices (workspace_id, area_id, link_id, group_id, from_n, to_n, amount) values (l.workspace_id, l.area_id, l.id, l.group_id, p_from, p_to, p_amount)
  on conflict (group_id, from_n, to_n) do nothing;
  get diagnostics hecho = row_count;
  return case when hecho = 1 then 'ok' else 'repetido' end;
end $$;

-- Una apertura del enlace: cuántas veces y cuándo fue la última, sin nada de quien lo abre.
create function app.friend_link_open(p_hash text) returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update friend_links set opens = opens + 1, last_used_at = now() where token_hash = p_hash and revoked_at is null;
end $$;

-- La foto del grupo, solo con un enlace vigente y solo la de su grupo.
create function app.friend_public_photo(p_hash text) returns table (huella text, tipo text, datos bytea)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare l friend_links;
begin
  l := app.friend_link_live(p_hash);
  if l.id is null then return; end if;
  if l.settled_at is not null and l.settled_at < now() - interval '30 days' then return; end if;
  return query select i.huella, i.tipo, i.datos from tickets t join imagenes i on i.huella = t.huella where t.registro_id = l.group_id;
end $$;

-- ---------------------------------------------------------------- la foto del grupo

create or replace function app.ticket_poner(p_registro uuid, p_tipo text, p_ancho integer, p_alto integer, p_datos bytea, p_tope bigint) returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := app.user_id(); h text := encode(sha256(p_datos), 'hex'); r records; usado bigint; ya boolean;
begin
  if me is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('imagenes:' || me::text, 35));
  select * into r from records where id = p_registro;
  if not found or r.archived or not app.can(r.area_id, 'read') then return 'no_existe'; end if;
  if not exists (select 1 from collections c where c.id = r.collection_id and ((c.owner_module = 'finanzas' and c.key in ('movimientos', 'grupos')) or (c.owner_module = 'auto' and c.key = 'autos') or (c.owner_module = 'salud' and c.key = 'medicinas'))) then return 'no_existe'; end if;
  if not app.can(r.area_id, 'write') then return 'sin_permiso'; end if;
  select h in (select app.fotos_de_persona(p_registro)) into ya;
  if not ya then
    select coalesce(sum(i.tamano), 0) into usado from imagenes i where i.huella in (select app.fotos_de_persona(p_registro));
    if usado + octet_length(p_datos) > p_tope then return 'cuota'; end if;
  end if;
  insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values (h, p_tipo, p_ancho, p_alto, octet_length(p_datos), p_datos) on conflict (huella) do nothing;
  insert into tickets (registro_id, user_id, huella) values (p_registro, me, h)
  on conflict (registro_id) do update set user_id = excluded.user_id, huella = excluded.huella, creada_en = now();
  return 'ok';
end $$;
