-- El panel de quien administra la instalación (docs/adr/0003-modelo-de-privacidad.md): qué cuentas hay y cuánto se usan.
-- Solo cuentas y fechas: nunca nombres de áreas o espacios, módulos, registros, correos ni direcciones IP de otra persona.
-- No se registra nada nuevo: sale del libro (cambios) y de la última renovación de la sesión.
create function app.uso_de_la_instalacion() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  zona text;
  hoy date;
  sesiones jsonb := '{}';
  r jsonb;
begin
  if not app.es_admin_instalacion() then raise exception 'solo quien administra la instalación' using errcode = '42501'; end if;
  select timezone into zona from profiles where user_id = app.user_id();
  hoy := (now() at time zone zona)::date;
  -- las tablas de la librería de acceso no existen en una base recién migrada
  if to_regclass('auth.session') is not null then
    execute $q$select coalesce(jsonb_object_agg(u, en), jsonb_build_object()) from (select "userId"::text u, max("updatedAt") en from auth.session group by 1) s$q$ into sesiones;
  end if;
  with personas as (
    select p.user_id, p.name, p.username, p.created_at, p.deletion_requested_at is not null as se_borra,
           (sesiones ->> p.user_id::text)::timestamptz as sesion
    from profiles p where p.username <> 'persona_eliminada'
  ), hechos as (
    -- key_id nulo: lo hizo la persona en la aplicación; con llave, un servicio o conexión suya
    select l.actor_user_id as quien, (l.at at time zone zona)::date as dia, l.at, l.key_id is null as a_mano
    from ledger l join personas p on p.user_id = l.actor_user_id
  ), sumas as (
    select quien, max(at) filter (where a_mano) as cambio,
           count(distinct dia) filter (where a_mano and dia > hoy - 30) as dias,
           count(*) filter (where a_mano and dia > hoy - 30) as cambios,
           count(*) filter (where not a_mano and dia > hoy - 30) as con_llaves
    from hechos group by quien
  ), por_persona as (
    select p.*, greatest(p.sesion, s.cambio) as ultimo,
           coalesce(s.dias, 0) as dias, coalesce(s.cambios, 0) as cambios, coalesce(s.con_llaves, 0) as con_llaves,
           (select count(*) from areas a join workspaces w on w.id = a.workspace_id where w.owner_id = p.user_id and not a.archived) as areas
    from personas p left join sumas s on s.quien = p.user_id
  )
  select jsonb_build_object(
    'hoy', hoy,
    'totales', (select jsonb_build_object(
      'cuentas', count(*),
      'nuevas_30', count(*) filter (where (created_at at time zone zona)::date > hoy - 30),
      'activas_hoy', count(*) filter (where (ultimo at time zone zona)::date = hoy),
      'activas_7', count(*) filter (where (ultimo at time zone zona)::date > hoy - 7),
      'activas_30', count(*) filter (where (ultimo at time zone zona)::date > hoy - 30),
      'cambios_30', coalesce(sum(cambios), 0)) from por_persona),
    'dias', (select jsonb_agg(jsonb_build_object(
        'fecha', d::date,
        'personas', (select count(distinct h.quien) from hechos h where h.a_mano and h.dia = d::date),
        'cambios', (select count(*) from hechos h where h.a_mano and h.dia = d::date),
        'altas', (select count(*) from personas p where (p.created_at at time zone zona)::date = d::date)) order by d)
      from generate_series(hoy - 29, hoy, interval '1 day') d),
    'personas', (select coalesce(jsonb_agg(jsonb_build_object(
        'nombre', name, 'usuario', username, 'creada', (created_at at time zone zona)::date,
        'ultimo_uso', (ultimo at time zone zona)::date, 'dias_activos', dias, 'cambios', cambios,
        'con_llaves', con_llaves, 'areas', areas, 'se_borra', se_borra) order by ultimo desc nulls last, created_at desc), '[]'::jsonb)
      from (select * from por_persona order by ultimo desc nulls last, created_at desc limit 500) x)
  ) into r;
  return r;
end $$;
revoke all on function app.uso_de_la_instalacion() from public;
grant execute on function app.uso_de_la_instalacion() to nodo_app;
