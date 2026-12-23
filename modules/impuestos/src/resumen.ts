import { type Summaries, type SummarySource } from "@nodo/blocks";
import { centsToPesos, normalizeConcept } from "@nodo/core";
import { type Estimado, type Faltante, estimar, perfilVigente, reglasVigentes } from "./calculos.ts";
import type { Datos } from "./leer.ts";
import type { Origen, SinAsignar } from "./origen.ts";

// Lo que la página muestra y lo que lee un agente, ya calculado y siempre como estimado: lo que la persona cargó, no asesoría fiscal.

export const AVISO = "Es un estimado con lo que cargaste: no es asesoría fiscal ni una declaración. Compáralo con tus constancias y consulta a quien lleve tus impuestos.";

export interface LineaConNombre {
  fuente: string;
  etiqueta: string;
  de: "trabajo" | "finanzas";
  regimen: string;
  regimen_nombre: string;
  n: number;
  bruto: number;
  gravado: number;
  exento: number;
  retenido: number;
}
export interface Resumen {
  hoy: string;
  ejercicio: number;
  aviso: string;
  /** Los ejercicios con reglas, deducciones o pagos cargados. */
  ejercicios_con_datos: number[];
  perfil: { desde_ejercicio: number; regimenes: string[]; rfc: string | null; presenta_anual: string | null } | null;
  de_donde_se_lee: { finanzas: string | null; trabajo: string | null };
  ingresos: { por_fuente: LineaConNombre[]; gravado: number; exento: number; retenido: number; sin_asignar: SinAsignar[] };
  deducciones: Estimado["deducciones"] & { registradas: number; retiro_de_finanzas: { monto: number; n: number } | null };
  pagos: { retenciones: number; pagos: number; registrados: number };
  estimado: Estimado;
  documentos: number;
  /** Lo que la persona tiene en sus catálogos, para ofrecerlo al capturar. */
  catalogo: { regimenes: string[]; tipos_de_deduccion: { nombre: string; entra_al_tope: boolean | null }[]; /** De qué año es la UMA con que se calcula; null si no hay. */ uma_de: number | null };
}

const suma = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export function calcularResumen(datos: Datos, origen: Origen, ejercicio: number, hoy: string, acumulableAnterior: number | null = null): Resumen {
  const nombre = (id: string) => datos.regimenes.find((r) => r.id === id)?.d.nombre ?? "Régimen archivado";
  const e = estimar({ ejercicio, datos, lineas: origen.lineas, retiro: origen.retiro, umaDeFinanzas: origen.uma_de_finanzas, acumulableAnterior, faltanDelOrigen: origen.faltan, avisosDelOrigen: origen.avisos });
  const p = perfilVigente(datos.perfiles, ejercicio);
  const uma_de = origen.uma_de_finanzas !== null ? ejercicio : (reglasVigentes(datos.parametros, ejercicio).find((x) => x.d.clase === "uma")?.d.ejercicio ?? null);
  const por_fuente = origen.lineas.map((l) => ({ ...l, regimen_nombre: nombre(l.regimen) }));
  const delAnio = datos.pagos.filter((x) => x.d.ejercicio === ejercicio);
  const ejercicios = new Set<number>([...datos.parametros.map((x) => x.d.ejercicio), ...datos.deducciones.map((x) => x.d.ejercicio), ...datos.pagos.map((x) => x.d.ejercicio)]);
  return {
    hoy,
    ejercicio,
    aviso: AVISO,
    ejercicios_con_datos: [...ejercicios].filter((x) => x > 0).sort((a, b) => a - b),
    perfil: p ? { desde_ejercicio: p.d.desde_ejercicio, regimenes: p.d.regimenes, rfc: p.d.rfc, presenta_anual: p.d.presenta_anual } : null,
    de_donde_se_lee: { finanzas: origen.finanzas?.nombre ?? null, trabajo: origen.trabajo?.nombre ?? null },
    ingresos: { por_fuente, gravado: suma(por_fuente.map((l) => l.gravado)), exento: suma(por_fuente.map((l) => l.exento)), retenido: suma(por_fuente.map((l) => l.retenido)), sin_asignar: origen.sin_asignar },
    deducciones: { ...e.deducciones, registradas: datos.deducciones.filter((d) => d.d.ejercicio === ejercicio).length, retiro_de_finanzas: origen.retiro },
    pagos: { retenciones: suma(delAnio.filter((x) => x.d.tipo === "retencion").map((x) => x.d.monto)), pagos: suma(delAnio.filter((x) => x.d.tipo !== "retencion").map((x) => x.d.monto)), registrados: delAnio.length },
    estimado: e,
    documentos: suma(Object.values(datos.documentos)),
    catalogo: { regimenes: datos.regimenes.map((r) => r.d.nombre), tipos_de_deduccion: datos.tipos.map((t) => ({ nombre: t.d.nombre, entra_al_tope: t.d.entra_al_tope })), uma_de },
  };
}

