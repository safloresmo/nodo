-- Relaciones entre registros, colecciones de un módulo y las invariantes del dinero.
-- Todo lo que sigue corre dentro de la base para que ninguna escritura, la genérica incluida,
-- pueda dejar un saldo o una operación a medias. Los errores propios llevan el SQLSTATE NI001
-- y la capa de dominio los traduce a «invalido» con su mensaje.

-- Las colecciones de un módulo (null: las del usuario): no se archivan, no cambian de clave
-- y sus campos propios no cambian; se les pueden añadir campos.
alter table collections add column owner_module text;

create function app.check_collection_owner() returns trigger
language plpgsql
as $$
declare k text;
begin
  if old.owner_module is null then return new; end if;
  if new.owner_module is distinct from old.owner_module or new.key <> old.key then
    raise exception 'la colección «%» es de un módulo: no cambia de clave', old.key using errcode = 'NI001';
  end if;
  if new.archived and not old.archived then
    raise exception 'la colección «%» es de un módulo: no se archiva', old.key using errcode = 'NI001';
  end if;
  for k in select jsonb_object_keys(old.schema -> 'campos') loop
    if (new.schema -> 'campos' -> k) is distinct from (old.schema -> 'campos' -> k) then
      raise exception 'el campo «%» es de un módulo y no se puede cambiar; sí se pueden añadir campos', k using errcode = 'NI001';
    end if;
  end loop;
  return new;
end $$;
create trigger collections_owner before update on collections for each row execute function app.check_collection_owner();

-- Un campo «relacion» apunta a un registro vivo de la colección que dice, en la misma área.
-- Se revisa al crear, al cambiar el campo y al restaurar. El registro apuntado se lee con
-- FOR SHARE: así archivarlo no se cruza con quien lo está usando.
create function app.check_relations() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare f record; v text; t record; again boolean;
begin
  again := tg_op = 'UPDATE' and old.archived and not new.archived;
  for f in
    select e.key, e.value ->> 'coleccion' as target
    from collections c, jsonb_each(c.schema -> 'campos') e
    where c.id = new.collection_id and e.value ->> 'tipo' = 'relacion'
  loop
    v := new.data ->> f.key;
    continue when v is null;
    continue when tg_op = 'UPDATE' and not again and (old.data ->> f.key) is not distinct from v;
    if v !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'el campo «%» debe ser el id de un registro de «%»', f.key, f.target using errcode = 'NI001';
    end if;
    select r.area_id, r.archived, c2.key as ckey into t
    from records r join collections c2 on c2.id = r.collection_id
    where r.id = v::uuid
    for share of r;
    if not found then
      raise exception 'el campo «%» apunta a un registro que no existe', f.key using errcode = 'NI001';
    end if;
    if t.area_id <> new.area_id then
      raise exception 'el campo «%» apunta a un registro de otra área', f.key using errcode = 'NI001';
    end if;
    if t.ckey <> f.target then
      raise exception 'el campo «%» debe apuntar a un registro de «%», no de «%»', f.key, f.target, t.ckey using errcode = 'NI001';
    end if;
    if t.archived and not new.archived then
      raise exception 'el campo «%» apunta a un registro archivado', f.key using errcode = 'NI001';
    end if;
  end loop;
  return new;
end $$;
create trigger records_1_relations before insert or update on records for each row execute function app.check_relations();

