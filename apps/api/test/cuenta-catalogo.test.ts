import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { migrateAuth } from "../src/auth.ts";

// La red de seguridad del borrado de cuentas: recorre el catálogo de la base (el esquema de Nodo y el de autenticación)
// y falla si alguna columna que apunta a una persona no tiene dicho qué pasa con ella al borrar la cuenta. Una tabla
// nueva con una referencia a una persona no pasa de aquí hasta que se decida (y se siembre, para que esta prueba la mire).

type Que = "borra" | "cascada" | "anonimiza";
interface Entrada {
  que: Que;
  /** Cómo queda una fila de esa tabla con la persona dentro, para comprobar que después ya no está. */
  sembrar: (c: Contexto) => Promise<unknown>;
}
interface Contexto {
  yo: string;
  otro: string;
  ws: string;
  area: string;
  coleccion: string;
  llave: string;
  conexion: string;
  sql: (texto: string, params?: unknown[]) => Promise<any[]>;
  /** Inserta rellenando lo obligatorio que no se dice con valores de relleno, según el tipo. */
  fila: (tabla: string, valores: Record<string, unknown>) => Promise<void>;
}

const REGISTRO: Record<string, Entrada> = {
  "public.access_invites.invited_by": { que: "anonimiza", sembrar: ({ sql, yo, ws }) => sql("insert into access_invites (workspace_id, invited_by, invitee_username, role, grants, expires_at, accepted_at) values ($1, $2, 'alguien', 'member', '[]', now() + interval '1 day', now())", [ws, yo]) },
  "public.access_invites.invitee_id": { que: "borra", sembrar: ({ sql, yo, otro, ws }) => sql("insert into access_invites (workspace_id, invited_by, invitee_username, invitee_id, role, grants, expires_at) values ($1, $2, 'zoe', $3, 'member', '[]', now() + interval '1 day')", [ws, otro, yo]) },
  "public.agent_keys.user_id": { que: "borra", sembrar: async () => {} /* ya sembrada con la llave del contexto */ },
  "public.approval_requests.user_id": { que: "cascada", sembrar: ({ sql, yo, llave, area }) => sql("insert into approval_requests (user_id, key_id, area_id, action, input_hash, input, summary, amount, state) values ($1, $2, $3, 'casa.registrar_gasto', repeat('a', 64), '{}', 'un gasto', 600000, 'null')", [yo, llave, area]) },
  "public.area_order.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into area_order (user_id) values ($1)", [yo]) },
  "public.area_grants.user_id": { que: "borra", sembrar: ({ sql, yo, area, ws }) => sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [area, ws, yo]) },
  "public.connection_uses.user_id": { que: "cascada", sembrar: ({ sql, yo, conexion }) => sql("insert into connection_uses (connection_id, user_id, operation, effect, ok) values ($1, $2, 'leer', 'lee', true)", [conexion, yo]) },
  "public.connections.user_id": { que: "cascada", sembrar: async () => {} },
  "public.connector_apps.updated_by": { que: "anonimiza", sembrar: ({ sql, yo }) => sql("insert into connector_apps (connector_id, client_id, secret_enc, secret_version, updated_by) values ('hevy', 'cliente', '\\x0102', 'v1', $1)", [yo]) },
  "public.day_plans.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into day_plans (user_id, day) values ($1, '2026-12-22')", [yo]) },
  "public.mood_days.user_id": { que: "cascada", sembrar: ({ sql, yo, area }) => sql("insert into mood_days (user_id, area_id, day, mood, note) values ($1, $2, '2026-12-20', 3, 'una nota')", [yo, area]) },
  "public.mood_settings.user_id": { que: "cascada", sembrar: ({ sql, yo, area }) => sql("insert into mood_settings (user_id, area_id, reminder) values ($1, $2, true)", [yo, area]) },
  "public.symptom_days.user_id": { que: "cascada", sembrar: async ({ sql, yo, area }) => {
    const s = (await sql("insert into symptoms (user_id, area_id, name) values ($1, $2, 'Dolor') returning id", [yo, area]))[0].id;
    await sql("insert into symptom_days (user_id, area_id, symptom_id, day, strength) values ($1, $2, $3, '2026-12-20', 1)", [yo, area, s]);
  } },
  "public.symptoms.user_id": { que: "cascada", sembrar: ({ sql, yo, area }) => sql("insert into symptoms (user_id, area_id, name) values ($1, $2, 'Cansancio')", [yo, area]) },
  "public.documents.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into documents (user_id, kind, name, expires_on) values ($1, 'licencia', 'Licencia', '2027-01-10')", [yo]) },
  "public.export_files.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into export_files (user_id) values ($1)", [yo]) },
  // la conexión se queda (es de las dos áreas); solo pierde quién la hizo
  "public.money_links.created_by": { que: "anonimiza", sembrar: async ({ sql, yo, otro, ws, area }) => {
    // la colección se vuelve del módulo ya con su registro: aquí no hacen falta las reglas de Finanzas
    const con = async (modulo: string, clave: string, datos: string) => {
      const c = (await sql("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, $3, $3, '{\"campos\": {\"x\": {\"tipo\": \"texto\"}}}') returning id", [ws, area, clave]))[0].id;
      const r = (await sql("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [ws, area, c, datos, otro]))[0].id;
      await sql("update collections set owner_module = $2 where id = $1", [c, modulo]);
      return r;
    };
    const gasto = await con("trabajo", "zz_gastos", "{}");
    const mov = await con("finanzas", "movimientos", '{"clase": "gasto", "importe": -100}');
    await sql("insert into money_links (record_id, movement_id, seen_record, seen_movement) values ($1, $2, 1, 1)", [gasto, mov]);
    await sql("update money_links set created_by = $1", [yo]);
  } },
  "public.money_preferences.user_id": { que: "cascada", sembrar: ({ sql, yo, area }) => sql("insert into money_preferences (user_id, area_id, mode) values ($1, $2, 'no')", [yo, area]) },
  "public.gift_people.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into gift_people (user_id, name) values ($1, 'Elena')", [yo]) },
  "public.gift_dates.user_id": { que: "cascada", sembrar: async ({ sql, yo }) => {
    const persona = (await sql("select id from gift_people where user_id = $1 limit 1", [yo]))[0].id;
    await sql("insert into gift_dates (user_id, recipient_id, kind, month, day) values ($1, $2, 'cumple', 1, 6)", [yo, persona]);
  } },
  "public.gift_ideas.user_id": { que: "cascada", sembrar: async ({ sql, yo }) => {
    const persona = (await sql("select id from gift_people where user_id = $1 limit 1", [yo]))[0].id;
    await sql("insert into gift_ideas (user_id, recipient_id, name) values ($1, $2, 'Tetera')", [yo, persona]);
  } },
  "public.gift_budgets.user_id": { que: "cascada", sembrar: async ({ sql, yo }) => {
    const persona = (await sql("select id from gift_people where user_id = $1 limit 1", [yo]))[0].id;
    await sql("insert into gift_budgets (user_id, recipient_id, year, amount_cents) values ($1, $2, 2027, 150000)", [yo, persona]);
  } },
  "public.gift_photos.user_id": { que: "cascada", sembrar: async ({ sql, yo }) => {
    const persona = (await sql("select id from gift_people where user_id = $1 limit 1", [yo]))[0].id;
    await sql("insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values ($1, 'image/png', 1, 1, 1, '\\x01') on conflict do nothing", ["c".repeat(64)]);
    await sql("insert into gift_photos (ref_id, user_id, huella) values ($1, $2, $3)", [persona, yo, "c".repeat(64)]);
  } },
  // Personas: solo de quien las escribió; todo cuelga del perfil (y cada apunte de su persona), así que se va en cascada
  // Recuerdos: solo de quien los escribió; todo cuelga del perfil y la foto de su día
  "public.memory_settings.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into memory_settings (user_id, open_to_keys) values ($1, true)", [yo]) },
  "public.memories.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into memories (user_id, day, body) values ($1, '2026-12-01', 'comimos en casa')", [yo]) },
  "public.memory_photos.user_id": { que: "cascada", sembrar: async ({ sql, yo }) => {
    const dia = (await sql("select id from memories where user_id = $1 limit 1", [yo]))[0].id;
    await sql("insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values ($1, 'image/png', 1, 1, 1, '\\x01') on conflict do nothing", ["e".repeat(64)]);
    await sql("insert into memory_photos (memory_id, user_id, huella) values ($1, $2, $3)", [dia, yo, "e".repeat(64)]);
  } },
  "public.people_settings.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into people_settings (user_id, open_to_keys) values ($1, true)", [yo]) },
  "public.people.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into people (user_id, name) values ($1, 'Mamá')", [yo]) },
  "public.people_talks.user_id": { que: "cascada", sembrar: async ({ sql, yo }) => {
    const persona = (await sql("select id from people where user_id = $1 limit 1", [yo]))[0].id;
    await sql("insert into people_talks (user_id, person_id, on_day, note) values ($1, $2, '2026-12-01', 'llamada')", [yo, persona]);
  } },
  "public.people_notes.user_id": { que: "cascada", sembrar: async ({ sql, yo }) => {
    const persona = (await sql("select id from people where user_id = $1 limit 1", [yo]))[0].id;
    await sql("insert into people_notes (user_id, person_id, kind, body) values ($1, $2, 'gusta', 'el café')", [yo, persona]);
  } },
  "public.people_links.user_id": { que: "cascada", sembrar: async ({ sql, yo }) => {
    const persona = (await sql("select id from people where user_id = $1 limit 1", [yo]))[0].id;
    await sql("insert into people_links (user_id, person_id, kind, ref) values ($1, $2, 'regalos', '{\"id\": \"x\"}')", [yo, persona]);
  } },
  "public.imagenes_pedidas.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into imagenes_pedidas (user_id) values ($1)", [yo]) },
  "public.instance_invites.created_by": { que: "anonimiza", sembrar: ({ sql, yo }) => sql("insert into instance_invites (code_hash, created_by, expires_at) values ($1, $2, now() + interval '1 day')", [randomUUID(), yo]) },
  "public.invitations.accepted_by": { que: "anonimiza", sembrar: ({ sql, yo, otro, ws }) => sql("insert into invitations (workspace_id, invited_by, accepted_by, accepted_at, role, grants, token_hash, expires_at) values ($1, $2, $3, now(), 'member', '[]', $4, now() + interval '1 day')", [ws, otro, yo, randomUUID()]) },
  "public.invitations.invited_by": { que: "anonimiza", sembrar: ({ sql, yo, ws }) => sql("insert into invitations (workspace_id, invited_by, role, grants, token_hash, expires_at) values ($1, $2, 'member', '[]', $3, now() + interval '1 day')", [ws, yo, randomUUID()]) },
  "public.jobs.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into jobs (kind, user_id, key) values ('logo', $1, 'logo:x.com')", [yo]) },
  "public.key_connections.user_id": { que: "cascada", sembrar: ({ sql, yo, llave, conexion }) => sql("insert into key_connections (key_id, connection_id, user_id) values ($1, $2, $3)", [llave, conexion, yo]) },
  "public.ledger.actor_user_id": { que: "anonimiza", sembrar: ({ sql, yo, ws, area }) => sql("insert into ledger (workspace_id, area_id, actor_user_id, key_id, action, target_type, target_id, after, reason) values ($1, $2, $3, null, 'create', 'record', $4, $5, 'x')", [ws, area, yo, randomUUID(), JSON.stringify({ quien: yo })]) },
  "public.memberships.user_id": { que: "borra", sembrar: async () => {} /* membresía del espacio ajeno, sembrada abajo */ },
  "public.oauth_requests.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into oauth_requests (user_id, connector_id, state_hash, session_hash, back, expires_at) values ($1, 'hevy', $2, 'sesion', '/integraciones', now() + interval '10 minutes')", [yo, randomUUID()]) },
  "public.notification_settings.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into notification_settings (user_id) values ($1)", [yo]) },
  "public.profiles.user_id": { que: "borra", sembrar: async () => {} },
  "public.push_subscriptions.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into push_subscriptions (user_id, endpoint, p256dh, auth) values ($1, 'https://push.ejemplo/zoe', $2, $3)", [yo, "p".repeat(87), "a".repeat(22)]) },
  "public.records.created_by": { que: "anonimiza", sembrar: ({ sql, yo, ws, area, coleccion }) => sql("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{}', $4)", [ws, area, coleccion, yo]) },
  "public.imagenes_de_registro.user_id": { que: "cascada", sembrar: async ({ sql, yo }) => {
    // el registro que ya sembró «records.created_by»: lo que escribió en el espacio ajeno no se cuenta dos veces
    const registro = (await sql("select id from records where created_by = $1 limit 1", [yo]))[0].id;
    await sql("insert into imagenes_de_registro (registro_id, campo, user_id, url, estado) values ($1, 'foto', $2, 'https://cdn.ejemplo.com/a.png', 'pendiente')", [registro, yo]);
  } },
  "public.recetario_miembros.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into recetario_miembros (user_id) values ($1)", [yo]) },
  "public.recetas.autor_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into recetas (autor_id, nombre, tipo_comida) values ($1, 'Sopa', 'comida')", [yo]) },
  "public.friend_links.owner_id": { que: "cascada", sembrar: async ({ sql, yo, ws, area }) => {
    const grupo = (await sql("select id from records where created_by = $1 limit 1", [yo]))[0].id;
    await sql("insert into friend_links (workspace_id, area_id, owner_id, group_id, token_hash, prefix) values ($1, $2, $3, $4, $5, 'nodo_c_aaaaa')", [ws, area, yo, grupo, "a".repeat(64)]);
  } },
  "public.recetas_precios.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into recetas_precios (user_id, clave, nombre, centavos, cantidad, base) values ($1, 'cebolla', 'Cebolla', 4000, 1000, 'g')", [yo]) },
  "public.recetas_sin_contar.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("with r as (insert into recetas (autor_id, nombre, tipo_comida) values ($1, 'Sopa', 'comida') returning id) insert into recetas_sin_contar (user_id, receta_id, clave) select $1, id, 'sal' from r", [yo]) },
  "public.recetas_favoritas.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("with r as (insert into recetas (autor_id, nombre, tipo_comida) values ($1, 'Sopa', 'comida') returning id) insert into recetas_favoritas (user_id, receta_id) select $1, id from r", [yo]) },
  "public.recetas_reportes.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("with r as (insert into recetas (autor_id, nombre, tipo_comida) values ($1, 'Sopa', 'comida') returning id) insert into recetas_reportes (receta_id, user_id, motivo) select id, $1, 'spam' from r", [yo]) },
  "public.recetas_moderacion.admin_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("with r as (insert into recetas (autor_id, nombre, tipo_comida) values ($1, 'Sopa', 'comida') returning id) insert into recetas_moderacion (receta_id, admin_id, accion, motivo) select id, $1, 'archivar', 'prueba' from r", [yo]) },
  "public.vistas_pedidas.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into vistas_pedidas (user_id) values ($1)", [yo]) },
  "public.vistas_de_enlace.user_id": { que: "cascada", sembrar: async ({ sql, yo }) => {
    const registro = (await sql("select id from records where created_by = $1 limit 1", [yo]))[0].id;
    await sql("insert into vistas_de_enlace (registro_id, campo, user_id, url, estado) values ($1, 'enlace', $2, 'https://tienda.ejemplo.com/a', 'pendiente')", [registro, yo]);
  } },
  "public.tickets.user_id": { que: "cascada", sembrar: async ({ sql, yo }) => {
    const registro = (await sql("select id from records where created_by = $1 limit 1", [yo]))[0].id;
    await sql("insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values ($1, 'image/png', 1, 1, 1, '\\x01') on conflict do nothing", ["b".repeat(64)]);
    await sql("insert into tickets (registro_id, user_id, huella) values ($1, $2, $3)", [registro, yo, "b".repeat(64)]);
  } },
  "public.ubicaciones_cache.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into ubicaciones_cache (user_id, consulta, hallada) values ($1, 'x', false)", [yo]) },
  "public.ubicar_pedidas.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into ubicar_pedidas (user_id) values ($1)", [yo]) },
  "public.fotos_de_perfil.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into fotos_de_perfil(user_id,tipo,huella,datos) values($1,'image/jpeg',$2,$3)", [yo, "a".repeat(64), Buffer.from([1])]) },
  "public.fotos_de_perfil_cambios.user_id": { que: "cascada", sembrar: ({ sql, yo }) => sql("insert into fotos_de_perfil_cambios(user_id) values($1)", [yo]) },
  "public.public_links.owner_id": { que: "cascada", sembrar: async ({ sql, yo, ws, area }) => {
    const tablero = (await sql("insert into dashboards (workspace_id, area_id, name, definition) values ($1, $2, 'E', '{\"bloques\":[]}') returning id", [ws, area]))[0].id;
    const clave = (await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'enlace-x', 'enlace', $2, 'nodo_e_aaaa') returning id", [yo, randomUUID()]))[0].id;
    await sql("insert into public_links (workspace_id, area_id, owner_id, dashboard_id, key_id, titulo, blocks) values ($1, $2, $3, $4, $5, 'E', '{b}')", [ws, area, yo, tablero, clave]);
  } },
  "public.plantilla_enlaces.owner_id": { que: "cascada", sembrar: ({ sql, yo, ws, area }) => sql("insert into plantilla_enlaces (owner_id, workspace_id, area_id, token_hash, prefix, titulo, definicion, vista) values ($1, $2, $3, $4, 'nodo_p_aaaaa', 'P', '{}', '{\"colecciones\":[],\"tableros\":[],\"avisos\":[]}')", [yo, ws, area, randomUUID()]) },
  "public.plantilla_enlace_reportes.user_id": { que: "cascada", sembrar: async ({ sql, yo, otro, ws, area }) => {
    const enlace = (await sql("insert into plantilla_enlaces (owner_id, workspace_id, area_id, token_hash, prefix, titulo, definicion, vista) values ($1, $2, $3, $4, 'nodo_p_bbbbb', 'R', '{}', '{\"colecciones\":[],\"tableros\":[],\"avisos\":[]}') returning id", [otro, ws, area, randomUUID()]))[0].id;
    await sql("insert into plantilla_enlace_reportes (enlace_id, user_id, motivo) values ($1, $2, 'spam')", [enlace, yo]);
  } },
  "public.webhook_endpoints.user_id": { que: "cascada", sembrar: async ({ sql, yo, ws, area }) => {
    const clave = (await sql("insert into agent_keys (user_id, name, kind) values ($1, 'hook-x', 'webhook') returning id", [yo]))[0].id;
    await sql("insert into webhook_endpoints (workspace_id, area_id, user_id, key_id, nombre, url, eventos) values ($1, $2, $3, $4, 'W', 'https://ejemplo.com/x', '{creado}')", [ws, area, yo, clave]);
  } },
  "public.support_grants.granted_by": { que: "cascada", sembrar: ({ sql, yo, ws }) => sql("insert into support_grants (granted_by, workspace_id, expires_at) values ($1, $2, now() + interval '1 hour')", [yo, ws]) },
  "public.support_sessions.operator_id": { que: "cascada", sembrar: async ({ sql, yo, otro, ws }) => {
    const concesion = (await sql("insert into support_grants (granted_by, workspace_id, expires_at) values ($1, $2, now() + interval '1 hour') returning id", [otro, ws]))[0].id;
    await sql("insert into support_sessions (grant_id, workspace_id, operator_id, reason, expires_at) values ($1, $2, $3, 'ayuda', now() + interval '1 hour')", [concesion, ws, yo]);
  } },
  "public.widgets.owner_id": { que: "borra", sembrar: async ({ sql, yo, ws, area, llave }) => {
    const tablero = (await sql("insert into dashboards (workspace_id, area_id, name, definition) values ($1, $2, 'T', '{\"bloques\":[]}') returning id", [ws, area]))[0].id;
    const clave = (await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'w', 'widget', $2, 'nodo_w_aaaa') returning id", [yo, randomUUID()]))[0].id;
    await sql("insert into widgets (workspace_id, area_id, owner_id, dashboard_id, block_id, nombre, key_id) values ($1, $2, $3, $4, 'b', 'W', $5)", [ws, area, yo, tablero, clave]);
    void llave;
  } },
  "public.workspaces.owner_id": { que: "borra", sembrar: async () => {} /* el personal, de nacimiento */ },
  "auth.account.userId": { que: "cascada", sembrar: async () => {} /* nace con el registro */ },
  "auth.oauthClient.userId": { que: "cascada", sembrar: ({ yo, fila }) => fila('auth."oauthClient"', { userId: yo, clientId: "cliente-zoe" }) },
  "auth.oauthAccessToken.userId": { que: "cascada", sembrar: ({ yo, fila }) => fila('auth."oauthAccessToken"', { userId: yo, clientId: "cliente-zoe" }) },
  "auth.oauthConsent.userId": { que: "cascada", sembrar: ({ yo, fila }) => fila('auth."oauthConsent"', { userId: yo, clientId: "cliente-zoe" }) },
  "auth.oauthRefreshToken.userId": { que: "cascada", sembrar: ({ yo, fila }) => fila('auth."oauthRefreshToken"', { userId: yo, clientId: "cliente-zoe" }) },
  "auth.passkey.userId": { que: "cascada", sembrar: ({ yo, fila }) => fila("auth.passkey", { userId: yo }) },
  "auth.session.userId": { que: "cascada", sembrar: async () => {} /* nace con el registro */ },
  "auth.twoFactor.userId": { que: "cascada", sembrar: ({ yo, fila }) => fila('auth."twoFactor"', { userId: yo }) },
  "auth.user.id": { que: "borra", sembrar: async () => {} },
};

