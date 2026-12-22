import { randomUUID } from "node:crypto";
import { DomainError, HORAS_PARA_MARCAR, type Programa, alcance, describirPrograma, horaCorta, horarios, programadas, sumaDias, tomasDelDia } from "@nodo/core";
import { type Tx, applyChange } from "@nodo/db";
import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { area, aInstante, delArea, fecha, id, motivo, zonaDe } from "./comun.ts";
import { type Reg } from "./leer.ts";

// «Medicinas»: lo que la persona anota de lo que toma y cuánto le queda. Nodo lleva la cuenta; no receta, no sugiere dosis ni avisa de
// interacciones. Las colecciones son opcionales: un área anterior no las tiene hasta que corre «actualizar_salud».

export interface MedicinaD extends Programa {
  nombre: string;
  forma: string | null;
  color: string | null;
  trae: number | null;
  quedan: number | null;
  avisar_dias: number | null;
  nota: string | null;
  de_agenda: string | null;
}
export interface TomaD {
  medicina: string;
  fecha: string;
  hora: string;
  tomada_en: string | null;
  cantidad: number | null;
  descontada: number | null;
  omitida: boolean | null;
}
export interface DatosDeMedicinas {
  colecciones: { medicinas: string; tomas: string };
  medicinas: Reg<MedicinaD>[];
  tomas: Reg<TomaD>[];
  /** Cuándo se dio de alta cada medicina (ms): lo anterior a eso no se le reclama. */
  creadas: Record<string, number>;
}

const TOPE = 5000;

/** Las medicinas vivas del área y sus tomas entre dos fechas, en una sola consulta; null si el área aún no tiene la colección. */
export async function leerMedicinas(tx: Tx, areaId: string, desde: string, hasta: string): Promise<DatosDeMedicinas | null> {
  const { rows } = await tx.query(
    `select c.key, c.id as coleccion, r.id, r.version, r.data, r.created_at from collections c
     left join records r on r.collection_id = c.id and not r.archived and (c.key = 'medicinas' or r.data ->> 'fecha' between $2 and $3)
     where c.area_id = $1 and c.owner_module = 'salud' and c.key in ('medicinas', 'tomas') and not c.archived limit ${TOPE + 2}`,
    [areaId, desde, hasta],
  );
  const col = (k: string) => rows.find((r) => r.key === k)?.coleccion as string | undefined;
  if (!col("medicinas") || !col("tomas")) return null;
  if (rows.length > TOPE) throw new DomainError("limite", "hay demasiadas tomas en ese periodo: pide un periodo más corto");
  const de = <T>(k: string): Reg<T>[] => rows.filter((r) => r.key === k && r.id).map((r) => ({ id: r.id, version: r.version, d: r.data as T }));
  return { colecciones: { medicinas: col("medicinas")!, tomas: col("tomas")! }, medicinas: de<MedicinaD>("medicinas"), tomas: de<TomaD>("tomas"), creadas: Object.fromEntries(rows.filter((r) => r.key === "medicinas" && r.id).map((r) => [r.id, (r.created_at as Date).getTime()])) };
}

/** Hoy en la zona de quien actúa, con el reloj de la acción. */
export async function hoyEn(tx: Tx, ahora: Date): Promise<{ hoy: string; zona: string }> {
  const zona = await zonaDe(tx);
  return { hoy: new Intl.DateTimeFormat("en-CA", { timeZone: zona }).format(ahora), zona };
}
const instanteDe = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const llave = (medicina: string, f: string, hora: string) => `${medicina}|${f}|${hora}`;

/** Una toma programada puede marcarse hasta 48 horas después de su hora, y no antes de su día. */
export function marcable(f: string, hora: string, hoy: string, zona: string, ahora: Date): boolean {
  return f <= hoy && Date.parse(aInstante(f, hora, zona)) + HORAS_PARA_MARCAR * 3_600_000 >= ahora.getTime();
}

export type EstadoDeToma = "pendiente" | "tomada" | "omitida";
export interface TomaDelDia {
  medicina: string;
  nombre: string;
  fecha: string;
  hora: string;
  momento: string;
  cantidad: number;
  estado: EstadoDeToma;
  toma: string | null;
  tomada_en: string | null;
}

