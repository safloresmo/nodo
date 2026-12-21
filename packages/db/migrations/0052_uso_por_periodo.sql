-- El panel de quien administra la instalación, con el periodo a elegir y más conteos (docs/adr/0003-modelo-de-privacidad.md).
-- Sigue siendo solo cuentas y fechas. Lo que se usa por tipo de área se dice sin nombres y, con menos de 3 cuentas, sin cifra:
-- en una instalación chica una cifra así señalaría a una persona.
drop function app.uso_de_la_instalacion();
create function app.uso_de_la_instalacion(p_dias integer) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  zona text;
  hoy date;
  sesiones jsonb := '{}';
  r jsonb;
begin
  if not app.es_admin_instalacion() then raise exception 'solo quien administra la instalación' using errcode = '42501'; end if;
  if p_dias is null or p_dias not between 1 and 90 then raise exception 'el periodo va de 1 a 90 días' using errcode = '22023'; end if;
  select timezone into zona from profiles where user_id = app.user_id();
  hoy := (now() at time zone zona)::date;
  -- las tablas de la librería de acceso no existen en una base recién migrada
  if to_regclass('auth.session') is not null then
    execute $q$select coalesce(jsonb_object_agg(u, en), jsonb_build_object()) from (select "userId"::text u, max("updatedAt") en from auth.session group by 1) s$q$ into sesiones;
  end if;
  with personas as (
    select p.user_id, p.name, p.username, p.created_at, (p.created_at at time zone zona)::date as creada, p.deletion_requested_at is not null as se_borra,
           (sesiones ->> p.user_id::text)::timestamptz as sesion
    from profiles p where p.username <> 'persona_eliminada'
  ), hechos as (
    -- key_id nulo: lo hizo la persona en la aplicación; con llave, un servicio o conexión suya
    select l.actor_user_id as quien, (l.at at time zone zona)::date as dia, l.at, l.key_id is null as a_mano
    from ledger l join personas p on p.user_id = l.actor_user_id
  ), sumas as (
    select quien, max(at) filter (where a_mano) as cambio,
           count(distinct dia) filter (where a_mano and dia > hoy - p_dias) as dias,
           count(*) filter (where a_mano and dia > hoy - p_dias) as cambios,
           count(*) filter (where a_mano and dia > hoy - 2 * p_dias and dia <= hoy - p_dias) as cambios_antes,
           count(*) filter (where not a_mano and dia > hoy - p_dias) as con_llaves
    from hechos group by quien
  ), por_persona as (
    select p.*, greatest(p.sesion, s.cambio) as ultimo, s.cambio is null as sin_estrenar,
           coalesce(s.dias, 0) as dias, coalesce(s.cambios, 0) as cambios, coalesce(s.cambios_antes, 0) as cambios_antes, coalesce(s.con_llaves, 0) as con_llaves,
           (select count(*) from areas a join workspaces w on w.id = a.workspace_id where w.owner_id = p.user_id and not a.archived) as areas
    from personas p left join sumas s on s.quien = p.user_id
  ), por_dia as (
    select dia, count(distinct quien) filter (where a_mano) as personas, count(*) filter (where a_mano) as cambios, count(*) filter (where not a_mano) as con_llaves
    from hechos where dia > hoy - p_dias group by dia
  ), modulos as (
    select a.module as modulo, count(distinct w.owner_id) as cuentas
    from areas a join workspaces w on w.id = a.workspace_id where not a.archived group by a.module
  )
  select jsonb_build_object(
    'hoy', hoy,
    'periodo', p_dias,
    'totales', (select jsonb_build_object(
      'cuentas', count(*),
      'nuevas', count(*) filter (where creada > hoy - p_dias),
      'nuevas_antes', count(*) filter (where creada > hoy - 2 * p_dias and creada <= hoy - p_dias),
      'activas_hoy', count(*) filter (where (ultimo at time zone zona)::date = hoy),
      'activas_7', count(*) filter (where (ultimo at time zone zona)::date > hoy - 7),
      'activas', count(*) filter (where (ultimo at time zone zona)::date > hoy - p_dias),
      'vuelven', count(*) filter (where dias >= 2),
      'sin_estrenar', count(*) filter (where sin_estrenar),
      'cambios', coalesce(sum(cambios), 0),
      'cambios_antes', coalesce(sum(cambios_antes), 0),
      'con_llaves', coalesce(sum(con_llaves), 0)) from por_persona),
    'dias', (select jsonb_agg(jsonb_build_object(
        'fecha', d::date, 'personas', coalesce(x.personas, 0), 'cambios', coalesce(x.cambios, 0), 'con_llaves', coalesce(x.con_llaves, 0),
        'altas', (select count(*) from personas p where p.creada = d::date),
        'cuentas', (select count(*) from personas p where p.creada <= d::date)) order by d)
      from generate_series(hoy - p_dias + 1, hoy, interval '1 day') d left join por_dia x on x.dia = d::date),
    'modulos', (select coalesce(jsonb_agg(jsonb_build_object('modulo', modulo, 'cuentas', case when cuentas >= 3 then cuentas end) order by case when cuentas >= 3 then cuentas else 0 end desc, modulo), '[]') from modulos),
    'contenido', jsonb_build_object(
      'areas', (select count(*) from areas where not archived),
      'espacios_compartidos', (select count(*) from workspaces where kind = 'shared'),
      'registros', (select count(*) from records where not archived),
      'recetas', (select count(*) from recetas where not archivada),
      'enlaces_publicos', (select count(*) from public_links l join agent_keys k on k.id = l.key_id where k.revoked_at is null and (k.expires_at is null or k.expires_at > now()))),
    'conexiones', jsonb_build_object(
      'servicios', (select count(*) from connections where status = 'activa'),
      'servicios_con_error', (select count(*) from connections where status = 'con_error'),
      'dispositivos_con_avisos', (select count(*) from push_subscriptions where failures < 5)),
    'invitaciones', (select jsonb_build_object(
      'abiertas', count(*) filter (where revoked_at is null and expires_at > now() and uses < max_uses),
      'usadas', coalesce(sum(uses), 0)) from instance_invites),
    'servidor', jsonb_build_object(
      'base_bytes', pg_database_size(current_database()),
      'trabajos_pendientes', (select count(*) from jobs where state in ('pending', 'running')),
      'trabajos_fallidos', (select coalesce(jsonb_agg(jsonb_build_object('tipo', kind, 'cuantos', n, 'ultimo', (ultimo at time zone zona)::date) order by ultimo desc), '[]')
                          from (select kind, count(*) n, max(coalesce(finished_at, created_at)) ultimo from jobs where state = 'failed' group by kind) f)),
    'personas', (select coalesce(jsonb_agg(jsonb_build_object(
        'nombre', name, 'usuario', username, 'creada', creada,
        'ultimo_uso', (ultimo at time zone zona)::date, 'dias_activos', dias, 'cambios', cambios, 'cambios_antes', cambios_antes,
        'con_llaves', con_llaves, 'areas', areas, 'se_borra', se_borra) order by ultimo desc nulls last, created_at desc), '[]')
      from (select * from por_persona order by ultimo desc nulls last, created_at desc limit 500) x)
  ) into r;
  return r;
end $$;
revoke all on function app.uso_de_la_instalacion(integer) from public;
grant execute on function app.uso_de_la_instalacion(integer) to nodo_app;
