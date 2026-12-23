-- Conexiones de dinero (docs/plan/conexiones.md): el mismo gasto en su área y en Finanzas, y lo que cada persona prefiere por área.
-- Solo añade: dos tablas y sus reglas. No conecta ni cambia nada de lo ya anotado.

create table money_links (
  id           uuid primary key default uuidv7(),
  -- el gasto en su área (un viaje, la casa, la salud…) y el movimiento de Finanzas
  record_id    uuid not null references records (id) on delete cascade,
  movement_id  uuid not null references records (id) on delete cascade,
  area_id      uuid not null references areas (id) on delete cascade,
  finance_id   uuid not null references areas (id) on delete cascade,
  kind         text not null default 'gasto' check (kind in ('gasto', 'reembolso')),
  -- los dos montos (en centavos) que la persona dio por buenos aunque no sean iguales: otra moneda, o solo una parte
  seen_record   bigint not null,
  seen_movement bigint not null,
  created_by   uuid references profiles (user_id) on delete set null,
  created_at   timestamptz not null default now()
);
create unique index money_links_movement on money_links (movement_id);
-- un gasto cuenta una sola vez en cada área de Finanzas; entre áreas de Finanzas distintas no se dice que ya hay otro
create unique index money_links_record on money_links (record_id, finance_id) where kind = 'gasto';
create index money_links_by_record on money_links (record_id);
create index money_links_finance on money_links (finance_id);

-- Las áreas las pone la base, no quien escribe: así las políticas de abajo miran las áreas de verdad.
create function app.fill_money_link() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare r record; m record;
begin
  if tg_op = 'UPDATE' then
    if (new.record_id, new.movement_id, new.area_id, new.finance_id, new.kind) is distinct from (old.record_id, old.movement_id, old.area_id, old.finance_id, old.kind) then
      raise exception 'una conexión no cambia de gasto ni de movimiento: se suelta y se hace otra' using errcode = 'NI001';
    end if;
    return new;
  end if;
  select x.area_id, x.archived, c.owner_module as module into r from records x join collections c on c.id = x.collection_id where x.id = new.record_id;
  select x.area_id, x.archived, c.owner_module as module, c.key, x.data ->> 'clase' as clase into m from records x join collections c on c.id = x.collection_id where x.id = new.movement_id;
  if r.area_id is null or m.area_id is null or r.archived or m.archived or r.module is null or r.module = 'finanzas' or m.module is distinct from 'finanzas' or m.key <> 'movimientos' then
    raise exception 'una conexión une un gasto vivo de un área con un movimiento vivo de Finanzas' using errcode = 'NI001';
  end if;
  if (new.kind = 'reembolso') <> (m.clase = 'reembolso') or (new.kind = 'gasto' and m.clase not in ('gasto', 'compra_meses')) then
    raise exception 'solo se conecta un gasto, una compra a meses o un reembolso' using errcode = 'NI001';
  end if;
  new.area_id := r.area_id;
  new.finance_id := m.area_id;
  new.created_by := app.user_id();
  return new;
end $$;
create trigger money_links_fill before insert or update on money_links for each row execute function app.fill_money_link();

alter table money_links enable row level security;
alter table money_links force row level security;
grant select, insert, update (seen_record, seen_movement), delete on money_links to nodo_app;
-- se ve con lectura en las dos áreas y se toca con escritura en las dos; una llave, con las dos dadas
create policy money_links_read on money_links for select using (app.can(area_id, 'read') and app.can(finance_id, 'read'));
create policy money_links_insert on money_links for insert with check (app.can(area_id, 'write') and app.can(finance_id, 'write'));
create policy money_links_update on money_links for update using (app.can(area_id, 'write') and app.can(finance_id, 'write')) with check (app.can(area_id, 'write') and app.can(finance_id, 'write'));
create policy money_links_delete on money_links for delete using (app.can(area_id, 'write') and app.can(finance_id, 'write'));

-- Lo que cada persona prefiere en cada área: «Anotar solo», «Preguntarme» o «No conectar», y su cuenta y categoría habituales.
create table money_preferences (
  user_id     uuid not null references profiles (user_id) on delete cascade,
  area_id     uuid not null references areas (id) on delete cascade,
  mode        text not null default 'preguntar' check (mode in ('solo', 'preguntar', 'no')),
  finance_id  uuid references areas (id) on delete cascade,
  account_id  uuid references records (id) on delete cascade,
  category_id uuid references records (id) on delete cascade,
  -- Salud: mandar también qué fue, y no solo «Salud»
  detail      boolean not null default false,
  updated_at  timestamptz not null default now(),
  primary key (user_id, area_id)
);
alter table money_preferences enable row level security;
alter table money_preferences force row level security;
grant select, insert, update, delete on money_preferences to nodo_app;
create policy money_preferences_own on money_preferences for all
  using (user_id = app.user_id() and app.can(area_id, 'read'))
  with check (user_id = app.user_id() and app.can(area_id, 'read'));

-- Los pagos de Casa y los gastos de Salud (colecciones nuevas): un monto entero de centavos mayor que cero, por cualquier vía de escritura.
create function app.check_area_expense() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c record;
begin
  if new.archived then return new; end if;
  select key, owner_module into c from collections where id = new.collection_id;
  if c.owner_module is null or (c.owner_module, c.key) not in (('casa', 'pagos_hechos'), ('salud', 'gastos_de_salud')) then return new; end if;
  if jsonb_typeof(new.data -> 'monto') is distinct from 'number' or (new.data ->> 'monto') !~ '^[0-9]+$' or (new.data ->> 'monto')::numeric not between 1 and 10000000000000 then
    raise exception 'el monto debe ser un entero de centavos mayor que cero' using errcode = 'NI001';
  end if;
  if coalesce(new.data ->> 'moneda', '') not in ('MXN', 'USD') then
    raise exception 'la moneda debe ser MXN o USD' using errcode = 'NI001';
  end if;
  return new;
end $$;
create trigger records_9_area_expense before insert or update on records for each row execute function app.check_area_expense();
