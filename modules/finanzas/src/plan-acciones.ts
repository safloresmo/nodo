import { DomainError } from "@nodo/core";
import { applyChange } from "@nodo/db";
import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { alta, area, centavos, centavosOCero, delArea, fecha, id, monto, motivo } from "./comun.ts";
import { hoyDe, leer, requerir } from "./leer.ts";
import { comprobarMedida, mesesAnterioresDelPlan, planVivo } from "./plan-de-gasto.ts";
import { enPesos } from "./resumen.ts";

// El plan para el dinero del área: un solo registro vivo que todas las personas del área ven. Solo lo cambia quien puede escribir.

const PLANES = ["ninguno", "50_30_20", "70_20_10", "80_20", "a_tu_medida", "paga_primero", "base_cero", "sobres"] as const;
// la estrategia de deudas se elige aparte: cambiar el plan de gasto no la toca
const VACIO = { gasto: null, pct_1: null, pct_2: null, pct_3: null, apartar_pct: null, apartar_monto: null };

export const accionesDePlan: ActionDef[] = [
  defineAction({
    id: "finanzas.plan_meses_anteriores",
    descripcion:
      "Hasta 6 meses anteriores vistos con las reglas del plan de hoy (solo planes por porcentajes: 50/30/20, 70/20/10, 80/20 y a tu medida). Por cada mes: lo que ingresó, lo que llevó cada parte contra su meta y si cumplió («cumple» null si falta clasificar gasto para saberlo). Un mes sin ingreso anotado no tiene metas ni porcentajes. Con otro plan, «aplica» es false. No cambia nada; «hoy» opcional para verlo como si fuera esa fecha.",
    permiso: "leer",
    entrada: z.strictObject({ area, hoy: fecha.optional().describe("Ver como si hoy fuera esta fecha.") }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const datos = await leer(tx, e.area);
      return enPesos(mesesAnterioresDelPlan(datos, e.hoy ?? (await hoyDe(tx)))) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "finanzas.elegir_plan",
    descripcion:
      "Elige, cambia o deja el plan para el dinero del área: «50_30_20», «70_20_10», «80_20», «a_tu_medida» (con «porcentajes»: tres enteros que sumen 100), «paga_primero» (con «apartar»: un «porcentaje» o un «monto» fijo de cada ingreso), «base_cero» (con «ahorro_previsto» en pesos, opcional: ingreso menos topes de categorías menos ese ahorro), «sobres» (los topes de cada categoría, lo que queda en cada uno) o «ninguno». Ningún plan viene activado. No mueve dinero ni borra movimientos, categorías, topes ni metas. Hay un solo plan por área: si ya hay uno, manda su «version»; el área necesita la colección «plan» (quien la administra la crea con «actualizar_area»).",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      plan: z.enum(PLANES).describe("El plan de gasto; «ninguno» lo deja."),
      porcentajes: z.array(z.number()).optional().describe("Solo con «a_tu_medida»: necesidades, gustos y ahorro y deudas, enteros que suman 100."),
      ahorro_previsto: monto.optional().describe("Solo con «base_cero»: lo que piensas ahorrar este mes, en pesos."),
      apartar: z.strictObject({ porcentaje: z.number().optional(), monto: monto.optional() }).optional().describe("Solo con «paga_primero»: el porcentaje (1 a 100) o el monto fijo en pesos que se aparta de cada ingreso."),
      version: z.number().int().optional().describe("La versión del plan que leíste; hace falta si ya hay uno."),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ plan: id, version: z.number().int(), elegido: z.enum(PLANES), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, plan: "50_30_20" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      // un candado por área dentro de la transacción: dos personas que eligen a la vez por primera vez no crean dos registros; la segunda relee y ve el de la primera
      await ctx.tx.query("select pg_advisory_xact_lock(hashtext($1))", [`finanzas.plan:${e.area}`]);
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "plan");
      if (e.plan !== "a_tu_medida" && e.porcentajes) throw new DomainError("invalido", "«porcentajes» solo va con «a_tu_medida»");
      if (e.plan !== "paga_primero" && e.apartar) throw new DomainError("invalido", "«apartar» solo va con «paga_primero»");
      if (e.plan !== "base_cero" && e.ahorro_previsto !== undefined) throw new DomainError("invalido", "«ahorro_previsto» solo va con «base_cero»");
      const campos: Record<string, unknown> = { ...VACIO, gasto: e.plan === "ninguno" ? null : e.plan };
      // el ahorro previsto de base cero se guarda en el monto fijo del plan; cero o sin él, nada
      if (e.plan === "a_tu_medida") {
        if (!e.porcentajes) throw new DomainError("invalido", "«a_tu_medida» necesita «porcentajes»: tres enteros que sumen 100");
        const mal = comprobarMedida(e.porcentajes);
        if (mal) throw new DomainError("invalido", mal);
        [campos.pct_1, campos.pct_2, campos.pct_3] = e.porcentajes;
      }
      if (e.plan === "base_cero" && e.ahorro_previsto !== undefined && centavosOCero(e.ahorro_previsto) > 0) campos.apartar_monto = centavos(e.ahorro_previsto, "ahorro_previsto");
      if (e.plan === "paga_primero") {
        const { porcentaje, monto: fijo } = e.apartar ?? {};
        if ((porcentaje === undefined) === (fijo === undefined)) throw new DomainError("invalido", "«paga_primero» necesita «apartar» con un «porcentaje» o un «monto», no los dos");
        if (porcentaje !== undefined) {
          if (!(porcentaje > 0 && porcentaje <= 100)) throw new DomainError("invalido", "el porcentaje a apartar va de más de 0 a 100");
          campos.apartar_pct = porcentaje;
        } else campos.apartar_monto = centavos(fijo, "monto");
      }
      const actual = planVivo(datos);
      if (!actual) {
        const hecho = await alta(ctx.tx, datos, "plan", campos, e.motivo);
        return { plan: hecho.recordId, version: hecho.record.version, elegido: e.plan };
      }
      if (e.version === undefined) throw new DomainError("conflicto", `ya hay un plan en esta área (otra persona lo eligió): ábrelo de nuevo y manda su «version» (${actual.version}) para cambiarlo`);
      const hecho = await applyChange(ctx.tx, { collectionId: datos.colecciones.plan!, recordId: actual.id, change: { kind: "update", patch: campos, version: e.version }, reason: e.motivo, unit: "centavos" });
      return { plan: actual.id, version: hecho.record.version, elegido: e.plan };
    },
  }),

  defineAction({
    id: "finanzas.elegir_estrategia_de_deudas",
    descripcion:
      "Elige, cambia o deja la estrategia de deudas, aparte del plan de gasto: «bola_de_nieve» (el saldo menor primero) o «avalancha» (la tasa mayor primero), con un «pago_extra» mensual en pesos que va a la primera deuda. Solo cuentas de crédito y préstamo en pesos. Ninguna viene activada; no mueve dinero. Con un plan ya guardado en el área, manda su «version».",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      estrategia: z.enum(["ninguna", "bola_de_nieve", "avalancha"]),
      pago_extra: monto.optional().describe("Lo que pagas de más cada mes, en pesos; sin él, nada."),
      version: z.number().int().optional().describe("La versión del plan que leíste; hace falta si ya hay uno."),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ plan: id, version: z.number().int(), estrategia: z.enum(["ninguna", "bola_de_nieve", "avalancha"]), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, estrategia: "bola_de_nieve" as const, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      await ctx.tx.query("select pg_advisory_xact_lock(hashtext($1))", [`finanzas.plan:${e.area}`]);
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "plan");
      if (e.estrategia === "ninguna" && e.pago_extra !== undefined) throw new DomainError("invalido", "«pago_extra» va con una estrategia");
      const extra = e.pago_extra !== undefined && centavosOCero(e.pago_extra) > 0 ? centavos(e.pago_extra, "pago_extra") : null;
      const campos = { estrategia_deudas: e.estrategia === "ninguna" ? null : e.estrategia, pago_extra: e.estrategia === "ninguna" ? null : extra };
      const actual = planVivo(datos);
      if (!actual) {
        const hecho = await alta(ctx.tx, datos, "plan", { ...VACIO, ...campos }, e.motivo);
        return { plan: hecho.recordId, version: hecho.record.version, estrategia: e.estrategia };
      }
      if (e.version === undefined) throw new DomainError("conflicto", `ya hay un plan en esta área (otra persona lo eligió): ábrelo de nuevo y manda su «version» (${actual.version})`);
      const hecho = await applyChange(ctx.tx, { collectionId: datos.colecciones.plan!, recordId: actual.id, change: { kind: "update", patch: campos, version: e.version }, reason: e.motivo, unit: "centavos" });
      return { plan: actual.id, version: hecho.record.version, estrategia: e.estrategia };
    },
  }),
];
