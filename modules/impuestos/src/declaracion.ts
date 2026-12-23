import type { Estimado, Faltante, LineaDeIngreso } from "./calculos.ts";
import { reglasAnuales } from "./fechas.ts";
import type { Parametro, Perfil, Reg } from "./leer.ts";

// La declaración anual en seis pasos, pura: todas las cifras salen de `estimar` (aquí solo se ordenan y se nombran, nunca se calcula
// otra vez el impuesto). Sin resultado calculable no hay ningún número: se dice qué falta. Una declaración presentada congela el
// ejercicio: la vista usa lo que se guardó al presentarla, no lo que cambie después.

/** Lo que la persona marcó en «¿También tuviste algo de esto?». */
export const MARCAS = ["intereses", "otro_patron", "otros_ingresos", "liquidacion"] as const;
export type Marca = (typeof MARCAS)[number];

export interface Cifras {
  acumulable: number;
  deducciones: number;
  tarifa: number;
  retenido: number;
  /** Con signo: positivo a cargo, negativo a favor. */
  saldo: number;
}
export interface Presentada {
  id: string;
  version: number;
  presentada: string;
  estado: "presentada" | "en_revision" | "depositada" | "con_problema";
  deposito: string | null;
  sat_saldo: number | null;
  nodo: Cifras | null;
  sat: Partial<Cifras> | null;
}

/** Las cifras comparables de un estimado calculable. */
export function cifrasDe(e: Estimado): Cifras | null {
  if (!e.calculable || !e.saldo) return null;
  const paso = (k: string) => e.pasos.find((p) => p.clave === k)?.monto ?? 0;
  return { acumulable: paso("acumulable"), deducciones: Math.abs(paso("deducciones_personales")), tarifa: paso("impuesto_tarifa"), retenido: e.saldo.retenido, saldo: e.saldo.neto };
}

const fechaEs = (iso: string) => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const suma = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const sentidoDe = (n: number): "a_cargo" | "a_favor" | "sin_saldo" => (n > 0 ? "a_cargo" : n < 0 ? "a_favor" : "sin_saldo");

export interface FilaDeIngreso {
  fuente: string;
  etiqueta: string;
  n: number;
  recibiste: number;
  no_paga: number;
  si_paga: number;
}
export interface Razon {
  clave: string;
  texto: string;
  /** null: no se sabe todavía. */
  cumple: boolean | null;
}
export interface PorRevisar {
  clave: string;
  titulo: string;
  detalle: string;
  /** Lo confirma la persona (tiene casilla); lo demás se resuelve cargando datos. */
  manual: boolean;
  /** Un monto que el texto menciona (el que pide e.firma), si se sabe. */
  monto: number | null;
}
export interface Firmeza {
  clave: string;
  titulo: string;
  detalle: string;
}
export interface VistaDeDeclaracion {
  ejercicio: number;
  estado: "presentada" | "con_resultado" | "sin_resultado" | "aparte";
  faltan: Faltante[];
  avisos: string[];
  /** Lo que de verdad falta por saber del resultado; vacío si no se ve nada pendiente. */
  firmeza: Firmeza[];
  toca: { veredicto: "si" | "quiza" | "no"; razones: Razon[]; limite: number | null };
  ganaste: { filas: FilaDeIngreso[]; total: { recibiste: number; no_paga: number; si_paga: number } } | null;
  restas: { por_tipo: Estimado["deducciones"]["por_tipo"]; capturado: number; aplicado: number; sobre_el_tope: number; tope_global: number | null } | null;
  pagaste: { retenido: number; pagos: number } | null;
  sales: { sentido: "a_cargo" | "a_favor" | "sin_saldo"; saldo: number; impuesto: number; exento: number; deducciones: number; base_gravable: number; retenido: number } | null;
  portal: { clave: string; nombre: string; monto: number }[] | null;
  revisar: PorRevisar[];
  /** Pasos con su resultado: cuáles ya se pueden dar por vistos. */
  completos: boolean[];
  presentada: { registro: Presentada; comparacion: { clave: string; nombre: string; nodo: number | null; sat: number | null }[]; coincide: boolean | null } | null;
}

