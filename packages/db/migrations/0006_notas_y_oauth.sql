-- Notas por área para agentes y conexiones OAuth.
-- Cada área tiene una colección «notas»; las reglas solo las escribe una persona y la base lo impone.
-- Las conexiones OAuth son filas de agent_keys (kind = 'oauth'), así que los topes por área ya existen.

-- Una nota que un agente puede escribir es una observación, un pendiente o una propuesta; todo lo demás
-- (en la práctica, una regla) es de las personas. Es la misma función de 0005, ahora con lista cerrada.
create or replace function app.is_rule(coll uuid, data jsonb) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from collections where id = coll and key = 'notas')
     and coalesce(data ->> 'clase', '') not in ('observacion', 'pendiente', 'propuesta')
$$;

-- Con llave no se cambia la colección «notas» (sus campos ni su estado): ahí se apoya is_rule.
drop policy collections_edit on collections;
create policy collections_edit on collections for update
  using (app.can(area_id, 'define') and (app.key_id() is null or key <> 'notas'));

-- Toda área nace con sus notas, la cree quien la cree. Sin renglón en el libro: no es una acción de nadie.
create function app.seed_notes() returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  insert into collections (workspace_id, area_id, key, name, schema)
  values (new.workspace_id, new.id, 'notas', 'Notas', '{
    "campos": {
      "clase": { "tipo": "texto", "etiqueta": "Clase", "requerido": true, "opciones": ["regla", "observacion", "pendiente", "propuesta"] },
      "texto": { "tipo": "texto", "etiqueta": "Nota", "requerido": true },
      "vence": { "tipo": "fecha", "etiqueta": "Vence" }
    },
    "orden": ["clase", "texto", "vence"]
  }'::jsonb)
  on conflict (area_id, key) do nothing;
  return new;
end $$;
create trigger areas_seed_notes after insert on areas for each row execute function app.seed_notes();

-- Las áreas que ya existen.
insert into collections (workspace_id, area_id, key, name, schema)
select a.workspace_id, a.id, 'notas', 'Notas', '{
  "campos": {
    "clase": { "tipo": "texto", "etiqueta": "Clase", "requerido": true, "opciones": ["regla", "observacion", "pendiente", "propuesta"] },
    "texto": { "tipo": "texto", "etiqueta": "Nota", "requerido": true },
    "vence": { "tipo": "fecha", "etiqueta": "Vence" }
  },
  "orden": ["clase", "texto", "vence"]
}'::jsonb
from areas a
where not exists (select 1 from collections c where c.area_id = a.id and c.key = 'notas');

-- Para /mcp con OAuth, antes de que haya actor: la conexión vigente de esa persona con ese cliente, y anota el uso
-- (como mucho una vez por minuto). Nada más.
create function app.oauth_key_for(p_user uuid, p_client text) returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare k agent_keys;
begin
  select * into k from agent_keys
  where user_id = p_user and client_id = p_client and kind = 'oauth'
    and revoked_at is null and (expires_at is null or expires_at > now());
  if not found then return null; end if;
  if k.last_used_at is null or k.last_used_at < now() - interval '1 minute' then
    update agent_keys set last_used_at = now() where id = k.id;
  end if;
  return k.id;
end $$;

-- Si esa persona ya autorizó a ese cliente y la conexión sigue vigente: decide si se le vuelve a mostrar el consentimiento.
create function app.oauth_connected(p_user uuid, p_client text) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from agent_keys
                 where user_id = p_user and client_id = p_client and kind = 'oauth'
                   and revoked_at is null and (expires_at is null or expires_at > now()))
$$;
