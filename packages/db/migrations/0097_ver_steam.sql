-- Ver y jugar con Steam: los títulos de un área que ya es del módulo reciben «steam_appid» y «minutos_steam» al final del orden.
-- Solo si faltan; no toca registros, permisos ni funciones. Son los mismos campos que traen las áreas nuevas (modules/ver/src/esquema.ts).
update collections
set schema = jsonb_set(
      jsonb_set(
        jsonb_set(schema, '{campos,steam_appid}', '{"tipo": "texto", "etiqueta": "Juego de Steam"}'::jsonb),
        '{campos,minutos_steam}', '{"tipo": "entero", "etiqueta": "Minutos en Steam", "minimo": 0, "maximo": 6000000}'::jsonb),
      '{orden}', coalesce(schema -> 'orden', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(schema -> 'campos') k)) || '["steam_appid", "minutos_steam"]'::jsonb),
    version = version + 1
where owner_module = 'ver' and key = 'titulos' and not (schema -> 'campos' ? 'steam_appid');
