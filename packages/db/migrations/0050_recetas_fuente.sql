-- La fuente de una receta (docs/adr/0015-recetario-publico.md): de dónde salió y con qué licencia. Solo se agregan columnas nulas.
-- El enlace o la licencia sin nombre de fuente no se guardan.
alter table recetas
  add column fuente_nombre   text check (length(btrim(fuente_nombre)) between 1 and 120),
  add column fuente_url      text check (length(fuente_url) <= 500 and fuente_url ~ '^https://[^[:space:]/?#@]+([/?#][^[:space:]]*)?$'),
  add column fuente_licencia text check (length(btrim(fuente_licencia)) between 1 and 60),
  add constraint recetas_fuente_con_nombre check (fuente_nombre is not null or (fuente_url is null and fuente_licencia is null));
grant update (fuente_nombre, fuente_url, fuente_licencia) on recetas to nodo_app;
