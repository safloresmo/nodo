import { randomUUID } from "node:crypto";
import { CADUCIDAD, DomainError, FORMAS_DE_BOTIQUIN, LUGARES_DEL_BOTIQUIN, TIPOS_DE_BOTIQUIN, UNIDADES_DE_BOTIQUIN, diasEntreFechas, estadoDeCaducidad, finDeMes } from "@nodo/core";
import { type Tx, applyChange } from "@nodo/db";
import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { area, delArea, fecha, id, motivo } from "./comun.ts";
import { hoyEn } from "./medicinas.ts";

// «Botiquín»: lo que la persona anotó que tiene en casa y cuándo caduca. Nodo lleva la cuenta de lo anotado: no dice para qué sirve
// nada, no da dosis ni sustitutos y no avisa de interacciones. La colección es opcional: un área anterior no la tiene hasta que corre
// «actualizar_salud». Va con la misma privacidad que Medicinas: ningún tablero, enlace público ni widget la lee.

export interface BotiquinD {
  nombre: string;
  tipo: string;
  para_que: string | null;
  forma: string | null;
  cantidad: number | null;
  unidad: string | null;
  minimo: number | null;
  caducidad: string | null;
  abierto_el: string | null;
  lugar: string | null;
  nota: string | null;
  medicina: string | null;
}

const TOPE = 3000;
const limpio = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();

/** Lo vivo del botiquín y las medicinas que cuentan sus piezas; null si el área aún no tiene la colección. */
export async function leerBotiquin(tx: Tx, areaId: string) {
  const { rows } = await tx.query(
    `select c.key, c.id as coleccion, r.id, r.version, r.data from collections c
     left join records r on r.collection_id = c.id and not r.archived
     where c.area_id = $1 and c.owner_module = 'salud' and c.key in ('botiquin', 'medicinas') and not c.archived limit ${TOPE + 2}`,
    [areaId],
  );
  const col = rows.find((r) => r.key === "botiquin")?.coleccion as string | undefined;
  if (!col) return null;
  if (rows.length > TOPE) throw new DomainError("limite", "el botiquín tiene demasiadas cosas");
  const meds = new Map(rows.filter((r) => r.key === "medicinas" && r.id).map((r) => [r.id as string, r.data as { nombre: string; forma?: string | null; quedan?: number | null; trae?: number | null }]));
  return { coleccion: col, cosas: rows.filter((r) => r.key === "botiquin" && r.id).map((r) => ({ id: r.id as string, version: r.version as number, d: r.data as BotiquinD })), meds };
}

/** Cada cosa con lo que se dice de ella: la cantidad (la de Medicinas si es una que ya tomas), su caducidad y si toca reponer. */
export function resumenDeBotiquin(datos: NonNullable<Awaited<ReturnType<typeof leerBotiquin>>>, hoy: string, buscar?: string) {
  const q = buscar ? limpio(buscar) : "";
  const cosas = datos.cosas
    .map(({ id: registro, version, d }) => {
      const med = d.medicina ? datos.meds.get(d.medicina) : undefined;
      const cantidad = med ? (med.quedan ?? null) : d.cantidad;
      const unidad = med ? "piezas" : (d.unidad ?? "piezas");
      const estado = estadoDeCaducidad(d.caducidad, hoy);
      const dias = d.caducidad ? diasEntreFechas(hoy, finDeMes(d.caducidad)) : null;
      const reponer = d.minimo != null && cantidad != null && cantidad <= d.minimo;
      return { registro, version, ...d, forma: d.forma ?? med?.forma ?? null, cantidad, unidad, de_medicinas: Boolean(med), trae: med?.trae ?? null, estado, dias_para_caducar: dias, por_reponer: reponer };
    })
    .filter((c) => !q || limpio(c.nombre).includes(q) || limpio(c.para_que ?? "").includes(q))
    .sort((a, b) => (a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : (a.caducidad ?? "9") < (b.caducidad ?? "9") ? -1 : 1));
  return {
    hoy,
    total: cosas.length,
    caducadas: cosas.filter((c) => c.estado === "caducado").length,
    por_caducar: cosas.filter((c) => c.estado === "pronto").length,
    cosas,
    por_reponer: cosas.filter((c) => c.por_reponer || (c.cantidad === 0 && c.minimo != null)),
  };
}

