-- Nómina en Trabajo: recibos y sus conceptos. Lo que la base impone para que ninguna vía de escritura deje un recibo cuyo neto no sea
-- percepciones más otros pagos menos deducciones, conceptos que no sumen los totales del recibo, un recibo repetido (mismo folio fiscal,
-- o mismo empleo y periodo) o dinero que no sea un entero de centavos en la moneda del empleo. Nodo registra lo que dice el recibo y
-- no calcula impuestos: no hay cifras legales aquí. Los errores propios llevan el SQLSTATE NI001 (invalido).

create index records_trabajo_recibo on records ((data ->> 'recibo')) where data ? 'recibo' and not archived;

create function app.check_work_payslip() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; emp record; rec record; k text;
  per bigint; ded bigint; otros bigint; neto bigint;
  grupos text[] := array['isr', 'seguridad_social', 'ahorro', 'retiro', 'vivienda', 'prestamo', 'otros'];
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'trabajo' or c.key not in ('recibos', 'conceptos', 'tipos_de_concepto') then return new; end if;
  if new.archived then return new; end if;

  if c.key = 'recibos' then
    select r.id, r.data ->> 'moneda' as moneda into emp from records r
      join collections ec on ec.id = r.collection_id and ec.key = 'empleos' and ec.owner_module = 'trabajo'
      where r.id = (d ->> 'empleo')::uuid and r.area_id = new.area_id and not r.archived;
    if not found then
      raise exception 'el recibo es de un empleo que no existe en esta área' using errcode = 'NI001';
    end if;
    if d ->> 'moneda' is distinct from emp.moneda then
      raise exception 'la moneda del recibo (%) debe ser la de su empleo (%)', coalesce(d ->> 'moneda', 'ninguna'), emp.moneda using errcode = 'NI001';
    end if;
    foreach k in array array['total_percepciones', 'total_deducciones', 'total_otros_pagos', 'neto', 'salario_base_cotizacion', 'salario_diario_integrado'] loop
      perform app.work_cents(d, k, 0, 10000000000000, 'el campo ' || k);
    end loop;
    if (d ->> 'total_percepciones') is null or (d ->> 'neto') is null then
      raise exception 'un recibo dice sus percepciones y su neto' using errcode = 'NI001';
    end if;
    per := (d ->> 'total_percepciones')::bigint;
    ded := coalesce((d ->> 'total_deducciones')::bigint, 0);
    otros := coalesce((d ->> 'total_otros_pagos')::bigint, 0);
    neto := (d ->> 'neto')::bigint;
    if neto <> per + otros - ded then
      raise exception 'el neto del recibo (%) debe ser percepciones (%) más otros pagos (%) menos deducciones (%)', neto, per, otros, ded using errcode = 'NI001';
    end if;
    if (d ->> 'periodo_desde') is null or (d ->> 'periodo_hasta') is null or (d ->> 'fecha_pago') is null then
      raise exception 'un recibo dice el periodo que paga y la fecha de pago' using errcode = 'NI001';
    end if;
    if (d ->> 'periodo_hasta')::date < (d ->> 'periodo_desde')::date then
      raise exception 'el periodo del recibo termina antes de empezar' using errcode = 'NI001';
    end if;
    if (d ->> 'dias_pagados') is not null and (d ->> 'dias_pagados')::numeric <= 0 then
      raise exception 'los días pagados son más de cero' using errcode = 'NI001';
    end if;
    if d ->> 'origen' is null or d ->> 'origen' not in ('capturado', 'importado') then
      raise exception 'un recibo es capturado o importado' using errcode = 'NI001';
    end if;
    if d ->> 'tipo_nomina' is null or d ->> 'tipo_nomina' not in ('ordinaria', 'extraordinaria') then
      raise exception 'la nómina es ordinaria o extraordinaria' using errcode = 'NI001';
    end if;
    if (d ->> 'folio_fiscal') is not null and (d ->> 'folio_fiscal') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'el folio fiscal (UUID) va en minúsculas, como 123e4567-e89b-42d3-a456-426614174000' using errcode = 'NI001';
    end if;
    -- sin repetidos: el mismo folio fiscal, o el mismo empleo, periodo y tipo de nómina
    perform pg_advisory_xact_lock(hashtextextended('trabajo:recibos:' || new.area_id::text, 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
               and (((d ->> 'folio_fiscal') is not null and r.data ->> 'folio_fiscal' = d ->> 'folio_fiscal')
                 or (r.data ->> 'empleo' = d ->> 'empleo' and r.data ->> 'periodo_desde' = d ->> 'periodo_desde'
                     and r.data ->> 'periodo_hasta' = d ->> 'periodo_hasta' and r.data ->> 'tipo_nomina' = d ->> 'tipo_nomina'))) then
      raise exception 'ese recibo ya está registrado (mismo folio fiscal, o mismo empleo, periodo y tipo de nómina)' using errcode = 'NI001';
    end if;

  elsif c.key = 'conceptos' then
    select r.id, r.data ->> 'moneda' as moneda into rec from records r
      join collections rc on rc.id = r.collection_id and rc.key = 'recibos' and rc.owner_module = 'trabajo'
      where r.id = (d ->> 'recibo')::uuid and r.area_id = new.area_id and not r.archived;
    if not found then
      raise exception 'el concepto es de un recibo que no existe en esta área o está archivado' using errcode = 'NI001';
    end if;
    if tg_op = 'UPDATE' and (old.data ->> 'recibo') is distinct from (d ->> 'recibo') then
      raise exception 'un concepto no cambia de recibo: se archiva y se anota en el otro' using errcode = 'NI001';
    end if;
    if d ->> 'moneda' is distinct from rec.moneda then
      raise exception 'la moneda del concepto (%) debe ser la del recibo (%)', coalesce(d ->> 'moneda', 'ninguna'), rec.moneda using errcode = 'NI001';
    end if;
    if d ->> 'clase' is null or d ->> 'clase' not in ('percepcion', 'deduccion', 'otro_pago') then
      raise exception 'un concepto es percepción, deducción u otro pago' using errcode = 'NI001';
    end if;
    if coalesce(btrim(d ->> 'tipo'), '') = '' or coalesce(btrim(d ->> 'concepto'), '') = '' then
      raise exception 'un concepto dice su tipo (la clave del catálogo) y su nombre' using errcode = 'NI001';
    end if;
    if (d ->> 'grupo') is not null and not ((d ->> 'grupo') = any (grupos)) then
      raise exception 'el grupo de un concepto es isr, seguridad_social, ahorro, retiro, vivienda, prestamo u otros' using errcode = 'NI001';
    end if;
    perform app.work_cents(d, 'importe', 0, 10000000000000, 'el importe del concepto');
    perform app.work_cents(d, 'gravado', 0, 10000000000000, 'lo gravado');
    perform app.work_cents(d, 'exento', 0, 10000000000000, 'lo exento');
    if (d ->> 'importe') is null then
      raise exception 'un concepto dice su importe' using errcode = 'NI001';
    end if;
    if d ->> 'clase' = 'percepcion' then
      if (d ->> 'gravado') is null or (d ->> 'exento') is null then
        raise exception 'una percepción dice cuánto es gravado y cuánto exento (cero si no aplica)' using errcode = 'NI001';
      end if;
      if (d ->> 'importe')::bigint <> (d ->> 'gravado')::bigint + (d ->> 'exento')::bigint then
        raise exception 'el importe de una percepción es lo gravado más lo exento' using errcode = 'NI001';
      end if;
    elsif (d ->> 'gravado') is not null or (d ->> 'exento') is not null then
      raise exception 'lo gravado y lo exento solo van en las percepciones' using errcode = 'NI001';
    end if;

  else
    if d ->> 'clase' is null or d ->> 'clase' not in ('percepcion', 'deduccion', 'otro_pago') then
      raise exception 'un tipo de concepto es de percepción, deducción u otro pago' using errcode = 'NI001';
    end if;
    if coalesce(btrim(d ->> 'clave'), '') = '' or coalesce(btrim(d ->> 'nombre'), '') = '' then
      raise exception 'un tipo de concepto lleva su clave y su nombre' using errcode = 'NI001';
    end if;
    if (d ->> 'grupo') is not null and not ((d ->> 'grupo') = any (grupos)) then
      raise exception 'el grupo de un tipo es isr, seguridad_social, ahorro, retiro, vivienda, prestamo u otros' using errcode = 'NI001';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('trabajo:tipos:' || new.area_id::text, 0));
    if exists (select 1 from records r where r.collection_id = new.collection_id and not r.archived and r.id <> new.id
               and r.data ->> 'clase' = d ->> 'clase' and r.data ->> 'clave' = d ->> 'clave') then
      raise exception 'ya hay un tipo «%» de esa clase en el catálogo: edítalo en vez de repetirlo', d ->> 'clave' using errcode = 'NI001';
    end if;
  end if;
  return new;
