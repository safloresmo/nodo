-- Ver y jugar con Trakt: los títulos de un área que ya es del módulo reciben «trakt_id» al final del orden.
-- Solo si falta; no toca registros, permisos ni funciones. Es el mismo campo que traen las áreas nuevas (modules/ver/src/esquema.ts).
update collections
set schema = jsonb_set(
      jsonb_set(schema, '{campos,trakt_id}', '{"tipo": "texto", "etiqueta": "Título de Trakt"}'::jsonb),
      '{orden}', coalesce(schema -> 'orden', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(schema -> 'campos') k)) || '["trakt_id"]'::jsonb),
    version = version + 1
where owner_module = 'ver' and key = 'titulos' and not (schema -> 'campos' ? 'trakt_id');
