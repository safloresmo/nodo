import { randomUUID } from "node:crypto";
import { DomainError } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { lunesDe } from "./calculos.ts";
import { alta, area, cambio, delArea, fecha, huella, motivo } from "./comun.ts";
import { type Datos, type Reg, type MetaD, hoyDe, leer } from "./leer.ts";
import { CAMBIO_POR_OMISION, type Limites, MINIMO_ABSOLUTO, MINIMO_POR_OMISION, RITMO_BAJA_MAXIMA, RITMO_SUBE_MAXIMA, type Resultado, aCentesimas, limitesValidos, proponerMeta, repartirOtra } from "./meta-de-comida.ts";

// «Tu meta de comida»: la meta vigente es la colección «metas» (cada decisión es una meta de calorías nueva con su fecha
// «desde», y una de carbohidratos si se mueven). Los límites y la decisión viajan en campos opcionales de esas metas.

const CAMPOS_NUEVOS = ["ritmo", "minimo", "cambio_max", "decision", "semana", "antes"];

const vigenteDe = (metas: Reg<MetaD>[], tipo: string, hoy: string): Reg<MetaD> | null =>
  metas.filter((m) => m.d.tipo === tipo && (!m.d.desde || m.d.desde <= hoy)).sort((a, b) => ((a.d.desde ?? "") < (b.d.desde ?? "") ? 1 : -1))[0] ?? null;

/** Los límites de la persona: los de la meta vigente o, si esa no los trae, los de la más reciente que sí. */
function limitesDe(metas: Reg<MetaD>[], hoy: string): { limites: Limites; configurados: boolean } {
  const con = metas.filter((m) => m.d.tipo === "calorias" && (!m.d.desde || m.d.desde <= hoy) && m.d.ritmo != null).sort((a, b) => ((a.d.desde ?? "") < (b.d.desde ?? "") ? 1 : -1));
  const vigente = vigenteDe(metas, "calorias", hoy);
  const d = (vigente?.d.ritmo != null ? vigente : con[0])?.d;
  if (!d) return { limites: { ritmo: 0, minimo: MINIMO_POR_OMISION, cambio_max: CAMBIO_POR_OMISION }, configurados: false };
  return { limites: { ritmo: aCentesimas(d.ritmo!), minimo: d.minimo ?? MINIMO_POR_OMISION, cambio_max: d.cambio_max ?? CAMBIO_POR_OMISION }, configurados: true };
}

async function areaAlDia(tx: Tx, datos: Datos): Promise<boolean> {
  const { rows } = await tx.query("select schema from collections where id = $1", [datos.colecciones.metas]);
  const campos = Object.keys((rows[0]?.schema as { campos: object } | undefined)?.campos ?? {});
  return CAMPOS_NUEVOS.every((c) => campos.includes(c));
}

async function estado(tx: Tx, areaId: string, hoy: string) {
  const datos = await leer(tx, areaId, hoy, ["comidas", "pesajes", "metas"]);
  const { limites, configurados } = limitesDe(datos.metas, hoy);
  const metas = datos.metas.map((m) => ({ tipo: m.d.tipo, valor: m.d.valor, desde: m.d.desde }));
  const resultado = proponerMeta({ hoy, limites, metas, comidas: datos.comidas.map((c) => ({ ...c.d })), pesajes: datos.pesajes.map((p) => ({ fecha: p.d.fecha, kilos: p.d.kilos, medido_en: p.d.medido_en })) });
  const semana = lunesDe(hoy);
  const decididas = datos.metas.filter((m) => m.d.tipo === "calorias" && m.d.decision).sort((a, b) => ((a.d.desde ?? "") < (b.d.desde ?? "") ? 1 : -1));
  return { datos, limites, configurados, metas, resultado, semana, decididas, vigente: vigenteDe(datos.metas, "calorias", hoy), decidida: decididas.find((m) => m.d.semana === semana) ?? null };
}

const kg = (centesimas: number): number => centesimas / 100;

