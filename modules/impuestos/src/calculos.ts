import { centsToPesos, normalizeConcept } from "@nodo/core";
import type { Datos, Parametro, Perfil, Reg, Tramo } from "./leer.ts";

// El estimado de la declaración anual, puro: recibe lo que la persona cargó (reglas del ejercicio, perfil, deducciones, pagos) y lo
// que se leyó de Finanzas y de Trabajo, y devuelve cada paso con de dónde sale. Todo en centavos enteros; los porcentajes llevan
// a lo más 4 decimales y se multiplican en enteros grandes, con redondeo de mitad hacia arriba. Ninguna cifra legal vive aquí: sin
// la regla de un ejercicio, un régimen o un tope, no se calcula y se dice qué falta.

/** Un por ciento con a lo más 4 decimales, como entero (16 % es 160000): la cuenta nunca pasa por decimales de punto flotante. */
export const millonesimas = (p: number): number => Math.round(p * 10000);

/** Centavos por un por ciento, redondeado a la mitad hacia arriba (en valor absoluto). */
export function porCiento(centavos: number, p: number): number {
  const den = 1_000_000n;
  const r = (BigInt(Math.abs(centavos)) * BigInt(millonesimas(p)) * 2n + den) / (2n * den);
  return centavos < 0 ? -Number(r) : Number(r);
}

/** Centavos por un número de veces con a lo más 4 decimales (las UMA de un tope), con el mismo redondeo. */
export function porVeces(centavos: number, veces: number): number {
  const den = 10_000n;
  const r = (BigInt(Math.abs(centavos)) * BigInt(Math.round(veces * 10000)) * 2n + den) / (2n * den);
  return Number(r);
}

export interface Fila {
  limite_inferior: number;
  cuota_fija: number;
  porcentaje: number;
}
export type FormaDeTabla = "marginal" | "sobre_total";

export interface DeTabla {
  impuesto: number;
  fila: Fila | null;
  /** Lo que se aplica al porcentaje: el excedente del límite inferior (marginal) o la base entera (sobre total). */
  sobre: number;
}
/** El impuesto de una base en una tabla; null si la tabla no cubre esa base (su primera fila empieza más arriba). */
export function impuestoDeTabla(base: number, filas: Fila[], forma: FormaDeTabla): DeTabla | null {
  if (base <= 0) return { impuesto: 0, fila: null, sobre: 0 };
  const orden = [...filas].sort((a, b) => a.limite_inferior - b.limite_inferior);
  const fila = [...orden].reverse().find((f) => f.limite_inferior <= base);
  if (!fila) return null;
  const sobre = forma === "marginal" ? base - fila.limite_inferior : base;
  return { impuesto: fila.cuota_fija + porCiento(sobre, fila.porcentaje), fila, sobre };
}

export interface Limites {
  porcentaje: number | null;
  monto: number | null;
  umas: number | null;
}
export interface DeTope {
  /** El menor de los límites que se pudieron calcular; null si falta algo para calcularlos todos. */
  valor: number | null;
  partes: { limite: "porcentaje" | "monto" | "umas"; valor: number }[];
  faltan: string[];
}
/** Un tope es el menor de los límites definidos. Un porcentaje necesita la base; las UMA, su valor del ejercicio. */
export function topeDe(l: Limites, base: number | null, uma: number | null, queBase = "los ingresos acumulables"): DeTope {
  const partes: DeTope["partes"] = [];
  const faltan: string[] = [];
  if (l.porcentaje !== null) {
    if (base === null) faltan.push(`${queBase}, para el porcentaje del tope`);
    else partes.push({ limite: "porcentaje", valor: porCiento(base, l.porcentaje) });
  }
  if (l.monto !== null) partes.push({ limite: "monto", valor: l.monto });
  if (l.umas !== null) {
    if (uma === null) faltan.push("el valor de la UMA del ejercicio, para el tope en UMA");
    else partes.push({ limite: "umas", valor: porVeces(uma, l.umas) });
  }
  return { valor: faltan.length || !partes.length ? null : Math.min(...partes.map((p) => p.valor)), partes, faltan };
}

