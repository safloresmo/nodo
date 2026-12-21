-- Retiro en Finanzas: los datos de una cuenta de retiro, las aportaciones con su origen, los topes por régimen y la UMA por ejercicio.
-- Las reglas valen por cualquier vía de escritura. Una aportación de terceros no es un movimiento: no sale de ninguna cuenta del dueño.

create function app.check_finance_retirement() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; acct record; origin record; lado int; p text;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'finanzas' then return new; end if;

  if c.key = 'cuentas' then
    if ((new.data ->> 'retiro_tipo') is not null or (new.data ->> 'regimen') is not null or (new.data ->> 'retiro_desde') is not null)
       and (new.data ->> 'clase') is distinct from 'retiro' then
      raise exception 'el tipo, el régimen y la fecha de retiro solo van en una cuenta de clase «retiro»' using errcode = 'NI001';
    end if;
    if tg_op = 'UPDATE' and (old.data ->> 'clase') = 'retiro' and (new.data ->> 'clase') is distinct from 'retiro' and exists (
         select 1 from records a join collections ac on ac.id = a.collection_id
         where a.area_id = new.area_id and ac.key = 'aportaciones_retiro' and not a.archived and a.data ->> 'cuenta' = new.id::text) then
      raise exception 'una cuenta con aportaciones de retiro no deja de ser de retiro' using errcode = 'NI001';
    end if;

  elsif c.key = 'regimenes_de_retiro' and not new.archived then
    if exists (select 1 from records r where r.collection_id = new.collection_id and r.id <> new.id and not r.archived
               and lower(btrim(r.data ->> 'nombre')) = lower(btrim(new.data ->> 'nombre'))) then
      raise exception 'ya hay un régimen con ese nombre' using errcode = 'NI001';
    end if;

  elsif c.key = 'aportaciones_retiro' and not new.archived then
    select data into acct from records where id = (new.data ->> 'cuenta')::uuid;
    if (acct.data ->> 'clase') is distinct from 'retiro' then
      raise exception 'una aportación de retiro va en una cuenta de clase «retiro»' using errcode = 'NI001';
    end if;
    if (new.data ->> 'moneda') is distinct from (acct.data ->> 'moneda') then
      raise exception 'la moneda de la aportación debe ser la de su cuenta (%)', acct.data ->> 'moneda' using errcode = 'NI001';
    end if;
    if (new.data ->> 'monto') !~ '^[0-9]+$' or (new.data ->> 'monto')::numeric = 0 or (new.data ->> 'monto')::numeric > 10000000000000 then
      raise exception 'el monto de la aportación debe ser un entero de centavos mayor que cero y de menos de 100 mil millones de pesos' using errcode = 'NI001';
    end if;
    if (new.data ->> 'origen') = 'propia' then
      if (new.data ->> 'sale_de') is null or (new.data ->> 'operacion') is null then
        raise exception 'una aportación propia lleva la cuenta de donde sale y su operación: es un traspaso real' using errcode = 'NI001';
      end if;
      select data into origin from records where id = (new.data ->> 'sale_de')::uuid;
      if (origin.data ->> 'clase') in ('retiro', 'credito', 'prestamo') then
        raise exception 'una aportación propia sale de una cuenta tuya que no sea de retiro, tarjeta ni préstamo' using errcode = 'NI001';
      end if;
      if (origin.data ->> 'moneda') is distinct from (acct.data ->> 'moneda') then
        raise exception 'la cuenta de origen y la de retiro son de monedas distintas' using errcode = 'NI001';
      end if;
      -- los dos lados del traspaso, vivos, con el mismo importe
      select count(*) into lado from records m join collections mc on mc.id = m.collection_id
      where m.area_id = new.area_id and mc.key = 'movimientos' and not m.archived and m.data ->> 'operacion' = new.data ->> 'operacion' and m.data ->> 'clase' = 'traspaso'
        and ((m.data ->> 'cuenta' = new.data ->> 'cuenta' and (m.data ->> 'importe')::bigint = (new.data ->> 'monto')::bigint)
          or (m.data ->> 'cuenta' = new.data ->> 'sale_de' and (m.data ->> 'importe')::bigint = -(new.data ->> 'monto')::bigint));
      if lado <> 2 then
        raise exception 'una aportación propia necesita su traspaso vivo, por el mismo monto, de la cuenta de origen a la de retiro' using errcode = 'NI001';
      end if;
    elsif (new.data ->> 'sale_de') is not null or (new.data ->> 'operacion') is not null then
      raise exception 'lo que aporta el patrón, el gobierno o tu nómina no sale de ninguna cuenta tuya: sin origen ni operación' using errcode = 'NI001';
    end if;

  elsif c.key = 'topes_de_retiro' and not new.archived then
    if (new.data ->> 'porcentaje') is null and (new.data ->> 'monto') is null and (new.data ->> 'umas') is null then
      raise exception 'un tope lleva al menos un límite: porcentaje, monto o número de UMA' using errcode = 'NI001';
    end if;
    p := new.data ->> 'porcentaje';
    if p is not null and (p !~ '^(100(\.0{1,4})?|[0-9]{1,2}(\.[0-9]{1,4})?)$' or p::numeric = 0) then
      raise exception 'el porcentaje va de más de 0 a 100 con a lo más 4 decimales' using errcode = 'NI001';
    end if;
    p := new.data ->> 'umas';
    if p is not null and (p !~ '^[0-9]{1,4}(\.[0-9]{1,4})?$' or p::numeric = 0) then
      raise exception 'el número de UMA es mayor que 0, de menos de 10 mil y con a lo más 4 decimales' using errcode = 'NI001';
    end if;
    if exists (select 1 from records r where r.collection_id = new.collection_id and r.id <> new.id and not r.archived
               and r.data ->> 'regimen' = new.data ->> 'regimen' and r.data ->> 'desde_ejercicio' = new.data ->> 'desde_ejercicio') then
      raise exception 'el régimen ya tiene un tope desde ese ejercicio: las reglas no se pisan, usa otro ejercicio' using errcode = 'NI001';
    end if;

  elsif c.key = 'umas' and not new.archived then
    if exists (select 1 from records r where r.collection_id = new.collection_id and r.id <> new.id and not r.archived
               and r.data ->> 'ejercicio' = new.data ->> 'ejercicio') then
      raise exception 'ya hay una UMA de ese ejercicio: los valores no se pisan' using errcode = 'NI001';
    end if;
  end if;
  return new;
end $$;
create trigger records_9_retirement before insert or update on records for each row execute function app.check_finance_retirement();
