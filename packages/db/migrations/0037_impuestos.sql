-- Impuestos: lo que la base impone para que ninguna vía de escritura (la web, un agente, un importador) deje un monto que no es un
-- entero de centavos, un porcentaje fuera de 0 a 100, una regla del ejercicio repetida o una regla sin lo que necesita para
-- calcular. Las reglas fiscales (UMA, topes, tarifa) son datos con vigencia por ejercicio: se añaden y no se pisan. Ninguna cifra
-- legal vive aquí. Los errores propios llevan el SQLSTATE NI001 (invalido).

create function app.check_tax_record() returns trigger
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
      when 'declaraciones' then array['saldo']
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
      else raise exception 'la clase de parámetro no existe' using errcode = 'NI001';
    end case;
    if exists (select 1 from records r where r.collection_id = new.collection_id and r.id <> new.id and not r.archived
               and r.data ->> 'ejercicio' = d ->> 'ejercicio' and r.data ->> 'clase' = d ->> 'clase'
               and coalesce(r.data ->> 'regimen', '') = coalesce(d ->> 'regimen', '')
               and coalesce(r.data ->> 'tipo', '') = coalesce(d ->> 'tipo', '')) then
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
create trigger records_9_tax before insert or update on records for each row execute function app.check_tax_record();

-- Convertir un área genérica de Impuestos en el área del módulo: marca sus colecciones como del módulo (la aplicación no puede
-- escribir esa columna), y las que mueven reglas o cuentas como «solo del módulo» con una llave. Quien administra el espacio,
-- nunca con llave. Devuelve cuántas marcó.
create function app.impuestos_adopt(p_area uuid, p_keys text[], p_sealed text[]) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform 1 from areas a where a.id = p_area and a.module = 'impuestos' and app.is_admin(a.workspace_id);
  if not found then raise exception 'convertir un área de Impuestos exige administrar su espacio' using errcode = '42501'; end if;
  update collections set owner_module = 'impuestos', module_writes_only = (key = any(p_sealed))
  where area_id = p_area and key = any(p_keys) and owner_module is null and not archived;
  get diagnostics n = row_count;
  return n;
end $$;

-- Lo contrario, para deshacer una conversión: las colecciones vuelven a ser del área. Un módulo no suelta sus colecciones desde
-- la aplicación: este es el único camino, y solo para quien administra. Se apagan los disparadores solo durante esa sentencia.
create function app.impuestos_release_area(p_area uuid) returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n integer;
begin
  if app.user_id() is null or app.key_id() is not null then raise exception 'sin actor' using errcode = '42501'; end if;
  perform 1 from areas a where a.id = p_area and a.module = 'impuestos' and app.is_admin(a.workspace_id);
  if not found then raise exception 'deshacer la conversión exige administrar el espacio del área' using errcode = '42501'; end if;
  perform set_config('session_replication_role', 'replica', true);
  update collections set owner_module = null, module_writes_only = false where area_id = p_area and owner_module = 'impuestos';
  get diagnostics n = row_count;
  perform set_config('session_replication_role', 'origin', true);
  return n;
end $$;
