-- Los cuidados y las salidas de las plantas son de quien los anota: la base lo decía solo en la colección que crea Casa, pero no en
-- la función que fija las reglas de persona de Casa (el mismo texto está en modules/casa/src/esquema.ts y una prueba compara los dos).
create or replace function app.casa_own_rules(p_key text) returns jsonb
language sql immutable
as $$
  select case p_key
    when 'gastos' then '{"soloCreador": true, "soloPropio": ["pago"]}'::jsonb
    when 'partes' then '{"soloCreador": true, "relacionPropia": ["gasto"]}'::jsonb
    when 'liquidaciones' then '{"soloCreador": true, "alMenosUno": [["de", "a"]]}'::jsonb
    when 'ausencias' then '{"filaDe": "persona"}'::jsonb
    when 'hechos' then '{"filaDe": "persona"}'::jsonb
    when 'cuidados_plantas' then '{"filaDe": "persona"}'::jsonb
    when 'salidas_plantas' then '{"filaDe": "persona"}'::jsonb
    when 'quehaceres' then '{"cedible": ["responsable_id"], "soloPropio": ["ultimo_por"]}'::jsonb
    when 'super' then '{"soloPropio": ["comprado_por"]}'::jsonb
    else '{}'::jsonb end
$$;

update collections set own_rules = app.casa_own_rules(key) where owner_module = 'casa' and key in ('cuidados_plantas', 'salidas_plantas') and own_rules <> app.casa_own_rules(key);
