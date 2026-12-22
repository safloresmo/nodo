import { cuentasDeTanda } from "./tandas-datos.ts";
import { randomUUID } from "node:crypto";
import { DomainError, pesosToCents, redondeoMitad } from "@nodo/core";
import { applyChange } from "@nodo/db";
import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { type Frecuencia, diaPorFijar, mesesDespues, pagoProximo, saldos, siguienteFecha } from "./calculos.ts";
import { alta, area, centavos, delArea, fecha, huella, id, monto, motivo, movimiento, pesos, saldoAhora } from "./comun.ts";
import { type Datos, cuentaDe, hoyDe, leer, requerir } from "./leer.ts";
import { entradaDeProyeccion, patrimonioPorMes } from "./series.ts";
import { amortizar, diaDePago, ingresosPorMes, mesesDesde, posicion, primerPago, proyectar, saldoConInteres } from "./planeacion.ts";
import { distribucion } from "./panorama.ts";
import { queTarjeta } from "./que-tarjeta.ts";
import { calcularResumen, enPesos, logoDe } from "./resumen.ts";
import { deTerceros, sinLoObligatorio } from "./retiro.ts";

// Lo que mira hacia adelante: deudas, ingresos recurrentes, inversiones y proyecciones. Las lecturas se calculan en
// cada llamada, igual que el resumen; lo que escribe pasa por la misma puerta (applyChange) con motivo y libro.

const DEUDAS = ["credito", "prestamo"];
const DE_INVERSION = ["inversion", "retiro"];
const cuentaRef = z.string().trim().min(1).describe("El nombre de la cuenta (sin importar mayúsculas ni acentos) o su id.");
const hoyOpcional = fecha.optional().describe("Ver como si hoy fuera esta fecha.");
const mes = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "debe ser AAAA-MM");

// las cifras de estas respuestas que están en centavos y salen en pesos
/** Pagando cada estado de cuenta completo: el último pago es el de la última cuota (o el que se lleva lo cargado después del corte). */
export function pagandoCompleto(proximo: { fecha: string; despues_del_corte: number }, diaPago: number, cuotas: string[]): { fecha: string; n_pagos: number } {
  let fin = proximo.despues_del_corte > 0 ? mesesDespues(proximo.fecha, 1, diaPago) : proximo.fecha;
  for (const f of cuotas) if (f > fin) fin = f;
  const mes = (f: string) => Number(f.slice(0, 4)) * 12 + Number(f.slice(5, 7));
  return { fecha: fin, n_pagos: mes(fin) - mes(proximo.fecha) + 1 };
}

const DINERO = new Set(["saldo", "debe", "saldo_con_interes", "pago_mensual", "pago", "interes", "capital", "intereses", "total", "monto", "esperado", "real", "diferencia", "pendiente", "aportado", "aportes", "retiros", "valor", "rendimiento", "entradas", "salidas", "neto", "para_metas", "minimo", "abono", "principal", "pagado", "cuotas_pendientes"]);
const enPesos2 = (v: unknown) => enPesos(v, "", DINERO) as Record<string, unknown>;
const DINERO_DE_TARJETA = new Set(["monto", "debe", "limite", "libres", "libre", "deuda_tarjetas", "ingreso_mensual"]);