/** Las tomas programadas de una fecha, cada una con lo que se marcó. */
function tomasDe(datos: DatosDeMedicinas, f: string): TomaDelDia[] {
  const marcadas = new Map(datos.tomas.filter((t) => t.d.fecha === f).map((t) => [llave(t.d.medicina, t.d.fecha, t.d.hora), t]));
  return datos.medicinas
    .flatMap((m) => tomasDelDia(m.d, f).map((h) => ({ m, h })))
    .map(({ m, h }): TomaDelDia => {
      const t = marcadas.get(llave(m.id, f, h.hora));
      return { medicina: m.id, nombre: m.d.nombre, fecha: f, hora: h.hora, momento: h.momento, cantidad: m.d.por_toma ?? 1, estado: !t ? "pendiente" : t.d.omitida ? "omitida" : "tomada", toma: t?.id ?? null, tomada_en: t?.d.tomada_en ?? null };
    })
    .sort((a, b) => (a.hora < b.hora ? -1 : a.hora > b.hora ? 1 : a.nombre < b.nombre ? -1 : 1));
}

/** Las medicinas con su cuenta, las tomas de hoy (y las de ayer que aún se pueden marcar) y la que toca surtir. */
export function resumenDeMedicinas(datos: DatosDeMedicinas, hoy: string, zona: string, ahora: Date) {
  const hechas = new Set(datos.tomas.filter((t) => t.d.fecha === hoy).map((t) => `${t.d.medicina}|${t.d.hora}`));
  const medicinas = datos.medicinas
    .map((m) => {
      const marcadas = horarios(m.d).map((h) => h.hora).filter((h) => hechas.has(`${m.id}|${h}`));
      const a = alcance(m.d, m.d.quedan ?? 0, hoy, marcadas);
      const toca = m.d.activa !== false && !!m.d.avisar_dias && m.d.quedan != null && a.se_acaba !== null && a.dias !== null && a.dias <= m.d.avisar_dias;
      return { registro: m.id, version: m.version, ...m.d, activa: m.d.activa !== false, horarios: horarios(m.d), programa: describirPrograma(m.d), alcance: a, toca_surtir: toca };
    })
    .sort((x, y) => (x.nombre < y.nombre ? -1 : 1));
  const urgentes = medicinas.filter((m) => m.toca_surtir).sort((x, y) => x.alcance.dias! - y.alcance.dias! || (x.nombre < y.nombre ? -1 : 1));
  const primera = urgentes[0];
  const despues = primera ? (medicinas.filter((m) => m.registro !== primera.registro && m.activa && m.alcance.se_acaba).sort((x, y) => (x.alcance.se_acaba! < y.alcance.se_acaba! ? -1 : 1))[0] ?? null) : null;
  const ayer = sumaDias(hoy, -1);
  return {
    hoy,
    medicinas,
    tomas_hoy: tomasDe(datos, hoy),
    tomas_ayer: tomasDe(datos, ayer).filter((t) => t.estado === "pendiente" && marcable(t.fecha, t.hora, hoy, zona, ahora) && Date.parse(aInstante(t.fecha, t.hora, zona)) >= (datos.creadas[t.medicina] ?? 0)),
    surtir: primera ? { medicina: primera.registro, nombre: primera.nombre, quedan: primera.quedan, dias: primera.alcance.dias, hasta: primera.alcance.hasta, se_acaba: primera.alcance.se_acaba, despues: despues ? { nombre: despues.nombre, se_acaba: despues.alcance.se_acaba } : null } : null,
  };
}

/** Para la hoja de la cita: por medicina, sus horarios y cuántas de las tomas programadas se marcaron en el periodo. Nada de juicios. */
export function medicinasParaCita(datos: DatosDeMedicinas, hoy: string, dias: number) {
  const desde = sumaDias(hoy, -(dias - 1));
  return datos.medicinas
    .map((m) => {
      const suyas = datos.tomas.filter((t) => t.d.medicina === m.id && t.d.fecha >= desde && t.d.fecha <= hoy);
      const primera = suyas.map((t) => t.d.fecha).sort()[0];
      const inicio = [desde, m.d.desde ?? primera ?? hoy].sort().at(-1)!;
      const fin = m.d.hasta && m.d.hasta < hoy ? m.d.hasta : hoy;
      return { nombre: m.d.nombre, horarios: horarios(m.d).map((h) => horaCorta(h.hora)), desde: inicio, programadas: inicio <= fin ? programadas(m.d, inicio, fin) : 0, tomadas: suyas.filter((t) => !t.d.omitida).length, omitidas: suyas.filter((t) => t.d.omitida).length };
    })
    .filter((m) => m.programadas > 0 || m.tomadas > 0 || m.omitidas > 0)
    .sort((a, b) => (a.nombre < b.nombre ? -1 : 1));
}

