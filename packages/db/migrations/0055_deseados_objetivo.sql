-- Deseados: el precio objetivo («Avísame si baja a…»). Un área de Deseados que ya es del módulo recibe el campo «objetivo»
-- (dinero en la moneda del propio deseo, mínimo 1, opcional) al final del orden. Solo si falta; no toca registros, permisos
-- ni funciones. Es el mismo campo que traen las áreas nuevas (modules/deseados/src/esquema.ts).
update collections
set schema = jsonb_set(
      jsonb_set(schema, '{campos,objetivo}', '{"tipo": "dinero", "etiqueta": "Avísame si baja a", "moneda_en": "moneda", "minimo": 1}'::jsonb),
      '{orden}', coalesce(schema -> 'orden', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(schema -> 'campos') k)) || '"objetivo"'::jsonb),
    version = version + 1
where owner_module = 'deseados' and key = 'deseados' and not (schema -> 'campos' ? 'objetivo');