/** Lo que apunta a una persona sin ser una columna de ese catálogo, y por qué no cuenta. */
const EXCEPCIONES: Record<string, string> = {
  "public.memory_photos.memory_id": "no es una cuenta: apunta a una fila de memories, que cuelga del perfil y se va con él en cascada (memory_photos.user_id lo siembra)",
  "public.people_talks.person_id": "no es una cuenta: apunta a una fila de people, que cuelga del perfil y se va con él en cascada (people_talks.user_id lo siembra)",
  "public.people_notes.person_id": "no es una cuenta: apunta a una fila de people, que cuelga del perfil y se va con él en cascada (people_notes.user_id lo siembra)",
  "public.people_links.person_id": "no es una cuenta: apunta a una fila de people, que cuelga del perfil y se va con él en cascada (people_links.user_id lo siembra)",
  "public.purges.target_id": "la constancia mínima del borrado: solo el id y la fecha, sin ningún dato de la persona, para volver a aplicarlo al restaurar un respaldo",
  "public.ledger.target_id": "no es una referencia: puede ser el id de cualquier cosa; app.purge_person_data lo cambia cuando es el de la persona (lo comprueba la prueba de la base)",
  "auth.verification.identifier": "guarda un correo, no una llave: app.purge_person_data la borra por correo y por valor",
  "auth.rateLimit.key": "claves por dirección de red y ruta, sin cuenta",
};

