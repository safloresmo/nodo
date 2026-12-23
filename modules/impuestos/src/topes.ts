import { normalizeConcept } from "@nodo/core";
import { type Estimado, type Fila, baseDeTope, basesDeTopes, impuestoDeTabla, reglasVigentes, topeDe } from "./calculos.ts";
import { reglasAnuales } from "./fechas.ts";
import type { Datos, Parametro, Reg } from "./leer.ts";

// Cuánto cabe todavía en cada tope, puro: parte del estimado (que ya calculó lo capturado) y de las reglas PROPIAS del ejercicio.
// Un ejercicio sin su UMA o sin su tope sale «sin tope todavía»: aquí no se hereda la cifra de otro año aunque el estimado sí la
// herede con un aviso. Todo en centavos.

export type EstadoDeVaso = "vacio" | "parcial" | "lleno" | "sin_tope" | "no_se_sabe";
export interface Limite {
  limite: "porcentaje" | "monto" | "umas";
  valor: number;
  /** Lo que lo explica: el por ciento o las UMA, y la base o el valor de la UMA sobre los que se calculó. */
  porcentaje: number | null;
  umas: number | null;
  base: number | null;
  /** Sobre qué se midió el porcentaje. */
  sobre: "total" | "acumulable" | "acumulable_anterior" | null;
  uma: number | null;
  manda: boolean;
}
export interface DeLaCuenta {
  concepto: string;
  monto: number;
}
export interface Vaso {
  clave: string;
  nombre: string;
  /** Qué entra, en palabras de quien lo capturó (los nombres de sus tipos). */
  nota: string | null;
  estado: EstadoDeVaso;
  tope: number | null;
  llevas: number;
  caben: number | null;
  /** Lo capturado de más: no cuenta, pero se dice. */
  de_mas: number;
  /** De 0 a 1, cuánto del vaso está lleno. */
  nivel: number;
  limites: Limite[];
  renglones: DeLaCuenta[];
  /** Por qué no se sabe, o qué regla falta. */
  falta: string | null;
  fundamento: string | null;
}
export interface Pendiente {
  clave: string;
  titulo: string;
  detalle: string;
  estado: "por_publicarse" | "por_confirmar";
}
export interface VistaDeTopes {
  vasos: Vaso[];
  /** Ningún tope del ejercicio tiene su regla. */
  sin_reglas: boolean;
  faltan: Pendiente[];
  sabidas: { clave: string; titulo: string; detalle: string; vigente_de: number }[];
  /** Cuánto regresa de cada 100 que se deducen, con la fila de la tarifa de esta persona; null si el estimado no es calculable. */
  regreso_por_100: number | null;
}

export type DatosDeTopes = Pick<Datos, "tipos" | "parametros" | "tramos" | "deducciones">;

const suma = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const sinNada = (nombre: string, nota: string | null, clave: string, falta: string, estado: "sin_tope" | "no_se_sabe", llevas: number, renglones: DeLaCuenta[]): Vaso => ({ clave, nombre, nota, estado, tope: null, llevas, caben: null, de_mas: 0, nivel: 0, limites: [], renglones, falta, fundamento: null });

