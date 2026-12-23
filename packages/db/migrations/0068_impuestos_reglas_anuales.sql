-- Impuestos: sobre qué se mide el porcentaje de un tope (todo lo ganado, lo acumulable del año o el del año anterior, como los
-- donativos) y las reglas que el SAT publica cada año (fechas de corrección y devolución, montos para declarar o pedir e.firma) son
-- una clase de parámetro más, «regla_anual», que no se hereda de un año a otro. La declaración presentada guarda lo que calculó
-- Nodo, lo que calculó el SAT y cómo va (presentada, en revisión, depositada). Las áreas que ya son del módulo reciben los campos
-- nuevos al final del orden; no se tocan registros ni permisos.

create or replace function app.check_tax_record() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c record; d jsonb := new.data; k text; v text; par record;
begin
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is distinct from 'impuestos' then return new; end if;
  -- lo archivado no se revisa; al restaurar el registro vuelve a pasar por aquí
  if new.archived then return new; end if;

  -- cada monto es un entero de centavos y no pasa del tope de 100 mil millones de pesos
  for k in select unnest(case c.key
      when 'parametros' then array['monto']
      when 'tramos' then array['limite_inferior', 'cuota_fija']
      when 'deducciones' then array['monto']
      when 'pagos' then array['monto']
      when 'recibos' then array['monto']
      when 'constancias' then array['ingresos', 'retenido']
      when 'declaraciones' then array['saldo', 'nodo_saldo', 'nodo_acumulable', 'nodo_deducciones', 'nodo_tarifa', 'nodo_retenido', 'sat_acumulable', 'sat_deducciones', 'sat_tarifa', 'sat_retenido']
      else array[]::text[] end) loop
    continue when not (d ? k) or jsonb_typeof(d -> k) = 'null';
    v := d ->> k;
    if jsonb_typeof(d -> k) <> 'number' or v !~ (case when c.key = 'declaraciones' then '^-?[0-9]+$' else '^[0-9]+$' end) then
      raise exception 'el monto «%» debe ser un entero de centavos', k using errcode = 'NI001';
    end if;
    if abs(v::numeric) > 10000000000000 then
      raise exception 'el monto «%» pasa del tope de 100 mil millones', k using errcode = 'NI001';
    end if;
    if v::numeric = 0 and (c.key in ('deducciones', 'pagos') or (c.key = 'parametros' and k = 'monto')) then
      raise exception 'el monto «%» debe ser mayor que cero', k using errcode = 'NI001';
    end if;
  end loop;

  -- los porcentajes, de 0 a 100 con a lo más 4 decimales (así la cuenta en enteros es exacta)
  if c.key in ('parametros', 'tramos') and (d ->> 'porcentaje') is not null
     and (d ->> 'porcentaje') !~ '^(100(\.0{1,4})?|[0-9]{1,2}(\.[0-9]{1,4})?)$' then
    raise exception 'el porcentaje va de 0 a 100 con a lo más 4 decimales' using errcode = 'NI001';
  end if;
  if (d ->> 'umas') is not null and (d ->> 'umas' !~ '^[0-9]{1,4}(\.[0-9]{1,4})?$' or (d ->> 'umas')::numeric = 0) then
    raise exception 'el número de UMA es mayor que 0, de menos de 10 mil y con a lo más 4 decimales' using errcode = 'NI001';
  end if;

  if (d ->> 'sobre') is not null and ((d ->> 'sobre') not in ('total', 'acumulable', 'acumulable_anterior') or (d ->> 'porcentaje') is null) then
    raise exception 'sobre qué se mide un tope es total, acumulable o acumulable_anterior, y solo va con un porcentaje' using errcode = 'NI001';
  end if;

  if c.key in ('regimenes', 'tipos_de_deduccion') then
    if exists (select 1 from records r where r.collection_id = new.collection_id and r.id <> new.id and not r.archived
               and lower(btrim(r.data ->> 'nombre')) = lower(btrim(d ->> 'nombre'))) then
      raise exception 'ya hay uno con ese nombre' using errcode = 'NI001';
    end if;

  elsif c.key = 'perfil_fiscal' then
    if exists (select 1 from records r where r.collection_id = new.collection_id and r.id <> new.id and not r.archived
               and r.data ->> 'desde_ejercicio' = d ->> 'desde_ejercicio') then
      raise exception 'ya hay un perfil fiscal desde ese ejercicio: cambia el que hay' using errcode = 'NI001';
    end if;

  elsif c.key = 'parametros' then
    case d ->> 'clase'
      when 'uma' then
        if (d ->> 'monto') is null then raise exception 'la UMA lleva su valor anual en «monto»' using errcode = 'NI001'; end if;
      when 'tope_global', 'tope_de_tipo' then
        if (d ->> 'porcentaje') is null and (d ->> 'monto') is null and (d ->> 'umas') is null then
          raise exception 'un tope lleva al menos un límite: porcentaje, monto o número de UMA' using errcode = 'NI001';
        end if;
        if (d ->> 'clase') = 'tope_de_tipo' and (d ->> 'tipo') is null then
          raise exception 'el tope de un tipo de deducción dice de qué tipo' using errcode = 'NI001';
        end if;
      when 'regimen' then
        if (d ->> 'regimen') is null or (d ->> 'metodo') is null then
          raise exception 'la regla de un régimen dice cuál régimen y cómo se calcula' using errcode = 'NI001';
        end if;
        if (d ->> 'metodo') = 'tasa_fija' and (d ->> 'porcentaje') is null then
          raise exception 'una tasa fija lleva su porcentaje' using errcode = 'NI001';
        end if;
      when 'tarifa' then null;
      when 'regla_anual' then
        if coalesce(d ->> 'regla', '') = '' or ((d ->> 'fecha') is null and (d ->> 'monto') is null) then
          raise exception 'una regla anual dice cuál es y trae su fecha o su monto' using errcode = 'NI001';
        end if;
      else raise exception 'la clase de parámetro no existe' using errcode = 'NI001';
    end case;
    if exists (select 1 from records r where r.collection_id = new.collection_id and r.id <> new.id and not r.archived
               and r.data ->> 'ejercicio' = d ->> 'ejercicio' and r.data ->> 'clase' = d ->> 'clase'
               and coalesce(r.data ->> 'regimen', '') = coalesce(d ->> 'regimen', '')
               and coalesce(r.data ->> 'tipo', '') = coalesce(d ->> 'tipo', '')
               and coalesce(r.data ->> 'regla', '') = coalesce(d ->> 'regla', '')) then
      raise exception 'ya hay un parámetro igual en ese ejercicio: las reglas no se pisan, deshaz el anterior si estaba mal' using errcode = 'NI001';
    end if;

  elsif c.key = 'tramos' then
    select data into par from records where id = (d ->> 'parametro')::uuid;
    if not (par.data ->> 'clase' = 'tarifa' or (par.data ->> 'clase' = 'regimen' and par.data ->> 'metodo' in ('tabla_marginal', 'tabla_sobre_total'))) then
      raise exception 'un tramo pertenece a una tarifa o a la tabla de un régimen' using errcode = 'NI001';
    end if;
    if exists (select 1 from records r where r.collection_id = new.collection_id and r.id <> new.id and not r.archived
               and r.data ->> 'parametro' = d ->> 'parametro'
               and (r.data ->> 'orden' = d ->> 'orden' or r.data ->> 'limite_inferior' = d ->> 'limite_inferior')) then
      raise exception 'la tabla ya tiene un tramo con ese orden o ese límite inferior' using errcode = 'NI001';
    end if;

  elsif c.key = 'fuentes' then
    if (d ->> 'tipo') <> 'nomina' and coalesce(btrim(d ->> 'valor'), '') = '' then
      raise exception 'esta fuente dice cuál procedencia o categoría de Finanzas es' using errcode = 'NI001';
    end if;
    if exists (select 1 from records r where r.collection_id = new.collection_id and r.id <> new.id and not r.archived
               and r.data ->> 'tipo' = d ->> 'tipo' and lower(btrim(coalesce(r.data ->> 'valor', ''))) = lower(btrim(coalesce(d ->> 'valor', '')))) then
      raise exception 'esa fuente ya va a un régimen: cámbiala en vez de repetirla' using errcode = 'NI001';
    end if;
  end if;
  return new;