-- Invariantes 1 a 4 de los registros de Finanzas (colecciones con owner_module = 'finanzas').
create function app.check_finance_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record; acct record; bal bigint; cls text; imp text;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'finanzas' then return new; end if;

  if c.key = 'cuentas' and tg_op = 'UPDATE' then
    if (new.data ->> 'moneda') is distinct from (old.data ->> 'moneda') and exists (
         select 1 from records m join collections mc on mc.id = m.collection_id
         where m.area_id = new.area_id and mc.key = 'movimientos' and m.data ->> 'cuenta' = new.id::text) then
      raise exception 'la moneda de una cuenta con movimientos no cambia' using errcode = 'NI001';
    end if;
    if new.archived and not old.archived then
      select coalesce(sum((m.data ->> 'importe')::bigint), 0) into bal
      from records m join collections mc on mc.id = m.collection_id
      where m.area_id = new.area_id and mc.key = 'movimientos' and not m.archived and m.data ->> 'cuenta' = new.id::text;
      if bal <> 0 then
        raise exception 'una cuenta con saldo distinto de cero no se archiva (saldo: % centavos)', bal using errcode = 'NI001';
      end if;
    end if;
    return new;
  end if;

  if c.key in ('movimientos', 'cuotas', 'aportes') and not new.archived then
    -- la cuenta (o la meta) ya se comprobó viva y de esta área en records_1_relations
    select data, id into acct from records where id = (new.data ->> case c.key when 'aportes' then 'meta' else 'cuenta' end)::uuid;
    if (new.data ->> 'moneda') is distinct from (acct.data ->> 'moneda') then
      raise exception 'la moneda del registro debe ser la de su % (%)', case c.key when 'aportes' then 'meta' else 'cuenta' end, acct.data ->> 'moneda' using errcode = 'NI001';
    end if;
  end if;

  if c.key = 'movimientos' then
    cls := new.data ->> 'clase';
    if tg_op = 'UPDATE' and (old.data ->> 'operacion') is not null then
      if (new.data ->> 'operacion') is distinct from (old.data ->> 'operacion') then
        raise exception 'un movimiento no cambia de operación' using errcode = 'NI001';
      end if;
      if cls is distinct from (old.data ->> 'clase') or (new.data ->> 'cuenta') is distinct from (old.data ->> 'cuenta') then
        raise exception 'el lado de una operación no cambia de clase ni de cuenta' using errcode = 'NI001';
      end if;
    end if;
    if not new.archived then
      imp := new.data ->> 'importe';
      if coalesce(jsonb_typeof(new.data -> 'importe'), '') <> 'number' or imp !~ '^-?[0-9]+$' or imp::numeric = 0 then
        raise exception 'el importe debe ser un entero de centavos distinto de cero' using errcode = 'NI001';
      end if;
      if cls in ('traspaso', 'pago_tarjeta') and (new.data ->> 'operacion') is null then
        raise exception 'un % lleva el id de su operación', cls using errcode = 'NI001';
      end if;
      if cls = 'pago_tarjeta' and imp::numeric > 0 and (acct.data ->> 'clase') not in ('credito', 'prestamo') then
        raise exception 'un pago solo se abona a una tarjeta o a un préstamo' using errcode = 'NI001';
      end if;
      if cls = 'compra_meses' and (acct.data ->> 'clase') <> 'credito' then
        raise exception 'una compra a meses solo va en una tarjeta de crédito' using errcode = 'NI001';
      end if;
    end if;
  elsif c.key = 'aportes' and not new.archived then
    if coalesce(jsonb_typeof(new.data -> 'monto'), '') <> 'number' or (new.data ->> 'monto') !~ '^-?[0-9]+$' or (new.data ->> 'monto')::numeric = 0 then
      raise exception 'el aporte debe ser un entero de centavos distinto de cero' using errcode = 'NI001';
    end if;
  end if;
  return new;
end $$;
create trigger records_2_finance before insert or update on records for each row execute function app.check_finance_record();

