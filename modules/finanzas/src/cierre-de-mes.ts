import { DomainError } from "@nodo/core";
import { z } from "zod";
import { defineAction } from "@nodo/plugin-sdk";
import { CLASES_DE_GASTO, gastoPorCategoria, ingresoDelMes, mesDe, mesesDespues, sumarDias } from "./calculos.ts";
import { area, delArea, pesos } from "./comun.ts";
import { type Datos, hoyDe, leer } from "./leer.ts";
import { ahorroPorTraspasos, deudaBajada } from "./plan-de-gasto.ts";
import { patrimonioEn } from "./series.ts";

// «Cierre de mes»: cómo fue un mes, de solo lectura. Todo sale de las funciones del resumen y del plan, así las cifras coinciden. El detalle es en pesos;
// cualquier otra moneda va en un renglón aparte, nunca sumada.

const BASE = "MXN";
const CATEGORIAS_DEL_ANIO = 6;
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const suma = (m: Map<unknown, number>) => [...m.values()].reduce((a, b) => a + b, 0);

/** El mes que se abre sin pedir otro: el pasado en los primeros 10 días, que es cuando se hace el cierre; después, el que corre. */
export const mesPorOmision = (hoy: string): string => (Number(hoy.slice(8)) <= 10 ? mesDe(mesesDespues(hoy, -1)) : mesDe(hoy));

export function cierreDeMes(datos: Datos, mes: string, hoy: string) {
  const actual = mesDe(hoy);
  if (mes > actual) throw new DomainError("invalido", "El mes no puede ser posterior al actual.");
  const movs = datos.movimientos.map((m) => m.d);
  const nombres = new Map(datos.categorias.map((c) => [c.id, c.d.nombre]));
  const mesAnterior = mesDe(mesesDespues(`${mes}-01`, -1));
  const enCurso = mes === actual;
  // el mes en curso se compara con el pasado hasta el mismo día; un mes ya cerrado, entero
  const hastaAnterior = enCurso ? mesesDespues(hoy, -1) : hoy;

  const meses = [...new Set([...movs.filter((m) => m.fecha <= hoy).map((m) => mesDe(m.fecha)), actual])].sort();
  const monedas: Record<string, { gasto: string; ingreso: string; quedo: string }> = {};
  for (const moneda of [...new Set(movs.map((m) => m.moneda))].sort()) {
    const gasto = suma(gastoPorCategoria(movs, mes, moneda, hoy));
    const ingreso = ingresoDelMes(movs, mes, moneda, hoy);
    if (gasto !== 0 || ingreso !== 0) monedas[moneda] = { gasto: pesos(gasto), ingreso: pesos(ingreso), quedo: pesos(ingreso - gasto) };
  }
  const base = {
    mes,
    hoy,
    en_curso: enCurso,
    dia: enCurso ? Number(hoy.slice(8)) : null,
    meses,
    mes_anterior: mesAnterior,
    monedas,
  };
  if (!monedas[BASE]) return { ...base, detalle: null };

  const gastos = gastoPorCategoria(movs, mes, BASE, hoy);
  const antes = gastoPorCategoria(movs, mesAnterior, BASE, hastaAnterior);
  const gasto = suma(gastos);
  const gastoAntes = suma(antes);
  const ingresoAntes = ingresoDelMes(movs, mesAnterior, BASE, hastaAnterior);
  const categorias = [...gastos]
    .filter(([, v]) => v !== 0)
    .map(([id, v]) => ({ categoria: id, nombre: (id && nombres.get(id)) || "Sin categoría", gasto: v, antes: antes.get(id) ?? 0 }))
    .sort((a, b) => b.gasto - a.gasto || (a.nombre < b.nombre ? -1 : 1))
    .map((c) => ({ categoria: c.categoria, nombre: c.nombre, gasto: pesos(c.gasto), antes: pesos(c.antes), diferencia: pesos(c.gasto - c.antes) }));

  const mayores = datos.movimientos
    .filter(({ d: m }) => m.moneda === BASE && mesDe(m.fecha) === mes && m.fecha <= hoy && (m.clase === "gasto" || m.clase === "compra_meses"))
    .sort((a, b) => a.d.importe - b.d.importe || (a.d.fecha < b.d.fecha ? 1 : a.d.fecha > b.d.fecha ? -1 : a.id < b.id ? -1 : 1))
    .slice(0, 5)
    .map((r) => ({ registro: r.id, fecha: r.d.fecha, concepto: r.d.concepto, importe: pesos(-r.d.importe), categoria: (r.d.categoria && nombres.get(r.d.categoria)) || null, a_meses: r.d.clase === "compra_meses" ? (r.d.meses ?? null) : null }));

  const sinCategoria = movs.filter((m) => m.moneda === BASE && mesDe(m.fecha) === mes && m.fecha <= hoy && !m.categoria && CLASES_DE_GASTO.includes(m.clase));
  const montoSin = gastos.get(null) ?? 0;

  const ahorro = ahorroPorTraspasos(datos, mes, hoy);
  const deuda = deudaBajada(datos, mes, hoy);

  // el patrimonio solo se compara si ya había movimientos al cierre del mes anterior
  const cierre = enCurso ? hoy : sumarDias(mesesDespues(`${mes}-01`, 1), -1);
  const [p0, p1] = patrimonioEn(datos, [sumarDias(`${mes}-01`, -1), cierre]);
  const patrimonio = p0 && p1 ? { cierre: pesos(p1.valor), anterior: pesos(p0.valor), diferencia: pesos(p1.valor - p0.valor) } : null;

  return {
    ...base,
    detalle: {
      gasto: pesos(gasto),
      ingreso: monedas[BASE].ingreso,
      quedo: monedas[BASE].quedo,
      contra_anterior: gastoAntes !== 0 || ingresoAntes !== 0 ? { gasto: pesos(gastoAntes), diferencia: pesos(gasto - gastoAntes), hasta_el_dia: enCurso ? Number(hastaAnterior.slice(8)) : null } : null,
      categorias,
      mayores,
      apartado: { traspasos: pesos(ahorro.neto), deuda_bajada: pesos(deuda.bajo) },
      patrimonio,
      sin_categoria: sinCategoria.length ? { cantidad: sinCategoria.length, monto: pesos(montoSin) } : null,
    },
  };
}

