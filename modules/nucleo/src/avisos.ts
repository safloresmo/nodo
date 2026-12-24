import { DomainError } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { type ActionDef, type AvisosPersonales, avisosPersonalesRegistrados, avisosRegistrados, defineAction, limitesDeAnio, servicioDePush, tiposDeAviso, ventanasDeSemana } from "@nodo/plugin-sdk";
import { z } from "zod";
import { id } from "./comun.ts";
import { enOrden } from "./registros.ts";

// Avisos al teléfono (Web Push): los dispositivos de la persona y sus preferencias. Solo las maneja la persona
// desde la web. El envío no pasa por aquí: lo hace un trabajo en segundo plano (apps/worker) con la identidad de
// la persona; estas acciones solo guardan a quién y cuándo.

const MAX_DISPOSITIVOS = 10;
const base64url = (largo: number) => z.string().regex(/^[A-Za-z0-9_-]+$/, "debe ir en base64url").refine((s) => Buffer.from(s, "base64url").length === largo, `debe medir ${largo} bytes`);

const ajustes = z.object({
  hora: z.string().describe("HH:MM, en tu zona horaria."),
  apagados: z.array(z.string()).describe("Ids de los tipos de aviso que no quieres recibir."),
  con_montos: z.boolean().describe("true: los montos van en el aviso (también en la pantalla bloqueada). Falso: sin cifras; las cifras salen al abrir."),
  con_nombres: z.boolean().describe("true: los nombres (la cita, el quehacer, el cobro) van en el aviso, también en la pantalla bloqueada. Falso (lo normal): solo cuántos y de qué tipo; el detalle sale al abrir."),
});

const PRIORIDAD = { ahora: 0, hoy: 1, pronto: 2, info: 3 } as const;
/** Lo que cabe de un vistazo: unos renglones por área y un tope para todo el día. */
const POR_AREA = 5;
const TOPE = 20;
const renglon = z.object({
  clave: z.string().describe("Estable entre llamadas: identifica lo mismo en otro momento."),
  area: id,
  nombre: z.string(),
  modulo: z.string(),
  tipo: z.string(),
  texto: z.string(),
  detalle: z.string().optional(),
  monto: z.string().optional(),
  hora: z.string().optional().describe("HH:MM en que empieza, si tiene hora (un turno, una cita)."),
  fecha: z.string().describe("El día de lo que toca (AAAA-MM-DD); anterior a hoy es un atraso."),
  urgencia: z.enum(["ahora", "hoy", "pronto", "info"]),
  ir: z.string().describe("Dónde se atiende, dentro de la web."),
  accion: z.object({ nombre: z.string(), entrada: z.record(z.string(), z.unknown()) }).optional().describe("Lo que el botón del renglón ejecuta con un toque."),
});

const renglonDeSemana = z.object({
  texto: z.string(),
  valor: z.string().optional(),
  dinero: z.number().int().optional().describe("Centavos de los últimos 7 días."),
  antes: z.number().int().optional().describe("Centavos de los 7 días anteriores."),
  nota: z.string().optional(),
  enlace: z.string().describe("Dónde se ve, dentro de la web."),
});
const POR_AREA_SEMANA = 4;

const dibujoDeAnio = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("tiras"), meses: z.array(z.number()), extra: z.array(z.number()).optional(), dinero: z.boolean() }),
  z.object({ tipo: z.literal("tejido"), dias: z.string() }),
  z.object({ tipo: z.literal("banderas"), items: z.array(z.object({ nombre: z.string(), mes: z.number().int() })) }),
  z.object({ tipo: z.literal("casita"), cuartos: z.array(z.object({ nombre: z.string(), n: z.number().int() })) }),
  z.object({ tipo: z.literal("camino"), meses: z.array(z.number()) }),
  z.object({ tipo: z.literal("checador"), meses: z.array(z.number()) }),
  z.object({ tipo: z.literal("bolsas"), meses: z.array(z.number()) }),
]);
const laminaDeAnio = z.object({
  area: id,
  nombre: z.string(),
  modulo: z.string(),
  titulo: z.string(),
  registros: z.number().int().describe("Cuántos registros tuyos respaldan esta lámina."),
  frase: z.string().describe("Una frase sin importes."),
  dinero: z.number().int().optional().describe("La cifra grande si es dinero, en centavos."),
  valor: z.string().optional().describe("La cifra grande si no es dinero."),
  nota: z.string().optional(),
  dibujo: dibujoDeAnio,
  meses: z.array(z.number().int()).optional().describe("Registros tuyos de cada mes, enero primero."),
  desde: z.number().int().optional().describe("El primer mes (0 a 11) con algo anotado: los anteriores son «aún no anotabas», no ceros."),
  enlace: z.string(),
});
/** Cuántas áreas se leen como máximo: el repaso de un año cuesta unas consultas por área. */
const AREAS_DE_ANIO = 40;