/**
 * Las reglas con que se calcula un ejercicio: las suyas y, de lo que no tenga, la última anterior. La tarifa sigue vigente hasta que
 * la inflación acumulada pasa de 10 % (art. 152 LISR); lo demás rige hasta que se carga otro. Una regla de un año posterior nunca se usa.
 */
export function reglasVigentes(parametros: Reg<Parametro>[], ejercicio: number): Reg<Parametro>[] {
  const porClave = new Map<string, Reg<Parametro>>();
  for (const p of parametros) {
    // una regla anual (fechas y montos que publica el SAT cada año) nunca se hereda
    if (p.d.ejercicio > ejercicio || p.d.clase === "regla_anual") continue;
    const clave = [p.d.clase, p.d.regimen ?? "", p.d.tipo ?? ""].join("|");
    const hay = porClave.get(clave);
    if (!hay || p.d.ejercicio > hay.d.ejercicio) porClave.set(clave, p);
  }
  return [...porClave.values()];
}

/** El perfil que rige en un ejercicio: el más reciente que ya empezó. */
export const perfilVigente = (perfiles: Reg<Perfil>[], ejercicio: number): Reg<Perfil> | null =>
  perfiles.filter((p) => p.d.desde_ejercicio <= ejercicio).sort((a, b) => b.d.desde_ejercicio - a.d.desde_ejercicio)[0] ?? null;

export interface LineaDeIngreso {
  /** El registro de `fuentes` que la reclama. */
  fuente: string;
  etiqueta: string;
  de: "trabajo" | "finanzas";
  regimen: string;
  bruto: number;
  /** Lo que acumula: lo gravado de un recibo; el bruto (o el importe) de un ingreso de Finanzas. */
  gravado: number;
  exento: number;
  retenido: number;
  n: number;
  /** Recibos sin desglose de gravado y exento: no se puede decir cuánto acumula. */
  sin_desglose: number;
  /** Lo de los recibos por concepto (sueldo, aguinaldo, prima vacacional…); solo en las fuentes de nómina. */
  conceptos?: { concepto: string; n: number; gravado: number; exento: number }[];
  /** La fecha más reciente de lo que se leyó (fecha de pago del último recibo, día del último ingreso). */
  ultima_fecha?: string | null;
}
export interface Faltante {
  que: string;
  como: string;
}
export interface Paso {
  clave: string;
  etiqueta: string;
  /** Con signo: lo que resta va negativo. */
  monto: number | null;
  de: string;
}

export interface Entrada {
  ejercicio: number;
  datos: Pick<Datos, "regimenes" | "perfiles" | "tipos" | "parametros" | "tramos" | "deducciones" | "pagos">;
  lineas: LineaDeIngreso[];
  /** Las aportaciones de retiro deducibles del ejercicio que dice Finanzas, o null si no se leyó. */
  retiro: { monto: number; n: number } | null;
  umaDeFinanzas: number | null;
  /** Lo acumulable del ejercicio anterior, si es calculable; null si no se pidió o no se sabe (para un tope «sobre el año anterior»). */
  acumulableAnterior?: number | null;
  faltanDelOrigen: Faltante[];
  avisosDelOrigen: string[];
}

export interface ParteDeRegimen {
  regimen: string;
  nombre: string;
  metodo: string | null;
  ingresos: number;
  exento: number;
  deducciones: number;
  base: number;
  impuesto: number | null;
  retenido: number;
}
export interface ParteDeDeduccion {
  tipo: string | null;
  nombre: string;
  entra_al_tope: boolean | null;
  capturado: number;
  tope: number | null;
  aplicado: number;
}
/** Las dos bases de un tope en porcentaje: lo acumulable (gravado de los regímenes por tarifa anual) y el total con lo exento. */
export function basesDeTopes(regimenes: Pick<ParteDeRegimen, "metodo" | "ingresos" | "exento">[]): { acumulable: number; total: number } {
  const t = regimenes.filter((r) => r.metodo === "tarifa_anual");
  const acumulable = sum(t.map((r) => r.ingresos));
  return { acumulable, total: acumulable + sum(t.map((r) => r.exento)) };
}