const ANIO = /^\d{4}$/;
const DOCE = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0"));

/** «Cierre» del año: lo mismo que el del mes, sumado por mes. El año en curso va del 1 de enero a hoy y se compara con el anterior hasta el mismo día. */
export function cierreDelAnio(datos: Datos, anio: string, hoy: string) {
  const actual = hoy.slice(0, 4);
  if (anio > actual) throw new DomainError("invalido", "El año no puede ser posterior al actual.");
  const movs = datos.movimientos.map((m) => m.d);
  const nombres = new Map(datos.categorias.map((c) => [c.id, c.d.nombre]));
  const enCurso = anio === actual;
  const anterior = String(Number(anio) - 1);
  const hastaAnterior = enCurso ? mesesDespues(hoy, -12) : `${anterior}-12-31`;
  const mesesDe = (a: string) => DOCE.map((n) => `${a}-${n}`);
  const gastosPor = (a: string, moneda: string, hasta: string) => mesesDe(a).map((mes) => gastoPorCategoria(movs, mes, moneda, hasta));
  const ingresosPor = (a: string, moneda: string, hasta: string) => mesesDe(a).map((mes) => ingresoDelMes(movs, mes, moneda, hasta));
  const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  const anios = [...new Set([...movs.filter((m) => m.fecha <= hoy).map((m) => m.fecha.slice(0, 4)), actual])].sort();
  const monedas: Record<string, { gasto: string; ingreso: string; quedo: string }> = {};
  for (const moneda of [...new Set(movs.map((m) => m.moneda))].sort()) {
    const gasto = total(gastosPor(anio, moneda, hoy).map(suma));
    const ingreso = total(ingresosPor(anio, moneda, hoy));
    if (gasto !== 0 || ingreso !== 0) monedas[moneda] = { gasto: pesos(gasto), ingreso: pesos(ingreso), quedo: pesos(ingreso - gasto) };
  }
  const base = { anio, hoy, en_curso: enCurso, anios, anio_anterior: anterior, monedas };
  if (!monedas[BASE]) return { ...base, detalle: null };

  const gastos = gastosPor(anio, BASE, hoy);
  const ingresos = ingresosPor(anio, BASE, hoy);
  const porMes = gastos.map(suma);
  const gasto = total(porMes);
  const gastoAntes = total(gastosPor(anterior, BASE, hastaAnterior).map(suma));
  const ingresoAntes = total(ingresosPor(anterior, BASE, hastaAnterior));

  const porCategoria = new Map<string | null, number>();
  for (const mes of gastos) for (const [id, v] of mes) porCategoria.set(id, (porCategoria.get(id) ?? 0) + v);
  const todas = [...porCategoria]
    .filter(([, v]) => v > 0)
    .map(([id, v]) => ({ categoria: id, nombre: (id && nombres.get(id)) || "Sin categoría", gasto: v }))
    .sort((a, b) => b.gasto - a.gasto || (a.nombre < b.nombre ? -1 : 1));
  const resto = todas.slice(CATEGORIAS_DEL_ANIO);
  const categorias = [...todas.slice(0, CATEGORIAS_DEL_ANIO), ...(resto.length ? [{ categoria: "otras", nombre: "Otras", gasto: total(resto.map((c) => c.gasto)) }] : [])].map((c) => ({ ...c, gasto: pesos(c.gasto) }));

  const meses = mesesDe(anio).map((mes, i) => ({ mes, gasto: porMes[i]!, ingreso: ingresos[i]! })).filter((x) => x.mes <= mesDe(hoy));
  const mayor = meses.reduce<(typeof meses)[number] | null>((a, x) => (x.gasto > (a?.gasto ?? 0) ? x : a), null);
  // el mes en curso no cuenta: aún no está completo
  const completos = meses.filter((x) => x.mes < mesDe(hoy) && (x.gasto !== 0 || x.ingreso !== 0));
  return {
    ...base,
    detalle: {
      gasto: pesos(gasto),
      ingreso: monedas[BASE].ingreso,
      quedo: monedas[BASE].quedo,
      contra_anterior: gastoAntes !== 0 || ingresoAntes !== 0 ? { gasto: pesos(gastoAntes), ingreso: pesos(ingresoAntes), diferencia: pesos(gasto - gastoAntes), hasta: enCurso ? hastaAnterior : null } : null,
      meses: meses.map((x) => ({ mes: x.mes, gasto: pesos(x.gasto), ingreso: pesos(x.ingreso) })),
      categorias,
      mes_mayor: mayor ? { mes: mayor.mes, gasto: pesos(mayor.gasto) } : null,
      promedio: completos.length ? { gasto: pesos(Math.round(total(completos.map((x) => x.gasto)) / completos.length)), numero_de_meses: completos.length } : null,
    },
  };
}