export function calcularTopes(a: { datos: DatosDeTopes; estimado: Estimado; ejercicio: number; umaDeFinanzas: number | null; acumulableAnterior?: number | null }): VistaDeTopes {
  const { datos, estimado: e, ejercicio: ej } = a;
  const propias = datos.parametros.filter((p) => p.d.ejercicio === ej);
  const uma = propias.find((p) => p.d.clase === "uma")?.d.monto ?? a.umaDeFinanzas;
  const hayTarifa = e.regimenes.some((r) => r.metodo === "tarifa_anual");
  const bases = basesDeTopes(e.regimenes);
  const nombreDe = (id: string | null) => datos.tipos.find((t) => t.id === id)?.d.nombre ?? "Sin tipo";
  const delTipo = (id: string) => datos.deducciones.filter((d) => d.d.ejercicio === ej && !d.d.regimen && d.d.tipo === id).map((d) => ({ concepto: d.d.concepto, monto: d.d.monto }));
  const entra = (d: Reg<{ tipo: string | null; entra_al_tope: boolean | null }>) => d.d.entra_al_tope ?? datos.tipos.find((t) => t.id === d.d.tipo)?.d.entra_al_tope ?? null;

  const armar = (clave: string, nombre: string, nota: string | null, regla: Reg<Parametro> | undefined, porOmision: "total" | "acumulable", llevas: number, renglones: DeLaCuenta[]): Vaso => {
    if (!regla) return sinNada(nombre, nota, clave, `Falta la regla de ${nombre.toLowerCase()} de ${ej}`, "sin_tope", llevas, renglones);
    if (regla.d.umas !== null && uma === null) return sinNada(nombre, nota, clave, `Falta el valor de la UMA de ${ej}`, "sin_tope", llevas, renglones);
    const b = baseDeTope(regla.d.sobre, porOmision, { hayTarifa, acumulable: bases.acumulable, total: bases.total, anterior: a.acumulableAnterior ?? null, ejercicio: ej });
    const base = b.base;
    const t = topeDe(regla.d, base, uma, b.queBase);
    if (t.valor === null) return sinNada(nombre, nota, clave, regla.d.sobre === "acumulable_anterior" && base === null ? `Falta lo que ganaste en ${ej - 1}` : (t.faltan[0] ?? "Falta un dato"), "no_se_sabe", llevas, renglones);
    const tope = t.valor;
    const lleno = llevas >= tope;
    const limites: Limite[] = t.partes.map((p) => ({ limite: p.limite, valor: p.valor, porcentaje: p.limite === "porcentaje" ? regla.d.porcentaje : null, umas: p.limite === "umas" ? regla.d.umas : null, base: p.limite === "porcentaje" ? base : null, sobre: p.limite === "porcentaje" ? (regla.d.sobre ?? porOmision) : null, uma: p.limite === "umas" ? uma : null, manda: p.valor === tope }));
    return { clave, nombre, nota, estado: lleno ? "lleno" : llevas === 0 ? "vacio" : "parcial", tope, llevas, caben: Math.max(0, tope - llevas), de_mas: Math.max(0, llevas - tope), nivel: tope > 0 ? Math.min(1, llevas / tope) : 1, limites, renglones, falta: null, fundamento: regla.d.fundamento };
  };

  // el global: lo que entra al tope es lo aplicado de cada tipo (ya con su propio tope) y se compara con 15 % del TOTAL de ingresos
  const entran = e.deducciones.por_tipo.filter((x) => x.entra_al_tope === true);
  const llevasGlobal = suma(entran.map((x) => x.aplicado));
  const deLoQueEntra = datos.deducciones.filter((d) => d.d.ejercicio === ej && !d.d.regimen && entra(d) === true).map((d) => ({ concepto: d.d.concepto, monto: d.d.monto }));
  const resto = suma(entran.map((x) => x.capturado)) - suma(deLoQueEntra.map((x) => x.monto));
  const renglonesGlobal = resto > 0 ? [...deLoQueEntra, { concepto: "Lo que se lee de Finanzas", monto: resto }] : deLoQueEntra;
  const nombresQueEntran = [...new Set(datos.tipos.filter((t) => t.d.entra_al_tope === true).map((t) => t.d.nombre))];
  const nota = nombresQueEntran.length === 0 || (nombresQueEntran.length === 1 && normalizeConcept(nombresQueEntran[0]!) === normalizeConcept("Gastos personales")) ? null : nombresQueEntran.join(", ");
  const global = armar("global", "Gastos personales", nota, propias.find((p) => p.d.clase === "tope_global"), "total", llevasGlobal, renglonesGlobal);

  // un vaso por tipo que tiene tope en este ejercicio o lo tuvo en otro: sin la regla propia, sale «sin tope todavía»
  const tiposConTope = [...new Set(reglasVigentes(datos.parametros, ej).filter((p) => p.d.clase === "tope_de_tipo" && p.d.tipo).map((p) => p.d.tipo!))];
  const deTipo = tiposConTope.map((tipo) => {
    const p = propias.find((x) => x.d.clase === "tope_de_tipo" && x.d.tipo === tipo);
    const capturado = suma(e.deducciones.por_tipo.filter((x) => x.tipo === tipo).map((x) => x.capturado));
    const rs = delTipo(tipo);
    const resto = capturado - suma(rs.map((x) => x.monto));
    return armar(`tipo:${tipo}`, nombreDe(tipo), null, p, "acumulable", capturado, resto > 0 ? [...rs, { concepto: "Lo que se lee de Finanzas", monto: resto }] : rs);
  });
  const vasos = [global, ...deTipo];

  // lo que falta del ejercicio, y lo que ya se sabe
  const hayUma = uma !== null;
  const reglasDelSat = reglasAnuales(datos.parametros, ej);
  const tarifaPropia = propias.some((p) => p.d.clase === "tarifa");
  const tarifaAntes = datos.parametros.some((p) => p.d.clase === "tarifa" && p.d.ejercicio < ej);
  const faltan: Pendiente[] = [];
  if (!hayUma) faltan.push({ clave: "uma", titulo: `Valor de la UMA de ${ej}`, detalle: "El INEGI lo publica en enero. Mueve casi todos los topes", estado: "por_publicarse" });
  if (!propias.some((p) => p.d.clase === "tope_global")) faltan.push({ clave: "topes", titulo: `Topes de ${ej}`, detalle: "Cómo se calculan los topes de deducciones personales este año", estado: "por_publicarse" });
  if (!reglasDelSat.has("correccion_de_recibos") || !reglasDelSat.has("devolucion_automatica")) faltan.push({ clave: "reglas_del_sat", titulo: `Reglas del SAT para ${ej}`, detalle: "Resolución Miscelánea: plazos, devoluciones y dispensas", estado: "por_publicarse" });
  if (!tarifaPropia) faltan.push({ clave: "tarifa", titulo: `Tabla del impuesto de ${ej}`, detalle: tarifaAntes ? "Cambia cuando los precios acumulan más de 10 %. Si no cambia, sigue la anterior" : "Todavía no hay una tabla cargada", estado: tarifaAntes ? "por_confirmar" : "por_publicarse" });
  const sabidas = reglasVigentes(datos.parametros, ej)
    .filter((p) => p.d.clase === "tope_global" || p.d.clase === "tope_de_tipo")
    .map((p) => ({ clave: p.id, titulo: p.d.clase === "tope_global" ? "Tope de gastos personales" : `Tope de ${nombreDe(p.d.tipo)}`, detalle: p.d.fundamento ?? p.d.fuente ?? "Sin fundamento anotado", vigente_de: p.d.ejercicio }));

  return { vasos, sin_reglas: vasos.every((v) => v.estado === "sin_tope"), faltan, sabidas, regreso_por_100: regresoPor100(datos, e, ej) };
}

/** La tasa de la fila de la tarifa que le toca a la base de esta persona: lo que regresa cada $100 que baja su base. */
function regresoPor100(datos: DatosDeTopes, e: Estimado, ej: number): number | null {
  const base = e.pasos.find((p) => p.clave === "base")?.monto ?? null;
  if (!e.calculable || base === null || base <= 0) return null;
  const tarifa = reglasVigentes(datos.parametros, ej).find((p) => p.d.clase === "tarifa");
  if (!tarifa) return null;
  const filas: Fila[] = datos.tramos.filter((t) => t.d.parametro === tarifa.id).map((t) => ({ limite_inferior: t.d.limite_inferior, cuota_fija: t.d.cuota_fija, porcentaje: t.d.porcentaje }));
  const fila = filas.length ? impuestoDeTabla(base, filas, "marginal")?.fila : null;
  return fila ? Math.round(fila.porcentaje) : null;
}