/** La base de un tope en porcentaje según lo que diga su regla; sin decirlo, la de siempre (el global, el total; el de un tipo, lo acumulable). */
export function baseDeTope(sobre: Parametro["sobre"], porOmision: "total" | "acumulable", b: { hayTarifa: boolean; acumulable: number; total: number; anterior: number | null; ejercicio: number }): { base: number | null; queBase: string } {
  const s = sobre ?? porOmision;
  if (s === "acumulable_anterior") return { base: b.anterior, queBase: `lo que ganaste en ${b.ejercicio - 1}` };
  if (s === "total") return { base: b.hayTarifa ? b.total : null, queBase: "los ingresos acumulables" };
  return { base: b.hayTarifa ? b.acumulable : null, queBase: "los ingresos acumulables" };
}

export interface Estimado {
  ejercicio: number;
  estimado: true;
  perfil: { desde_ejercicio: number; regimenes: string[] } | null;
  calculable: boolean;
  faltan: Faltante[];
  avisos: string[];
  regimenes: ParteDeRegimen[];
  deducciones: { por_tipo: ParteDeDeduccion[]; tope_global: number | null; capturado: number; aplicado: number; sobre_el_tope: number };
  /** Cada paso con su origen; vacío si no se puede calcular (no se calcula a medias). */
  pasos: Paso[];
  saldo: { impuesto: number; retenido: number; pagos: number; neto: number; sentido: "a_cargo" | "a_favor" | "sin_saldo" } | null;
}

const mx = (c: number) => `$${centsToPesos(c)}`;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const mismo = (a: string, b: string) => normalizeConcept(a) === normalizeConcept(b);