const registroDe = async (tx: Tx, coleccion: string, registro: string) => {
  const { rows } = await tx.query("select id, version, data from records where id = $1 and collection_id = $2 and not archived", [registro, coleccion]);
  return rows[0] as { id: string; version: number; data: Record<string, any> } | undefined;
};
const coleccionesDe = async (tx: Tx, areaId: string) => {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'salud' and key in ('botiquin', 'medicinas') and not archived", [areaId]);
  const c = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  if (!c.botiquin) throw new DomainError("invalido", "esta área aún no tiene Botiquín: quien la administra la pone al día con «actualizar_salud»");
  return c as { botiquin: string; medicinas?: string };
};
const bloqueo = (tx: Tx, areaId: string) => tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`salud:botiquin:${areaId}`]);

const texto = (max: number, que: string) => z.string().trim().min(1).max(max).describe(que);
const campos = {
  nombre: texto(80, "Cómo se llama, como lo escribe la persona."),
  tipo: z.enum(TIPOS_DE_BOTIQUIN),
  para_que: texto(120, "Para qué es, en palabras de la persona. Nodo no lo completa ni lo corrige.").nullable(),
  forma: z.enum(FORMAS_DE_BOTIQUIN).nullable(),
  cantidad: z.number().min(0).max(1000).multipleOf(0.5).nullable().describe("Cuánto hay. Si es una medicina que ya tomas, no se manda: es la de Medicinas."),
  unidad: z.enum(UNIDADES_DE_BOTIQUIN).nullable(),
  minimo: z.number().min(0).max(1000).multipleOf(0.5).nullable().describe("Cuando haya esto o menos, toca reponer."),
  caducidad: z.string().regex(CADUCIDAD, "la caducidad va como AAAA-MM").nullable().describe("AAAA-MM: vence al fin de ese mes."),
  abierto_el: fecha.nullable(),
  lugar: z.enum(LUGARES_DEL_BOTIQUIN).nullable(),
  nota: texto(300, "Una nota de la persona.").nullable(),
  medicina: id.nullable().describe("Una medicina de Medicinas que ya toma: entonces la cantidad es la de Medicinas."),
};