export const accionesDePlaneacion: ActionDef[] = [
  defineAction({
    id: "finanzas.deudas",
    descripcion: "Las tarjetas y préstamos: lo que se debe, los pagos hechos, el pago mensual y, si lo tiene, la fecha estimada de liquidación con su interés. Con «cuenta» trae su tabla de amortización; con «pago», la tabla como si se pagara eso cada mes. Estimado: el banco puede contar los días de otro modo.",
    permiso: "leer",
    entrada: z.strictObject({ area, cuenta: cuentaRef.optional().describe("Solo esta deuda, con su tabla de pagos."), pago: monto.optional().describe("Simula pagar esto cada mes (en pesos) en lugar de su pago mensual."), hoy: hoyOpcional }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const datos = await leer(tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(tx));
      const saldo = saldos(datos.movimientos.map((m) => m.d));
      const elegida = e.cuenta ? cuentaDe(datos, e.cuenta).id : null;
      const simulado = e.pago === undefined ? null : centavos(e.pago, "pago");
      const deTanda = cuentasDeTanda(datos);
      const deudas = datos.cuentas
        .filter((c) => DEUDAS.includes(c.d.clase) && !deTanda.has(c.id) && (!elegida || c.id === elegida))
        .map((c) => {
          const s = saldo.get(c.id) ?? 0;
          const debe = Math.max(0, -s);
          const pagos = datos.movimientos.filter((m) => m.d.cuenta === c.id && m.d.clase === "pago_tarjeta" && m.d.importe > 0);
          const cuotas = datos.cuotas.filter((q) => q.d.cuenta === c.id && q.d.fecha >= hoy);
          const cuotasPendientes = cuotas.reduce((a, q) => a + q.d.monto, 0);
          const conInteres = saldoConInteres(c.d.clase, debe, cuotasPendientes);
          const mensual = simulado ?? c.d.pago_minimo;
          const tabla = mensual && conInteres > 0 ? amortizar(conInteres, c.d.tasa, mensual, primerPago(c.d.dia_pago, hoy), diaDePago(c.d.dia_pago, hoy)) : null;
          const proximo = c.d.clase === "credito" && c.d.dia_corte && c.d.dia_pago && debe > 0 ? pagoProximo({ dia_corte: c.d.dia_corte, dia_pago: c.d.dia_pago }, datos.movimientos.filter((m) => m.d.cuenta === c.id).map((m) => m.d), datos.cuotas.filter((q) => q.d.cuenta === c.id).map((q) => ({ fecha: q.d.fecha, monto: q.d.monto })), s, hoy) : null;
          return {
            cuenta: c.id,
            nombre: c.d.nombre,
            ...logoDe(c.d.marca, c.d.nombre, c.d.banco),
            clase: c.d.clase,
            moneda: c.d.moneda,
            saldo: s,
            debe,
            saldo_con_interes: conInteres,
            proximo_pago: proximo ? { fecha: proximo.fecha, monto: proximo.monto } : null,
            tasa: c.d.tasa,
            pago_mensual: c.d.pago_minimo,
            dia_pago: c.d.dia_pago,
            n_pagos: pagos.length,
            pagado: pagos.reduce((a, m) => a + m.d.importe, 0),
            ultimo_pago: pagos.map((m) => m.d.fecha).sort().at(-1) ?? null,
            n_cuotas_pendientes: cuotas.length,
            cuotas_pendientes: cuotasPendientes,
            // la última cuota de compras a meses: hasta entonces no se liquida, aunque el saldo con interés acabe antes
            cuotas_hasta: cuotas.map((q) => q.d.fecha).sort().at(-1) ?? null,
            liquidacion: !tabla ? null : tabla.sin_fin ? { sin_fin: true, razon: "con ese pago mensual no baja la deuda: no alcanza ni para el interés del mes" } : { sin_fin: false, fecha: tabla.liquidacion, n_pagos: tabla.filas.length, intereses: tabla.intereses, total: tabla.total },
            // lo mismo que supone la proyección: cada estado de cuenta se paga completo, así que no hay intereses y la deuda acaba con la última cuota
            pagando_completo: proximo && simulado === null ? pagandoCompleto(proximo, c.d.dia_pago!, cuotas.map((q) => q.d.fecha)) : null,
            ...(elegida && tabla ? { amortizacion: tabla.filas } : {}),
            falta: [c.d.pago_minimo ? null : "el pago mensual", c.d.tasa === null ? "la tasa" : null].filter(Boolean),
          };
        })
        .sort((a, b) => b.debe - a.debe || (a.nombre < b.nombre ? -1 : 1));
      const por_moneda: Record<string, { debe: number }> = {};
      for (const d of deudas) (por_moneda[d.moneda] ??= { debe: 0 }).debe += d.debe;
      return enPesos2({ hoy, deudas, por_moneda, nota: "La tabla usa el interés mensual (tasa anual entre 12) sobre el saldo que genera interés: en una tarjeta, lo debido menos las cuotas de compras a meses por venir. «proximo_pago» es lo mismo que cobra la proyección." });
    },
  }),

  defineAction({
    id: "finanzas.que_tarjeta",
    descripcion: "Qué tarjeta conviene usar hoy para una compra: la de crédito con más días para pagar que no pase del 80 % de su límite ni tenga un pago vencido; o débito, o esperar al próximo ingreso, si debes mucho (la mitad de lo que te entra al mes o más) o la compra no cabe en lo que tienes libre. Una tarjeta sin corte, pago o límite sale como «faltan datos» y no se recomienda. Solo pesos. Pagar después no es más barato: solo da más tiempo. No anota nada.",
    permiso: "leer",
    entrada: z.strictObject({ area, monto: monto.optional().describe("Lo que vas a gastar, en pesos. Sin él, se compara sin compra."), hoy: hoyOpcional }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const datos = await leer(tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(tx));
      const r = queTarjeta(datos, hoy, e.monto === undefined ? 0 : centavos(e.monto));
      const cuentas = new Map(datos.cuentas.map((c) => [c.id, c.d]));
      const tarjetas = r.tarjetas.map((t) => {
        const c = cuentas.get(t.cuenta)!;
        return { ...t, ...logoDe(c.marca, c.nombre, c.banco) };
      });
      return enPesos({ ...r, tarjetas }, "", DINERO_DE_TARJETA) as Record<string, unknown>;
    },
  }),

  defineAction({
    id: "finanzas.ingresos",
    descripcion: "Los ingresos recurrentes (sueldo, bonos, aguinaldo): lo que se espera por pago, cuándo toca y, por mes, lo esperado de lo ya registrado contra lo que de verdad cayó (la diferencia) y lo que falta por llegar.",
    permiso: "leer",
    entrada: z.strictObject({ area, desde_mes: mes.optional().describe("Primer mes de la tabla; sin él, el mes anterior."), meses: z.number().int().min(1).max(24).default(4), hoy: hoyOpcional }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const datos = await leer(tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(tx));
      const periodos = mesesDesde(e.desde_mes ?? mesesDespues(`${hoy.slice(0, 7)}-01`, -1).slice(0, 7), e.meses);
      const depositos = datos.movimientos.filter((m) => m.d.fuente).map((m) => ({ fuente: m.d.fuente, fecha: m.d.fecha, importe: m.d.importe, esperado: m.d.esperado, moneda: m.d.moneda }));
      const nombre = new Map(datos.cuentas.map((c) => [c.id, c.d.nombre]));
      const ingresos = datos.ingresos_recurrentes.map((i) => {
        const ultimo = datos.movimientos.filter((m) => m.d.fuente === i.id).sort((a, b) => (a.d.fecha < b.d.fecha ? 1 : -1))[0]?.d;
        return {
          ingreso: i.id,
          version: i.version,
          nombre: i.d.nombre,
          clase: i.d.clase,
          monto: i.d.monto,
          moneda: i.d.moneda ?? "MXN",
          frecuencia: i.d.frecuencia,
          siguiente_fecha: i.d.siguiente_fecha,
          cuenta: i.d.cuenta ? (nombre.get(i.d.cuenta) ?? null) : null,
          estado: i.d.estado ?? "activo",
          ultimo: ultimo ? { fecha: ultimo.fecha, real: ultimo.importe, esperado: ultimo.esperado ?? ultimo.importe, diferencia: ultimo.importe - (ultimo.esperado ?? ultimo.importe) } : null,
        };
      });
      return enPesos2({ hoy, ingresos, periodos: ingresosPorMes(datos.ingresos_recurrentes.map((i) => i.d), depositos, periodos), al_dia: Boolean(datos.colecciones.ingresos_recurrentes) });
    },
  }),

  defineAction({
    id: "finanzas.registrar_ingreso",
    descripcion: "Registra lo que de verdad cayó de un ingreso recurrente (el depósito del sueldo, por ejemplo): un ingreso en su cuenta, con lo esperado al lado para ver la diferencia, y adelanta su siguiente fecha. Si el ingreso está «estimado» (y no es anual), también pone como monto esperado el promedio de sus últimos 4 depósitos reales (con este), cuando hay al menos 2, y lo responde en «monto_esperado_nuevo». Sin «monto», registra lo esperado. Avisa si ya había un ingreso con la misma cuenta, importe y fecha (posible_repetido), aunque el concepto sea otro. «deshacer_operacion» lo regresa.",
    permiso: "datos",
    prueba: true,
    sobre: "ingresos_recurrentes",
    entrada: z.strictObject({
      area,
      ingreso: id.describe("El ingreso recurrente."),
      version: z.number().int().describe("La versión del ingreso que leíste: si otra persona ya lo registró, la respuesta es «conflicto»."),
      monto: monto.optional().describe("Lo que cayó, en pesos. Sin él, lo esperado."),
      fecha: fecha.optional().describe("El día que cayó. Sin ella, hoy."),
      cuenta: cuentaRef.optional().describe("Si cayó en otra cuenta que la del ingreso."),
      bruto: monto.optional(),
      retencion: monto.optional().describe("ISR retenido, en pesos."),
      imss: monto.optional(),
      huella,
      aunque_parecido: id.optional().describe("Solo si de verdad son dos depósitos distintos: el id del movimiento parecido que ya existe"),
      motivo,
      ...camposDeDinero,
    }),
    salida: z.object({ operacion: id, movimiento: id.nullable(), repetido: z.boolean(), posible_repetido: z.boolean(), parecido_a: id.nullable(), esperado: z.string(), real: z.string(), diferencia: z.string(), siguiente_fecha: z.string(), monto_esperado_nuevo: z.string().optional(), saldo: z.string(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, ingreso: e.registro, version: e.version, motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "ingresos_recurrentes");
      const i = datos.ingresos_recurrentes.find((x) => x.id === e.ingreso);
      if (!i) throw new DomainError("no_existe", "ese ingreso recurrente no existe o no es de esta área");
      if (i.d.estado === "pausado" || i.d.estado === "cancelado") throw new DomainError("invalido", `«${i.d.nombre}» está ${i.d.estado}`);
      const cuenta = e.cuenta ? cuentaDe(datos, e.cuenta) : datos.cuentas.find((c) => c.id === i.d.cuenta);
      if (!cuenta) throw new DomainError("invalido", `«${i.d.nombre}» necesita la cuenta donde cae: manda «cuenta»`);
      if (i.d.moneda && i.d.moneda !== cuenta.d.moneda) throw new DomainError("invalido", `el ingreso es en ${i.d.moneda} y «${cuenta.d.nombre}» es ${cuenta.d.moneda}`);
      if (!i.d.monto && e.monto === undefined) throw new DomainError("invalido", `«${i.d.nombre}» no tiene monto esperado: manda «monto»`);
      const esperado = i.d.monto ?? centavos(e.monto);
      const real = e.monto === undefined ? esperado : centavos(e.monto);
      const fiscal = (v: typeof e.bruto, previo: number | null) => (v === undefined ? (e.monto === undefined ? previo : null) : centavos(v));
      const siguiente = siguienteFecha(i.d.siguiente_fecha, (i.d.frecuencia ?? "mensual") as Frecuencia, i.d.dia);
      const operacion = randomUUID();
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      const parecido = datos.movimientos.find((m) => m.d.cuenta === cuenta.id && m.d.clase === "ingreso" && m.d.importe === real && m.d.fecha === dia) ?? null;
      const aviso = { posible_repetido: parecido !== null, parecido_a: parecido?.id ?? null };
      const base = movimiento(cuenta, { fecha: dia, importe: real, concepto: i.d.nombre, clase: "ingreso", categoria: i.d.categoria, operacion, origen: "recurrente" });
      // primero el depósito, para que una huella repetida no adelante la fecha; el adelanto choca si otra persona ya lo registró
      const hecho = await alta(ctx.tx, datos, "movimientos", { ...base, fuente: i.id, esperado, bruto: fiscal(e.bruto, i.d.bruto), retencion: fiscal(e.retencion, i.d.retencion), imss: fiscal(e.imss, i.d.imss), procedencia: i.d.clase === "otro" ? null : "ganado" }, e.motivo, { huella: e.huella, lote: operacion });
      if (hecho.repeated) return { operacion: hecho.record.data.operacion as string, movimiento: hecho.recordId, repetido: true, ...aviso, esperado: pesos(esperado), real: pesos(real), diferencia: pesos(real - esperado), siguiente_fecha: i.d.siguiente_fecha, saldo: pesos(await saldoAhora(ctx.tx, datos, cuenta.id)) };
      // si el agente no señaló este parecido, el error deshace el alta
      if (parecido && ctx.keyId && e.aunque_parecido !== parecido.id) {
        throw new DomainError("conflicto", `ya hay un movimiento igual en esa cuenta ese día («${parecido.d.concepto}»): si es otro distinto, repite con «aunque_parecido» y su id`, { probable_repetido: true, movimiento: parecido.id, concepto: parecido.d.concepto, fecha: parecido.d.fecha });
      }
      // «estimado» se ajusta solo: promedio de los últimos 4 depósitos ligados (con este), si hay al menos 2
      const reales = datos.movimientos.filter((m) => m.d.fuente === i.id && m.d.clase === "ingreso").sort((x, y) => (x.d.fecha < y.d.fecha ? 1 : x.d.fecha > y.d.fecha ? -1 : 0)).slice(0, 3).map((m) => m.d.importe);
      reales.push(real);
      const promedio = i.d.estado === "estimado" && i.d.frecuencia !== "anual" && reales.length >= 2 ? Math.round(reales.reduce((t, v) => t + v, 0) / reales.length) : null;
      const montoNuevo = promedio !== null && promedio !== i.d.monto ? promedio : null;
      await applyChange(ctx.tx, { collectionId: datos.colecciones.ingresos_recurrentes!, recordId: i.id, change: { kind: "update", patch: { siguiente_fecha: siguiente, ...(montoNuevo === null ? {} : { monto: montoNuevo }), ...(diaPorFijar(i.d.siguiente_fecha, i.d.dia, i.d.frecuencia ?? "mensual") === null ? {} : { dia: diaPorFijar(i.d.siguiente_fecha, i.d.dia, i.d.frecuencia ?? "mensual") }) }, version: e.version }, reason: e.motivo, batch: operacion, unit: "centavos" });
      return { operacion, movimiento: hecho.recordId, repetido: false, ...aviso, esperado: pesos(esperado), real: pesos(real), diferencia: pesos(real - esperado), siguiente_fecha: siguiente, ...(montoNuevo === null ? {} : { monto_esperado_nuevo: pesos(montoNuevo) }), saldo: pesos(await saldoAhora(ctx.tx, datos, cuenta.id)) };
    },
  }),

  defineAction({
    id: "finanzas.inversiones",
    descripcion: "Las posiciones de inversión y de retiro: lo aportado (la suma de sus movimientos), el último valor que se capturó a mano, el rendimiento y su porcentaje. Sin servicios externos: el valor lo escribe la persona con «capturar_valor».",
    permiso: "leer",
    entrada: z.strictObject({ area, hoy: hoyOpcional }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const datos = await leer(tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(tx));
      const posiciones = datos.cuentas
        .filter((c) => DE_INVERSION.includes(c.d.clase))
        .map((c) => {
          const valores = datos.valuaciones.filter((v) => v.d.cuenta === c.id).map((v) => v.d);
          const pos = posicion(datos.movimientos.filter((m) => m.d.cuenta === c.id).map((m) => m.d), valores, hoy, deTerceros(datos, c.id, hoy));
          // una Afore sin lo de patrón y gobierno: su valor contra lo propio no es rendimiento
          const incompleto = sinLoObligatorio(datos, c);
          return { cuenta: c.id, nombre: c.d.nombre, ...logoDe(c.d.marca, c.d.nombre, c.d.banco), clase: c.d.clase, moneda: c.d.moneda, ...pos, ...(incompleto ? { rendimiento: null, rendimiento_pct: null, aportado_incompleto: true } : {}), n_valores: valores.length };
        })
        .sort((a, b) => b.aportado - a.aportado || (a.nombre < b.nombre ? -1 : 1));
      const por_moneda: Record<string, { aportado: number; valor: number; rendimiento: number; rendimiento_pct: number | null; sin_valor: number }> = {};
      const conValor: Record<string, number> = {};
      for (const p of posiciones) {
        const t = (por_moneda[p.moneda] ??= { aportado: 0, valor: 0, rendimiento: 0, rendimiento_pct: null, sin_valor: 0 });
        t.aportado += p.aportado;
        if (p.valor === null) t.sin_valor++;
        else {
          t.valor += p.valor;
          if (p.rendimiento !== null) {
            t.rendimiento += p.rendimiento;
            conValor[p.moneda] = (conValor[p.moneda] ?? 0) + p.aportado;
          }
        }
      }
      for (const [m, t] of Object.entries(por_moneda)) t.rendimiento_pct = conValor[m] ? redondeoMitad((t.rendimiento * 10000) / conValor[m]!) / 100 : null;
      const tc = calcularResumen(datos, hoy).total_en_pesos?.tipo_cambio;
      return enPesos2({ hoy, posiciones, por_moneda, distribucion: distribucion(datos, hoy, tc), patrimonio: patrimonioPorMes(datos, hoy, tc), al_dia: Boolean(datos.colecciones.valuaciones) });
    },
  }),

  defineAction({
    id: "finanzas.capturar_valor",
    descripcion: "Anota a cuánto vale hoy una inversión o una cuenta de retiro (lo que dice su estado de cuenta). No mueve dinero ni cambia lo aportado: las aportaciones y retiros son traspasos. Responde el rendimiento contra lo aportado.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({ area, cuenta: cuentaRef, valor: z.union([z.string(), z.number()]).describe("En pesos, lo que vale ahora. Puede ser 0."), fecha: fecha.optional().describe("El día al que corresponde ese valor."), huella, motivo, ...camposDeDinero }),
    salida: z.object({ valuacion: id, repetido: z.boolean(), valor: z.string(), aportado: z.string(), rendimiento: z.string().nullable(), rendimiento_pct: z.number().nullable(), aportado_incompleto: z.boolean().optional(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cuenta: "Fondo", valor: "100.00", motivo: "ejemplo" }),
    async ejecutar(ctx, e) {
      const datos = await leer(ctx.tx, e.area);
      requerir(datos, "valuaciones");
      const cuenta = cuentaDe(datos, e.cuenta);
      if (!DE_INVERSION.includes(cuenta.d.clase)) throw new DomainError("invalido", `«${cuenta.d.nombre}» no es una inversión ni una cuenta de retiro`);
      const valor = pesosToCents(e.valor);
      if (valor === null || valor < 0) throw new DomainError("invalido", "«valor» va en pesos y no puede ser negativo (por ejemplo 1234.56)");
      const dia = e.fecha ?? (await hoyDe(ctx.tx));
      const hecho = await alta(ctx.tx, datos, "valuaciones", { cuenta: cuenta.id, fecha: dia, valor, moneda: cuenta.d.moneda }, e.motivo, { huella: e.huella });
      const valores = datos.valuaciones.filter((v) => v.d.cuenta === cuenta.id).map((v) => v.d);
      const p = posicion(datos.movimientos.filter((m) => m.d.cuenta === cuenta.id).map((m) => m.d), hecho.repeated ? valores : [...valores, { cuenta: cuenta.id, fecha: dia, valor, moneda: cuenta.d.moneda }], dia, deTerceros(datos, cuenta.id, dia));
      const incompleto = sinLoObligatorio(datos, cuenta);
      return { valuacion: hecho.recordId, repetido: hecho.repeated, valor: pesos(p.valor!), aportado: pesos(p.aportado), rendimiento: incompleto ? null : pesos(p.rendimiento!), rendimiento_pct: incompleto ? null : p.rendimiento_pct, ...(incompleto ? { aportado_incompleto: true } : {}) };
    },
  }),

  defineAction({
    id: "finanzas.proyecciones",
    descripcion: "El flujo esperado de los próximos meses y el saldo proyectado de cada cuenta al final de cada mes: lo que vence (cuotas de compras a meses, lo exigible de cada tarjeta en su próximo pago, pagos de préstamos), los cargos fijos, los ingresos recurrentes confirmados y lo que piden las metas. No adivina compras nuevas.",
    permiso: "leer",
    entrada: z.strictObject({ area, meses: z.number().int().min(1).max(24).default(6), hoy: hoyOpcional }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const datos: Datos = await leer(tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(tx));
      const p = proyectar(entradaDeProyeccion(datos, hoy, e.meses));
      const nombre = new Map(datos.cuentas.map((c) => [c.id, c.d.nombre]));
      const eventos = p.eventos.map(({ cuenta, contra, ...resto }) => ({ ...resto, cuenta: cuenta ? (nombre.get(cuenta) ?? null) : null, deuda: contra ? (nombre.get(contra.cuenta) ?? null) : null }));
      const sinAsignar = p.eventos.filter((v) => v.cuenta === null).length;
      return enPesos2({
        ...p,
        eventos,
        sin_cuenta: sinAsignar,
        supuestos: [
          "Solo cuenta lo que ya se sabe: no adivina compras nuevas.",
          "Una tarjeta paga en su próximo pago lo que se debe sin contar las cuotas por venir (menos lo cargado después del corte, que va al estado siguiente), más la cuota de ese día; cada cuota que sigue cae en su mes y, en total, no se paga más de lo que se debe.",
          "Un pago o cargo sin cuenta de donde salga cuenta en el flujo, pero no baja ninguna cuenta: asigna «Se paga desde» a la tarjeta o préstamo.",
          "Un ingreso sin cuenta suma en el flujo de su mes, pero no sube ninguna cuenta: asigna «Cuenta donde cae» para que mueva el saldo.",
          "Las metas no mueven dinero: «Para metas» es lo que habría que apartar cada mes para llegar a su fecha.",
        ],
      });
    },
  }),

  defineAction({
    id: "finanzas.historial_de_yo",
    descripcion: "El libro antiguo que se importó de «yo», de solo lectura, del más nuevo al más viejo y por páginas. Solo quien administra el área, nunca un agente. Filtra por texto (motivo, autor o contenido), acción, tipo o registro.",
    // lectura que pide ser quien administra el área: se comprueba abajo, y el ejecutor la niega a toda llave
    permiso: "leer",
    agentes: false,
    entrada: z.strictObject({
      area,
      texto: z.string().trim().min(1).max(100).optional().describe("Busca en el motivo, el autor, la acción y lo que cambió."),
      accion: z.string().trim().min(1).max(40).optional(),
      tipo: z.string().trim().min(1).max(40).optional(),
      registro: id.optional().describe("Solo los renglones de este registro."),
      pagina: z.number().int().min(1).default(1),
      limite: z.number().int().min(1).max(200).default(50),
    }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx, keyId }, e) {
      const { rows: puede } = await tx.query("select app.can($1, 'define') as ok", [e.area]);
      if (keyId || !puede[0].ok) throw new DomainError("sin_permiso", "el historial de «yo» lo ve solo quien administra el área");
      const buscado = e.texto ? `%${e.texto.replace(/[\\%_]/g, "\\$&")}%` : null;
      const filtro = `l.area_id = $1 and l.source = 'yo' and ($2::text is null or l.reason ilike $2 or l.actor_label ilike $2 or l.action ilike $2 or l.target_type ilike $2 or l.before::text ilike $2 or l.after::text ilike $2)
        and ($3::text is null or l.action = $3) and ($4::text is null or l.target_type = $4) and ($5::uuid is null or l.record_id = $5)`;
      const parametros = [e.area, buscado, e.accion ?? null, e.tipo ?? null, e.registro ?? null];
      const total = Number((await tx.query(`select count(*) as n from imported_ledger l where ${filtro}`, parametros)).rows[0].n);
      const { rows } = await tx.query(
        `select l.id, l.source_id, l.record_id, l.at, l.actor_label, l.target_type, l.action, l.before, l.after, l.reason, coalesce(r.data->>'nombre', r.data->>'concepto') as etiqueta
         from imported_ledger l left join records r on r.id = l.record_id
         where ${filtro}
         order by l.at desc, l.id desc limit $6 offset $7`,
        [...parametros, e.limite, (e.pagina - 1) * e.limite],
      );
      const facetas = (await tx.query("select array_agg(distinct action order by action) as acciones, array_agg(distinct target_type order by target_type) as tipos from imported_ledger where area_id = $1", [e.area])).rows[0];
      return {
        total,
        pagina: e.pagina,
        paginas: Math.max(1, Math.ceil(total / e.limite)),
        acciones: facetas.acciones ?? [],
        tipos: facetas.tipos ?? [],
        renglones: rows.map((r) => ({ id: r.id, id_en_yo: r.source_id, registro: r.record_id, etiqueta: r.etiqueta, cuando: r.at.toISOString(), autor: r.actor_label, tipo: r.target_type, accion: r.action, antes: r.before, despues: r.after, motivo: r.reason })),
      };
    },
  }),
];
