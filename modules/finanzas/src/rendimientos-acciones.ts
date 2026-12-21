import { randomUUID } from "node:crypto";
import { DomainError, normalizeConcept, pesosToCents } from "@nodo/core";
import { type ActionContext, type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { alta, area, delArea, fecha, huella, id, monto, motivo, pesos, saldoAhora } from "./comun.ts";
import { type Datos, type Reg, type Cuenta, cuentaDe, hoyDe, leer, requerir } from "./leer.ts";
import { type Condicion, type Tramo, condicionesDe, dondeConviene, flujosDe, interesPorMes, porcientoAMillonesimas, proyectarRendimientos, reglasDe, rendimientosDelArea, simular, sumar, tramoATexto, validarTramos, vigente } from "./rendimientos.ts";
import { enPesos } from "./resumen.ts";

// Las acciones del rendimiento: definir y cambiar las condiciones de una cuenta, la tasa de retención y el interés real de un periodo.
// Cambiar una tasa añade una condición con su vigencia; la anterior no se toca. Con una llave, quien cambia condiciones solo propone:
// la operación espera a que una persona la apruebe en Nodo.

const tasa = z.union([z.number(), z.string()]).describe("Porcentaje anual, de 0 a 100 con a lo más 4 decimales: 13, 7.25, 0.90.");
const tramo = z.strictObject({ hasta: monto.optional().describe("Hasta cuánto saldo rige esta tasa, en pesos. Sin él, el tramo es abierto y debe ser el último."), tasa });
const cuentaRef = z.string().trim().min(1).describe("El nombre de la cuenta (sin importar mayúsculas ni acentos) o su id.");

const camposDeCondicion = {
  desde: fecha.optional().describe("Vigente desde (AAAA-MM-DD): hoy, una fecha pasada (recalcula el estimado desde entonces) o una futura (un cambio anunciado). Sin ella, hoy."),
  tramos: z.array(tramo).min(1).max(8).optional().describe("De menor a mayor: «hasta 20,000 al 10 %, hasta 500,000 al 6 %, por encima al 3 %» son tres tramos, el último sin «hasta». Sustituye todos los tramos."),
  base_dias: z.union([z.literal(360), z.literal(365)]).optional().describe("Los días del año con que el banco divide la tasa. 360 por omisión al definir; al cambiar, la vigente."),
  tope_aportacion: monto.nullable().optional().describe("Lo más que el banco deja aportar, en pesos (lo que genera sigue rindiendo por encima). null lo quita."),
  exento_hasta: monto.nullable().optional().describe("El capital que no se retiene, en pesos (la exención de 5 UMA de las cajitas a la vista). null la quita."),
  retencion: tasa.optional().describe("La retención anual sobre el capital, en % (0.90 en 2026, 0.68 en 2027). Añade esa regla desde «retencion_desde» si no es la que ya rige. La cuenta pasa a retener."),
  retencion_desde: fecha.optional().describe("Desde cuándo rige «retencion». Sin ella, la fecha de la condición."),
  retiene: z.boolean().optional().describe("Si la cuenta retiene impuesto. false para una cuenta sin retención."),
  nota: z.string().trim().max(500).nullable().optional().describe("De dónde sale (por ejemplo, el término del banco)."),
};

const entradaDeDefinir = z.strictObject({
  area,
  cuenta: cuentaRef,
  ...camposDeCondicion,
  tramos: camposDeCondicion.tramos.unwrap().min(1).max(8).describe("De menor a mayor: «hasta 20,000 al 10 %, hasta 500,000 al 6 %, por encima al 3 %» son tres tramos, el último sin «hasta»."),
  motivo,
  ...camposDeDinero,
});
const entradaDeCambiar = z
  .strictObject({ area, cuenta: cuentaRef, ...camposDeCondicion, motivo, ...camposDeDinero })
  .refine((e) => ["tramos", "base_dias", "tope_aportacion", "exento_hasta", "retencion", "retiene"].some((k) => (e as Record<string, unknown>)[k] !== undefined), "manda lo que cambia: «tramos», «base_dias», «tope_aportacion», «exento_hasta», «retencion» o «retiene»");
type EntradaDeCondicion = z.output<typeof entradaDeDefinir> | z.output<typeof entradaDeCambiar>;

const tramoLegible = (t: Tramo) => ({ hasta: t.hasta === null ? null : pesos(t.hasta), tasa: t.tasa / 10000 });
const salidaDeCondicion = z.object({
  lote: id.describe("Con este id se deshace todo: «deshacer_operacion» con «lote»."),
  cuenta: id,
  nombre: z.string(),
  condicion: id,
  version: z.number().int(),
  renglon: id.nullable(),
  desde: z.string(),
  tramos: z.array(z.object({ hasta: z.string().nullable().describe("En pesos; null en el tramo abierto."), tasa: z.number().describe("% anual.") })),
  base_dias: z.number().int(),
  tope_aportacion: z.string().nullable(),
  exento_hasta: z.string().nullable(),
  retiene: z.boolean(),
  anterior: z.object({ desde: z.string(), tramos: z.array(z.object({ hasta: z.string().nullable(), tasa: z.number() })) }).nullable().describe("La condición que regía antes de esta fecha; sigue en el historial."),
  retencion: z.object({ tasa: z.number(), desde: z.string(), regla_nueva: z.boolean() }).nullable(),
  cambio_estimado: z.object({ desde: z.string(), hasta: z.string(), antes: z.string(), despues: z.string(), diferencia: z.string() }).nullable().describe("Cuánto cambia el interés neto estimado de esa fecha a hoy; los movimientos reales no se tocan."),
  avisos: z.array(z.string()),
  prueba: z.literal(true).optional(),
});

/** Con una llave el cambio solo se propone: una persona lo aprueba en Nodo. Lo que se leyó (condiciones y reglas) fija la aprobación. */
const comoPropuesta = (cuenta: ((e: any) => string) | null) => ({
  monto: (_e: unknown, ctx: ActionContext) => (ctx.keyId ? 1 : 0),
  umbral: 1,
  estado: async (ctx: ActionContext, e: any) => {
    const datos = await leer(ctx.tx, e.area);
    const c = cuenta ? cuentaDe(datos, cuenta(e)).id : null;
    return { condiciones: datos.condiciones.filter((x) => c === null || x.d.cuenta === c).map((x) => [x.id, x.version]), reglas: datos.retenciones.map((x) => [x.id, x.version]) };
  },
  mensaje: () => "este cambio de condiciones de rendimiento lo propone un agente",
});

const desdeDeLaPrimera = (lista: Condicion[]) => lista.reduce((a, b) => (b.desde < a.desde ? b : a));

async function ponerCondicion(ctx: ActionContext, e: EntradaDeCondicion, definir: boolean) {
  const datos = await leer(ctx.tx, e.area);
  requerir(datos, "condiciones");
  requerir(datos, "retenciones");
  const cuenta = cuentaDe(datos, e.cuenta);
  if (["credito", "prestamo"].includes(cuenta.d.clase)) throw new DomainError("invalido", `«${cuenta.d.nombre}» es una tarjeta o un préstamo: no rinde intereses`);
  const hoy = await hoyDe(ctx.tx);
  const desde = e.desde ?? hoy;
  const previas = condicionesDe(datos, cuenta.id);
  if (definir && previas.length) throw new DomainError("invalido", `«${cuenta.d.nombre}» ya tiene condiciones: para cambiar una tasa usa «cambiar_condiciones», que añade una nueva con su fecha`);
  if (!definir && !previas.length) throw new DomainError("invalido", `«${cuenta.d.nombre}» no tiene condiciones todavía: defínelas con «definir_condiciones»`);
  if (previas.some((c) => c.desde === desde)) throw new DomainError("invalido", `«${cuenta.d.nombre}» ya tiene una condición desde el ${desde}: las condiciones no se pisan. Usa otra fecha, o deshaz esa con «deshacer_operacion»`);
  const base = vigente(previas, desde) ?? (previas.length ? desdeDeLaPrimera(previas) : undefined);

  let tramos: Tramo[];
  try {
    tramos = e.tramos ? e.tramos.map((t) => ({ hasta: t.hasta === undefined ? null : centavosPositivos(t.hasta, "hasta"), tasa: porcientoAMillonesimas(t.tasa) })) : base!.tramos;
    validarTramos(tramos);
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new DomainError("invalido", (error as Error).message);
  }

  const pone = (v: z.output<typeof camposDeCondicion.tope_aportacion> | undefined, previo: number | null, que: string) => (v === undefined ? previo : v === null ? null : centavosPositivos(v, que));
  const tope = pone(e.tope_aportacion, base?.tope_aportacion ?? null, "tope_aportacion");
  const exento = pone(e.exento_hasta, base?.exento_hasta ?? null, "exento_hasta");

  // la regla de retención se añade si no es la que ya rige ese día; las reglas, como las condiciones, no se pisan
  let regla: { tasa: number; desde: string; nueva: boolean } | null = null;
  const reglas = reglasDe(datos);
  if (e.retencion !== undefined) {
    let t: number;
    try {
      t = porcientoAMillonesimas(e.retencion);
    } catch (error) {
      throw new DomainError("invalido", (error as Error).message);
    }
    const rdesde = e.retencion_desde ?? desde;
    const rige = vigente(reglas, rdesde);
    if (rige?.tasa === t) regla = { tasa: t, desde: rige.desde, nueva: false };
    else if (reglas.some((r) => r.desde === rdesde)) throw new DomainError("invalido", `ya hay una tasa de retención desde el ${rdesde} y es distinta: usa otra fecha`);
    else regla = { tasa: t, desde: rdesde, nueva: true };
  }
  const retiene = e.retiene ?? (e.retencion !== undefined ? true : (base?.retiene ?? false));
  const reglasFinal = regla?.nueva ? [...reglas, { desde: regla.desde, tasa: regla.tasa }] : reglas;
  if (retiene && !vigente(reglasFinal, desde)) throw new DomainError("invalido", "esta cuenta retiene impuesto y no hay una tasa de retención vigente desde esa fecha: manda «retencion» (por ejemplo 0.90 para 2026)");

  const nueva: Condicion = { desde, tramos, base_dias: e.base_dias ?? base?.base_dias ?? 360, tope_aportacion: tope, retiene, exento_hasta: exento };
  const lote = randomUUID();
  if (regla?.nueva) await alta(ctx.tx, datos, "retenciones", { desde: regla.desde, tasa: regla.tasa / 10000, nota: null }, e.motivo, { lote });
  const nota = e.nota === undefined ? null : e.nota;
  const hecha = await alta(ctx.tx, datos, "condiciones", { cuenta: cuenta.id, desde, tramos: tramos.map(tramoATexto), base_dias: nueva.base_dias, tope_aportacion: tope, retiene, exento_hasta: exento, moneda: cuenta.d.moneda, nota }, e.motivo, { lote });

  // cuánto cambia lo estimado: el mismo cálculo con y sin la condición nueva, de su fecha a hoy
  const flujos = flujosDe(datos, cuenta.id);
  let cambio: z.input<typeof salidaDeCondicion>["cambio_estimado"] = null;
  if (desde <= hoy && flujos.length) {
    const neto = (conds: Condicion[], rs: typeof reglas) => sumar(simular({ flujos, condiciones: conds, reglas: rs, hasta: hoy }), desde, hoy).neto;
    const antes = previas.length ? neto(previas, reglas) : 0;
    const despues = neto([...previas, nueva], reglasFinal);
    cambio = { desde, hasta: hoy, antes: pesos(antes), despues: pesos(despues), diferencia: pesos(despues - antes) };
  }
  const avisos: string[] = [];
  if (desde < hoy) avisos.push(`la condición rige desde el ${desde}: el estimado se recalcula desde esa fecha; los movimientos reales no se tocan`);
  if (desde > hoy) avisos.push(`la condición queda anunciada para el ${desde}: hasta entonces sigue rigiendo la anterior`);
  if (regla && !regla.nueva) avisos.push("esa retención ya era la que regía: no se añadió otra regla");

  return {
    lote,
    cuenta: cuenta.id,
    nombre: cuenta.d.nombre,
    condicion: hecha.recordId,
    version: hecha.record.version,
    renglon: hecha.ledgerId,
    desde,
    tramos: tramos.map(tramoLegible),
    base_dias: nueva.base_dias,
    tope_aportacion: tope === null ? null : pesos(tope),
    exento_hasta: exento === null ? null : pesos(exento),
    retiene,
    anterior: base ? { desde: base.desde, tramos: base.tramos.map(tramoLegible) } : null,
    retencion: regla ? { tasa: regla.tasa / 10000, desde: regla.desde, regla_nueva: regla.nueva } : null,
    cambio_estimado: cambio,
    avisos,
  };
}

/** Pesos a centavos para un tope o un «hasta»: mayor que cero y exacto. */
function centavosPositivos(valor: unknown, que: string): number {
  const c = pesosToCents(valor);
  if (c === null || c <= 0) throw new DomainError("invalido", `«${que}» va en pesos y debe ser mayor que cero (por ejemplo 20000)`);
  return c;
}

const nombrada = (m: string) => normalizeConcept(m);

export const accionesDeRendimientos: ActionDef[] = [
  defineAction({
    id: "finanzas.definir_condiciones",
    descripcion:
      "Define las condiciones de rendimiento de una cuenta que todavía no las tiene: los tramos de tasa («hasta 20,000 al 10 %, hasta 500,000 al 6 %, por encima al 3 %»), la base de días (360 o 365), un tope de aportación opcional (lo generado sigue rindiendo por encima), la retención anual sobre el capital (0.90 % en 2026) y una exención opcional. Rigen desde «desde» (hoy por omisión). Para cambiar una tasa después usa «cambiar_condiciones». Nada estimado se guarda: el interés se calcula en cada lectura. Con una llave solo se propone: una persona lo aprueba en Nodo (Integraciones, «Por aprobar») y el agente repite la llamada. Con «prueba»: true responde lo que quedaría sin guardar ni pedir aprobación. Responde un «lote» que «deshacer_operacion» revierte.",
    permiso: "datos",
    prueba: true,
    confirmar: comoPropuesta((e) => e.cuenta),
    sobre: "cuentas",
    entrada: entradaDeDefinir,
    salida: salidaDeCondicion,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cuenta: "Efectivo", tramos: [{ hasta: "20000", tasa: 10 }, { tasa: 6 }], base_dias: 360 as const, retencion: 0.9, motivo: "ejemplo" }),
    ejecutar: (ctx, e) => ponerCondicion(ctx, e, true),
  }),

  defineAction({
    id: "finanzas.cambiar_condiciones",
    descripcion:
      "Cambia una tasa, un tramo, un tope o la retención de una cuenta añadiendo una condición nueva desde una fecha (hoy, una pasada o una futura): la anterior queda en el historial y el pasado se sigue calculando con la que regía entonces, nunca se edita. Lo que no mandas lo hereda de la que regía en esa fecha; «tramos» sustituye todos los tramos. Responde cuánto cambia el interés neto estimado desde esa fecha. Con una llave solo se propone: una persona lo aprueba en Nodo (Integraciones, «Por aprobar») y el agente repite la llamada. Con «prueba»: true responde lo que quedaría sin guardar ni pedir aprobación. Responde un «lote» que «deshacer_operacion» revierte.",
    permiso: "datos",
    prueba: true,
    confirmar: comoPropuesta((e) => e.cuenta),
    sobre: "cuentas",
    entrada: entradaDeCambiar,
    salida: salidaDeCondicion,
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cuenta: "Fondo", tramos: [{ tasa: 11 }], motivo: "ejemplo" }),
    ejecutar: (ctx, e) => ponerCondicion(ctx, e, false),
  }),

  defineAction({
    id: "finanzas.fijar_retencion",
    descripcion:
      "Fija la tasa anual de retención de impuesto sobre el capital desde una fecha (0.90 % en 2026, 0.68 % en 2027): añade una regla con su vigencia, nunca edita la anterior, y vale para todas las cuentas del área que retienen. Con una llave solo se propone: una persona lo aprueba en Nodo. Responde un «lote» que «deshacer_operacion» revierte.",
    permiso: "datos",
    prueba: true,
    confirmar: comoPropuesta(null),
    entrada: z.strictObject({ area, tasa: tasa, desde: fecha.optional().describe("Desde cuándo rige. Sin ella, hoy."), nota: z.string().trim().max(500).optional().describe("El fundamento, por ejemplo «Ley de Ingresos 2027, art. 24»."), motivo, ...camposDeDinero }),
    salida: z.object({ lote: id, regla: id, version: z.number().int(), renglon: id.nullable(), tasa: z.number(), desde: z.string(), anterior: z.object({ tasa: z.number(), desde: z.string() }).nullable(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tasa: 0.68, desde: "2027-01-01", nota: "ejemplo", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "retenciones");
      let t: number;
      try {
        t = porcientoAMillonesimas(e.tasa);
      } catch (error) {
        throw new DomainError("invalido", (error as Error).message);
      }
      const desde = e.desde ?? (await hoyDe(ctx.tx));
      const reglas = reglasDe(datos);
      if (reglas.some((r) => r.desde === desde)) throw new DomainError("invalido", `ya hay una tasa de retención desde el ${desde}: las reglas no se pisan. Usa otra fecha, o deshaz esa con «deshacer_operacion»`);
      const anterior = vigente(reglas, desde);
      const lote = randomUUID();
      const hecha = await alta(ctx.tx, datos, "retenciones", { desde, tasa: t / 10000, nota: e.nota ?? null }, e.motivo, { lote });
      return { lote, regla: hecha.recordId, version: hecha.record.version, renglon: hecha.ledgerId, tasa: t / 10000, desde, anterior: anterior ? { tasa: anterior.tasa / 10000, desde: anterior.desde } : null };
    },
  }),

  defineAction({
    id: "finanzas.registrar_rendimiento",
    descripcion:
      "Registra el interés real que el banco pagó en un periodo (de su estado de cuenta o su app): el interés «bruto» y la «retencion» de impuesto. Es un movimiento de ingreso (procedencia «rendimiento») por bruto menos retención, así que el saldo de la cuenta cuadra con el banco; la retención no puede pasar del bruto y dos periodos de una misma cuenta no se encimen. Responde lo que Nodo estimaba para ese periodo y la diferencia. Repetir la misma cuenta y periodo no lo duplica. Con una llave, desde $5,000 de interés lo aprueba una persona en Nodo. Con el «lote» que responde, «deshacer_operacion» lo revierte.",
    permiso: "datos",
    prueba: true,
    confirmar: {
      monto: (e: any, ctx) => (ctx.keyId ? Math.max(0, pesosToCents(e.bruto) ?? 0) : 0),
      estado: async (ctx, e: any) => {
        const datos = await leer(ctx.tx, e.area);
        return { saldo: await saldoAhora(ctx.tx, datos, cuentaDe(datos, e.cuenta).id) };
      },
    },
    sobre: "cuentas",
    entrada: z.strictObject({
      area,
      cuenta: cuentaRef,
      desde: fecha.describe("El primer día del periodo que cubre el interés. AAAA-MM-DD."),
      hasta: fecha.describe("El último día del periodo. AAAA-MM-DD."),
      bruto: monto.describe("El interés pagado en el periodo, antes de retención, en pesos."),
      retencion: monto.optional().describe("El impuesto retenido en el periodo, en pesos. Sin él, 0."),
      fecha: fecha.optional().describe("El día en que cayó el dinero. Sin él, el último día del periodo."),
      huella,
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({
      lote: id.nullable().describe("Con este id se deshace: «deshacer_operacion» con «lote». null si era un repetido."),
      movimiento: id,
      version: z.number().int(),
      importe: z.string().describe("Lo que entró: bruto menos retención, en pesos."),
      bruto: z.string(),
      retencion: z.string(),
      saldo: z.string(),
      repetido: z.boolean(),
      estimado: z.object({ bruto: z.string(), retencion: z.string(), neto: z.string(), diferencia: z.string().describe("Real menos estimado, en pesos.") }).nullable().describe("Lo que Nodo calculaba para ese periodo; null si la cuenta no tiene condiciones."),
      renglon: id.nullable(),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cuenta: "Fondo", desde: "2026-11-01", hasta: "2026-11-30", bruto: "100.00", retencion: "5.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      const cuenta = cuentaDe(datos, e.cuenta);
      if (["credito", "prestamo"].includes(cuenta.d.clase)) throw new DomainError("invalido", `«${cuenta.d.nombre}» es una tarjeta o un préstamo: no rinde intereses`);
      if (e.desde > e.hasta) throw new DomainError("invalido", "el periodo empieza después de terminar: «desde» no puede pasar de «hasta»");
      const bruto = pesosToCents(e.bruto);
      const ret = e.retencion === undefined ? 0 : pesosToCents(e.retencion);
      if (bruto === null || bruto <= 0) throw new DomainError("invalido", "«bruto» va en pesos y debe ser mayor que cero (por ejemplo 123.45)");
      if (ret === null || ret < 0) throw new DomainError("invalido", "«retencion» va en pesos y no puede ser negativa");
      if (ret > bruto) throw new DomainError("invalido", "la retención no puede pasar del interés pagado");
      const rend = datos.movimientos.find((m) => m.d.cuenta === cuenta.id && m.d.periodo_desde && m.d.periodo_hasta && m.d.periodo_desde <= e.hasta && m.d.periodo_hasta >= e.desde);
      const mismoPeriodo = rend?.d.periodo_desde === e.desde && rend.d.periodo_hasta === e.hasta;
      if (rend && !mismoPeriodo && !e.huella) throw new DomainError("invalido", `«${cuenta.d.nombre}» ya tiene un rendimiento real del ${rend.d.periodo_desde} al ${rend.d.periodo_hasta} que se encima con ese periodo`);
      const categoria = datos.categorias.find((c) => nombrada(c.d.nombre) === "rendimientos" || c.d.clave === "rendimientos")?.id ?? null;
      const importe = bruto - ret;
      const dia = e.fecha ?? e.hasta;
      const lote = randomUUID();
      const hecha = await alta(
        ctx.tx,
        datos,
        "movimientos",
        { fecha: dia, cuenta: cuenta.id, importe, moneda: cuenta.d.moneda, concepto: `Rendimientos del ${e.desde} al ${e.hasta}`, clase: "ingreso", categoria, operacion: null, meses: null, tipo_cambio: null, etiqueta: null, origen: "manual", nota: null, procedencia: "rendimiento", bruto, retencion: ret, periodo_desde: e.desde, periodo_hasta: e.hasta },
        e.motivo,
        { huella: e.huella ?? `rend|${cuenta.id}|${e.desde}|${e.hasta}`, lote },
      );
      const condiciones = condicionesDe(datos, cuenta.id);
      const est = condiciones.length ? sumar(simular({ flujos: flujosDe(datos, cuenta.id), condiciones, reglas: reglasDe(datos), hasta: e.hasta }), e.desde, e.hasta) : null;
      return {
        lote: hecha.repeated ? null : lote,
        movimiento: hecha.recordId,
        version: hecha.record.version,
        importe: pesos(importe),
        bruto: pesos(bruto),
        retencion: pesos(ret),
        saldo: pesos(await saldoAhora(ctx.tx, datos, cuenta.id)),
        repetido: hecha.repeated,
        estimado: est ? { bruto: pesos(est.bruto), retencion: pesos(est.retencion), neto: pesos(est.neto), diferencia: pesos(importe - est.neto) } : null,
        renglon: hecha.ledgerId,
      };
    },
  }),

  defineAction({
    id: "finanzas.rendimientos",
    descripcion:
      "Lo que rinde cada cuenta con condiciones, calculado en el momento y siempre marcado como estimado: la condición que rige (tramos en %, base de días, tope de aportación, retención), el interés del día, del mes y del año (bruto, retención y neto), el mes completo, la tasa efectiva neta después de retención (últimos 30 días), cuánto queda en el tramo y en el tope de aportación, el estimado frente al interés real registrado de cada periodo, el historial de condiciones y de reglas de retención. y, sin «cuenta», un «analisis» de todas las cuentas: interés neto por mes (6 meses, el actual estimado), proyección a 6 y 12 meses sin aportes y dónde conviene el dinero parado (solo informa). Con «cuenta», solo esa. Nada de esto se guarda.",
    permiso: "leer",
    entrada: z.strictObject({ area, cuenta: cuentaRef.optional().describe("Solo esta cuenta (también si todavía no tiene condiciones: responde su historial vacío)."), hoy: fecha.optional().describe("Verlo como si hoy fuera esta fecha.") }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const datos = await leer(tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(tx));
      const cuenta: Reg<Cuenta> | undefined = e.cuenta ? cuentaDe(datos, e.cuenta) : undefined;
      const cuentas = rendimientosDelArea(datos, hoy).filter((r) => !cuenta || r.cuenta === cuenta.id);
      const historial = historialDe(datos, cuenta?.id);
      const reglas = [...datos.retenciones].sort((a, b) => (a.d.desde < b.d.desde ? -1 : 1)).map((r) => ({ regla: r.id, version: r.version, desde: r.d.desde, tasa: r.d.tasa, nota: r.d.nota }));
      // la mirada de todas las cuentas se calcula solo al pedir el área entera
      const analisis = cuenta ? {} : { analisis: enPesos({ interes_por_mes: interesPorMes(datos, hoy), proyeccion: proyectarRendimientos(datos, hoy), donde_conviene: dondeConviene(datos, hoy) }, "", DINERO_ANALISIS) };
      return enPesos({ hoy, cuentas, historial, retenciones: reglas, ...analisis, aviso: "Estimación con las condiciones capturadas; no es asesoría financiera ni fiscal. El banco manda: lo real entra con «registrar_rendimiento»." }) as Record<string, unknown>;
    },
  }),
];

const DINERO_ANALISIS = new Set(["neto", "saldo", "gana", "colchon", "reserva", "movible", "espacio", "monto", "al_mes", "ganancia_mensual"]);

function historialDe(datos: Datos, cuenta?: string) {
  return datos.cuentas
    .filter((c) => !cuenta || c.id === cuenta)
    .map((c) => ({
      cuenta: c.id,
      nombre: c.d.nombre,
      condiciones: datos.condiciones
        .filter((x) => x.d.cuenta === c.id)
        .sort((a, b) => (a.d.desde < b.d.desde ? -1 : 1))
        .map((x) => ({ condicion: x.id, version: x.version, desde: x.d.desde, tramos: x.d.tramos.map((t) => { const [h, r] = t.split(":"); return { hasta: h === "" ? null : Number(h), tasa: Number(r) }; }), base_dias: x.d.base_dias, tope_aportacion: x.d.tope_aportacion, retiene: x.d.retiene === true, exento_hasta: x.d.exento_hasta, nota: x.d.nota })),
    }))
    .filter((c) => c.condiciones.length > 0 || cuenta);
}