end $$;
create trigger records_4_work_payslip before insert or update on records for each row execute function app.check_work_payslip();

-- Los conceptos de un recibo suman sus totales: se revisa al confirmar, así que una sola operación crea o corrige el recibo con todas
-- sus líneas. Archivar un recibo exige archivar sus conceptos en la misma operación.
create function app.check_work_payslip_totals() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; rid uuid; rec record; per bigint; ded bigint; otros bigint;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'trabajo' or c.key not in ('recibos', 'conceptos') then return null; end if;
  rid := case c.key when 'recibos' then new.id else (new.data ->> 'recibo')::uuid end;
  select r.data, r.archived into rec from records r where r.id = rid;
  if not found then return null; end if;

  select coalesce(sum(case when k.data ->> 'clase' = 'percepcion' then (k.data ->> 'importe')::bigint end), 0),
         coalesce(sum(case when k.data ->> 'clase' = 'deduccion' then (k.data ->> 'importe')::bigint end), 0),
         coalesce(sum(case when k.data ->> 'clase' = 'otro_pago' then (k.data ->> 'importe')::bigint end), 0)
    into per, ded, otros
  from records k join collections kc on kc.id = k.collection_id and kc.key = 'conceptos' and kc.owner_module = 'trabajo'
  where k.area_id = new.area_id and not k.archived and k.data ->> 'recibo' = rid::text;

  if rec.archived then
    if per <> 0 or ded <> 0 or otros <> 0 or exists (select 1 from records k join collections kc on kc.id = k.collection_id and kc.key = 'conceptos' and kc.owner_module = 'trabajo'
               where k.area_id = new.area_id and not k.archived and k.data ->> 'recibo' = rid::text) then
      raise exception 'un recibo archivado no deja conceptos vivos: se archivan juntos' using errcode = 'NI001';
    end if;
    return null;
  end if;
  if per <> coalesce((rec.data ->> 'total_percepciones')::bigint, 0) or ded <> coalesce((rec.data ->> 'total_deducciones')::bigint, 0)
     or otros <> coalesce((rec.data ->> 'total_otros_pagos')::bigint, 0) then
    raise exception 'los conceptos del recibo suman % de percepciones, % de deducciones y % de otros pagos, y el recibo dice %, % y %',
      per, ded, otros, coalesce(rec.data ->> 'total_percepciones', '0'), coalesce(rec.data ->> 'total_deducciones', '0'), coalesce(rec.data ->> 'total_otros_pagos', '0') using errcode = 'NI001';
  end if;
  return null;
end $$;
create constraint trigger records_7_work_payslip_totals after insert or update on records
  deferrable initially deferred for each row
  when (new.data ? 'total_percepciones' or new.data ? 'recibo')
  execute function app.check_work_payslip_totals();