export const accionesDeCierre = [
  defineAction({
    id: "finanzas.cierre_de_mes",
    descripcion:
      "Cómo fue un mes, solo lectura. «mes» (AAAA-MM) no pasa del actual; sin él, el mes pasado si hoy es día 1 a 10 y el en curso en los demás días. Responde por moneda (nunca sumadas) lo gastado, lo recibido y lo que quedó, con las mismas reglas del resumen; y, en pesos, la comparación con el mes anterior (el en curso, hasta el mismo día), las categorías de mayor a menor, los 5 gastos más grandes, lo apartado y lo que bajó la deuda (como el plan de gasto), el patrimonio contra el cierre anterior y lo que quedó sin categoría. «meses» lista los meses con movimientos.",
    permiso: "leer",
    entrada: z.strictObject({
      area,
      mes: z.string().regex(MES, "debe ser AAAA-MM").optional(),
      hoy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Verlo como si hoy fuera esta fecha."),
    }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const datos = await leer(tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(tx));
      return cierreDeMes(datos, e.mes ?? mesPorOmision(hoy), hoy);
    },
  }),
  defineAction({
    id: "finanzas.cierre_del_anio",
    descripcion:
      "Cómo fue un año, solo lectura. «anio» (AAAA) no pasa del actual; sin él, el en curso, del 1 de enero a hoy. Responde por moneda (nunca sumadas) lo gastado, lo recibido y lo que quedó; y, en pesos, la comparación con el año anterior (el en curso, hasta el mismo día; solo si hubo movimientos), gasto e ingreso por mes, las categorías mayores y «Otras», el mes de más gasto y el promedio de gasto por mes completo con movimientos. Mismas reglas que cierre_de_mes. «anios» lista los años con movimientos.",
    permiso: "leer",
    entrada: z.strictObject({
      area,
      anio: z.string().regex(ANIO, "debe ser AAAA").optional(),
      hoy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Verlo como si hoy fuera esta fecha."),
    }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      const datos = await leer(tx, e.area);
      const hoy = e.hoy ?? (await hoyDe(tx));
      return cierreDelAnio(datos, e.anio ?? hoy.slice(0, 4), hoy);
    },
  }),
];