let base: Base;
let pool: Pool;
const sql = async (texto: string, params: unknown[] = []): Promise<any[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  pool = createPool(base.appUrl, 3);
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("toda columna que apunta a una persona está en la lista de lo que el borrado de una cuenta atiende", async () => {
  // las llaves foráneas hacia el perfil o el usuario de acceso, y toda columna uuid con nombre de persona (por si no lleva llave)
  const conLlave = (await sql(`select k.conrelid::regclass::text as t, a.attname as c from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
                               where k.contype = 'f' and k.confrelid in ('public.profiles'::regclass, 'auth."user"'::regclass)`)).map((r) => `${r.t.replace(/"/g, "").replace(/^(?!auth\.)/, "public.")}.${r.c}`);
  const porNombre = (await sql(`select table_schema || '.' || table_name || '.' || column_name as x from information_schema.columns
                                where table_schema in ('public', 'auth') and data_type = 'uuid' and column_name ~ '(^|_)(user|owner|actor|created_by|invited_by|invitee|accepted_by|operator|person)|userId$'`)).map((r) => r.x as string);
  const hay = new Set([...conLlave, ...porNombre, "auth.user.id", "public.profiles.user_id"]);
  const sinAtender = [...hay].filter((c) => !(c in REGISTRO) && !(c in EXCEPCIONES));
  assert.deepEqual(sinAtender, [], "una columna que apunta a una persona y no está en REGISTRO ni en EXCEPCIONES: decide qué pasa con ella en app.purge_person_data, en infra/purgas.sql y aquí");
  assert.deepEqual(Object.keys(REGISTRO).filter((c) => !hay.has(c)), [], "REGISTRO nombra una columna que ya no existe");
  for (const [c, motivo] of Object.entries(EXCEPCIONES)) assert.ok(motivo.length > 30, `la excepción ${c} necesita su justificación`);
});

test("tras borrar a una persona con una fila en cada tabla del registro, ninguna columna la nombra", async () => {
  const yo = randomUUID();
  const otro = randomUUID();
  await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'zoe', 'Zoe'), app.register_user($2, 'otro', 'Otro')", [yo, otro]);
  });
  // el usuario de acceso, su cuenta y su sesión, como los deja un registro
  await sql(`insert into auth."user" (id, name, email, "emailVerified", username) values ($1, 'Zoe', 'zoe@ejemplo.test', false, 'zoe'), ($2, 'Otro', 'otro@ejemplo.test', false, 'otro')`, [yo, otro]);
  await sql(`insert into auth.account (id, "accountId", "providerId", "userId", password, "updatedAt") values ($1, 'zoe', 'credential', $2, 'hash', now())`, [randomUUID(), yo]);
  await sql(`insert into auth.session (id, token, "userId", "expiresAt", "updatedAt") values ($1, $2, $3, now() + interval '1 day', now())`, [randomUUID(), randomUUID(), yo]);
  await sql(`insert into auth.verification (id, identifier, value, "expiresAt") values ($1, 'zoe@ejemplo.test', 'xyz', now() + interval '1 day')`, [randomUUID()]);
  await sql("update profiles set is_operator = true where user_id = any ($1)", [[yo, otro]]);
  const ws = (await sql("select id from workspaces where owner_id = $1 and kind = 'personal'", [otro]))[0].id as string; // espacio ajeno donde ella escribió
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, yo]);
  const area = (await sql("insert into areas (workspace_id, module, name) values ($1, 'libre', 'Mesa') returning id", [ws]))[0].id as string;
  const coleccion = (await sql("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'cosas', 'Cosas', '{}') returning id", [ws, area]))[0].id as string;
  const llave = (await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'llave', 'llave', $2, 'nodo_aaaaa') returning id", [yo, randomUUID()]))[0].id as string;
  const conexion = (await sql("insert into connections (user_id, connector_id, name, secret_enc, secret_version, last_four) values ($1, 'hevy', 'Hevy', '\\x0102', 'v1', '1234') returning id", [yo]))[0].id as string;

  const columnas = async (tabla: string) => (await sql("select column_name, data_type, column_default, is_nullable from information_schema.columns where table_schema = $1 and table_name = $2", [tabla.split(".")[0] === "auth" ? "auth" : "public", tabla.replace(/^auth\./, "").replace(/"/g, "")])) as { column_name: string; data_type: string; column_default: string | null; is_nullable: string }[];
  const fila = async (tabla: string, valores: Record<string, unknown>) => {
    const todas = await columnas(tabla);
    const datos: Record<string, unknown> = { ...valores };
    for (const c of todas) {
      if (c.column_name in datos || c.is_nullable === "YES" || c.column_default !== null) continue;
      datos[c.column_name] = { text: `x-${randomUUID()}`, uuid: randomUUID(), jsonb: "[]", boolean: false, integer: 0, bigint: 0, "timestamp with time zone": new Date(Date.now() + 86_400_000) }[c.data_type] ?? `x-${randomUUID()}`;
    }
    const nombres = Object.keys(datos);
    await sql(`insert into ${tabla} (${nombres.map((n) => `"${n}"`).join(", ")}) values (${nombres.map((_, i) => `$${i + 1}`).join(", ")})`, nombres.map((n) => (typeof datos[n] === "object" && !(datos[n] instanceof Date) ? JSON.stringify(datos[n]) : datos[n])));
  };
  const contexto: Contexto = { yo, otro, ws, area, coleccion, llave, conexion, sql, fila };
  for (const entrada of Object.values(REGISTRO)) await entrada.sembrar(contexto);

  // la persona está en cada tabla del registro antes de borrarla: si no, esta prueba no probaría nada
  const nombra = async (clave: string, persona: string) => {
    const [esquema, tabla, columna] = [clave.split(".")[0]!, clave.split(".").slice(1, -1).join("."), clave.split(".").at(-1)!];
    return Number((await sql(`select count(*) as n from ${esquema}."${tabla}" where "${columna}"::text = $1`, [persona]))[0].n);
  };
  for (const clave of Object.keys(REGISTRO)) assert.ok((await nombra(clave, yo)) > 0, `sin una fila sembrada con ella en ${clave}`);

  await sql("update profiles set deletion_requested_at = now() - interval '31 days', deletion_purge_at = now() - interval '1 day' where user_id = $1", [yo]);
  assert.equal(await withActor(pool, null, async (tx) => (await tx.query("select app.purge_account($1, now()) as hecho", [yo])).rows[0].hecho), true);

  for (const clave of Object.keys(REGISTRO)) assert.equal(await nombra(clave, yo), 0, `${clave} sigue nombrándola`);
  // ni su correo, ni su id en el JSON de lo que quedó
  assert.equal(Number((await sql(`select count(*) as n from auth.verification where identifier = 'zoe@ejemplo.test'`))[0].n), 0);
  assert.equal(Number((await sql("select count(*) as n from ledger where before::text like '%' || $1 || '%' or after::text like '%' || $1 || '%' or target_id::text = $1", [yo]))[0].n), 0);
  // y lo que no era suyo sigue ahí
  assert.equal(Number((await sql(`select count(*) as n from auth."user" where id = $1`, [otro]))[0].n), 1);
  assert.equal(Number((await sql("select count(*) as n from records where area_id = $1", [area]))[0].n), 3, "lo que escribió en el espacio de otra persona se queda, y el gasto conectado con su movimiento");
});
