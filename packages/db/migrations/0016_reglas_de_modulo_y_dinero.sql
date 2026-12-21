-- Las reglas de un módulo sobre sus colecciones valen por cualquier vía de escritura, las invariantes del dinero
-- cubren también el cambio de meta y de operación, y una huella solo cuenta mientras su registro está vivo.

-- Una colección de un módulo puede declarar que con llave solo la escriben las acciones de ese módulo (las que piden
-- confirmación y dejan su libro). Las personas con sesión siguen escribiendo sus registros como siempre.
alter table collections add column module_writes_only boolean not null default false;
alter table collections add constraint collections_module_writes_only check (not module_writes_only or owner_module is not null);

-- las colecciones de Finanzas que mueven saldos: lo que ya existe se marca aquí; las nuevas, al sembrarse
update collections set module_writes_only = true where owner_module = 'finanzas' and key in ('movimientos', 'cuotas');

create or replace function app.check_collection_owner() returns trigger
language plpgsql
as $$
declare k text;
begin
  if old.owner_module is null then return new; end if;
  if new.owner_module is distinct from old.owner_module or new.key <> old.key then
    raise exception 'la colección «%» es de un módulo: no cambia de clave', old.key using errcode = 'NI001';
  end if;
  if old.module_writes_only and not new.module_writes_only then
    raise exception 'la colección «%» es de un módulo: sigue siendo solo de sus acciones con una llave', old.key using errcode = 'NI001';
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

-- El módulo de la acción en curso lo fija el ejecutor de acciones (`nodo.module`, local a la transacción). Con llave y sin
-- ser el módulo dueño de la colección, no se escribe: ni crear, ni cambiar, ni archivar, ni restaurar, ni deshacer.
create function app.module_blocks(coll uuid) returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select c.owner_module from collections c
  where c.id = coll and c.module_writes_only and app.key_id() is not null
    and coalesce(current_setting('nodo.module', true), '') <> c.owner_module
$$;

create function app.check_module_gate() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare m text;
begin
  if app.key_id() is null then return new; end if;
  m := app.module_blocks(new.collection_id);
  if m is not null then
    raise exception 'esta colección solo la escriben las acciones del módulo «%» (piden confirmación y dejan su libro): con una llave no se escribe por la vía genérica', m using errcode = 'NI003';
  end if;
  return new;
end $$;
create trigger records_5_module_gate before insert or update on records for each row execute function app.check_module_gate();

-- Una huella ya usada por un registro archivado queda libre: rehacer lo que se deshizo con la misma huella escribe de nuevo.
-- (Los importadores y la sincronización cuentan también los archivados, desde su código.)
drop index records_fingerprint;
create unique index records_fingerprint on records (collection_id, fingerprint) where fingerprint is not null and not archived;

