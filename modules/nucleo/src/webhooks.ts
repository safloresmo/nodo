import { randomBytes, randomUUID } from "node:crypto";
import { DomainError } from "@nodo/core";
import { datosAsociadosWebhook } from "@nodo/db";
import { ErrorDeRed, defineAction, validarDestino } from "@nodo/plugin-sdk";
import { z } from "zod";
import { id } from "./comun.ts";
import { configuracion, llaveroActivo } from "./conexiones/entorno.ts";

// Webhooks de salida (docs/adr/0013): una dirección https que recibe avisos firmados de lo que pasa en un área. Solo
// los manejan personas. El envío lo hace un trabajo (apps/worker/src/webhooks.ts) con la llave de lectura propia del
// webhook, así que nunca manda de un área que su persona ya no lee. El secreto de la firma se muestra una vez y se
// guarda cifrado con la misma clave que las conexiones (ADR 0010).

const MAX_WEBHOOKS = 10;
const EVENTOS = ["creado", "cambiado", "archivado", "vence", "tarea_hecha", "cargo_pagado", "sync_fallo"] as const;

export const webhooks = [
  defineAction({
    id: "nucleo.crear_webhook",
    descripcion:
      "Registra una dirección https para recibir avisos firmados de un área: registro creado, cambiado o archivado, vencimientos, tarea hecha, cargo pagado y fallo de una sincronización. El aviso lleva solo qué pasó, dónde y los identificadores; el contenido del registro solo si lo activas (y eso pide poder definir el área). Devuelve el secreto de la firma una sola vez.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({
      area: id,
      nombre: z.string().trim().min(1).max(60),
      url: z.string().trim().max(500).describe("https, a un servidor público y sin usuario ni contraseña."),
      eventos: z.array(z.enum(EVENTOS)).min(1).max(7),
      con_contenido: z.boolean().optional().describe("Mandar también el contenido del registro. Por omisión no."),
      colecciones: z.array(z.string().trim().min(1).max(60)).min(1).max(20).optional().describe("Claves de las colecciones de las que avisar. Por omisión, todas las del área."),
    }),
    salida: z.object({
      webhook: id,
      nombre: z.string(),
      secreto: z.string().describe("Con él se comprueba la firma de cada aviso. Se muestra una sola vez."),
    }),
    area: async ({ tx }, e) => (await tx.query("select id from areas where id = $1", [e.area])).rows[0]?.id ?? null,
    ejemplo: (e) => ({ area: e.area, nombre: "Mi servidor", url: "https://ejemplo.com/nodo", eventos: ["creado" as const] }),
    async ejecutar({ tx, userId }, e) {
      const llavero = llaveroActivo();
      if (e.con_contenido && !(await tx.query("select app.can($1, 'define') as ok", [e.area])).rows[0].ok) {
        throw new DomainError("sin_permiso", "mandar el contenido de los registros pide poder definir el área; sin eso, el aviso lleva solo identificadores");
      }
      const area = (await tx.query("select workspace_id from areas where id = $1 and not archived", [e.area])).rows[0];
      if (!area) throw new DomainError("no_existe", "esa área no existe o está archivada");
      if ((await tx.query("select count(*)::int as n from webhook_endpoints")).rows[0].n >= MAX_WEBHOOKS) throw new DomainError("limite", `ya tienes ${MAX_WEBHOOKS} webhooks: elimina alguno`);
      let url: URL;
      try {
        url = await validarDestino(e.url, configuracion().red);
      } catch (error) {
        throw new DomainError("invalido", error instanceof ErrorDeRed ? `esa dirección no sirve: ${error.message}` : "esa dirección no sirve: no se encontró el servidor");
      }
      const colecciones = e.colecciones ? [...new Set(e.colecciones)] : null;
      if (colecciones) {
        const existen = (await tx.query("select key from collections where area_id = $1 and key = any($2)", [e.area, colecciones])).rows.map((r) => r.key);
        const faltan = colecciones.filter((c) => !existen.includes(c));
        if (faltan.length) throw new DomainError("invalido", `el área no tiene la colección ${faltan.join(", ")}`);
      }
      const secreto = `nodo_wh_${randomBytes(30).toString("base64url")}`;
      const webhook = randomUUID();
      const llave = (await tx.query("insert into agent_keys (user_id, name, kind) values ($1, $2, 'webhook') returning id", [userId, `webhook ${webhook.slice(0, 8)}`])).rows[0];
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [llave.id, e.area, area.workspace_id]);
      await tx.query(
        "insert into webhook_endpoints (id, user_id, workspace_id, area_id, key_id, nombre, url, eventos, con_contenido, colecciones) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
        [webhook, userId, area.workspace_id, e.area, llave.id, e.nombre, url.href, [...new Set(e.eventos)], e.con_contenido ?? false, colecciones],
      );
      const cifrado = llavero.cifrar(secreto, datosAsociadosWebhook(userId, webhook));
      await tx.query("select app.webhook_set_secret($1, $2, $3, $4)", [webhook, cifrado.enc, cifrado.version, secreto.slice(-4)]);
      await tx.query(
        "insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, after, reason) values ($1, $2, $3, 'webhook_create', 'webhook', $4, $5, 'webhook')",
        [area.workspace_id, e.area, userId, webhook, JSON.stringify({ eventos: [...new Set(e.eventos)], contenido: e.con_contenido ?? false, colecciones })],
      );
      return { webhook, nombre: e.nombre, secreto };
    },
  }),

  defineAction({
    id: "nucleo.listar_webhooks",
    descripcion: "Tus webhooks: a dónde mandan, qué eventos, si están encendidos y cómo les fue la última vez. Nunca muestra el secreto.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({
      webhooks: z.array(z.object({
        webhook: id,
        nombre: z.string(),
        area: id,
        area_nombre: z.string().nullable(),
        url: z.string(),
        eventos: z.array(z.enum(EVENTOS)),
        con_contenido: z.boolean(),
        colecciones: z.array(z.string()).nullable().describe("Claves de las colecciones de las que avisa; null es todas."),
        estado: z.enum(["activo", "apagado"]),
        motivo_apagado: z.string().nullable(),
        fallos_seguidos: z.number().int(),
        terminacion: z.string().nullable().describe("Los últimos 4 caracteres del secreto."),
        creado: z.string(),
        ultima_entrega: z.object({ estado: z.string(), codigo: z.number().int().nullable(), cuando: z.string() }).nullable(),
      })),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      const { rows } = await tx.query(
        `select e.id, e.nombre, e.area_id, a.name as area, e.url, e.eventos, e.con_contenido, e.colecciones, e.secret_hint, e.failures, e.disabled_at, e.disabled_reason, e.created_at,
                u.estado as u_estado, u.ultimo_codigo as u_codigo, u.updated_at as u_cuando
         from webhook_endpoints e
         left join areas a on a.id = e.area_id
         left join lateral (select d.estado, d.ultimo_codigo, d.updated_at from webhook_deliveries d where d.endpoint_id = e.id order by d.id desc limit 1) u on true
         order by e.id desc limit 50`,
      );
      return {
        webhooks: rows.map((r) => ({
          webhook: r.id,
          nombre: r.nombre,
          area: r.area_id,
          area_nombre: r.area,
          url: r.url,
          eventos: r.eventos,
          con_contenido: r.con_contenido,
          colecciones: r.colecciones,
          estado: r.disabled_at ? ("apagado" as const) : ("activo" as const),
          motivo_apagado: r.disabled_reason,
          fallos_seguidos: r.failures,
          terminacion: r.secret_hint,
          creado: r.created_at.toISOString(),
          ultima_entrega: r.u_estado ? { estado: r.u_estado, codigo: r.u_codigo, cuando: r.u_cuando.toISOString() } : null,
        })),
      };
    },
  }),

  defineAction({
    id: "nucleo.ver_entregas_webhook",
    descripcion: "Las últimas 50 entregas de un webhook: evento, estado, intentos, código de respuesta y duración. Nunca el cuerpo que se mandó.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({ webhook: id }),
    salida: z.object({
      entregas: z.array(z.object({
        entrega: id,
        evento: z.string(),
        estado: z.enum(["pendiente", "entregada", "fallida", "cancelada"]),
        intentos: z.number().int(),
        codigo: z.number().int().nullable(),
        error: z.string().nullable(),
        ms: z.number().int().nullable(),
        creada: z.string(),
        actualizada: z.string(),
      })),
    }),
    ejemplo: (e) => ({ webhook: e.invitacion }),
    async ejecutar({ tx }, e) {
      if (!(await tx.query("select 1 from webhook_endpoints where id = $1", [e.webhook])).rows[0]) throw new DomainError("no_existe", "ese webhook no existe");
      const { rows } = await tx.query(
        "select id, evento, estado, intentos, ultimo_codigo, ultimo_error, ultimo_ms, created_at, updated_at from webhook_deliveries where endpoint_id = $1 order by id desc limit 50",
        [e.webhook],
      );
      return {
        entregas: rows.map((r) => ({
          entrega: r.id,
          evento: r.evento,
          estado: r.estado,
          intentos: r.intentos,
          codigo: r.ultimo_codigo,
          error: r.ultimo_error,
          ms: r.ultimo_ms,
          creada: r.created_at.toISOString(),
          actualizada: r.updated_at.toISOString(),
        })),
      };
    },
  }),

  defineAction({
    id: "nucleo.probar_webhook",
    descripcion: "Manda un aviso de prueba firmado a la dirección del webhook. El resultado sale en sus entregas.",
    permiso: "leer",
    agentes: false,
    porMinuto: 5,
    entrada: z.strictObject({ webhook: id }),
    salida: z.object({ entrega: id }),
    ejemplo: (e) => ({ webhook: e.invitacion }),
    async ejecutar({ tx }, e) {
      const w = (await tx.query("select area_id from webhook_endpoints where id = $1", [e.webhook])).rows[0];
      if (!w) throw new DomainError("no_existe", "ese webhook no existe");
      const { rows } = await tx.query("select app.webhook_enqueue($1, 'prueba:' || gen_random_uuid()::text, 'prueba', jsonb_build_object('area', $2::uuid)) as entrega", [e.webhook, w.area_id]);
      return { entrega: rows[0].entrega };
    },
  }),

  defineAction({
    id: "nucleo.reactivar_webhook",
    descripcion: "Vuelve a encender un webhook que se apagó por fallos seguidos. Revisa antes que la dirección responda (con la prueba).",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({ webhook: id }),
    salida: z.object({ webhook: id }),
    ejemplo: (e) => ({ webhook: e.invitacion }),
    async ejecutar({ tx }, e) {
      if (!(await tx.query("select app.webhook_reenable($1) as ok", [e.webhook])).rows[0].ok) throw new DomainError("no_existe", "ese webhook no existe o no estaba apagado");
      return { webhook: e.webhook };
    },
  }),

  defineAction({
    id: "nucleo.eliminar_webhook",
    descripcion: "Elimina un webhook: deja de mandar al instante y su secreto se borra.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({ webhook: id }),
    salida: z.object({ webhook: id }),
    ejemplo: (e) => ({ webhook: e.invitacion }),
    async ejecutar({ tx, userId }, e) {
      const w = (await tx.query("delete from webhook_endpoints where id = $1 returning key_id, workspace_id, area_id", [e.webhook])).rows[0];
      if (!w) throw new DomainError("no_existe", "ese webhook no existe");
      await tx.query("update agent_keys set revoked_at = now() where id = $1", [w.key_id]);
      // quien ya salió del espacio elimina igual; solo el renglón del libro se omite
      await tx.query(
        "insert into ledger (workspace_id, area_id, actor_user_id, action, target_type, target_id, reason) select $1::uuid, $2::uuid, $3::uuid, 'webhook_delete', 'webhook', $4::uuid, 'webhook eliminado' where app.is_member($1::uuid)",
        [w.workspace_id, w.area_id, userId, e.webhook],
      );
      return { webhook: e.webhook };
    },
  }),
];
