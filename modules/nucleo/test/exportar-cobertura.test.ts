import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Base, startDatabase } from "@nodo/db/testing";

// La descarga de datos dice «todo lo tuyo»: toda columna que apunta a una persona (o se llama user_id, owner_id o autor_id)
// está en lo que exportarDatos escribe o en la lista de excluidas, cada una con su razón. Una tabla nueva con dueño no pasa
// de aquí hasta que se decida (y, si se exporta, hasta que apunte al archivo donde va).

const EXPORTADAS: Record<string, string> = {
  "agent_keys.user_id": "llaves.json",
  "area_grants.user_id": "area.json (tu_acceso)",
  "area_order.user_id": "preferencias.json",
  "connections.user_id": "conexiones.json",
  "day_plans.user_id": "dia_a_dia.json",
  "documents.user_id": "documentos.json",
  "fotos_de_perfil.user_id": "perfil.json y foto_de_perfil.<ext>",
  "friend_links.owner_id": "enlaces.json",
  "money_links.created_by": "gastos_conectados.json",
  "money_preferences.user_id": "gastos_conectados.json",
  "gift_budgets.user_id": "regalos.json",
  "gift_dates.user_id": "regalos.json",
  "gift_ideas.user_id": "regalos.json",
  "gift_people.user_id": "regalos.json",
  "gift_photos.user_id": "regalos/<id>.<ext>",
  "imagenes_de_registro.user_id": "<área>/imagenes/",
  "key_connections.user_id": "llaves.json",
  "ledger.actor_user_id": "libro.jsonl",
  "memberships.user_id": "espacios.json",
  "mood_days.user_id": "animo.json",
  "mood_settings.user_id": "animo.json",
  "notification_settings.user_id": "preferencias.json",
  "memories.user_id": "recuerdos.json",
  "memory_photos.user_id": "recuerdos/<id>.<ext>",
  "memory_settings.user_id": "recuerdos.json",
  "people.user_id": "personas.json",
  "people_links.user_id": "personas.json",
  "people_notes.user_id": "personas.json",
  "people_settings.user_id": "personas.json",
  "people_talks.user_id": "personas.json",
  "profiles.user_id": "perfil.json",
  "plantilla_enlaces.owner_id": "enlaces.json",
  "public_links.owner_id": "enlaces.json",
  "push_subscriptions.user_id": "dispositivos.json",
  "recetario_miembros.user_id": "recetas.json",
  "recetas.autor_id": "recetas.json",
  "recetas_favoritas.user_id": "recetas.json",
  "recetas_precios.user_id": "recetas.json",
  "recetas_sin_contar.user_id": "recetas.json",
  "records.created_by": "<área>/colecciones/",
  "symptom_days.user_id": "animo.json",
  "symptoms.user_id": "animo.json",
  "tickets.user_id": "<área>/tickets/",
  "webhook_endpoints.user_id": "enlaces.json",
  "widgets.owner_id": "enlaces.json",
  "workspaces.owner_id": "espacios.json",
};

const EXCLUIDAS: Record<string, string> = {
  "approval_requests.user_id": "lo que un agente pidió y espera respuesta: se borra al aprobarse o a los 3 días, y lo aprobado queda en el historial",
  "access_invites.invited_by": "invitaciones: llevan el código de acceso y a otra persona; lo que queda de ellas es la membresía (espacios.json)",
  "access_invites.invitee_id": "invitaciones: llevan el código de acceso y a otra persona; lo que queda de ellas es la membresía (espacios.json)",
  "invitations.accepted_by": "invitaciones: llevan el código de acceso y a otra persona; lo que queda de ellas es la membresía (espacios.json)",
  "invitations.invited_by": "invitaciones: llevan el código de acceso y a otra persona; lo que queda de ellas es la membresía (espacios.json)",
  "instance_invites.created_by": "invitaciones de la instalación: son de quien la administra, no de una persona",
  "connector_apps.updated_by": "ajustes de la instalación con secretos de quien la administra",
  "connection_uses.user_id": "bitácora técnica de cada llamada a una conexión (para límites y fallos); no guarda contenido de la persona",
  "export_files.user_id": "las exportaciones mismas",
  "fotos_de_perfil_cambios.user_id": "solo cuenta cuántas veces cambió la foto, para limitar los cambios",
  "imagenes_pedidas.user_id": "cuenta de descargas para limitar el uso",
  "ubicar_pedidas.user_id": "cuenta de búsquedas para limitar el uso",
  "vistas_pedidas.user_id": "cuenta de vistas previas para limitar el uso",
  "ubicaciones_cache.user_id": "caché de búsquedas de lugares; se vuelve a pedir",
  "vistas_de_enlace.user_id": "vistas previas de enlaces: se vuelven a bajar de la dirección que ya guarda el registro",
  "jobs.user_id": "cola de trabajos internos",
  "oauth_requests.user_id": "solicitudes de conexión en curso, con secretos de un solo uso",
  "recetas_moderacion.admin_id": "acciones de quien administra la instalación",
  "plantilla_enlace_reportes.user_id": "solo los lee quien comparte la plantilla, sin saber quién reportó; se van con ella",
  "recetas_reportes.user_id": "solo las lee quien administra la instalación; la sesión de la persona no puede verlas",
  "support_grants.granted_by": "consentimientos de soporte: ya se ven en Cuenta y caducan en días",
  "support_sessions.operator_id": "sesiones de soporte de quien administra la instalación",
};

let base: Base;
before(async () => {
  base = await startDatabase();
});
after(async () => {
  await base?.stop();
});

test("toda columna que apunta a una persona se exporta o está excluida con su razón", async () => {
  const admin = await base.admin();
  try {
    const { rows } = await admin.query(
      `select t || '.' || c as clave from (
         select k.conrelid::regclass::text as t, a.attname::text as c from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
         where k.contype = 'f' and k.confrelid = 'public.profiles'::regclass and k.connamespace = 'public'::regnamespace
         union
         select table_name::text, column_name::text from information_schema.columns
         where table_schema = 'public' and column_name in ('user_id', 'owner_id', 'autor_id') and table_name in (select tablename from pg_tables where schemaname = 'public')
       ) x order by 1`,
    );
    const hay = new Set<string>(rows.map((r: { clave: string }) => r.clave.replace(/^public\./, "")));
    const decididas = new Set([...Object.keys(EXPORTADAS), ...Object.keys(EXCLUIDAS)]);
    assert.deepEqual([...hay].filter((x) => !decididas.has(x)), [], "tabla nueva con dueño: expórtala en exportar-datos.ts y anótala en EXPORTADAS, o ponla en EXCLUIDAS con su razón");
    assert.deepEqual([...decididas].filter((x) => !hay.has(x)), [], "la lista nombra una columna que ya no existe");
    assert.deepEqual(Object.keys(EXPORTADAS).filter((x) => x in EXCLUIDAS), [], "una columna no puede estar en las dos listas");
    assert.ok(Object.values(EXCLUIDAS).every((razon) => razon.length > 15), "cada exclusión lleva su razón");
  } finally {
    await admin.end();
  }
});