-- Invariantes 6 a 8, al confirmar la transacción: las operaciones de varios lados y las metas
-- se escriben lado por lado, así que solo el conjunto final tiene que cuadrar.
create function app.check_finance_operation() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record; op text; alive int; dead int; classes text[]; cls text; n_mov int; n_cuotas int;
        monedas int; tcs int; positivos int; negativos int; suma bigint; total bigint; meses int;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'finanzas' then return null; end if;

  if c.key = 'aportes' then
    -- un candado de la sesión y no de la fila: dos retiros a la vez se turnan sin cruzar candados
    perform pg_advisory_xact_lock(hashtextextended('meta:' || (new.data ->> 'meta'), 0));
    if (select coalesce(sum((r.data ->> 'monto')::bigint), 0) from records r
        where r.collection_id = new.collection_id and not r.archived and r.data ->> 'meta' = new.data ->> 'meta') < 0 then
      raise exception 'lo aportado a una meta no puede quedar negativo' using errcode = 'NI001';
    end if;
    return null;
  end if;

  op := new.data ->> 'operacion';
  if op is null then return null; end if;

  select count(*) filter (where not r.archived), count(*) filter (where r.archived),
         array_agg(distinct r.data ->> 'clase') filter (where mc.key = 'movimientos' and not r.archived),
         count(*) filter (where mc.key = 'movimientos' and not r.archived),
         count(*) filter (where mc.key = 'cuotas' and not r.archived)
    into alive, dead, classes, n_mov, n_cuotas
  from records r join collections mc on mc.id = r.collection_id
  where r.area_id = new.area_id and mc.owner_module = 'finanzas' and mc.key in ('movimientos', 'cuotas') and r.data ->> 'operacion' = op;

  if alive > 0 and dead > 0 then
    raise exception 'una operación se deshace entera: usa «deshacer_operacion» en vez de archivar un solo lado' using errcode = 'NI001';
  end if;
  if alive = 0 then return null; end if;
  if array_length(classes, 1) > 1 then
    raise exception 'los lados de una operación son de la misma clase' using errcode = 'NI001';
  end if;
  cls := classes[1];
  if n_cuotas > 0 and cls is distinct from 'compra_meses' then
    raise exception 'unas cuotas necesitan su compra a meses' using errcode = 'NI001';
  end if;

  if cls in ('traspaso', 'pago_tarjeta') then
    if n_mov < 2 then
      raise exception 'una operación de dos lados necesita al menos dos movimientos' using errcode = 'NI001';
    end if;
    select count(distinct r.data ->> 'moneda'), count(distinct r.data ->> 'tipo_cambio') filter (where r.data ->> 'tipo_cambio' is not null),
           count(*) filter (where (r.data ->> 'importe')::bigint > 0), count(*) filter (where (r.data ->> 'importe')::bigint < 0),
           sum((r.data ->> 'importe')::bigint)
      into monedas, tcs, positivos, negativos, suma
    from records r join collections mc on mc.id = r.collection_id
    where r.area_id = new.area_id and mc.key = 'movimientos' and mc.owner_module = 'finanzas' and not r.archived and r.data ->> 'operacion' = op;
    if monedas = 1 and suma <> 0 then
      raise exception 'los lados de la operación deben sumar cero y suman % centavos', suma using errcode = 'NI001';
    elsif monedas = 2 and (positivos = 0 or negativos = 0 or tcs <> 1 or exists (
        select 1 from records r join collections mc on mc.id = r.collection_id
        where r.area_id = new.area_id and mc.key = 'movimientos' and not r.archived and r.data ->> 'operacion' = op and r.data ->> 'tipo_cambio' is null)) then
      raise exception 'entre dos monedas, los lados llevan signos opuestos y el mismo tipo de cambio' using errcode = 'NI001';
    elsif monedas > 2 then
      raise exception 'una operación admite a lo más dos monedas' using errcode = 'NI001';
    end if;
  elsif cls = 'compra_meses' then
    if n_mov <> 1 then
      raise exception 'una compra a meses es un solo movimiento con sus cuotas' using errcode = 'NI001';
    end if;
    select -(r.data ->> 'importe')::bigint, nullif(r.data ->> 'meses', '')::int into total, meses
    from records r join collections mc on mc.id = r.collection_id
    where r.area_id = new.area_id and mc.key = 'movimientos' and mc.owner_module = 'finanzas' and not r.archived and r.data ->> 'operacion' = op;
    select coalesce(sum((r.data ->> 'monto')::bigint), 0) into suma
    from records r join collections mc on mc.id = r.collection_id
    where r.area_id = new.area_id and mc.key = 'cuotas' and mc.owner_module = 'finanzas' and not r.archived and r.data ->> 'operacion' = op;
    if suma <> total then
      raise exception 'las cuotas deben sumar el total de la compra (% contra % centavos)', suma, total using errcode = 'NI001';
    end if;
    if meses is not null and n_cuotas <> meses then
      raise exception 'la compra es a % meses y tiene % cuotas', meses, n_cuotas using errcode = 'NI001';
    end if;
  end if;
  return null;
end $$;
create constraint trigger records_3_operation after insert or update on records
  deferrable initially deferred for each row
  when (new.data ->> 'operacion' is not null or new.data ->> 'meta' is not null)
  execute function app.check_finance_operation();

-- El libro de «yo» que se importó: historial de solo lectura. No entra al libro de Nodo porque
-- su «antes» y «después» tienen otra forma y deshacerlos escribiría datos con ella.
create table imported_ledger (
  id           uuid primary key default uuidv7(),
  workspace_id uuid not null,
  area_id      uuid not null,
  source       text not null check (source in ('yo')),
  source_id    text not null,
  record_id    uuid,
  at           timestamptz not null,
  actor_label  text not null,
  target_type  text not null,
  action       text not null,
  before       jsonb,
  after        jsonb,
  reason       text,
  unique (area_id, source, source_id),
  foreign key (area_id, workspace_id) references areas (id, workspace_id) on delete cascade
);
create index imported_ledger_record on imported_ledger (record_id) where record_id is not null;

alter table imported_ledger enable row level security;
alter table imported_ledger force row level security;
grant select, insert on imported_ledger to nodo_app;
create policy imported_ledger_read on imported_ledger for select using (app.can(area_id, 'read'));
-- solo quien administra el espacio, y nunca con una llave
create policy imported_ledger_add on imported_ledger for insert
  with check (app.is_admin(workspace_id) and app.key_id() is null);
