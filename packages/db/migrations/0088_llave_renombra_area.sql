-- Una llave que tiene el permiso de crear áreas en un espacio (0017) también puede renombrar las áreas de ese espacio en que
-- tiene nivel «definicion», y ordenar las áreas que ve su persona. Nada más: ni archivarlas, ni moverlas, ni cambiar su
-- módulo. Sin ese permiso, una llave sigue sin tocar las áreas (0005).
drop policy areas_edit on areas;
create policy areas_edit on areas for update using (
  app.is_admin(workspace_id)
  or (app.key_id() is null and app.can(id, 'define'))
  or (app.key_id() is not null and app.can(id, 'define') and app.can_create_area(workspace_id))
);

create function app.check_area_key_edit() returns trigger
language plpgsql
as $$
begin
  if app.key_id() is null then return new; end if;
  if (to_jsonb(new) - array['name', 'version']) is distinct from (to_jsonb(old) - array['name', 'version']) then
    raise exception 'con una llave solo se cambia el nombre de un área' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger areas_key_edit before update on areas for each row execute function app.check_area_key_edit();

-- el orden es de la persona: su llave lo guarda si tiene el permiso de crear áreas en algún espacio
create function app.key_can_order_areas() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from key_space_grants g join agent_keys k on k.id = g.key_id
                 where g.key_id = app.key_id() and k.user_id = app.user_id()
                   and k.revoked_at is null and (k.expires_at is null or k.expires_at > now()))
$$;

drop policy area_order_own on area_order;
create policy area_order_own on area_order for all
  using (user_id = app.user_id() and (app.key_id() is null or app.key_can_order_areas()))
  with check (user_id = app.user_id() and (app.key_id() is null or app.key_can_order_areas()));