const DINERO = new Set(["ingresos", "bruto", "gravado", "exento", "retenido", "deducciones", "base", "impuesto", "capturado", "tope", "aplicado", "tope_global", "sobre_el_tope", "neto", "pagos", "monto", "total", "retenciones", "limite_inferior", "cuota_fija", "recibiste", "no_paga", "si_paga", "llevas", "caben", "de_mas", "valor", "uma", "saldo", "nodo", "sat", "sat_saldo", "acumulable", "tarifa", "base_gravable", "exento", "limite"]);
/** Los centavos de un resumen pasan a pesos exactos, como los reciben y devuelven las acciones. */
export function enPesos(valor: unknown, clave = ""): unknown {
  if (Array.isArray(valor)) return valor.map((v) => enPesos(v, clave));
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, enPesos(v, k)]));
  return DINERO.has(clave) && typeof valor === "number" ? centsToPesos(valor) : valor;
}

// ---------- lo que leen los bloques con «resumen» ----------

const columna = (campo: string, etiqueta: string, tipo: "texto" | "dinero" | "fecha" | "numero") => ({ campo, etiqueta, tipo });
type Fila = { registro: string; version: number; valores: Record<string, unknown> };
const tabla = (columnas: ReturnType<typeof columna>[], filas: Fila[]): SummarySource => ({ tabla: { columnas, filas } });
const cifra = (valor: number | null, formato: "dinero" | "numero" = "numero", nota?: string): SummarySource => ({ cifra: { valor, formato, ...(formato === "dinero" ? { moneda: "MXN" } : {}), ...(nota ? { nota } : {}) } });