end $$;

-- la clase ya existía y una colección de módulo no deja cambiar un campo suyo: se apaga el guardia solo durante esta sentencia
select set_config('session_replication_role', 'replica', true);
update collections
set schema = jsonb_set(
      jsonb_set(schema, '{campos}', jsonb_set(schema -> 'campos', '{clase,opciones}', '["uma","tope_global","tope_de_tipo","regimen","tarifa","regla_anual"]'::jsonb) || '{"sobre": {"tipo":"texto","etiqueta":"Sobre qué se mide el porcentaje","opciones":["total","acumulable","acumulable_anterior"]}, "regla": {"tipo": "texto", "etiqueta": "Qué regla anual es", "opciones": ["correccion_de_recibos", "devolucion_automatica", "limite_para_declarar", "limite_para_efirma"]}, "fecha": {"tipo": "fecha", "etiqueta": "Fecha de la regla"}}'::jsonb),
      '{orden}', coalesce(schema -> 'orden', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(schema -> 'campos') k)) || '["sobre", "regla", "fecha"]'::jsonb),
    version = version + 1
where owner_module = 'impuestos' and key = 'parametros' and not (schema -> 'campos' ? 'regla');
select set_config('session_replication_role', 'origin', true);

update collections
set schema = jsonb_set(
      jsonb_set(schema, '{campos}', (schema -> 'campos') || '{"estado":{"tipo":"texto","etiqueta":"Cómo va","opciones":["presentada","en_revision","depositada","con_problema"]},"deposito":{"tipo":"fecha","etiqueta":"Depositada el"},"nodo_saldo":{"tipo":"dinero","etiqueta":"Saldo que calculó Nodo al presentarla","moneda":"MXN"},"nodo_acumulable":{"tipo":"dinero","etiqueta":"Ingresos acumulables según Nodo","moneda":"MXN","minimo":0},"nodo_deducciones":{"tipo":"dinero","etiqueta":"Deducciones personales según Nodo","moneda":"MXN","minimo":0},"nodo_tarifa":{"tipo":"dinero","etiqueta":"ISR conforme a la tarifa según Nodo","moneda":"MXN","minimo":0},"nodo_retenido":{"tipo":"dinero","etiqueta":"ISR retenido según Nodo","moneda":"MXN","minimo":0},"sat_acumulable":{"tipo":"dinero","etiqueta":"Ingresos acumulables según el SAT","moneda":"MXN","minimo":0},"sat_deducciones":{"tipo":"dinero","etiqueta":"Deducciones personales según el SAT","moneda":"MXN","minimo":0},"sat_tarifa":{"tipo":"dinero","etiqueta":"ISR conforme a la tarifa según el SAT","moneda":"MXN","minimo":0},"sat_retenido":{"tipo":"dinero","etiqueta":"ISR retenido según el SAT","moneda":"MXN","minimo":0}}'::jsonb),
      '{orden}', coalesce(schema -> 'orden', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(schema -> 'campos') k)) || '["estado", "deposito", "nodo_saldo", "nodo_acumulable", "nodo_deducciones", "nodo_tarifa", "nodo_retenido", "sat_acumulable", "sat_deducciones", "sat_tarifa", "sat_retenido"]'::jsonb),
    version = version + 1
where owner_module = 'impuestos' and key = 'declaraciones' and not (schema -> 'campos' ? 'estado');