export const accionesDeMeta: ActionDef[] = [
  defineAction({
    id: "salud.propuesta_de_meta",
    descripcion: "La propuesta de la semana para la meta de calorías: con los últimos 14 días cerrados (al menos 10 con la comida anotada completa y pesajes de 10 días o más, en 4 días distintos), compara el ritmo real del peso con el que la persona eligió (de bajar 0.7 a subir 0.5 kg por semana) y propone un cambio en kcal al día, de 50 en 50, sin pasar del cambio máximo por semana ni del mínimo que la persona puso (nunca menos de 1,500). Los carbohidratos absorben el cambio (4 kcal por gramo); proteína y grasas no se tocan. Una propuesta por semana (lunes a domingo): si ya se decidió, responde la decisión. Con datos que faltan o que no coinciden con la meta, no propone y lo dice. Es una cuenta con lo anotado, no una indicación médica; no cambia nada.",
    permiso: "leer",
    entrada: z.strictObject({ area, hoy: fecha.optional().describe("Verla como si hoy fuera esta fecha.") }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const hoy = e.hoy ?? (await hoyDe(tx));
      const s = await estado(tx, e.area, hoy);
      const r: Resultado = s.resultado;
      const lote = s.decidida ? ((await tx.query("select batch from records where id = $1", [s.decidida.id])).rows[0]?.batch as string | null) ?? null : null;
      const d = r.datos;
      return {
        hoy,
        semana: r.semana,
        area_al_dia: await areaAlDia(tx, s.datos),
        meta: s.vigente ? { registro: s.vigente.id, version: s.vigente.version, valor: s.vigente.d.valor, desde: s.vigente.d.desde } : null,
        limites: { configurados: s.configurados, ritmo_kg_semana: kg(s.limites.ritmo), minimo: s.limites.minimo, cambio_max: s.limites.cambio_max },
        estado: s.decidida ? "decidida" : s.configurados || r.estado === "sin_meta" ? r.estado : "sin_limites",
        faltan: r.faltan,
        datos: { dias_anotados: d.dias_anotados, dias_necesarios: d.dias_necesarios, ventana_dias: d.ventana, promedio_kcal: d.promedio_kcal, pesajes_dias: d.pesajes_dias, pesajes_cobertura_dias: d.pesajes_cobertura, ritmo_real_kg_semana: d.ritmo_real === null ? null : kg(d.ritmo_real), peso_kg: d.peso_kg },
        propuesta: s.decidida || !s.configurados ? null : r.propuesta,
        decision: s.decidida ? { registro: s.decidida.id, decision: s.decidida.d.decision, antes: s.decidida.d.antes ?? null, valor: s.decidida.d.valor, desde: s.decidida.d.desde, lote } : null,
        historial: s.decididas.filter((m) => m.d.semana !== s.semana).slice(0, 8).map((m) => ({ registro: m.id, semana: m.d.semana ?? null, decision: m.d.decision, antes: m.d.antes ?? null, valor: m.d.valor, desde: m.d.desde })),
        peso: r.peso,
        estimado: true,
      };
    },
  }),

  defineAction({
    id: "salud.decidir_meta",
    descripcion: "Decide la propuesta de la semana para la meta de calorías: «aceptar» (con la «propuesta» que se vio, en kcal), «dejar» igual o «otra» (con «valor», nunca menos que el mínimo de la persona). La decisión queda como una meta de calorías nueva desde hoy, con la anterior y la semana; si se mueven carbohidratos, otra meta de ellos en el mismo lote que «deshacer_carga» revierte. Manda la «version» de la meta vigente (la responde «propuesta_de_meta»). Solo una decisión por semana, y solo si hay propuesta. Nada cambia sin esta llamada.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      decision: z.enum(["aceptar", "dejar", "otra"]),
      propuesta: z.number().int().optional().describe("Con «aceptar»: las kcal propuestas que se vieron; si la cuenta cambió, responde conflicto."),
      valor: z.number().int().min(MINIMO_ABSOLUTO).max(10000).optional().describe("Con «otra»: kcal al día."),
      version: z.number().int().min(1).describe("La versión de la meta de calorías vigente."),
      huella,
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ decision: z.enum(["aceptada", "igual", "otra"]), valor: z.number(), antes: z.number(), carbohidratos: z.number().nullable(), sin_macros: z.string().nullable(), lote: z.string(), registro: z.string(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, decision: "dejar" as const, version: 1, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const hoy = await hoyDe(ctx.tx);
      const s = await estado(ctx.tx, e.area, hoy);
      if (!(await areaAlDia(ctx.tx, s.datos))) throw new DomainError("invalido", "esta área necesita ponerse al día («actualizar_salud») para guardar su meta de comida");
      if (!s.vigente) throw new DomainError("no_existe", "primero hace falta una meta de calorías");
      if (s.vigente.version !== e.version) throw new DomainError("conflicto", "la meta cambió: vuelve a leer la propuesta");
      if (!s.configurados) throw new DomainError("invalido", "primero elige tu ritmo y tu mínimo");
      if (s.decidida) throw new DomainError("invalido", "esta semana ya se decidió; la siguiente propuesta es el lunes");
      const p = s.resultado.propuesta;
      if (s.resultado.estado !== "propuesta" || !p || p.cambio === 0) throw new DomainError("invalido", "esta semana no hay una propuesta que decidir");
      let valor = p.actual;
      let macros = p.macros;
      let sin = p.sin_macros;
      if (e.decision === "aceptar") {
        if (e.propuesta === undefined) throw new DomainError("invalido", "para aceptar manda la «propuesta» que se vio");
        if (e.propuesta !== p.nueva) throw new DomainError("conflicto", "la cuenta cambió desde que la viste: vuelve a leer la propuesta");
        valor = p.nueva;
      } else if (e.decision === "otra") {
        if (e.valor === undefined) throw new DomainError("invalido", "para poner otra manda el «valor» en kcal");
        if (e.valor < Math.max(s.limites.minimo, MINIMO_ABSOLUTO)) throw new DomainError("invalido", `no se puede bajar de tu mínimo, ${s.limites.minimo} kcal`);
        if (e.valor === p.actual) throw new DomainError("invalido", "ese es el valor de ahora: usa «dejar»");
        valor = e.valor;
        ({ macros, sin_macros: sin } = repartirOtra(s.metas, hoy, p.actual, valor));
      } else {
        macros = null;
        sin = null;
      }
      const lote = randomUUID();
      const marca = e.decision === "aceptar" ? ("aceptada" as const) : e.decision === "dejar" ? ("igual" as const) : ("otra" as const);
      const hoyYa = s.datos.metas.find((m) => m.d.tipo === "calorias" && m.d.desde === hoy);
      const datos = { valor, decision: marca, semana: s.semana, antes: p.actual, ritmo: kg(s.limites.ritmo), minimo: s.limites.minimo, cambio_max: s.limites.cambio_max };
      const hecho = hoyYa
        ? await cambio(ctx.tx, s.datos, "metas", hoyYa, datos, e.motivo, lote)
        : await alta(ctx.tx, s.datos, "metas", { tipo: "calorias", desde: hoy, ...datos }, e.motivo, { huella: e.huella ? `${e.huella}|calorias` : undefined, lote });
      if (macros && marca !== "igual") {
        const carbosHoy = s.datos.metas.find((m) => m.d.tipo === "carbohidratos" && m.d.desde === hoy);
        if (carbosHoy) await cambio(ctx.tx, s.datos, "metas", carbosHoy, { valor: macros.carbohidratos }, e.motivo, lote);
        else await alta(ctx.tx, s.datos, "metas", { tipo: "carbohidratos", valor: macros.carbohidratos, desde: hoy }, e.motivo, { huella: e.huella ? `${e.huella}|carbohidratos` : undefined, lote });
      }
      return { decision: marca, valor, antes: p.actual, carbohidratos: macros && marca !== "igual" ? macros.carbohidratos : null, sin_macros: marca === "igual" ? null : sin, lote, registro: hecho.recordId };
    },
  }),

  defineAction({
    id: "salud.definir_ritmo_de_comida",
    descripcion: "Pone los límites de «Tu meta de comida» en la meta de calorías vigente: el ritmo que la persona elige (de −0.7, bajar, a +0.5, subir, kg por semana; 0 es mantener), las calorías mínimas (nunca menos de 1,500) y el cambio máximo por semana (50, 100, 150 o 200 kcal; 100 por omisión). Manda la «version» de esa meta. Las propuestas nuevas nunca bajan de ese mínimo.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      ritmo: z.number().min(RITMO_BAJA_MAXIMA / 100).max(RITMO_SUBE_MAXIMA / 100).describe("kg por semana: negativo baja, 0 mantiene, positivo sube."),
      minimo: z.number().int().min(MINIMO_ABSOLUTO).max(10000).describe("kcal al día."),
      cambio_max: z.number().int().default(CAMBIO_POR_OMISION).describe("kcal al día por semana: 50, 100, 150 o 200."),
      version: z.number().int().min(1).describe("La versión de la meta de calorías vigente."),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ registro: z.string(), version: z.number().int(), renglon: z.string().nullable(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, ritmo: -0.4, minimo: 1800, cambio_max: 100, version: 1, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const hoy = await hoyDe(ctx.tx);
      const datos = await leer(ctx.tx, e.area, hoy, ["metas"]);
      if (!(await areaAlDia(ctx.tx, datos))) throw new DomainError("invalido", "esta área necesita ponerse al día («actualizar_salud») para guardar su meta de comida");
      const vigente = vigenteDe(datos.metas, "calorias", hoy);
      if (!vigente) throw new DomainError("no_existe", "primero hace falta una meta de calorías");
      if (vigente.version !== e.version) throw new DomainError("conflicto", "la meta cambió: vuelve a leerla");
      const malo = limitesValidos({ ritmo: aCentesimas(e.ritmo), minimo: e.minimo, cambio_max: e.cambio_max });
      if (malo) throw new DomainError("invalido", malo);
      const r = await cambio(ctx.tx, datos, "metas", vigente, { ritmo: aCentesimas(e.ritmo) / 100, minimo: e.minimo, cambio_max: e.cambio_max }, e.motivo);
      return { registro: r.recordId, version: r.record.version, renglon: r.ledgerId };
    },
  }),
];