-- Invariantes 1 a 4 de Finanzas, con lo nuevo: un aporte no cambia de meta (la de origen podría quedar negativa), una cuota
-- no sale de su compra, la moneda de una meta con aportes no cambia, con llave no se escribe un ajuste de saldo y los
-- importes tienen un tope que cabe siempre en un entero seguro.
create or replace function app.check_finance_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record; acct record; bal bigint; cls text; imp text;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'finanzas' then return new; end if;

  if c.key = 'cuentas' and tg_op = 'UPDATE' then
    if (new.data ->> 'moneda') is distinct from (old.data ->> 'moneda') and exists (
         select 1 from records m join collections mc on mc.id = m.collection_id
         where m.area_id = new.area_id and mc.key in ('movimientos', 'cuotas') and m.data ->> 'cuenta' = new.id::text) then
      raise exception 'la moneda de una cuenta con movimientos no cambia' using errcode = 'NI001';
    end if;
    if (new.data ->> 'clase') is distinct from (old.data ->> 'clase') and exists (
         select 1 from records m join collections mc on mc.id = m.collection_id
         where m.area_id = new.area_id and mc.key = 'movimientos' and not m.archived and m.data ->> 'cuenta' = new.id::text
           and m.data ->> 'clase' in ('pago_tarjeta', 'compra_meses')) then
      raise exception 'la clase de una cuenta con pagos de tarjeta o compras a meses no cambia' using errcode = 'NI001';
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

  if c.key = 'metas' and tg_op = 'UPDATE' and (new.data ->> 'moneda') is distinct from (old.data ->> 'moneda') and exists (
       select 1 from records a join collections ac on ac.id = a.collection_id
       where a.area_id = new.area_id and ac.key = 'aportes' and a.data ->> 'meta' = new.id::text) then
    raise exception 'la moneda de una meta con aportes no cambia' using errcode = 'NI001';
  end if;

  if tg_op = 'UPDATE' then
    if c.key = 'aportes' and (new.data ->> 'meta') is distinct from (old.data ->> 'meta') then
      raise exception 'un aporte no cambia de meta: archívalo y registra otro, y la meta de origen no puede quedar negativa' using errcode = 'NI001';
    end if;
    if c.key = 'cuotas' and (old.data ->> 'operacion') is not null and (new.data ->> 'operacion') is distinct from (old.data ->> 'operacion') then
      raise exception 'una cuota no cambia de operación: las cuotas suman el total de su compra a meses' using errcode = 'NI001';
    end if;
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
    if app.key_id() is not null and (cls = 'ajuste' or (tg_op = 'UPDATE' and (old.data ->> 'clase') = 'ajuste')) then
      raise exception 'un ajuste de saldo lo escribe solo una persona: afirma que el banco tiene la razón' using errcode = 'NI003';
    end if;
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
      if abs(imp::numeric) > 10000000000000 then
        raise exception 'el importe pasa del tope de 100 mil millones de pesos' using errcode = 'NI001';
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
    if abs((new.data ->> 'monto')::numeric) > 10000000000000 then
      raise exception 'el aporte pasa del tope de 100 mil millones de pesos' using errcode = 'NI001';
    end if;
  end if;
  return new;
end $$;

-- Invariantes 6 a 8, al confirmar; con lo nuevo: entre dos monedas hay exactamente dos lados y el tipo de cambio sale de sus montos.
create or replace function app.check_finance_operation() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record; op text; alive int; dead int; classes text[]; cls text; n_mov int; n_cuotas int;
        monedas int; tcs int; positivos int; negativos int; suma bigint; total bigint; meses int;
        pesos numeric; dolares numeric; tc numeric;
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
           sum((r.data ->> 'importe')::bigint),
           max(abs((r.data ->> 'importe')::bigint)) filter (where r.data ->> 'moneda' = 'MXN'),
           max(abs((r.data ->> 'importe')::bigint)) filter (where r.data ->> 'moneda' = 'USD'),
           max((r.data ->> 'tipo_cambio')::numeric)
      into monedas, tcs, positivos, negativos, suma, pesos, dolares, tc
    from records r join collections mc on mc.id = r.collection_id
    where r.area_id = new.area_id and mc.key = 'movimientos' and mc.owner_module = 'finanzas' and not r.archived and r.data ->> 'operacion' = op;
    if monedas = 1 and suma <> 0 then
      raise exception 'los lados de la operación deben sumar cero y suman % centavos', suma using errcode = 'NI001';
    elsif monedas = 2 and (positivos = 0 or negativos = 0 or tcs <> 1 or exists (
        select 1 from records r join collections mc on mc.id = r.collection_id
        where r.area_id = new.area_id and mc.key = 'movimientos' and not r.archived and r.data ->> 'operacion' = op and r.data ->> 'tipo_cambio' is null)) then
      raise exception 'entre dos monedas, los lados llevan signos opuestos y el mismo tipo de cambio' using errcode = 'NI001';
    elsif monedas = 2 and n_mov <> 2 then
      raise exception 'una operación entre dos monedas tiene exactamente dos lados' using errcode = 'NI001';
    elsif monedas = 2 and (pesos is null or dolares is null or abs(tc * dolares - pesos) > 1) then
      raise exception 'el tipo de cambio (%) no corresponde a los montos de la operación (% centavos de peso y % de dólar)', tc, pesos, dolares using errcode = 'NI001';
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