export const accionesDeBotiquin: ActionDef[] = [
  defineAction({
    id: "salud.resumen_botiquin",
    descripcion: "Lo que la persona anotó que tiene en su botiquín: cada cosa con su cantidad, su caducidad (caducado, por caducar en 60 días o con tiempo) y si toca reponer. Con «buscar» solo lo que trae ese texto en el nombre o en el «para qué» que ella escribió. «disponible» es false en un área anterior al Botiquín. Nodo no dice para qué sirve nada, ni da dosis, sustitutos o interacciones: solo repite lo anotado. Lo caducado se lleva a un punto de recolección.",
    permiso: "leer",
    entrada: z.strictObject({ area, buscar: z.string().trim().min(1).max(80).optional().describe("Texto a buscar en el nombre y en el «para qué»."), hoy: fecha.optional().describe("Ver como si hoy fuera esta fecha.") }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const { hoy } = await hoyEn(ctx.tx, ctx.ahora ?? new Date());
      const dia = e.hoy ?? hoy;
      const datos = await leerBotiquin(ctx.tx, e.area);
      return datos ? { disponible: true, ...resumenDeBotiquin(datos, dia, e.buscar) } : { disponible: false, hoy: dia, total: 0, caducadas: 0, por_caducar: 0, cosas: [], por_reponer: [] };
    },
  }),

  defineAction({
    id: "salud.guardar_en_botiquin",
    descripcion: "Anota una cosa del botiquín o cambia una (con «registro»; solo cambia lo que mandas, null lo deja sin dato). Si ya hay una con el mismo nombre y la misma caducidad no la duplica: le suma la cantidad. Si es una medicina que ya toma, manda «medicina» y no «cantidad»: la cuenta es la de Medicinas. «nucleo.deshacer» con el «renglon» lo revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      registro: id.optional().describe("La cosa que se cambia; sin él, se anota una."),
      nombre: campos.nombre.optional(),
      tipo: campos.tipo.optional(),
      para_que: campos.para_que.optional(),
      forma: campos.forma.optional(),
      cantidad: campos.cantidad.optional(),
      unidad: campos.unidad.optional(),
      minimo: campos.minimo.optional(),
      caducidad: campos.caducidad.optional(),
      abierto_el: campos.abierto_el.optional(),
      lugar: campos.lugar.optional(),
      nota: campos.nota.optional(),
      medicina: campos.medicina.optional(),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ registro: id, creado: z.boolean(), sumado: z.boolean().describe("Ya había una igual: se le sumó la cantidad."), cantidad: z.number().nullable(), renglon: id.nullable().describe("El renglón del libro: «nucleo.deshacer» lo revierte."), lote: id, prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "Gasas", tipo: "Curación" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const cols = await coleccionesDe(ctx.tx, e.area);
      await bloqueo(ctx.tx, e.area);
      const { area: _a, registro, motivo: razon, prueba: _p, confirmacion: _c, ...dados } = e as Record<string, any>;
      const hay = Object.fromEntries(Object.entries(dados).filter(([, v]) => v !== undefined));
      const lote = randomUUID();
      if (hay.medicina) {
        if (hay.cantidad != null) throw new DomainError("invalido", "si es una medicina que ya tomas, su cantidad es la de Medicinas: no mandes «cantidad»");
        const med = cols.medicinas ? await registroDe(ctx.tx, cols.medicinas, hay.medicina) : undefined;
        if (!med) throw new DomainError("no_existe", "esa medicina no existe en esta área, o ya está archivada");
        hay.cantidad = null;
      }
      if (registro) {
        const viva = await registroDe(ctx.tx, cols.botiquin, registro);
        if (!viva) throw new DomainError("no_existe", "esa cosa no existe en el botiquín, o ya se tiró");
        // la medicina que contaba ya no está en Medicinas: la cosa se suelta de ella y vuelve a llevar su propia cantidad
        if (viva.data.medicina && hay.medicina === undefined && !(cols.medicinas && (await registroDe(ctx.tx, cols.medicinas, viva.data.medicina)))) hay.medicina = null;
        if ((hay.medicina === undefined ? viva.data.medicina : hay.medicina) && hay.cantidad != null) throw new DomainError("invalido", "esa cosa lleva la cuenta de Medicinas: no mandes «cantidad»");
        if (Object.keys(hay).length === 0) throw new DomainError("invalido", "no mandaste nada que cambiar");
        const c = await applyChange(ctx.tx, { collectionId: cols.botiquin, recordId: registro, change: { kind: "update", patch: hay, version: viva.version }, reason: razon, batch: lote });
        return { registro, creado: false, sumado: false, cantidad: (hay.cantidad ?? viva.data.cantidad ?? null) as number | null, renglon: c.ledgerId, lote };
      }
      if (!hay.nombre || !hay.tipo) throw new DomainError("invalido", "para anotar una cosa nueva faltan «nombre» y «tipo»");
      const { rows } = await ctx.tx.query("select id, version, data from records where collection_id = $1 and not archived", [cols.botiquin]);
      const igual = rows.find((r) => limpio(r.data.nombre) === limpio(hay.nombre) && (r.data.caducidad ?? null) === (hay.caducidad ?? null) && (r.data.medicina ?? null) === (hay.medicina ?? null));
      if (igual) {
        const suma = hay.cantidad as number | undefined;
        if (igual.data.medicina || !suma) return { registro: igual.id as string, creado: false, sumado: false, cantidad: (igual.data.cantidad ?? null) as number | null, renglon: null, lote };
        const total = ((igual.data.cantidad as number | null) ?? 0) + suma;
        if (total > 1000) throw new DomainError("invalido", "la cantidad no pasa de mil");
        const c = await applyChange(ctx.tx, { collectionId: cols.botiquin, recordId: igual.id, change: { kind: "update", patch: { cantidad: total }, version: igual.version }, reason: razon, batch: lote });
        return { registro: igual.id as string, creado: false, sumado: true, cantidad: total, renglon: c.ledgerId, lote };
      }
      const datos = Object.fromEntries(Object.entries(hay).filter(([, v]) => v !== null));
      const nueva = await applyChange(ctx.tx, { collectionId: cols.botiquin, change: { kind: "create", data: datos }, reason: razon, batch: lote });
      return { registro: nueva.recordId, creado: true, sumado: false, cantidad: (hay.cantidad ?? null) as number | null, renglon: nueva.ledgerId, lote };
    },
  }),

  defineAction({
    id: "salud.usar_del_botiquin",
    descripcion: "Resta lo que se usó de una cosa del botiquín (una pieza si no se dice). No baja de cero: si ya había menos, queda en cero y «faltaba» dice cuánto. Si es una medicina que ya toma, resta de lo que le queda en Medicinas. «nucleo.deshacer» con el «renglon» lo revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, registro: id, cantidad: z.number().min(0.5).max(1000).multipleOf(0.5).default(1), motivo, ...camposDeDinero }),
    salida: z.object({ cantidad: z.number(), usada: z.number(), faltaba: z.number(), renglon: id.nullable().describe("El renglón del libro: «nucleo.deshacer» lo revierte."), lote: id, prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, registro: e.registro, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const cols = await coleccionesDe(ctx.tx, e.area);
      await bloqueo(ctx.tx, e.area);
      const cosa = await registroDe(ctx.tx, cols.botiquin, e.registro);
      if (!cosa) throw new DomainError("no_existe", "esa cosa no existe en el botiquín, o ya se tiró");
      const med = cosa.data.medicina && cols.medicinas ? await registroDe(ctx.tx, cols.medicinas, cosa.data.medicina) : undefined;
      const hay = (med ? med.data.quedan : cosa.data.cantidad) as number | null | undefined;
      if (hay == null) throw new DomainError("invalido", "esa cosa no lleva cantidad: ponla primero con «guardar_en_botiquin»");
      const usada = Math.min(hay, e.cantidad);
      const cantidad = hay - usada;
      const lote = randomUUID();
      let renglon: string | null = null;
      if (usada > 0) {
        if (med) renglon = (await applyChange(ctx.tx, { collectionId: cols.medicinas!, recordId: med.id, change: { kind: "update", patch: { quedan: cantidad }, version: med.version }, reason: e.motivo, batch: lote })).ledgerId;
        else renglon = (await applyChange(ctx.tx, { collectionId: cols.botiquin, recordId: cosa.id, change: { kind: "update", patch: { cantidad }, version: cosa.version }, reason: e.motivo, batch: lote })).ledgerId;
      }
      return { cantidad, usada, faltaba: e.cantidad - usada, renglon, lote };
    },
  }),

  defineAction({
    id: "salud.tirar_del_botiquin",
    descripcion: "Quita una cosa del botiquín porque ya caducó o porque ya no está. No se borra: se archiva, con el motivo. Lo caducado se lleva a un punto de recolección. «nucleo.deshacer» con el «renglon» lo devuelve.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, registro: id, por: z.enum(["caducado", "ya_no_esta"]), motivo, ...camposDeDinero }),
    salida: z.object({ registro: id, renglon: id.nullable(), lote: id, prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, registro: e.registro, por: "caducado" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const cols = await coleccionesDe(ctx.tx, e.area);
      await bloqueo(ctx.tx, e.area);
      const cosa = await registroDe(ctx.tx, cols.botiquin, e.registro);
      if (!cosa) throw new DomainError("no_existe", "esa cosa no existe en el botiquín, o ya se tiró");
      const lote = randomUUID();
      const c = await applyChange(ctx.tx, { collectionId: cols.botiquin, recordId: cosa.id, change: { kind: "archive", version: cosa.version }, reason: `${e.por === "caducado" ? "ya caducó" : "ya no está"}: ${e.motivo}`, batch: lote });
      return { registro: cosa.id, renglon: c.ledgerId, lote };
    },
  }),
];
