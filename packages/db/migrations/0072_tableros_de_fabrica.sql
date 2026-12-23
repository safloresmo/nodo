-- «De fábrica»: la versión en que un tablero lo dejó por última vez una puesta al día del módulo (null: nunca desde que se creó).
-- Un tablero sigue sin editar mientras su versión sea `coalesce(factory_version, 1)`: ponerlo al día sube la versión y esta columna
-- a la vez, y cualquier otro cambio (editar, renombrar, archivar, deshacer) sube solo la versión. Solo añade.
alter table dashboards add column factory_version integer;
grant update (factory_version) on dashboards to nodo_app;

-- Los que ya se pusieron al día antes: solo si el último renglón del libro del tablero es un cambio hecho por esa puesta al día
-- (los motivos que mandaba la web), sin ser un deshacer, y deja el tablero en la versión que tiene hoy. Si no, siguen como editados.
update dashboards d
   set factory_version = d.version
  from (
    select distinct on (target_id) target_id, action, reason, undoes, (after ->> 'version')::integer as version
      from ledger
     where target_type = 'dashboard'
     order by target_id, at desc, id desc
  ) l
 where l.target_id = d.id
   and l.action = 'update'
   and l.undoes is null
   and l.version = d.version
   and l.reason in ('tableros puestos al día desde la web', 'área puesta al día desde la web', 'puesta al día desde la web', 'puesta al día desde Lo que te toca');