export function estimar(e: Entrada): Estimado {
  const { ejercicio, datos } = e;
  const faltan: Faltante[] = [...e.faltanDelOrigen];
  const avisos = [...e.avisosDelOrigen];
  const perfil = perfilVigente(datos.perfiles, ejercicio);
  if (!perfil) faltan.push({ que: "tu perfil fiscal", como: "«definir_perfil»: tu régimen o regímenes y desde qué ejercicio rigen" });
  const delEjercicio = reglasVigentes(datos.parametros, ejercicio);
  const nombreDe = (id: string) => datos.regimenes.find((r) => r.id === id)?.d.nombre ?? "un régimen archivado";
  const enPerfil = (perfil?.d.regimenes ?? []).flatMap((n) => datos.regimenes.filter((r) => mismo(r.d.nombre, n)));
  const idsDelPerfil = new Set(enPerfil.map((r) => r.id));
  const faltaParametro = (que: string, como: string) => faltan.push({ que: `${que} de ${ejercicio}`, como: `«fijar_parametros» con ${como}` });

  if (!e.lineas.length) faltan.push({ que: "al menos una fuente de ingreso asignada a un régimen (tu nómina de Trabajo, o ingresos de Finanzas por procedencia o categoría)", como: "«asignar_fuente»" });
  for (const l of e.lineas) {
    if (perfil && !idsDelPerfil.has(l.regimen)) faltan.push({ que: `que «${nombreDe(l.regimen)}» esté en tu perfil de ${ejercicio} (a él va «${l.etiqueta}»)`, como: "«definir_perfil» con ese régimen, o «asignar_fuente» a otro" });
    if (l.sin_desglose > 0) faltan.push({ que: `el desglose de gravado y exento de ${l.sin_desglose} recibo(s) de «${l.etiqueta}»`, como: "captura o importa los conceptos de cada recibo en Trabajo" });
  }

  // la UMA propia del ejercicio, luego la de Finanzas de ese mismo año y, si no hay, la última cargada
  const umaCargada = delEjercicio.find((p) => p.d.clase === "uma");
  const umaHeredada = !!umaCargada && umaCargada.d.ejercicio < ejercicio;
  const uma = umaHeredada ? (e.umaDeFinanzas ?? umaCargada.d.monto) : (umaCargada?.d.monto ?? e.umaDeFinanzas);
  if (umaHeredada && e.umaDeFinanzas === null) avisos.push(`usa la UMA de ${umaCargada.d.ejercicio} mientras no cargues la de ${ejercicio}`);
  const tarifa = delEjercicio.find((p) => p.d.clase === "tarifa");
  if (tarifa && tarifa.d.ejercicio < ejercicio) avisos.push(`usa la tarifa de ${tarifa.d.ejercicio}: la ley solo la cambia cuando la inflación acumulada pasa de 10 %. Si se publica otra para ${ejercicio}, cárgala`);
  const otrasHeredadas = delEjercicio.filter((p) => p.d.ejercicio < ejercicio && p.d.clase !== "tarifa" && p.d.clase !== "uma");
  if (otrasHeredadas.length) avisos.push(`usa ${otrasHeredadas.length === 1 ? "una regla" : `${otrasHeredadas.length} reglas`} (topes y formas de cálculo) de ${[...new Set(otrasHeredadas.map((p) => p.d.ejercicio))].sort().join(" y ")}: revisa si cambiaron para ${ejercicio}`);
  const tramosDe = (parametro: string): Fila[] => datos.tramos.filter((t) => t.d.parametro === parametro).map((t: Reg<Tramo>) => ({ limite_inferior: t.d.limite_inferior, cuota_fija: t.d.cuota_fija, porcentaje: t.d.porcentaje }));
  const delRegimen = (id: string) => delEjercicio.find((p) => p.d.clase === "regimen" && p.d.regimen === id);

  // ---- por régimen: lo que entra, lo que se le resta y, si no es por tarifa anual, su impuesto
  const regimenes: ParteDeRegimen[] = [];
  const pasos: Paso[] = [];
  let acumulable = 0;
  let hayTarifa = false;
  let otrosImpuestos = 0;
  for (const r of enPerfil) {
    const propias = e.lineas.filter((l) => l.regimen === r.id);
    const ingresos = sum(propias.map((l) => l.gravado));
    const deducciones = sum(datos.deducciones.filter((d) => d.d.ejercicio === ejercicio && d.d.regimen === r.id).map((d) => d.d.monto));
    const base = Math.max(0, ingresos - deducciones);
    const p = delRegimen(r.id);
    const parte: ParteDeRegimen = { regimen: r.id, nombre: r.d.nombre, metodo: p?.d.metodo ?? null, ingresos, exento: sum(propias.map((l) => l.exento)), deducciones, base, impuesto: null, retenido: sum(propias.map((l) => l.retenido)) };
    regimenes.push(parte);
    const origen = propias.map((l) => `${l.etiqueta}: ${l.n} ${l.de === "trabajo" ? "recibo(s)" : "ingreso(s) de Finanzas"}`).join("; ") || "sin ingresos asignados";
    pasos.push({ clave: `ingresos:${r.id}`, etiqueta: `Ingresos de «${r.d.nombre}»`, monto: ingresos, de: origen });
    if (deducciones) pasos.push({ clave: `deducciones_regimen:${r.id}`, etiqueta: `Deducciones propias de «${r.d.nombre}»`, monto: -deducciones, de: "deducciones capturadas con este régimen" });
    if (!p) {
      if (ingresos > 0 || deducciones > 0) faltaParametro(`cómo se calcula «${r.d.nombre}»`, `«regimenes»: [{ regimen: "${r.d.nombre}", metodo: … }]`);
      else parte.impuesto = 0;
      continue;
    }
    const detalleDe = (txt: string) => `regla de ${p.d.ejercicio} (${p.d.fundamento ?? "sin fundamento anotado"}): ${txt}`;
    if (p.d.metodo === "tarifa_anual") {
      hayTarifa = true;
      acumulable += base;
    } else if (p.d.metodo === "tasa_fija") {
      parte.impuesto = porCiento(base, p.d.porcentaje ?? 0);
      otrosImpuestos += parte.impuesto;
      pasos.push({ clave: `impuesto:${r.id}`, etiqueta: `Impuesto de «${r.d.nombre}»`, monto: parte.impuesto, de: detalleDe(`${p.d.porcentaje} % de ${mx(base)}`) });
    } else {
      const filas = tramosDe(p.id);
      const t = filas.length ? impuestoDeTabla(base, filas, p.d.metodo === "tabla_marginal" ? "marginal" : "sobre_total") : null;
      if (!t) faltaParametro(`la tabla de «${r.d.nombre}»${filas.length ? " (no cubre la base)" : ""}`, "«tramos» en su regla de régimen");
      else {
        parte.impuesto = t.impuesto;
        otrosImpuestos += t.impuesto;
        pasos.push({ clave: `impuesto:${r.id}`, etiqueta: `Impuesto de «${r.d.nombre}»`, monto: t.impuesto, de: detalleDe(t.fila ? `fila desde ${mx(t.fila.limite_inferior)}: cuota ${mx(t.fila.cuota_fija)} + ${t.fila.porcentaje} % de ${mx(t.sobre)}` : "base cero") });
      }
    }
  }
  if (perfil && !enPerfil.length) faltan.push({ que: "que los regímenes del perfil estén en el catálogo", como: "«definir_perfil» con los nombres de tus regímenes" });

  // ---- deducciones personales: lo capturado y lo de retiro de Finanzas, cada tipo con su tope y todas con el tope global
  // lo que falta para las deducciones personales solo cuenta si algún régimen entra a la tarifa anual
  const fp: Faltante[] = [];
  const personales = datos.deducciones.filter((d) => d.d.ejercicio === ejercicio && !d.d.regimen);
  type Grupo = { tipo: string | null; entra: boolean | null; capturado: number };
  const grupos = new Map<string, Grupo>();
  const sumar = (tipo: string | null, entra: boolean | null, monto: number) => {
    const k = `${tipo ?? ""}|${entra}`;
    const g = grupos.get(k) ?? { tipo, entra, capturado: 0 };
    g.capturado += monto;
    grupos.set(k, g);
  };
  for (const d of personales) {
    const tipo = datos.tipos.find((t) => t.id === d.d.tipo);
    const entra = d.d.entra_al_tope ?? tipo?.d.entra_al_tope ?? null;
    if (entra === null) fp.push({ que: `si «${d.d.concepto}» entra al tope global de deducciones personales`, como: "«registrar_deduccion» con «entra_al_tope», o «definir_tipo_de_deduccion» con ese dato" });
    sumar(d.d.tipo, entra, d.d.monto);
  }
  if (e.retiro && e.retiro.monto > 0) {
    const tipo = datos.tipos.find((t) => t.d.desde_finanzas === "aportaciones_retiro");
    if (!tipo) fp.push({ que: `a qué tipo de deducción van las aportaciones de retiro deducibles de ${ejercicio} que dice Finanzas`, como: "«definir_tipo_de_deduccion» con desde_finanzas: \"aportaciones_retiro\"" });
    else {
      if (tipo.d.entra_al_tope === null) fp.push({ que: `si «${tipo.d.nombre}» entra al tope global`, como: "«definir_tipo_de_deduccion» con «entra_al_tope»" });
      sumar(tipo.id, tipo.d.entra_al_tope, e.retiro.monto);
    }
  }
  const topeGlobal = delEjercicio.find((p) => p.d.clase === "tope_global");
  // la base de un tope en porcentaje: los ingresos de los regímenes que entran a la tarifa anual, antes de sus deducciones propias
  const { acumulable: ingresosAcumulables, total: ingresosTotales } = basesDeTopes(regimenes);
  // el tope global lleva 15 % del TOTAL de ingresos, exentos incluidos (LISR 151, último párrafo); el de retiro, 10 % de lo acumulable
  const porTipo: ParteDeDeduccion[] = [];
  for (const g of grupos.values()) {
    const nombre = datos.tipos.find((t) => t.id === g.tipo)?.d.nombre ?? "Sin tipo";
    const regla = g.tipo ? delEjercicio.find((p) => p.d.clase === "tope_de_tipo" && p.d.tipo === g.tipo) : undefined;
    let tope: number | null = null;
    if (regla) {
      const b = baseDeTope(regla.d.sobre, "acumulable", { hayTarifa, acumulable: ingresosAcumulables, total: ingresosTotales, anterior: e.acumulableAnterior ?? null, ejercicio });
      const t = topeDe(regla.d, b.base, uma, b.queBase);
      for (const f of t.faltan) fp.push({ que: `${f} (tope de «${nombre}»)`, como: "«fijar_parametros» con la UMA y los regímenes del ejercicio" });
      tope = t.valor;
    }
    porTipo.push({ tipo: g.tipo, nombre, entra_al_tope: g.entra, capturado: g.capturado, tope, aplicado: tope === null ? g.capturado : Math.min(g.capturado, tope) });
  }
  const entran = sum(porTipo.filter((x) => x.entra_al_tope === true).map((x) => x.aplicado));
  const libres = sum(porTipo.filter((x) => x.entra_al_tope === false).map((x) => x.aplicado));
  let valorGlobal: number | null = null;
  if (topeGlobal) {
    const b = baseDeTope(topeGlobal.d.sobre, "total", { hayTarifa, acumulable: ingresosAcumulables, total: ingresosTotales, anterior: e.acumulableAnterior ?? null, ejercicio });
    const t = topeDe(topeGlobal.d, b.base, uma, b.queBase);
    if (entran > 0) for (const f of t.faltan) fp.push({ que: `${f} (tope global)`, como: "«fijar_parametros» con la UMA, o con un régimen por tarifa anual y sus ingresos" });
    valorGlobal = t.valor;
  } else if (entran > 0) fp.push({ que: `el tope global de deducciones personales de ${ejercicio}`, como: "«fijar_parametros» con «tope_global»: { porcentaje, monto o umas }" });
  const aplicadoGlobal = valorGlobal === null ? entran : Math.min(entran, valorGlobal);
  const deduccionesTotal = { por_tipo: porTipo, tope_global: valorGlobal, capturado: sum(porTipo.map((x) => x.capturado)), aplicado: aplicadoGlobal + libres, sobre_el_tope: entran - aplicadoGlobal };
  if (hayTarifa) faltan.push(...fp);
  if (!hayTarifa && deduccionesTotal.capturado > 0) avisos.push("tus regímenes de este ejercicio no entran a la tarifa anual: las deducciones personales no se restan en el estimado");

  // ---- la tarifa anual sobre lo acumulable, menos lo personal
  let impuestoTarifa: number | null = 0;
  let baseGravable = 0;
  if (hayTarifa) {
    baseGravable = Math.max(0, acumulable - deduccionesTotal.aplicado);
    pasos.push({ clave: "acumulable", etiqueta: "Ingresos acumulables (regímenes por tarifa anual, menos sus deducciones propias)", monto: acumulable, de: "suma de los regímenes por tarifa anual" });
    pasos.push({ clave: "deducciones_personales", etiqueta: "Deducciones personales aplicadas", monto: -deduccionesTotal.aplicado, de: `capturadas ${mx(deduccionesTotal.capturado)}${deduccionesTotal.sobre_el_tope ? `, ${mx(deduccionesTotal.sobre_el_tope)} se quedan fuera por el tope global` : ""}` });
    pasos.push({ clave: "base", etiqueta: "Base gravable", monto: baseGravable, de: "acumulable menos deducciones personales (no baja de cero)" });
    if (baseGravable > 0) {
      const filas = tarifa ? tramosDe(tarifa.id) : [];
      const t = filas.length ? impuestoDeTabla(baseGravable, filas, "marginal") : null;
      if (!t) {
        impuestoTarifa = null;
        faltaParametro(`la tarifa anual${filas.length ? " (no cubre la base)" : ""}`, "«tarifa»: [{ desde, cuota_fija, porcentaje }, …]");
      } else {
        impuestoTarifa = t.impuesto;
        pasos.push({ clave: "impuesto_tarifa", etiqueta: "Impuesto según la tarifa anual", monto: t.impuesto, de: `regla de ${tarifa?.d.ejercicio ?? ejercicio} (${tarifa?.d.fundamento ?? "sin fundamento anotado"}): fila desde ${mx(t.fila!.limite_inferior)}: cuota ${mx(t.fila!.cuota_fija)} + ${t.fila!.porcentaje} % de ${mx(t.sobre)}` });
      }
    } else pasos.push({ clave: "impuesto_tarifa", etiqueta: "Impuesto según la tarifa anual", monto: 0, de: "la base es cero" });
  }

  // ---- lo que ya se pagó: retenciones de los recibos y de Finanzas, retenciones capturadas y pagos
  const retenidoFuentes = sum(e.lineas.map((l) => l.retenido));
  const delAnio = datos.pagos.filter((p) => p.d.ejercicio === ejercicio);
  const retenidoCapturado = sum(delAnio.filter((p) => p.d.tipo === "retencion").map((p) => p.d.monto));
  const pagosHechos = sum(delAnio.filter((p) => p.d.tipo !== "retencion").map((p) => p.d.monto));
  if (retenidoFuentes > 0 && retenidoCapturado > 0) avisos.push("hay retenciones leídas de recibos o de Finanzas y también capturadas a mano: si son las mismas, se cuentan dos veces");

  const calculable = faltan.length === 0 && impuestoTarifa !== null;
  const impuesto = (impuestoTarifa ?? 0) + otrosImpuestos;
  if (!calculable) return { ejercicio, estimado: true, perfil: perfil ? { desde_ejercicio: perfil.d.desde_ejercicio, regimenes: perfil.d.regimenes } : null, calculable, faltan: dedupe(faltan), avisos, regimenes, deducciones: deduccionesTotal, pasos: [], saldo: null };

  pasos.push({ clave: "impuesto", etiqueta: "Impuesto del ejercicio", monto: impuesto, de: "tarifa anual más lo de los demás regímenes" });
  pasos.push({ clave: "retenido", etiqueta: "Menos: impuesto retenido en recibos y movimientos", monto: -retenidoFuentes, de: "retención de los recibos de nómina y de los ingresos de Finanzas asignados" });
  pasos.push({ clave: "retenciones_capturadas", etiqueta: "Menos: retenciones capturadas", monto: -retenidoCapturado, de: "«registrar_pago_fiscal» tipo retención" });
  pasos.push({ clave: "pagos", etiqueta: "Menos: pagos provisionales y otros pagos", monto: -pagosHechos, de: "«registrar_pago_fiscal»" });
  const neto = impuesto - retenidoFuentes - retenidoCapturado - pagosHechos;
  pasos.push({ clave: "saldo", etiqueta: neto > 0 ? "Saldo a cargo (estimado)" : neto < 0 ? "Saldo a favor (estimado)" : "Sin saldo (estimado)", monto: neto, de: "impuesto menos lo retenido y pagado" });
  return {
    ejercicio,
    estimado: true,
    perfil: { desde_ejercicio: perfil!.d.desde_ejercicio, regimenes: perfil!.d.regimenes },
    calculable,
    faltan: [],
    avisos,
    regimenes,
    deducciones: deduccionesTotal,
    pasos,
    saldo: { impuesto, retenido: retenidoFuentes + retenidoCapturado, pagos: pagosHechos, neto, sentido: neto > 0 ? "a_cargo" : neto < 0 ? "a_favor" : "sin_saldo" },
  };
}

const dedupe = (f: Faltante[]): Faltante[] => [...new Map(f.map((x) => [x.que, x])).values()];