export function armarDeclaracion(a: {
  estimado: Estimado;
  lineas: LineaDeIngreso[];
  perfil: Reg<Perfil> | null;
  parametros: Reg<Parametro>[];
  ejercicio: number;
  hoy: string;
  marcas: Marca[];
  presentada: Presentada | null;
}): VistaDeDeclaracion {
  const { estimado: e, ejercicio, marcas } = a;
  const aparte = marcas.includes("liquidacion");
  const calculable = e.calculable && !aparte;
  const limite = reglasAnuales(a.parametros, ejercicio).get("limite_para_declarar")?.d.monto ?? null;
  const efirma = reglasAnuales(a.parametros, ejercicio).get("limite_para_efirma")?.d.monto ?? null;
  const tarifa = e.regimenes.filter((r) => r.metodo === "tarifa_anual");
  const ingresoAnual = suma(tarifa.map((r) => r.ingresos + r.exento));
  const exento = suma(tarifa.map((r) => r.exento));
  const cifras = calculable ? cifrasDe(e) : null;

  const razones: Razon[] = [
    { clave: "limite", texto: "Ganaste más del límite del año", cumple: limite === null ? null : ingresoAnual > limite },
    { clave: "otro_patron", texto: "Tuviste otro patrón, aunque fuera por poco tiempo", cumple: marcas.includes("otro_patron") },
    { clave: "otros_ingresos", texto: "Tuviste otros ingresos (renta, honorarios o ventas)", cumple: marcas.includes("otros_ingresos") },
    { clave: "dijiste", texto: "Dijiste que la presentas", cumple: a.perfil?.d.presenta_anual === "sí" ? true : a.perfil?.d.presenta_anual === "no" ? false : null },
    { clave: "a_favor", texto: "Te sale saldo a favor, y solo se recupera presentándola", cumple: calculable ? e.saldo?.sentido === "a_favor" : null },
  ];
  const veredicto = razones.some((r) => r.cumple === true) ? "si" : razones.some((r) => r.cumple === null) ? "quiza" : "no";

  const ids = new Set(tarifa.map((r) => r.regimen));
  // un renglón por concepto de los recibos de nómina (sueldo, aguinaldo, prima…) y uno por cada otra fuente
  const filas: FilaDeIngreso[] = a.lineas
    .filter((l) => ids.has(l.regimen))
    .flatMap((l) => (l.conceptos?.length ? [...l.conceptos].sort((x, y) => y.gravado + y.exento - (x.gravado + x.exento)).map((c) => ({ fuente: `${l.fuente}:${c.concepto}`, etiqueta: c.concepto, n: c.n, recibiste: c.gravado + c.exento, no_paga: c.exento, si_paga: c.gravado })) : [{ fuente: l.fuente, etiqueta: l.etiqueta, n: l.n, recibiste: l.gravado + l.exento, no_paga: l.exento, si_paga: l.gravado }]))
    .filter((f) => f.recibiste !== 0 || f.n > 0);
  const ultimo = a.lineas.filter((l) => ids.has(l.regimen)).map((l) => l.ultima_fecha ?? "").sort().at(-1) || null;
  const firmeza: Firmeza[] = [];
  if (a.hoy <= `${ejercicio}-12-31`) firmeza.push({ clave: "abierto", titulo: `${ejercicio} sigue abierto`, detalle: `${ultimo ? `Tienes ingresos hasta el ${fechaEs(ultimo)}. ` : ""}Lo que todavía no llega no se proyecta: el resultado cambia con cada recibo nuevo.` });
  else if (ultimo && ultimo < `${ejercicio}-12-15`) firmeza.push({ clave: "recibos", titulo: "Tus recibos llegan hasta " + fechaEs(ultimo), detalle: "Si te pagaron después, falta cargarlo." });
  if (marcas.includes("intereses")) firmeza.push({ clave: "intereses", titulo: "Intereses sin constancia", detalle: "No cuentan hasta que cargues la constancia de tu banco; la da antes del 15 de febrero." });
  const anuales = reglasAnuales(a.parametros, ejercicio);
  const porPublicar = (["devolucion_automatica", "correccion_de_recibos", "limite_para_declarar", "limite_para_efirma"] as const).filter((k) => !anuales.has(k)).map((k) => ({ devolucion_automatica: "la devolución automática", correccion_de_recibos: "la corrección de recibos", limite_para_declarar: "desde cuánto se declara", limite_para_efirma: "desde cuánto se pide e.firma" })[k]);
  if (porPublicar.length) firmeza.push({ clave: "reglas", titulo: `Reglas de ${ejercicio} por publicarse`, detalle: `Falta lo del SAT: ${porPublicar.join(", ")}.` });
  e.avisos.forEach((t, i) => firmeza.push({ clave: `aviso:${i}`, titulo: t, detalle: "" }));
  const avisos = [...e.avisos];
  for (const [m, texto] of [["intereses", "Dijiste que tuviste intereses: si no los cargaste, el estimado no los cuenta"], ["otro_patron", "Dijiste que tuviste otro patrón: si no cargaste sus recibos, el estimado sale bajo"], ["otros_ingresos", "Dijiste que tuviste otros ingresos: si no los cargaste, el estimado sale bajo"]] as const) if (marcas.includes(m)) avisos.push(texto);
  if (e.regimenes.some((r) => r.metodo !== "tarifa_anual" && r.ingresos > 0)) avisos.push("Tienes ingresos de un régimen que no va en la tarifa anual: esta pantalla solo cubre los que sí.");

  const revisar: PorRevisar[] = [
    { clave: "contrasena", titulo: "Contraseña del SAT vigente", detalle: "La revisas tú allá. Aquí no se escribe", manual: true, monto: null },
    { clave: "efirma", titulo: "e.firma vigente", detalle: efirma === null ? "Se pide para devoluciones grandes; el monto lo publica el SAT cada año" : "La piden si te regresan más de", manual: true, monto: efirma },
  ];
  if (!calculable || e.saldo?.sentido !== "a_cargo") revisar.push({ clave: "cuenta", titulo: "Cuenta a tu nombre", detalle: "Con su CLABE de 18 dígitos, para el depósito", manual: true, monto: null });
  if (marcas.includes("intereses")) revisar.push({ clave: "constancia_de_intereses", titulo: "Constancia de intereses", detalle: "La da tu banco antes del 15 de febrero", manual: true, monto: null });
  if (!aparte) e.faltan.forEach((f, i) => revisar.push({ clave: `falta:${i}`, titulo: f.que, detalle: f.como, manual: false, monto: null }));
  if (!aparte) e.avisos.forEach((t, i) => revisar.push({ clave: `aviso:${i}`, titulo: t, detalle: "", manual: false, monto: null }));

  const por = a.presentada;
  const nombres: [keyof Cifras, string][] = [["acumulable", "Ingresos acumulables"], ["deducciones", "Deducciones personales"], ["tarifa", "ISR conforme a la tarifa"], ["retenido", "ISR retenido"], ["saldo", "Impuesto"]];
  const comparacion = por ? nombres.map(([k, nombre]) => ({ clave: k, nombre, nodo: por.nodo?.[k] ?? null, sat: k === "saldo" ? por.sat_saldo : (por.sat?.[k] ?? null) })) : [];
  const comparables = comparacion.filter((c) => c.nodo !== null && c.sat !== null);

  return {
    ejercicio,
    estado: por ? "presentada" : aparte ? "aparte" : calculable ? "con_resultado" : "sin_resultado",
    faltan: aparte ? [] : e.faltan,
    avisos,
    firmeza,
    toca: { veredicto, razones, limite },
    ganaste: calculable ? { filas, total: { recibiste: ingresoAnual, no_paga: exento, si_paga: ingresoAnual - exento } } : null,
    restas: calculable ? { por_tipo: e.deducciones.por_tipo, capturado: e.deducciones.capturado, aplicado: e.deducciones.aplicado, sobre_el_tope: e.deducciones.sobre_el_tope, tope_global: e.deducciones.tope_global } : null,
    pagaste: calculable && e.saldo ? { retenido: e.saldo.retenido, pagos: e.saldo.pagos } : null,
    sales: calculable && e.saldo && cifras ? { sentido: e.saldo.sentido, saldo: Math.abs(e.saldo.neto), impuesto: e.saldo.impuesto, exento, deducciones: cifras.deducciones, base_gravable: e.pasos.find((p) => p.clave === "base")?.monto ?? 0, retenido: e.saldo.retenido } : null,
    portal: cifras
      ? [
          { clave: "ingreso_anual", nombre: "Ingreso anual", monto: ingresoAnual },
          { clave: "exentos", nombre: "Ingresos exentos", monto: exento },
          { clave: "acumulables", nombre: "Ingresos acumulables", monto: cifras.acumulable },
          { clave: "deducciones", nombre: "Deducciones personales", monto: cifras.deducciones },
          { clave: "retenido", nombre: "ISR retenido", monto: cifras.retenido },
          { clave: "saldo", nombre: cifras.saldo > 0 ? "Impuesto a cargo" : cifras.saldo < 0 ? "Impuesto a favor" : "Sin saldo", monto: Math.abs(cifras.saldo) },
        ]
      : null,
    revisar,
    completos: [true, calculable, calculable, calculable, calculable, revisar.every((r) => r.manual)],
    presentada: por ? { registro: por, comparacion, coincide: comparables.length ? comparables.every((c) => c.nodo === c.sat) : null } : null,
  };
}

export { sentidoDe };