type Renglon = z.infer<typeof renglon>;
/** Lo de hoy de todas las áreas. `escribe` (solo para quien lo usa por dentro) dice si la persona puede cambiar datos de esa área. */
export async function leerHoy({ tx, userId, ahora }: { tx: Tx; userId: string; ahora?: Date | undefined }): Promise<{ fecha: string; zona: string; omitidos: number; renglones: (Renglon & { escribe: boolean })[] }> {
  const zona = (await tx.query("select timezone from profiles where user_id = app.user_id()")).rows[0]?.timezone ?? "UTC";
  const reloj = ahora ?? new Date();
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: zona }).format(reloj);
  const porModulo = new Map(avisosRegistrados());
  const renglones: (Renglon & { escribe: boolean })[] = [];
  let omitidos = 0;
  for (const a of await enOrden(tx)) {
    const modulo = porModulo.get(a.modulo);
    if (!modulo) continue;
    // un área que falla no calla a las demás
    await tx.query("savepoint hoy_area");
    try {
      const items = (await modulo.hoy({ tx, userId, area: a.area, hoy, ahora: reloj, completo: true, escribe: a.nivel !== "leer" })).map((p) => ({ ...p, urgencia: p.urgencia ?? (p.fecha < hoy ? "ahora" : p.fecha === hoy ? "hoy" : "pronto") }));
      items.sort((x, y) => PRIORIDAD[x.urgencia] - PRIORIDAD[y.urgencia] || x.fecha.localeCompare(y.fecha));
      omitidos += Math.max(0, items.length - POR_AREA);
      for (const p of items.slice(0, POR_AREA)) renglones.push({ clave: p.clave, area: a.area, nombre: a.nombre, modulo: a.modulo, tipo: p.tipo, texto: p.texto, ...(p.detalle ? { detalle: p.detalle } : {}), ...(p.monto ? { monto: p.monto } : {}), ...(p.hora ? { hora: p.hora } : {}), fecha: p.fecha, urgencia: p.urgencia, ir: p.ir ?? `/a/${a.area}`, ...(p.accion ? { accion: p.accion } : {}), escribe: a.nivel !== "leer" });
      await tx.query("release savepoint hoy_area");
    } catch {
      await tx.query("rollback to savepoint hoy_area");
    }
  }
  // lo que es de la persona y no de un área (sus documentos y sus regalos): va con su propio nombre y sin botón. Todo va bajo un solo
  // punto de guardado, que cuesta lo mismo con uno que con varios; si algo falla, se repite uno por uno para que no calle a los demás.
  const personales = avisosPersonalesRegistrados();
  const leerPersonal = async (personal: AvisosPersonales) => {
    const items = (await personal.hoy({ tx, userId, hoy, ahora: reloj, completo: true })).map((p) => ({ ...p, urgencia: p.urgencia ?? (p.fecha < hoy ? "ahora" : p.fecha === hoy ? "hoy" : "pronto") }));
    items.sort((x, y) => PRIORIDAD[x.urgencia] - PRIORIDAD[y.urgencia] || x.fecha.localeCompare(y.fecha));
    omitidos += Math.max(0, items.length - POR_AREA);
    for (const p of items.slice(0, POR_AREA)) renglones.push({ clave: p.clave, area: userId, nombre: personal.nombre, modulo: personal.modulo, tipo: p.tipo, texto: p.texto, ...(p.detalle ? { detalle: p.detalle } : {}), fecha: p.fecha, urgencia: p.urgencia, ir: p.ir ?? "/yo", escribe: false });
  };
  if (personales.length) {
    const [antesDeRenglones, antesDeOmitidos] = [renglones.length, omitidos];
    await tx.query("savepoint hoy_personal");
    try {
      for (const [, personal] of personales) await leerPersonal(personal);
      await tx.query("release savepoint hoy_personal");
    } catch {
      await tx.query("rollback to savepoint hoy_personal");
      renglones.length = antesDeRenglones;
      omitidos = antesDeOmitidos;
      for (const [, personal] of personales) {
        await tx.query("savepoint hoy_personal");
        try {
          await leerPersonal(personal);
          await tx.query("release savepoint hoy_personal");
        } catch {
          await tx.query("rollback to savepoint hoy_personal");
        }
      }
    }
  }
  // el tope total quita primero lo menos urgente, sin mover el orden de las áreas de la persona
  const quedan = new Set(renglones.map((_, i) => i).sort((i, j) => PRIORIDAD[renglones[i]!.urgencia] - PRIORIDAD[renglones[j]!.urgencia] || i - j).slice(0, TOPE));
  omitidos += renglones.length - quedan.size;
  return { fecha: hoy, zona, omitidos, renglones: renglones.filter((_, i) => quedan.has(i)) };
}

