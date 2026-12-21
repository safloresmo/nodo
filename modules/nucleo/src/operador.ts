import { randomInt } from "node:crypto";
import { DomainError } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { type ActionDef, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { id } from "./comun.ts";

// Códigos para registrarse en esta instancia. Solo los maneja el operador; la base lo vuelve a exigir.

// sin 0, 1, I, L ni O: se dictan y se leen sin confundirlos
const ALFABETO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const codigoNuevo = (): string => Array.from({ length: 16 }, () => ALFABETO[randomInt(ALFABETO.length)]).join("").replace(/(.{4})(?=.)/g, "$1-");

const n = z.number().int();

async function nuevoCodigo(tx: Tx, dias: number, usos: number, nota: string | null) {
  const codigo = codigoNuevo();
  const { rows } = await tx.query(
    `insert into instance_invites (code_hash, created_by, expires_at, max_uses, note)
     values (app.instance_code_hash($1), app.user_id(), now() + make_interval(days => $2), $3, $4) returning id, expires_at`,
    [codigo, dias, usos, nota],
  );
  return { codigo, id: rows[0].id as string, vence: (rows[0].expires_at as Date).toISOString() };
}

async function soloOperador(tx: Tx): Promise<void> {
  const { rows } = await tx.query("select app.is_operator() as ok");
  if (!rows[0].ok) throw new DomainError("sin_permiso", "esta acción es solo para el operador de la instancia");
}

export const operador: ActionDef[] = [
  defineAction({
    id: "nucleo.uso_de_la_instalacion",
    descripcion: "Qué cuentas hay en esta instalación y cuánto se usa en los últimos 7, 30 o 90 días: totales contra el periodo anterior, actividad por día, tipos de área, contenido, conexiones, invitaciones, estado del servidor y una línea por cuenta. Solo quien la administra, y solo conteos y fechas: nunca el contenido ni el nombre de las áreas de nadie.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({ dias: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30).describe("El periodo, con hoy incluido.") }),
    salida: z.object({
      hoy: z.string(),
      periodo: n,
      totales: z.object({
        cuentas: n,
        nuevas: n,
        nuevas_antes: n.describe("Cuentas nuevas en el periodo anterior, igual de largo."),
        activas_hoy: n.describe("Entraron o cambiaron algo hoy."),
        activas_7: n,
        activas: n.describe("Entraron o cambiaron algo en el periodo."),
        vuelven: n.describe("Cambiaron algo en 2 días distintos o más del periodo."),
        sin_estrenar: n.describe("Nunca han cambiado nada."),
        cambios: n.describe("Hechos a mano por las personas, sin contar llaves ni conexiones."),
        cambios_antes: n,
        con_llaves: n.describe("Hechos por llaves y conexiones."),
      }),
      dias: z.array(z.object({
        fecha: z.string(),
        personas: n.describe("Cuántas personas cambiaron algo ese día; quien solo entró a mirar no cuenta."),
        cambios: n,
        con_llaves: n,
        altas: n.describe("Cuentas creadas ese día."),
        cuentas: n.describe("Cuentas que había al acabar ese día, de las que siguen existiendo."),
      })),
      modulos: z.array(z.object({ modulo: z.string(), cuentas: n.nullable().describe("Cuántas cuentas tienen un área así; null si son menos de 3, para no señalar a nadie.") })),
      contenido: z.object({ areas: n, espacios_compartidos: n, registros: n, recetas: n, enlaces_publicos: n }).describe("Totales de toda la instalación, sin lo archivado."),
      conexiones: z.object({ servicios: n, servicios_con_error: n, dispositivos_con_avisos: n }),
      invitaciones: z.object({ abiertas: n, usadas: n }),
      servidor: z.object({ base_bytes: n, trabajos_pendientes: n, trabajos_fallidos: z.array(z.object({ tipo: z.string(), cuantos: n, ultimo: z.string() })) }),
      personas: z.array(z.object({
        nombre: z.string(),
        usuario: z.string(),
        creada: z.string(),
        ultimo_uso: z.string().nullable().describe("Día de su último cambio o de la última renovación de su sesión, que puede ir con retraso."),
        dias_activos: n.describe("Días del periodo en que cambió algo."),
        cambios: n,
        cambios_antes: n,
        con_llaves: n.describe("Cambios del periodo hechos por sus llaves y conexiones."),
        areas: n.describe("Cuántas áreas sin archivar tiene en sus espacios."),
        se_borra: z.boolean().describe("Pidió borrar su cuenta."),
      })).describe("Hasta 500, la de uso más reciente primero."),
    }),
    ejemplo: () => ({ dias: 30 as const }),
    async ejecutar({ tx }, e) {
      await soloOperador(tx);
      return (await tx.query("select app.uso_de_la_instalacion($1) as r", [e.dias])).rows[0].r;
    },
  }),

  defineAction({
    id: "nucleo.crear_codigo_de_registro",
    descripcion: "Genera un código para que alguien más se registre en esta instancia. Solo el operador. El código se devuelve una sola vez: no se puede volver a ver.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({
      dias: z.number().int().min(1).max(30).default(7).describe("Días que vale el código."),
      usos: z.number().int().min(1).max(20).default(1).describe("Cuántas cuentas puede crear."),
      nota: z.string().trim().max(80).optional().describe("Para quién es; solo la ves tú."),
    }),
    salida: z.object({ codigo: z.string(), id, vence: z.string() }),
    ejemplo: () => ({ dias: 7, usos: 1, nota: "para Beto" }),
    async ejecutar({ tx }, e) {
      await soloOperador(tx);
      return nuevoCodigo(tx, e.dias, e.usos, e.nota || null);
    },
  }),

  defineAction({
    id: "nucleo.listar_codigos_de_registro",
    descripcion: "Los códigos de registro de esta instancia con su estado y sus usos. Solo el operador. Nunca muestra el código.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({
      codigos: z.array(z.object({
        id,
        nota: z.string().nullable(),
        creado: z.string(),
        vence: z.string(),
        usos: z.number().int(),
        maximo: z.number().int(),
        estado: z.enum(["abierto", "vencido", "agotado", "revocado"]),
      })),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      await soloOperador(tx);
      const { rows } = await tx.query(
        `select id, note, created_at, expires_at, uses, max_uses,
                case when revoked_at is not null then 'revocado' when expires_at <= now() then 'vencido'
                     when uses >= max_uses then 'agotado' else 'abierto' end as status
         from instance_invites order by id desc`,
      );
      return {
        codigos: rows.map((r) => ({ id: r.id, nota: r.note, creado: r.created_at.toISOString(), vence: r.expires_at.toISOString(), usos: r.uses, maximo: r.max_uses, estado: r.status })),
      };
    },
  }),

  defineAction({
    id: "nucleo.revocar_codigo_de_registro",
    descripcion: "Anula un código de registro para que nadie más lo use. Solo el operador. Las cuentas ya creadas con él se quedan.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ id }),
    salida: z.object({ id }),
    ejemplo: () => ({ id: "0197f0a0-0000-7000-8000-000000000000" }),
    async ejecutar({ tx }, e) {
      await soloOperador(tx);
      const { rows } = await tx.query("select app.revoke_instance_invite($1) as ok", [e.id]);
      if (!rows[0].ok) throw new DomainError("no_existe", "ese código no existe o ya estaba revocado");
      return { id: e.id };
    },
  }),

  defineAction({
    id: "nucleo.listar_solicitudes_de_acceso",
    descripcion: "Quién pidió una cuenta desde la página pública, con el nombre, el correo y el mensaje que escribió. Solo el operador.",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({
      solicitudes: z.array(z.object({
        id,
        nombre: z.string(),
        correo: z.string(),
        mensaje: z.string().nullable(),
        creada: z.string(),
        respondida: z.string().nullable(),
        entro: z.boolean().describe("Ya creó su cuenta con el código que se le dio."),
      })).describe("Las que faltan por responder primero."),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      await soloOperador(tx);
      const { rows } = await tx.query(
        `select r.*, coalesce(i.uses > 0, false) as entro from access_requests r left join instance_invites i on i.id = r.invite_id
         order by r.answered_at is not null, r.id desc limit 300`,
      );
      return { solicitudes: rows.map((r) => ({ id: r.id, nombre: r.name, correo: r.email, mensaje: r.note, creada: r.created_at.toISOString(), respondida: r.answered_at?.toISOString() ?? null, entro: r.entro })) };
    },
  }),

  defineAction({
    id: "nucleo.aceptar_solicitud_de_acceso",
    descripcion: "Da un código de registro de un solo uso, válido 7 días, a quien pidió acceso. Solo el operador. El código se devuelve una sola vez; repetirlo anula el anterior y da otro.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ id }),
    salida: z.object({ codigo: z.string(), vence: z.string(), nombre: z.string(), correo: z.string() }),
    ejemplo: () => ({ id: "0197f0a0-0000-7000-8000-000000000000" }),
    async ejecutar({ tx }, e) {
      await soloOperador(tx);
      const s = (await tx.query("select name, email, invite_id from access_requests where id = $1 for update", [e.id])).rows[0];
      if (!s) throw new DomainError("no_existe", "esa solicitud no existe");
      if (s.invite_id) await tx.query("select app.revoke_instance_invite($1)", [s.invite_id]);
      const nuevo = await nuevoCodigo(tx, 7, 1, s.name);
      await tx.query("update access_requests set answered_at = now(), invite_id = $2 where id = $1", [e.id, nuevo.id]);
      return { codigo: nuevo.codigo, vence: nuevo.vence, nombre: s.name, correo: s.email };
    },
  }),

  defineAction({
    id: "nucleo.quitar_solicitud_de_acceso",
    descripcion: "Borra de verdad una solicitud de acceso, con su nombre y su correo. Solo el operador. Un código que ya se le dio sigue valiendo.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ id }),
    salida: z.object({ id }),
    ejemplo: () => ({ id: "0197f0a0-0000-7000-8000-000000000000" }),
    async ejecutar({ tx }, e) {
      await soloOperador(tx);
      const { rowCount } = await tx.query("delete from access_requests where id = $1", [e.id]);
      if (!rowCount) throw new DomainError("no_existe", "esa solicitud no existe");
      return { id: e.id };
    },
  }),
];