/** Las cifras y tablas de los tableros. Lo que no se puede decir todavía va en blanco (null): un cero diría algo que no se sabe. */
export function paraBloques(r: Resumen): Summaries {
  const e = r.estimado;
  const hayLineas = r.ingresos.por_fuente.length > 0;
  const fuentes: Record<string, () => SummarySource> = {
    saldo_estimado: () => cifra(e.saldo ? Math.abs(e.saldo.neto) : null, "dinero", e.saldo ? (e.saldo.sentido === "a_cargo" ? "A cargo (estimado)" : e.saldo.sentido === "a_favor" ? "A favor (estimado)" : "Sin saldo (estimado)") : undefined),
    impuesto_estimado: () => cifra(e.saldo ? e.saldo.impuesto : null, "dinero"),
    ingresos: () => cifra(hayLineas ? r.ingresos.gravado : null, "dinero"),
    retenido: () => cifra(hayLineas ? r.ingresos.retenido + r.pagos.retenciones : null, "dinero"),
    deducciones_aplicadas: () => cifra(r.deducciones.capturado > 0 ? r.deducciones.aplicado : null, "dinero"),
    documentos_n: () => cifra(r.documentos > 0 ? r.documentos : null, "numero"),
    faltan_n: () => cifra(e.faltan.length, "numero"),
    fuentes: () =>
      tabla(
        [columna("fuente", "Fuente", "texto"), columna("regimen", "Régimen", "texto"), columna("ingresos", "Ingresos", "dinero"), columna("retenido", "Retenido", "dinero")],
        r.ingresos.por_fuente.map((l) => ({ registro: l.fuente, version: 1, valores: { fuente: l.etiqueta, regimen: l.regimen_nombre, ingresos: l.gravado, retenido: l.retenido, moneda: "MXN" } })),
      ),
    faltan: () => tabla([columna("que", "Falta", "texto"), columna("como", "Cómo", "texto")], e.faltan.map((f: Faltante, i) => ({ registro: `falta-${i}`, version: 1, valores: { que: f.que, como: f.como } }))),
    sin_asignar: () =>
      tabla(
        [columna("valor", "Procedencia en Finanzas", "texto"), columna("total", "Ingresos", "dinero"), columna("n", "Movimientos", "numero")],
        r.ingresos.sin_asignar.map((s) => ({ registro: s.valor, version: 1, valores: { valor: s.valor, total: s.total, n: s.n, moneda: "MXN" } })),
      ),
    // cada tipo de deducción contra su tope; el último renglón es el tope global
    deduccion_tope: () => {
      const filas: Fila[] = r.deducciones.por_tipo.filter((t) => t.tope !== null).map((t, i) => ({ registro: `tipo-${i}`, version: 1, valores: { nombre: t.nombre, aplicado: t.aplicado, tope: t.tope, moneda: "MXN" } }));
      if (r.deducciones.tope_global !== null) filas.push({ registro: "global", version: 1, valores: { nombre: "Tope global", aplicado: Math.min(r.deducciones.aplicado, r.deducciones.tope_global), tope: r.deducciones.tope_global, moneda: "MXN" } });
      return tabla([columna("nombre", "Qué", "texto"), columna("aplicado", "Aplicado", "dinero"), columna("tope", "Tope", "dinero")], filas);
    },
    deducciones_por_tipo: () => tabla([columna("nombre", "Tipo", "texto"), columna("total", "Capturado", "dinero")], r.deducciones.por_tipo.map((t, i) => ({ registro: `tipo-${i}`, version: 1, valores: { nombre: t.nombre, total: t.capturado, moneda: "MXN" } }))),
    ingresos_por_regimen: () => {
      const por = new Map<string, number>();
      for (const l of r.ingresos.por_fuente) por.set(l.regimen_nombre, (por.get(l.regimen_nombre) ?? 0) + l.gravado);
      return tabla([columna("nombre", "Régimen", "texto"), columna("total", "Ingresos", "dinero")], [...por].map(([nombre, total]) => ({ registro: nombre, version: 1, valores: { nombre, total, moneda: "MXN" } })));
    },
  };
  return (clave) => {
    const f = fuentes[clave];
    if (!f) throw new Error(`Impuestos no tiene un resumen «${clave}»; los hay: ${Object.keys(fuentes).join(", ")}`);
    return f();
  };
}

// ---------- validar ----------

