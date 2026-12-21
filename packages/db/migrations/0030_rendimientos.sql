-- Rendimientos de Finanzas: las condiciones de una cuenta (tramos de tasa, base de días, tope de aportación, retención) con su
-- vigencia, y el interés real de un periodo como movimiento de ingreso. Las reglas valen por cualquier vía de escritura.

create function app.check_finance_yield() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; acct record; t record; previo bigint := 0; hasta bigint; n int;
  bruto text; ret text; imp text;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'finanzas' or new.archived then return new; end if;

  if c.key = 'condiciones' then
    if jsonb_typeof(new.data -> 'tramos') <> 'array' or jsonb_array_length(new.data -> 'tramos') not between 1 and 8 then
      raise exception 'las condiciones llevan de 1 a 8 tramos' using errcode = 'NI001';
    end if;
    n := jsonb_array_length(new.data -> 'tramos');
    for t in select v, i from jsonb_array_elements_text(new.data -> 'tramos') with ordinality as x(v, i) loop
      if t.v !~ '^[0-9]*:(100(\.0{1,4})?|[0-9]{1,2}(\.[0-9]{1,4})?)$' then
        raise exception 'el tramo «%» debe ser «centavos:porcentaje» (de 0 a 100, a lo más 4 decimales)', t.v using errcode = 'NI001';
      end if;
      if split_part(t.v, ':', 1) = '' then
        if t.i <> n then
          raise exception 'solo el último tramo puede ir sin tope' using errcode = 'NI001';
        end if;
      else
        hasta := split_part(t.v, ':', 1)::bigint;
        if hasta <= previo or hasta > 10000000000000 then
          raise exception 'los tramos van de menor a mayor tope, sin repetirse y de menos de 100 mil millones de pesos' using errcode = 'NI001';
        end if;
        previo := hasta;
      end if;
    end loop;
    if (new.data ->> 'base_dias') not in ('360', '365') then
      raise exception 'la base de días es 360 o 365' using errcode = 'NI001';
    end if;
    select data into acct from records where id = (new.data ->> 'cuenta')::uuid;
    if (acct.data ->> 'clase') in ('credito', 'prestamo') then
      raise exception 'una tarjeta o un préstamo no rinde intereses' using errcode = 'NI001';
    end if;
    if (new.data ->> 'moneda') is distinct from (acct.data ->> 'moneda') then
      raise exception 'la moneda de la condición debe ser la de su cuenta (%)', acct.data ->> 'moneda' using errcode = 'NI001';
    end if;
    if exists (select 1 from records r where r.collection_id = new.collection_id and r.id <> new.id and not r.archived
               and r.data ->> 'cuenta' = new.data ->> 'cuenta' and r.data ->> 'desde' = new.data ->> 'desde') then
      raise exception 'la cuenta ya tiene una condición desde esa fecha: las condiciones no se pisan, usa otra fecha' using errcode = 'NI001';
    end if;

  elsif c.key = 'retenciones' then
    if (new.data ->> 'tasa') !~ '^(100(\.0{1,4})?|[0-9]{1,2}(\.[0-9]{1,4})?)$' then
      raise exception 'la tasa de retención va de 0 a 100 %% con a lo más 4 decimales' using errcode = 'NI001';
    end if;
    if exists (select 1 from records r where r.collection_id = new.collection_id and r.id <> new.id and not r.archived and r.data ->> 'desde' = new.data ->> 'desde') then
      raise exception 'ya hay una tasa de retención desde esa fecha: las reglas no se pisan, usa otra fecha' using errcode = 'NI001';
    end if;

  elsif c.key = 'movimientos' and ((new.data ->> 'periodo_desde') is not null or (new.data ->> 'periodo_hasta') is not null) then
    if (new.data ->> 'clase') <> 'ingreso' then
      raise exception 'solo un ingreso lleva el periodo de un rendimiento' using errcode = 'NI001';
    end if;
    if (new.data ->> 'periodo_desde') is null or (new.data ->> 'periodo_hasta') is null or (new.data ->> 'periodo_desde') > (new.data ->> 'periodo_hasta') then
      raise exception 'el rendimiento lleva su periodo completo y «desde» no pasa de «hasta»' using errcode = 'NI001';
    end if;
    bruto := new.data ->> 'bruto';
    ret := new.data ->> 'retencion';
    imp := new.data ->> 'importe';
    if bruto is null or bruto !~ '^[0-9]+$' or bruto::numeric = 0 or ret is null or ret !~ '^[0-9]+$' then
      raise exception 'el rendimiento lleva su interés bruto y su retención, en centavos enteros' using errcode = 'NI001';
    end if;
    if ret::numeric > bruto::numeric then
      raise exception 'la retención no puede pasar del interés pagado' using errcode = 'NI001';
    end if;
    if imp::numeric <> bruto::numeric - ret::numeric then
      raise exception 'el importe del rendimiento es el interés menos la retención' using errcode = 'NI001';
    end if;
    if exists (select 1 from records r where r.collection_id = new.collection_id and r.id <> new.id and not r.archived
               and r.data ->> 'cuenta' = new.data ->> 'cuenta' and r.data ->> 'periodo_desde' is not null
               and r.data ->> 'periodo_desde' <= new.data ->> 'periodo_hasta' and r.data ->> 'periodo_hasta' >= new.data ->> 'periodo_desde') then
      raise exception 'esa cuenta ya tiene un rendimiento real que se encima con ese periodo' using errcode = 'NI001';
    end if;
  end if;
  return new;
end $$;
create trigger records_8_yield before insert or update on records for each row execute function app.check_finance_yield();
