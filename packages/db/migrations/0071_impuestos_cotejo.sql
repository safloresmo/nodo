-- Impuestos, «Cotejo con el SAT»: tres colecciones de módulo más (comprobantes, cargas y notas del cotejo) que solo escriben las
-- acciones de Impuestos. La base impone lo que no puede dejar pasar ninguna vía: montos en centavos enteros, un mismo folio fiscal
-- una sola vez por área, una carga por ejercicio y vía, y una sola nota viva («ya lo pedí» o «entendido») por renglón.
-- Una función y un disparador propios: no toca `app.check_tax_record`. Solo añade; las áreas que ya existen reciben sus colecciones
-- al ponerse al día (`actualizar_impuestos`).

create function app.check_cotejo_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; k text; v text;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'impuestos' or c.key not like 'cotejo\_%' then return new; end if;
  if new.archived then return new; end if;

  for k in select unnest(case c.key
      when 'cotejo_comprobantes' then array['monto', 'gravado', 'exento', 'isr_retenido']
      when 'cotejo_cargas' then array['ganado', 'retenido']
      when 'cotejo_notas' then array['monto']
      else array[]::text[] end) loop
    continue when not (d ? k) or jsonb_typeof(d -> k) = 'null';
    v := d ->> k;
    if jsonb_typeof(d -> k) <> 'number' or v !~ '^[0-9]+$' then
      raise exception 'el monto «%» debe ser un entero de centavos', k using errcode = 'NI001';
    end if;
    if v::numeric > 10000000000000 then
      raise exception 'el monto «%» pasa del tope de 100 mil millones', k using errcode = 'NI001';
    end if;
  end loop;

  if c.key = 'cotejo_comprobantes' then
    if (d ->> 'tipo') not in ('N', 'I', 'E') then raise exception 'el tipo de comprobante es N, I o E' using errcode = 'NI001'; end if;
    if (d ->> 'uuid') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'el folio fiscal no tiene la forma de un UUID en minúsculas' using errcode = 'NI001';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('cotejo:uuid:' || new.area_id || ':' || (d ->> 'uuid'), 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and r.id <> new.id and not r.archived and r.data ->> 'uuid' = d ->> 'uuid') then
      raise exception 'ese comprobante ya está guardado' using errcode = 'NI001';
    end if;
  elsif c.key = 'cotejo_cargas' then
    if (d ->> 'via') not in ('xml', 'totales') then raise exception 'la carga es de comprobantes o de totales' using errcode = 'NI001'; end if;
    perform pg_advisory_xact_lock(hashtextextended('cotejo:carga:' || new.area_id || ':' || (d ->> 'ejercicio') || (d ->> 'via'), 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and r.id <> new.id and not r.archived
               and r.data ->> 'ejercicio' = d ->> 'ejercicio' and r.data ->> 'via' = d ->> 'via') then
      raise exception 'ya hay una carga de ese ejercicio y esa vía: se actualiza, no se repite' using errcode = 'NI001';
    end if;
  elsif c.key = 'cotejo_notas' then
    if (d ->> 'estado') not in ('pedido', 'entendido', 'arreglado', 'confirmado') then raise exception 'la nota es de algo pedido, entendido, arreglado o confirmado' using errcode = 'NI001'; end if;
    if (d ->> 'estado') <> 'arreglado' then
      -- «confirmado» (no está en el visor) vive aparte de «pedido» y «entendido»: una de cada clase por renglón
      perform pg_advisory_xact_lock(hashtextextended('cotejo:nota:' || new.area_id || ':' || (d ->> 'clave'), 0));
      if exists (select 1 from records r where r.collection_id = new.collection_id and r.id <> new.id and not r.archived
                 and r.data ->> 'clave' = d ->> 'clave' and r.data ->> 'estado' <> 'arreglado'
                 and ((r.data ->> 'estado' = 'confirmado') = ((d ->> 'estado') = 'confirmado'))) then
        raise exception 'ese renglón ya tiene su nota: se cambia, no se repite' using errcode = 'NI001';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger records_9_cotejo before insert or update on records for each row execute function app.check_cotejo_record();
