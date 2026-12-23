import { randomUUID } from "node:crypto";
import { DomainError } from "@nodo/core";
import { applyChange } from "@nodo/db";
import { type ActionContext, type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { alta, area, delArea, fecha, id, motivo } from "./comun.ts";
import { REGIMENES_DE_SEMANAS } from "./esquema.ts";
import { type Datos, hoyDe, leer, requerir } from "./leer.ts";
import { type DatosDeConstancia, type ReglaDeEntrada, lecturaDeSemanas, problemaDePeriodo, reglaPisada } from "./semanas-cotizadas.ts";

// Semanas cotizadas del IMSS, a mano: los periodos, lo que dice la constancia y las semanas que piden las reglas de cada año.
// No se lee ningún PDF ni se guarda CURP ni número de seguro social. Las reglas son datos con fuente; con una llave solo se proponen.

const regimen = z.enum(REGIMENES_DE_SEMANAS);
const semanas = z.number().int().min(0).max(5000);
const ejercicio = z.number().int().min(1950).max(2200);

/** Con una llave la regla solo se propone: una persona la aprueba en Nodo. */
const comoPropuesta = {
  monto: (_e: unknown, ctx: ActionContext) => (ctx.keyId ? 1 : 0),
  umbral: 1,
  estado: async (ctx: ActionContext, e: { area: string }) => ({ reglas: (await leer(ctx.tx, e.area)).semanas_reglas?.map((x) => [x.id, x.version]) ?? [] }),
  mensaje: () => "este cambio de reglas de semanas cotizadas lo propone un agente",
};

const reglasDe = (datos: Datos): ReglaDeEntrada[] => (datos.semanas_reglas ?? []).map((r) => ({ id: r.id, ...r.d }));

export const lecturaDe = (datos: Datos, hoy: string) =>
  lecturaDeSemanas(
    {
      periodos: (datos.semanas_periodos ?? []).map((p) => ({ id: p.id, nombre: p.d.nombre, desde: p.d.desde, hasta: p.d.hasta ?? null })),
      datos: datos.semanas_datos?.[0]?.d ?? null,
      reglas: reglasDe(datos),
    },
    hoy,
  );

const periodoDe = (datos: Datos, id: string) => {
  const p = (datos.semanas_periodos ?? []).find((x) => x.id === id);
  if (!p) throw new DomainError("no_existe", "no hay un periodo con ese id en esta área");
  return p;
};

const salidaDePeriodo = z.object({ lote: id, periodo: id, version: z.number().int(), semanas_en_total: z.number().int().describe("Lo que suman todos los periodos ahora, sin contar dos veces lo que se enciman."), avisos: z.array(z.string()), prueba: z.literal(true).optional() });

export const accionesDeSemanas: ActionDef[] = [
  defineAction({
    id: "finanzas.anotar_periodo_de_semanas",
    descripcion:
      "Anota un periodo en el que cotizaste al IMSS: el patrón o un nombre corto, desde cuándo y hasta cuándo («hasta» vacío: sigue abierto y cuenta hasta hoy). Las semanas salen de los días y una semana nunca cuenta dos veces aunque dos periodos se enciman. No guardes CURP ni número de seguro social. Estimado: lo oficial lo dice el IMSS. «deshacer_operacion» con el «lote» lo revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, nombre: z.string().trim().min(1).max(80).describe("El patrón o un nombre corto."), desde: fecha, hasta: fecha.nullable().optional().describe("El último día; vacío si sigue abierto."), nota: z.string().trim().max(500).optional(), motivo, ...camposDeDinero }),
    salida: salidaDePeriodo,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, nombre: "Papelería de ejemplo", desde: "2020-01-06", hasta: "2020-12-27", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "semanas_periodos");
      const hoy = await hoyDe(ctx.tx);
      const mal = problemaDePeriodo({ desde: e.desde, hasta: e.hasta ?? null }, hoy);
      if (mal) throw new DomainError("invalido", mal);
      const lote = randomUUID();
      const hecho = await alta(ctx.tx, datos, "semanas_periodos", { nombre: e.nombre, desde: e.desde, hasta: e.hasta ?? null, nota: e.nota ?? null }, e.motivo, { lote });
      const despues = await leer(ctx.tx, e.area);
      const l = lecturaDe(despues, hoy);
      return { lote, periodo: hecho.recordId, version: hecho.record.version, semanas_en_total: l.nodo.semanas, avisos: l.avisos };
    },
  }),

  defineAction({
    id: "finanzas.cambiar_periodo_de_semanas",
    descripcion: "Cambia el nombre, las fechas o la nota de un periodo de semanas cotizadas (manda su «version»). «hasta»: null lo deja abierto. «deshacer_operacion» con el «lote» lo revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, periodo: id, version: z.number().int(), nombre: z.string().trim().min(1).max(80).optional(), desde: fecha.optional(), hasta: fecha.nullable().optional(), nota: z.string().trim().max(500).nullable().optional(), motivo, ...camposDeDinero }),
    salida: salidaDePeriodo,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, periodo: "00000000-0000-4000-8000-000000000000", version: 1, nombre: "Otro nombre", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "semanas_periodos");
      const hoy = await hoyDe(ctx.tx);
      const p = periodoDe(datos, e.periodo);
      const patch: Record<string, unknown> = {};
      if (e.nombre !== undefined) patch.nombre = e.nombre;
      if (e.desde !== undefined) patch.desde = e.desde;
      if (e.hasta !== undefined) patch.hasta = e.hasta;
      if (e.nota !== undefined) patch.nota = e.nota;
      if (Object.keys(patch).length === 0) throw new DomainError("invalido", "no cambia nada: manda al menos un campo");
      const mal = problemaDePeriodo({ desde: e.desde ?? p.d.desde, hasta: e.hasta === undefined ? (p.d.hasta ?? null) : e.hasta }, hoy);
      if (mal) throw new DomainError("invalido", mal);
      const lote = randomUUID();
      const hecho = await applyChange(ctx.tx, { collectionId: datos.colecciones.semanas_periodos!, recordId: p.id, change: { kind: "update", patch, version: e.version }, reason: e.motivo, batch: lote });
      const l = lecturaDe(await leer(ctx.tx, e.area), hoy);
      return { lote, periodo: p.id, version: hecho.record.version, semanas_en_total: l.nodo.semanas, avisos: l.avisos };
    },
  }),

  defineAction({
    id: "finanzas.quitar_periodo_de_semanas",
    descripcion: "Quita un periodo de semanas cotizadas (se archiva, no se borra; manda su «version»). «deshacer_operacion» con el «lote» lo trae de vuelta.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, periodo: id, version: z.number().int(), motivo, ...camposDeDinero }),
    salida: z.object({ lote: id, periodo: id, semanas_en_total: z.number().int(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, periodo: "00000000-0000-4000-8000-000000000000", version: 1, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "semanas_periodos");
      const p = periodoDe(datos, e.periodo);
      const lote = randomUUID();
      await applyChange(ctx.tx, { collectionId: datos.colecciones.semanas_periodos!, recordId: p.id, change: { kind: "archive", version: e.version }, reason: e.motivo, batch: lote });
      const l = lecturaDe(await leer(ctx.tx, e.area), await hoyDe(ctx.tx));
      return { lote, periodo: p.id, semanas_en_total: l.nodo.semanas };
    },
  }),

  defineAction({
    id: "finanzas.capturar_constancia_de_semanas",
    descripcion:
      "Anota lo que dice tu constancia del IMSS (o solo parte): «total» (las semanas reconocidas) con su «fecha», las «descontadas» por retiro de desempleo y las «reintegradas», tu «regimen» (ley73 o ley97: lo eliges tú; quien cotizó antes del 1 de julio de 1997 puede elegir la Ley 73) y tu año de nacimiento, que sirve para saber en qué año cumples 60 y cuántas semanas te piden entonces. Solo cambia lo que mandas; «null» lo quita. No guardes CURP ni número de seguro social. El total de la constancia ya viene restado de lo descontado por desempleo; lo reintegrado no puede ser más que lo descontado. «deshacer_operacion» con el «lote» lo revierte.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      total: semanas.nullable().optional().describe("Las semanas que dice la constancia (el número grande)."),
      fecha: fecha.nullable().optional().describe("La fecha de la constancia. Va junto con el total."),
      descontadas: semanas.nullable().optional(),
      reintegradas: semanas.nullable().optional(),
      regimen: regimen.nullable().optional(),
      nacimiento: z.number().int().min(1900).max(2100).nullable().optional().describe("El año en que naciste."),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ lote: id, constancia: id, version: z.number().int(), llevas: z.number().int().nullable(), cuadra: z.boolean().nullable(), avisos: z.array(z.string()), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, total: 600, fecha: "2026-12-01", regimen: "ley97" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await ctx.tx.query("select pg_advisory_xact_lock(hashtext($1))", [`finanzas.semanas:${e.area}`]);
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "semanas_datos");
      const hoy = await hoyDe(ctx.tx);
      const actual = datos.semanas_datos?.[0];
      const juntos: DatosDeConstancia = { total: null, constancia_fecha: null, descontadas: null, reintegradas: null, regimen: null, nacimiento: null, ...(actual?.d ?? {}) };
      const nuevos: Record<string, unknown> = {};
      const poner = (clave: keyof DatosDeConstancia, valor: unknown) => {
        if (valor !== undefined) (nuevos[clave] = valor), ((juntos as unknown as Record<string, unknown>)[clave] = valor);
      };
      poner("total", e.total);
      poner("constancia_fecha", e.fecha);
      poner("descontadas", e.descontadas);
      poner("reintegradas", e.reintegradas);
      poner("regimen", e.regimen);
      poner("nacimiento", e.nacimiento);
      if (Object.keys(nuevos).length === 0) throw new DomainError("invalido", "no cambia nada: manda al menos un dato");
      if ((juntos.total === null) !== (juntos.constancia_fecha === null)) throw new DomainError("invalido", "la constancia lleva las semanas y su fecha juntas: manda las dos (o quita las dos con null)");
      if (juntos.constancia_fecha !== null && juntos.constancia_fecha > hoy) throw new DomainError("invalido", "la fecha de la constancia no puede ser de después de hoy");
      // el total de la constancia ya es neto de lo descontado: descontar más que el total es un caso válido
      const desc = juntos.descontadas ?? 0;
      if ((juntos.reintegradas ?? 0) > desc) throw new DomainError("invalido", `las semanas reintegradas (${juntos.reintegradas}) no pueden ser más que las descontadas (${desc})`);
      const lote = randomUUID();
      const hecho = actual
        ? await applyChange(ctx.tx, { collectionId: datos.colecciones.semanas_datos!, recordId: actual.id, change: { kind: "update", patch: nuevos, version: actual.version }, reason: e.motivo, batch: lote })
        : await alta(ctx.tx, datos, "semanas_datos", { total: null, constancia_fecha: null, descontadas: null, reintegradas: null, regimen: null, nacimiento: null, ...nuevos }, e.motivo, { lote });
      const l = lecturaDe(await leer(ctx.tx, e.area), hoy);
      return { lote, constancia: "recordId" in hecho ? hecho.recordId : actual!.id, version: hecho.record.version, llevas: l.llevas, cuadra: l.comparacion?.cuadra ?? null, avisos: l.avisos };
    },
  }),

  defineAction({
    id: "finanzas.fijar_semanas_requeridas",
    descripcion:
      "Fija cuántas semanas pide el IMSS para pensionarse en un régimen («ley73» o «ley97») desde un ejercicio y, si es de un solo año, hasta otro («hasta_ejercicio» vacío: sin fin). Es un dato con fundamento y fuente: no hay cifras cargadas y cada año sin regla aparece como «sin regla todavía», nunca se usa la de otro año. Una regla no pisa a otra del mismo régimen. Con una llave solo se propone: una persona lo aprueba en Nodo. Responde un «lote» que «deshacer_operacion» revierte. Estimado, no asesoría.",
    permiso: "datos",
    prueba: true,
    confirmar: comoPropuesta,
    entrada: z.strictObject({
      area,
      regimen,
      desde_ejercicio: ejercicio,
      hasta_ejercicio: ejercicio.nullable().optional(),
      semanas: z.number().int().min(1).max(5000),
      fundamento: z.string().trim().min(1).max(200).optional().describe("Ley y artículo, tal como lo dice la fuente."),
      fuente: z.string().trim().min(1).max(300).optional().describe("Dónde se consultó."),
      comprobada: fecha.optional().describe("El día en que se comprobó."),
      nota: z.string().trim().max(500).optional(),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ lote: id, regla: id, version: z.number().int(), regimen, desde_ejercicio: z.number().int(), hasta_ejercicio: z.number().int().nullable(), semanas: z.number().int(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, regimen: "ley97" as const, desde_ejercicio: 2098, hasta_ejercicio: 2098, semanas: 100, fundamento: "ejemplo", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "semanas_reglas");
      const hasta = e.hasta_ejercicio ?? null;
      if (hasta !== null && hasta < e.desde_ejercicio) throw new DomainError("invalido", "«hasta_ejercicio» no puede ser antes de «desde_ejercicio»");
      const pisa = reglaPisada(reglasDe(datos), { regimen: e.regimen, desde_ejercicio: e.desde_ejercicio, hasta_ejercicio: hasta });
      if (pisa) throw new DomainError("invalido", `ya hay una regla de ${e.regimen} que cubre esos ejercicios (desde ${pisa.desde_ejercicio}${pisa.hasta_ejercicio === null ? "" : ` hasta ${pisa.hasta_ejercicio}`}): las reglas no se pisan. Deshaz esa con «deshacer_operacion» si estaba mal`);
      const lote = randomUUID();
      const hecho = await alta(ctx.tx, datos, "semanas_reglas", { regimen: e.regimen, desde_ejercicio: e.desde_ejercicio, hasta_ejercicio: hasta, semanas: e.semanas, fundamento: e.fundamento ?? null, fuente: e.fuente ?? null, comprobada: e.comprobada ?? null, nota: e.nota ?? null }, e.motivo, { lote });
      return { lote, regla: hecho.recordId, version: hecho.record.version, regimen: e.regimen, desde_ejercicio: e.desde_ejercicio, hasta_ejercicio: hasta, semanas: e.semanas };
    },
  }),

  defineAction({
    id: "finanzas.semanas_cotizadas",
    descripcion:
      "Tus semanas cotizadas del IMSS, calculadas en el momento y siempre estimadas con lo que anotaste a mano: lo que suman tus periodos (sin contar dos veces lo que se enciman), lo que dice tu constancia y si cuadran, tus lagunas (más de tres años sin cotizar pueden costarte semanas), cuántas semanas te piden según tu régimen en el año en que cumples 60 (o este, si ya los cumpliste), cuántas te faltan o te sobran y cuándo las juntarías si sigues cotizando. Si falta la regla de un año o tu régimen, dice qué falta y no inventa. Si tu constancia es menor que lo anotado, trae un mensaje para pedir la aclaración. Con «hoy», ver como si fuera otro día.",
    permiso: "leer",
    entrada: z.strictObject({ area, hoy: fecha.optional() }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const datos = await leer(tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(tx));
      const reglas = (datos.semanas_reglas ?? []).sort((a, b) => (a.d.regimen === b.d.regimen ? a.d.desde_ejercicio - b.d.desde_ejercicio : a.d.regimen < b.d.regimen ? -1 : 1)).map((r) => ({ regla: r.id, version: r.version, ...r.d }));
      const aldia = !!datos.colecciones.semanas_periodos && !!datos.colecciones.semanas_datos && !!datos.colecciones.semanas_reglas;
      const l = lecturaDe(datos, hoy);
      const version = new Map((datos.semanas_periodos ?? []).map((x) => [x.id, x.version]));
      return { ...l, periodos: l.periodos.map((x) => ({ ...x, version: version.get(x.id) ?? 1 })), reglas, area_al_dia: aldia } as Record<string, unknown>;
    },
  }),
];