const registroDe = async (tx: Tx, coleccion: string, registro: string) => {
  const { rows } = await tx.query("select id, version, data from records where id = $1 and collection_id = $2 and not archived", [registro, coleccion]);
  return rows[0] as { id: string; version: number; data: Record<string, any> } | undefined;
};
const cuentaDe = async (tx: Tx, areaId: string) => {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'salud' and key in ('medicinas', 'tomas') and not archived", [areaId]);
  const c = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  if (!c.medicinas || !c.tomas) throw new DomainError("invalido", "esta área aún no tiene Medicinas: quien la administra la pone al día con «actualizar_salud»");
  return c as { medicinas: string; tomas: string };
};
const bloqueo = (tx: Tx, medicina: string) => tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`salud:medicina:${medicina}`]);

export const accionesDeMedicinas: ActionDef[] = [
  defineAction({
    id: "salud.resumen_medicinas",
    descripcion: "Las medicinas que la persona anotó, con las piezas que le quedan, para cuántos días alcanzan (una simulación de sus tomas programadas, no una división), las tomas de hoy con lo que se marcó, las de ayer que aún se pueden marcar y la que toca surtir. «disponible» es false en un área anterior a Medicinas. Solo cuentas sobre lo anotado: Nodo no receta ni cambia dosis.",
    permiso: "leer",
    entrada: z.strictObject({ area, hoy: fecha.optional().describe("Ver como si hoy fuera esta fecha.") }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar(ctx, e) {
      const ahora = ctx.ahora ?? new Date();
      const { hoy, zona } = await hoyEn(ctx.tx, ahora);
      const dia = e.hoy ?? hoy;
      const datos = await leerMedicinas(ctx.tx, e.area, sumaDias(dia, -1), dia);
      return datos ? { disponible: true, ...resumenDeMedicinas(datos, dia, zona, ahora) } : { disponible: false, hoy: dia, medicinas: [], tomas_hoy: [], tomas_ayer: [], surtir: null };
    },
  }),

  defineAction({
    id: "salud.marcar_toma",
    descripcion: "Marca una toma programada como tomada (o con «omitida» como omitida: no descuenta nada) y baja de lo que queda lo que se tomó, en la misma operación. Una toma de ayer se puede marcar hasta 48 horas después de su hora. Marcar dos veces la misma (medicina, fecha y hora) no la duplica ni descuenta de nuevo. Lo que queda no baja de 0: si ya no alcanzaba, se marca igual y responde «corregir_cuenta». «deshacer_toma» la devuelve.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, medicina: id, hora: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, "la hora va como HH:MM").describe("La hora programada de la toma, HH:MM."), fecha: fecha.optional(), omitida: z.boolean().default(false), motivo, ...camposDeDinero }),
    salida: z.object({ toma: id, repetido: z.boolean(), estado: z.enum(["tomada", "omitida"]), quedan: z.number().nullable(), descontada: z.number(), corregir_cuenta: z.boolean().describe("Ya quedaba menos de lo que pide la toma: conviene corregir la cuenta."), lote: id, prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, medicina: e.registro, hora: "08:00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const ahora = ctx.ahora ?? new Date();
      const { hoy, zona } = await hoyEn(ctx.tx, ahora);
      const dia = e.fecha ?? hoy;
      const cols = await cuentaDe(ctx.tx, e.area);
      await bloqueo(ctx.tx, e.medicina);
      const med = await registroDe(ctx.tx, cols.medicinas, e.medicina);
      if (!med) throw new DomainError("no_existe", "esa medicina no existe en esta área, o ya está archivada");
      if (dia > hoy) throw new DomainError("invalido", "esa toma aún no es de hoy");
      if (!marcable(dia, e.hora, hoy, zona, ahora)) throw new DomainError("invalido", `ya pasaron más de ${HORAS_PARA_MARCAR} horas de esa toma: ya no se puede marcar`);
      if (!tomasDelDia(med.data, dia).some((h) => h.hora === e.hora)) throw new DomainError("invalido", `esa medicina no tiene una toma a las ${e.hora} el ${dia}`);
      const por = (med.data.por_toma as number | null) ?? 1;
      const quedaba = (med.data.quedan as number | null) ?? null;
      const descontada = e.omitida || quedaba === null ? 0 : Math.min(quedaba, por);
      const lote = randomUUID();
      const hecha = await applyChange(ctx.tx, { collectionId: cols.tomas, change: { kind: "create", data: { medicina: e.medicina, fecha: dia, hora: e.hora, tomada_en: instanteDe(ahora), cantidad: e.omitida ? 0 : por, descontada, omitida: e.omitida } }, reason: e.motivo, fingerprint: `toma|${e.medicina}|${dia}|${e.hora}`, batch: lote });
      if (hecha.repeated) {
        const d = hecha.record.data as unknown as TomaD;
        return { toma: hecha.recordId, repetido: true, estado: d.omitida ? ("omitida" as const) : ("tomada" as const), quedan: quedaba, descontada: d.descontada ?? 0, corregir_cuenta: false, lote };
      }
      let quedan = quedaba;
      if (descontada > 0 && quedaba !== null) {
        quedan = quedaba - descontada;
        await applyChange(ctx.tx, { collectionId: cols.medicinas, recordId: e.medicina, change: { kind: "update", patch: { quedan }, version: med.version }, reason: e.motivo, batch: lote });
      }
      return { toma: hecha.recordId, repetido: false, estado: e.omitida ? ("omitida" as const) : ("tomada" as const), quedan, descontada, corregir_cuenta: !e.omitida && quedaba !== null && descontada < por, lote };
    },
  }),

  defineAction({
    id: "salud.deshacer_toma",
    descripcion: "Quita una toma marcada (tomada u omitida) y devuelve a lo que queda lo que esa toma descontó, en la misma operación. Marcarla de nuevo después es posible.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, toma: id, motivo, ...camposDeDinero }),
    salida: z.object({ quedan: z.number().nullable(), devuelta: z.number(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, toma: e.registro, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const cols = await cuentaDe(ctx.tx, e.area);
      const t = await registroDe(ctx.tx, cols.tomas, e.toma);
      if (!t) throw new DomainError("no_existe", "esa toma no existe en esta área, o ya se quitó");
      await bloqueo(ctx.tx, t.data.medicina);
      // con el candado puesto, la versión que vale es la de ahora
      const viva = await registroDe(ctx.tx, cols.tomas, e.toma);
      if (!viva) throw new DomainError("no_existe", "esa toma ya se quitó");
      const lote = randomUUID();
      await applyChange(ctx.tx, { collectionId: cols.tomas, recordId: e.toma, change: { kind: "archive", version: viva.version }, reason: e.motivo, batch: lote });
      const devuelta = (viva.data.descontada as number | null) ?? 0;
      const med = await registroDe(ctx.tx, cols.medicinas, viva.data.medicina);
      if (!med || med.data.quedan == null) return { quedan: (med?.data.quedan as number | null) ?? null, devuelta: 0 };
      if (devuelta === 0) return { quedan: med.data.quedan as number, devuelta };
      const quedan = Math.min(1000, (med.data.quedan as number) + devuelta);
      await applyChange(ctx.tx, { collectionId: cols.medicinas, recordId: med.id, change: { kind: "update", patch: { quedan }, version: med.version }, reason: e.motivo, batch: lote });
      return { quedan, devuelta };
    },
  }),

  defineAction({
    id: "salud.surtir_medicina",
    descripcion: "Suma piezas a lo que queda de una medicina: una caja (lo que trae) o la cantidad que se diga. Es «ya la surtí».",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, medicina: id, cantidad: z.number().min(0.5).max(1000).multipleOf(0.5).optional().describe("Piezas que se suman; sin ella, lo que trae una caja."), motivo, ...camposDeDinero }),
    salida: z.object({ quedan: z.number(), sumadas: z.number(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, medicina: e.registro, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const cols = await cuentaDe(ctx.tx, e.area);
      await bloqueo(ctx.tx, e.medicina);
      const med = await registroDe(ctx.tx, cols.medicinas, e.medicina);
      if (!med) throw new DomainError("no_existe", "esa medicina no existe en esta área, o ya está archivada");
      const suma = e.cantidad ?? (med.data.trae as number | null);
      if (!suma) throw new DomainError("invalido", "esa medicina no dice cuántas piezas trae la caja: manda «cantidad»");
      const quedan = ((med.data.quedan as number | null) ?? 0) + suma;
      if (quedan > 1000) throw new DomainError("invalido", "lo que queda no pasa de mil piezas");
      await applyChange(ctx.tx, { collectionId: cols.medicinas, recordId: e.medicina, change: { kind: "update", patch: { quedan }, version: med.version }, reason: e.motivo });
      return { quedan, sumadas: suma };
    },
  }),
];