export const avisos: ActionDef[] = [
  defineAction({
    id: "nucleo.hoy",
    descripcion: "El resumen de hoy en todas tus áreas: lo que toca, lo que vence y lo que cada área tiene que decir. Un área sin nada que decir no aparece.",
    permiso: "leer",
    entrada: z.strictObject({}),
    salida: z.object({ fecha: z.string(), omitidos: z.number().int(), renglones: z.array(renglon) }),
    ejemplo: () => ({}),
    async ejecutar(ctx, _e) {
      const { fecha, omitidos, renglones } = await leerHoy(ctx);
      return { fecha, omitidos, renglones: renglones.map(({ escribe: _, ...r }) => r) };
    },
  }),
  defineAction({
    id: "nucleo.semana",
    descripcion: "Tu semana: un repaso de los últimos 7 días (hoy incluido) de cada área, comparado con los 7 anteriores cuando tiene sentido. Un área sin nada que decir no aparece. Solo lee.",
    permiso: "leer",
    entrada: z.strictObject({}),
    salida: z.object({
      desde: z.string().describe("El primer día (AAAA-MM-DD)."),
      hasta: z.string().describe("El último día, hoy (AAAA-MM-DD)."),
      areas: z.array(z.object({ area: id, nombre: z.string(), modulo: z.string(), renglones: z.array(renglonDeSemana) })),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx, userId, ahora }, _e) {
      const zona = (await tx.query("select timezone from profiles where user_id = app.user_id()")).rows[0]?.timezone ?? "UTC";
      const reloj = ahora ?? new Date();
      const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: zona }).format(reloj);
      const porModulo = new Map(avisosRegistrados());
      const areas: { area: string; nombre: string; modulo: string; renglones: z.infer<typeof renglonDeSemana>[] }[] = [];
      for (const a of await enOrden(tx)) {
        const modulo = porModulo.get(a.modulo);
        if (!modulo?.semana) continue;
        // un área que falla no calla a las demás
        await tx.query("savepoint semana_area");
        try {
          const items = (await modulo.semana({ tx, userId, area: a.area, hoy, ahora: reloj, escribe: a.nivel !== "leer" })).slice(0, POR_AREA_SEMANA);
          if (items.length) areas.push({ area: a.area, nombre: a.nombre, modulo: a.modulo, renglones: items.map((r) => ({ ...r, enlace: r.enlace ?? `/a/${a.area}` })) });
          await tx.query("release savepoint semana_area");
        } catch {
          await tx.query("rollback to savepoint semana_area");
        }
      }
      return { desde: ventanasDeSemana(hoy).desde, hasta: hoy, areas };
    },
  }),
  defineAction({
    id: "nucleo.anio",
    descripcion:
      "Tu año: un repaso de un año calendario por láminas, una por área con algo que contar (una frase y los datos de su dibujo). Sin «anio», el actual (en enero, el que acaba de terminar). Solo cuenta lo que tú anotaste en áreas a las que tienes acceso; nunca lo que anotó otra persona. Con menos de 20 registros, «pocas» es true. Solo lee.",
    permiso: "leer",
    entrada: z.strictObject({ anio: z.number().int().min(2000).max(2100).optional().describe("El año; sin él, el actual (en enero, el anterior).") }),
    salida: z.object({
      anio: z.number().int(),
      registros: z.number().int().describe("Cuántos registros tuyos respaldan el repaso."),
      pocas: z.boolean().describe("true con menos de 20 registros: el repaso es una sola hoja."),
      anterior: z.boolean().describe("true si hay algo tuyo anotado en el año anterior al actual."),
      laminas: z.array(laminaDeAnio),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx, userId, ahora }, e) {
      const zona = (await tx.query("select timezone from profiles where user_id = app.user_id()")).rows[0]?.timezone ?? "UTC";
      const reloj = ahora ?? new Date();
      const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: zona }).format(reloj);
      const actual = Number(hoy.slice(0, 4));
      const anio = e.anio ?? (hoy.slice(5, 7) === "01" ? actual - 1 : actual);
      const porModulo = new Map(avisosRegistrados());
      const laminas: z.infer<typeof laminaDeAnio>[] = [];
      let registros = 0;
      let leidas = 0;
      for (const a of await enOrden(tx)) {
        const modulo = porModulo.get(a.modulo);
        if (!modulo?.anio || leidas >= AREAS_DE_ANIO) continue;
        leidas++;
        // un área que falla no calla a las demás
        await tx.query("savepoint anio_area");
        try {
          const r = await modulo.anio({ tx, userId, area: a.area, anio, hoy });
          registros += r.registros;
          if (r.lamina) laminas.push({ area: a.area, nombre: a.nombre, modulo: a.modulo, registros: r.registros, ...r.lamina, enlace: r.lamina.enlace ?? `/a/${a.area}` });
          await tx.query("release savepoint anio_area");
        } catch {
          await tx.query("rollback to savepoint anio_area");
        }
      }
      // lo que es de la persona y no de un área («Recuerdos»): su lámina lleva su propio nombre y su enlace
      for (const [, personal] of avisosPersonalesRegistrados()) {
        if (!personal.anio) continue;
        await tx.query("savepoint anio_personal");
        try {
          const r = await personal.anio({ tx, userId, anio, hoy });
          registros += r.registros;
          if (r.lamina) laminas.push({ area: userId, nombre: personal.nombre, modulo: personal.modulo, registros: r.registros, ...r.lamina, enlace: r.lamina.enlace ?? "/yo" });
          await tx.query("release savepoint anio_personal");
        } catch {
          await tx.query("rollback to savepoint anio_personal");
        }
      }
      const { desde: ini, hasta: fin } = limitesDeAnio(actual - 1);
      const { rows: hay } = await tx.query(
        `select exists (select 1 from records r join collections c on c.id = r.collection_id
          where r.created_by = $1 and not r.archived and not c.archived and (
            (c.owner_module = 'finanzas' and c.key = 'movimientos' and r.data->>'clase' <> 'saldo_inicial' and r.data->>'fecha' between $2 and $3)
            or (c.owner_module = 'salud' and c.key = 'entrenos' and r.data->>'fecha' between $2 and $3)
            or (c.owner_module = 'casa' and c.key = 'hechos' and r.data->>'fecha' between $2 and $3)
            or (c.owner_module = 'trabajo' and c.key = 'turnos' and r.data->>'fecha' between $2 and $3)
            or (c.owner_module = 'deseados' and c.key = 'deseados' and r.data->>'comprado_el' between $2 and $3)
            or (c.owner_module = 'auto' and c.key in ('cargas', 'gastos') and r.data->>'fecha' between $2 and $3)
            or (c.owner_module = 'mascotas' and c.key = 'cuidados' and r.data->>'fecha' between $2 and $3)
            or (c.owner_module = 'ver' and c.key = 'ratos' and r.data->>'fecha' between $2 and $3)
            or (c.owner_module = 'estudio' and c.key in ('lecturas', 'sesiones') and r.data->>'fecha' between $2 and $3)
            or (c.owner_module = 'proyectos' and c.key = 'proyectos' and r.data->>'etapa_desde' between $2 and $3))) as hay`,
        [userId, ini, fin],
      );
      return { anio, registros, pocas: registros < 20, anterior: hay[0].hay as boolean, laminas };
    },
  }),
  defineAction({
    id: "nucleo.suscribir_avisos",
    descripcion: "Registra este navegador para recibir avisos (Web Push). Lleva lo que da `pushManager.subscribe`: la dirección y las dos claves. Si el navegador ya estaba, lo actualiza.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({
      endpoint: z.string().max(700).describe("`subscription.endpoint`: debe ser de un servicio de push conocido (Google, Apple, Mozilla o Microsoft)."),
      p256dh: base64url(65).describe("`subscription.getKey('p256dh')` en base64url."),
      auth: base64url(16).describe("`subscription.getKey('auth')` en base64url."),
      etiqueta: z.string().trim().min(1).max(60).optional().describe("Cómo reconocer el dispositivo («iPhone»)."),
    }),
    salida: z.object({ dispositivo: id }),
    ejemplo: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/ejemplo", p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" }),
    async ejecutar({ tx }, e) {
      if (!servicioDePush(e.endpoint)) throw new DomainError("invalido", "«endpoint» no es de un servicio de push conocido");
      const llave = Buffer.from(e.p256dh, "base64url");
      try {
        if (llave[0] !== 4) throw new Error("no está sin comprimir");
        await crypto.subtle.importKey("raw", llave, { name: "ECDH", namedCurve: "P-256" }, false, []);
      } catch {
        throw new DomainError("invalido", "«p256dh» no es una clave P-256 válida");
      }
      const { rows: propios } = await tx.query("select count(*)::int as n, bool_or(endpoint = $1) as ya from push_subscriptions", [e.endpoint]);
      if (!propios[0].ya && propios[0].n >= MAX_DISPOSITIVOS) throw new DomainError("limite", `ya tienes ${MAX_DISPOSITIVOS} dispositivos con avisos: quita alguno`);
      const { rows } = await tx.query("select app.push_subscribe($1, $2, $3, $4) as id", [e.endpoint, e.p256dh, e.auth, e.etiqueta ?? null]);
      return { dispositivo: rows[0].id };
    },
  }),

  defineAction({
    id: "nucleo.listar_dispositivos",
    descripcion: "Tus dispositivos con avisos, tus preferencias y la clave pública que el navegador necesita para suscribirse (`clave`, null si el servidor no tiene avisos configurados).",
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({}),
    salida: z.object({
      clave: z.string().nullable().describe("La clave VAPID pública, para `pushManager.subscribe({ applicationServerKey })`."),
      dispositivos: z.array(z.object({
        dispositivo: id,
        etiqueta: z.string().nullable(),
        huella: z.string().describe("Los primeros 16 caracteres hexadecimales del SHA-256 de la dirección del navegador: así la página reconoce el suyo."),
        desde: z.string(),
        ultimo_aviso: z.string().nullable(),
        activo: z.boolean().describe("Falso si el servicio de push lo rechazó cinco veces seguidas; se reactiva al suscribirse otra vez."),
      })),
      ajustes,
      tipos: z.array(z.object({ id: z.string(), nombre: z.string() })),
    }),
    ejemplo: () => ({}),
    async ejecutar({ tx }) {
      const { rows } = await tx.query(
        "select id, etiqueta, left(encode(sha256(convert_to(endpoint, 'UTF8')), 'hex'), 16) as huella, created_at, last_ok_at, failures from push_subscriptions order by created_at",
      );
      const a = (await tx.query("select to_char(hora, 'HH24:MI') as hora, apagados, con_montos, con_nombres from notification_settings")).rows[0];
      return {
        clave: process.env.VAPID_PUBLICA || null,
        dispositivos: rows.map((r) => ({ dispositivo: r.id, etiqueta: r.etiqueta, huella: r.huella, desde: r.created_at.toISOString(), ultimo_aviso: r.last_ok_at?.toISOString() ?? null, activo: r.failures < 5 })),
        ajustes: a ? { hora: a.hora, apagados: a.apagados, con_montos: a.con_montos, con_nombres: a.con_nombres } : { hora: "07:00", apagados: [], con_montos: false, con_nombres: false },
        tipos: tiposDeAviso().map((t) => ({ id: t.id, nombre: t.nombre })),
      };
    },
  }),

  defineAction({
    id: "nucleo.ajustar_avisos",
    descripcion:
      "Cambia tus preferencias de avisos: a qué hora sale el resumen de la mañana (en tu zona horaria; 07:00 por omisión), qué tipos apagas y si los nombres y los montos van en el aviso. Con «con_nombres» y «con_montos» apagados (lo normal) la pantalla bloqueada solo dice cuántos y de qué tipo («Hoy vencen 2 citas»): los nombres y las cifras se ven al abrir.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({
      hora: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "debe ser HH:MM, de 00:00 a 23:59").optional(),
      apagados: z.array(z.string()).max(30).optional().describe("Reemplaza la lista de tipos apagados; con [] se encienden todos."),
      con_montos: z.boolean().optional(),
      con_nombres: z.boolean().optional(),
    }).refine((e) => e.hora !== undefined || e.apagados !== undefined || e.con_montos !== undefined || e.con_nombres !== undefined, "indica al menos una preferencia"),
    salida: ajustes,
    ejemplo: () => ({ hora: "07:00" }),
    async ejecutar({ tx, userId }, e) {
      if (e.apagados) {
        const conocidos = new Set(tiposDeAviso().map((t) => t.id));
        const raros = e.apagados.filter((t) => !conocidos.has(t));
        if (raros.length) throw new DomainError("invalido", `no existe el tipo de aviso ${raros.map((t) => `«${t}»`).join(", ")}; los hay: ${[...conocidos].join(", ")}`);
      }
      const { rows } = await tx.query(
        `insert into notification_settings as s (user_id, hora, apagados, con_montos, con_nombres)
         values ($1, coalesce($2::time, '07:00'), coalesce($3::text[], '{}'), coalesce($4, false), coalesce($5, false))
         on conflict (user_id) do update set hora = coalesce($2::time, s.hora), apagados = coalesce($3::text[], s.apagados),
           con_montos = coalesce($4, s.con_montos), con_nombres = coalesce($5, s.con_nombres), updated_at = now()
         returning to_char(hora, 'HH24:MI') as hora, apagados, con_montos, con_nombres`,
        [userId, e.hora ?? null, e.apagados ? [...new Set(e.apagados)] : null, e.con_montos ?? null, e.con_nombres ?? null],
      );
      return { hora: rows[0].hora, apagados: rows[0].apagados, con_montos: rows[0].con_montos, con_nombres: rows[0].con_nombres };
    },
  }),

  defineAction({
    id: "nucleo.quitar_dispositivo",
    descripcion: "Quita un dispositivo: deja de recibir avisos. Se usa también al salir de la sesión en ese navegador.",
    permiso: "datos",
    agentes: false,
    entrada: z.strictObject({ dispositivo: id }),
    salida: z.object({ dispositivo: id }),
    ejemplo: (e) => ({ dispositivo: e.invitacion }),
    async ejecutar({ tx }, e) {
      const { rowCount } = await tx.query("delete from push_subscriptions where id = $1", [e.dispositivo]);
      if (rowCount !== 1) throw new DomainError("no_existe", "ese dispositivo no existe o no es tuyo");
      return { dispositivo: e.dispositivo };
    },
  }),

  defineAction({
    id: "nucleo.probar_aviso",
    descripcion: "Pide un aviso de prueba a todos tus dispositivos. Sale en unos segundos, por un trabajo en segundo plano.",
    permiso: "datos",
    agentes: false,
    porMinuto: 3,
    entrada: z.strictObject({}),
    salida: z.object({ dispositivos: z.number().int().describe("A cuántos dispositivos se mandará.") }),
    ejemplo: () => ({}),
    async ejecutar({ tx, userId }) {
      const { rows } = await tx.query("select (select count(*)::int from push_subscriptions where failures < 5) as n, (select count(*)::int from jobs where kind = 'prueba' and state in ('pending', 'running')) as espera");
      if (!rows[0].n) throw new DomainError("no_existe", "no tienes dispositivos con avisos: activa los avisos en este navegador primero");
      if (rows[0].espera >= 3) throw new DomainError("limite", "ya hay pruebas en camino: espera a que lleguen");
      await tx.query("insert into jobs (kind, user_id, key) values ('prueba', $1, 'prueba:' || uuidv7())", [userId]);
      return { dispositivos: rows[0].n };
    },
  }),
];
