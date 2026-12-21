-- El orden en que cada persona ve sus áreas (barra, «Más», hoja «Áreas», paleta e inicio). Es de una sola persona,
-- también para áreas compartidas, y una llave de agente no lo ve. Guarda solo ids: los de áreas que ya no se ven
-- se ignoran al leer y se limpian al guardar.

create table area_order (
  user_id    uuid primary key references profiles (user_id) on delete cascade,
  area_ids   uuid[] not null default '{}' check (cardinality(area_ids) <= 500),
  updated_at timestamptz not null default now()
);

alter table area_order enable row level security;
alter table area_order force row level security;

grant select, insert, update on area_order to nodo_app;
create policy area_order_own on area_order for all
  using (user_id = app.user_id() and app.key_id() is null)
  with check (user_id = app.user_id() and app.key_id() is null);
