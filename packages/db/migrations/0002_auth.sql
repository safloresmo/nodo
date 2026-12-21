-- Cuentas y sesiones viven aparte, en el esquema auth, con su propio rol. La aplicación
-- (nodo_app) no puede leer sesiones ni contraseñas, y nodo_auth no puede leer contenido.
-- Las tablas de este esquema las crea y actualiza la librería de autenticación.

do $$ begin
  if not exists (select from pg_roles where rolname = 'nodo_auth') then
    create role nodo_auth login nosuperuser nobypassrls nocreatedb nocreaterole;
  end if;
end $$;

create schema auth;
grant usage on schema auth to nodo_auth;
-- vale para las tablas que el superusuario cree aquí más adelante
alter default privileges in schema auth grant select, insert, update, delete on tables to nodo_auth;

-- Para avisar antes de crear la cuenta, sin exponer la tabla de perfiles.
create function app.username_taken(p_username text) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select exists (select 1 from profiles where username = p_username) $$;