export interface Aviso {
  mensaje: string;
  registro?: string;
}
export function validar(datos: Datos, origen: Origen, ejercicio: number): { errores: Aviso[]; avisos: Aviso[] } {
  const errores: Aviso[] = [];
  const avisos: Aviso[] = [];
  const nombre = (id: string) => datos.regimenes.find((r) => r.id === id)?.d.nombre ?? null;
  const p = perfilVigente(datos.perfiles, ejercicio);
  for (const per of datos.perfiles) {
    for (const n of per.d.regimenes) if (!datos.regimenes.some((r) => normalizeConcept(r.d.nombre) === normalizeConcept(n))) errores.push({ mensaje: `el perfil desde ${per.d.desde_ejercicio} nombra «${n}», que ya no está en el catálogo de regímenes`, registro: per.id });
    if (per.d.rfc && !/^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/.test(per.d.rfc.toUpperCase())) avisos.push({ mensaje: `el RFC del perfil desde ${per.d.desde_ejercicio} no tiene la forma de un RFC (12 o 13 caracteres): revísalo`, registro: per.id });
  }
  if (p && p.d.presenta_anual === null) avisos.push({ mensaje: "el perfil no dice si presentas declaración anual", registro: p.id });
  for (const f of datos.fuentes) {
    if (nombre(f.d.regimen) === null) errores.push({ mensaje: "una fuente de ingreso apunta a un régimen que ya no está", registro: f.id });
    else if (p && !p.d.regimenes.some((n) => normalizeConcept(n) === normalizeConcept(nombre(f.d.regimen)!))) avisos.push({ mensaje: `la fuente «${f.d.valor ?? "nómina"}» va a «${nombre(f.d.regimen)}», que no está en tu perfil de ${ejercicio}`, registro: f.id });
  }
  const nominas = datos.fuentes.filter((f) => f.d.tipo === "nomina");
  if (nominas.some((f) => !f.d.valor) && nominas.some((f) => f.d.valor)) avisos.push({ mensaje: "hay una fuente de nómina para todos los empleos y otras por empleo: la de todos toma solo los empleos que no tienen la suya" });
  const delEjercicio = reglasVigentes(datos.parametros, ejercicio);
  if (p) for (const n of p.d.regimenes) {
    const r = datos.regimenes.find((x) => normalizeConcept(x.d.nombre) === normalizeConcept(n));
    if (r && !delEjercicio.some((x) => x.d.clase === "regimen" && x.d.regimen === r.id)) avisos.push({ mensaje: `«${n}» no tiene cargado cómo se calcula en ${ejercicio}`, registro: r.id });
  }
  for (const x of delEjercicio.filter((y) => y.d.clase === "tarifa" || (y.d.clase === "regimen" && y.d.metodo?.startsWith("tabla")))) {
    const filas = datos.tramos.filter((t) => t.d.parametro === x.id).sort((a, b) => a.d.orden - b.d.orden);
    if (!filas.length) errores.push({ mensaje: `la regla de ${x.d.ejercicio} necesita sus tramos y no tiene ninguno`, registro: x.id });
    else if (filas[0]!.d.limite_inferior > 1) avisos.push({ mensaje: `la tabla de ${x.d.ejercicio} empieza en $${centsToPesos(filas[0]!.d.limite_inferior)}: una base menor no tendría fila`, registro: x.id });
    for (let i = 1; i < filas.length; i++) if (filas[i]!.d.limite_inferior <= filas[i - 1]!.d.limite_inferior) errores.push({ mensaje: "una tabla tiene los límites fuera de orden", registro: x.id });
  }
  for (const x of delEjercicio) if (!x.d.fundamento && !x.d.fuente) avisos.push({ mensaje: `una regla de ${x.d.ejercicio} no dice su fundamento ni su fuente`, registro: x.id });
  for (const d of datos.deducciones) {
    if (!d.d.comprobante) avisos.push({ mensaje: `la deducción «${d.d.concepto}» no tiene comprobante`, registro: d.id });
    if (d.d.fecha.slice(0, 4) !== String(d.d.ejercicio)) avisos.push({ mensaje: `la deducción «${d.d.concepto}» es de ${d.d.fecha} y se cuenta en ${d.d.ejercicio}`, registro: d.id });
  }
  for (const s of origen.sin_asignar) avisos.push({ mensaje: `${s.n} ${s.n === 1 ? "ingreso de Finanzas con procedencia" : "ingresos de Finanzas con procedencia"} «${s.valor}» por $${centsToPesos(s.total)} ${s.n === 1 ? "no va" : "no van"} a ningún régimen: ${s.n === 1 ? "asígnalo" : "asígnalos"} con «asignar_fuente» si son ingresos fiscales` });
  return { errores, avisos: [...avisos, ...origen.avisos.map((mensaje) => ({ mensaje }))] };
}
