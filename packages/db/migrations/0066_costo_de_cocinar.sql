-- Costo de cocinar (Recetario): los precios de cada persona y lo que decidió no contar en una receta. Son privados aunque la receta
-- sea pública: cada fila es de su dueño y nadie más la ve. Solo se agregan tablas.
--   recetas_precios     «$50 el kilo» de un ingrediente: centavos por una cantidad de una base (g, ml, pieza o la unidad de la receta).
--                       Con receta_id vale solo en esa receta; sin él, en todas las recetas de la persona.
--   recetas_sin_contar  ingredientes que la persona no quiere contar en una receta («ya lo tengo»)

create table recetas_precios (
  user_id   uuid not null references profiles (user_id) on delete cascade,
  clave     text not null check (length(clave) between 1 and 120),
  nombre    text not null check (length(btrim(nombre)) between 1 and 120),
  receta_id uuid references recetas (id) on delete cascade,
  centavos  integer not null check (centavos between 1 and 100000000),
  cantidad  numeric not null check (cantidad > 0 and cantidad <= 1000000),
  base      text not null check (length(btrim(base)) between 1 and 30),
  anotado   date not null default current_date,
  actualizado timestamptz not null default now()
);
create unique index recetas_precios_unico on recetas_precios (user_id, clave, coalesce(receta_id, '00000000-0000-0000-0000-000000000000'));

create table recetas_sin_contar (
  user_id   uuid not null references profiles (user_id) on delete cascade,
  receta_id uuid not null references recetas (id) on delete cascade,
  clave     text not null check (length(clave) between 1 and 120),
  primary key (user_id, receta_id, clave)
);

alter table recetas_precios enable row level security;
alter table recetas_precios force row level security;
alter table recetas_sin_contar enable row level security;
alter table recetas_sin_contar force row level security;

create policy precios_ver on recetas_precios for select using (user_id = app.user_id() and app.recetario_puede('read'));
create policy precios_poner on recetas_precios for insert with check (user_id = app.user_id() and app.recetario_puede('write'));
create policy precios_cambiar on recetas_precios for update using (user_id = app.user_id() and app.recetario_puede('write')) with check (user_id = app.user_id() and app.recetario_puede('write'));
create policy precios_quitar on recetas_precios for delete using (user_id = app.user_id() and app.recetario_puede('write'));

create policy sin_contar_ver on recetas_sin_contar for select using (user_id = app.user_id() and app.recetario_puede('read'));
create policy sin_contar_poner on recetas_sin_contar for insert with check (user_id = app.user_id() and app.recetario_puede('write'));
create policy sin_contar_quitar on recetas_sin_contar for delete using (user_id = app.user_id() and app.recetario_puede('write'));

grant select, insert, delete on recetas_precios to nodo_app;
grant update (nombre, centavos, cantidad, base, anotado, actualizado) on recetas_precios to nodo_app;
grant select, insert, delete on recetas_sin_contar to nodo_app;
