import { type ConfigDeFondo, DomainError, normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { type Ausencia, type Cobro, type Empleo, type EstadoDeTurno, type Festivo, type Horario, type Regla, type Tarifa, type TipoDeDia, type TipoDePeriodo, type Turno, DIAS, turnosSupuestos } from "./calculos.ts";
import { CLASES_DE_CONCEPTO, ESTADOS_DE_TURNO, GRUPOS_DE_CONCEPTO, ORIGENES_DE_RECIBO, PERIODOS, TIPOS_DE_DIA, TIPOS_DE_NOMINA, TIPOS_DE_REGLA, coleccionesDeNomina, coleccionesDeTareas, coleccionesDeTurnos } from "./esquema.ts";

// Leer lo vivo de un área de Trabajo. Todo pasa por la transacción de quien llama: la seguridad por filas decide qué se ve.
// Una vida de turnos son unos cientos de registros al año; sumar en cada lectura no cuesta.

export interface Reg<T> {
  id: string;
  version: number;
  d: T;
}
export type TurnoD = Turno & { moneda: string; hora_estimada: boolean; origen: string | null; nota: string | null };
export type CobroD = Cobro & { moneda: string; periodo_hasta: string | null; nota: string | null };
export type AusenciaD = Ausencia & { goce: boolean | null; notas: string | null };
export type FestivoD = Festivo & { nombre: string };
export interface ProyectoD {
  nombre: string;
  cliente: string | null;
  estado: string;
  entrega: string | null;
}
export interface TareaD {
  tarea: string;
  proyecto: string | null;
  estado: string;
  prioridad: string | null;
  vence: string | null;
  nota: string | null;
}

export type ClaseDeConcepto = (typeof CLASES_DE_CONCEPTO)[number];
export type GrupoDeConcepto = (typeof GRUPOS_DE_CONCEPTO)[number];
export interface TipoDeConceptoD {
  clase: ClaseDeConcepto;
  clave: string;
  nombre: string;
  oficial: string | null;
  grupo: GrupoDeConcepto | null;
}
export interface ReciboD {
  empleo: string;
  periodo_desde: string;
  periodo_hasta: string;
  fecha_pago: string;
  dias_pagados: number | null;
  total_percepciones: number;
  total_deducciones: number;
  total_otros_pagos: number;
  neto: number;
  moneda: string;
  folio_fiscal: string | null;
  tipo_nomina: (typeof TIPOS_DE_NOMINA)[number];
  origen: (typeof ORIGENES_DE_RECIBO)[number];
  periodicidad: string | null;
  salario_base_cotizacion: number | null;
  salario_diario_integrado: number | null;
  ingreso_finanzas: string | null;
  nota: string | null;
}
export interface ConceptoD {
  recibo: string;
  clase: ClaseDeConcepto;
  tipo: string;
  clave: string | null;
  concepto: string;
  grupo: GrupoDeConcepto | null;
  gravado: number | null;
  exento: number | null;
  importe: number;
  moneda: string;
}

export interface FondoD extends ConfigDeFondo {
  empleo: string;
  base: string | null;
  moneda: string;
  nota: string | null;
}
export interface EntregaD {
  empleo: string;
  fecha: string;
  monto: number;
  moneda: string;
  ingreso_finanzas: string | null;
  cuenta_destino: string | null;
  nota: string | null;
}

export interface ParametroD {
  ejercicio: number;
  clase: string;
  monto: number;
  moneda: string;
  fundamento: string | null;
  fuente: string | null;
  comprobado_el: string | null;
  nota: string | null;
}
export interface RepartoD {
  empleo: string;
  ejercicio: number;
  a_repartir: number | null;
  dias_todos: number | null;
  sueldos_todos: number | null;
  mis_dias: number | null;
  mi_sueldo: number | null;
  confianza: boolean;
  sindicalizado_max_diario: number | null;
  promedio_3_anios: number | null;
  patron: "empresa" | "persona";
  moneda: string;
  nota: string | null;
}

export interface Datos {
  area: string;
  colecciones: Record<string, string>;
  partes: { turnos: boolean; tareas: boolean; nomina: boolean };
  zona: string;
  empleos: Reg<Empleo>[];
  tarifas: Reg<Tarifa>[];
  reglas: Reg<Regla>[];
  horarios: Reg<Horario>[];
  turnos: Reg<TurnoD>[];
  pagos: Reg<CobroD>[];
  ausencias: Reg<AusenciaD>[];
  festivos: Reg<FestivoD>[];
  proyectos: Reg<ProyectoD>[];
  tareas: Reg<TareaD>[];
  tipos: Reg<TipoDeConceptoD>[];
  recibos: Reg<ReciboD>[];
  conceptos: Reg<ConceptoD>[];
  fondos: Reg<FondoD>[];
  entregas: Reg<EntregaD>[];
  parametros: Reg<ParametroD>[];
  repartos: Reg<RepartoD>[];
}

/** Las colecciones del módulo en un área, por clave. Sin ninguna de las dos partes completas, el área no es de Trabajo. */
export async function coleccionesDe(tx: Tx, area: string): Promise<{ mapa: Record<string, string>; partes: Datos["partes"] }> {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'trabajo' and not archived", [area]);
  const mapa = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  const partes = { turnos: Object.keys(coleccionesDeTurnos).every((k) => mapa[k]), tareas: Object.keys(coleccionesDeTareas).every((k) => mapa[k]), nomina: Object.keys(coleccionesDeNomina).every((k) => mapa[k]) };
  // la nómina cuelga de los empleos: sin la parte de turnos no cuenta como un área de Trabajo
  if (!partes.turnos && !partes.tareas) throw new DomainError("invalido", "esa área no es del módulo Trabajo: créala con «crear_trabajo» o tráele lo de otra área con «traer_a_trabajo»", { convertir: true });
  return { mapa, partes };
}

const t = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const c = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const FECHA = (v: unknown): string => (typeof v === "string" ? v : "");

const enumDe = <T extends string>(lista: readonly T[], v: unknown, defecto: T): T => ((lista as readonly string[]).includes(v as string) ? (v as T) : defecto);
const enumONull = <T extends string>(lista: readonly T[], v: unknown): T | null => ((lista as readonly string[]).includes(v as string) ? (v as T) : null);

/** «Miércoles» o «sabado» como el número del día (domingo es 0); lo que no se entiende se ignora. */
export const diasComoNumeros = (v: unknown): number[] => {
  const limpio = DIAS.map((d) => normalizeConcept(d));
  return (Array.isArray(v) ? v : []).flatMap((x) => {
    const i = typeof x === "string" ? limpio.indexOf(normalizeConcept(x)) : -1;
    return i < 0 ? [] : [i];
  });
};

/** Todo lo vivo del área. */
export async function leer(tx: Tx, area: string, ahora = Date.now()): Promise<Datos> {
  const { mapa, partes } = await coleccionesDe(tx, area);
  const { rows } = await tx.query("select id, collection_id, version, data from records where area_id = $1 and not archived and collection_id = any($2::uuid[]) order by id limit 50001", [area, Object.values(mapa)]);
  if (rows.length > 50_000) throw new DomainError("limite", "el área tiene más de 50 000 registros vivos: archiva lo viejo");
  const clave = new Map(Object.entries(mapa).map(([k, id]) => [id, k]));
  const datos: Datos = { area, colecciones: mapa, partes, zona: await zonaDe(tx), empleos: [], tarifas: [], reglas: [], horarios: [], turnos: [], pagos: [], ausencias: [], festivos: [], proyectos: [], tareas: [], tipos: [], recibos: [], conceptos: [], fondos: [], entregas: [], parametros: [], repartos: [] };
  for (const r of rows) {
    const d = r.data as Record<string, unknown>;
    const reg = <T>(x: T): Reg<T> => ({ id: r.id, version: r.version, d: x });
    switch (clave.get(r.collection_id)) {
      case "empleos":
        datos.empleos.push(reg({ id: r.id, nombre: String(d.nombre ?? ""), moneda: String(d.moneda ?? "MXN"), periodo: (PERIODOS as readonly string[]).includes(d.periodo_pago as string) ? (d.periodo_pago as TipoDePeriodo) : null, ancla: t(d.ancla_pago), dias_para_pago: n(d.dias_para_pago) ?? 0, ingreso: t(d.ingreso), vacaciones_dias: n(d.vacaciones_dias), aguinaldo_dias: n(d.aguinaldo_dias), prima_vacacional: n(d.prima_vacacional), hasta: t(d.hasta), jornada_horas: n(d.jornada_horas), medio_dia_horas: n(d.medio_dia_horas), sueldo_periodo: n(d.sueldo_periodo), bono_por_dia: n(d.bono_por_dia), fondo_cuenta: t(d.fondo_cuenta) }));
        break;
      case "tarifas":
        datos.tarifas.push(reg({ empleo: String(d.empleo ?? ""), desde: FECHA(d.desde), hasta: t(d.hasta), por_hora: c(d.por_hora) }));
        break;
      case "reglas":
        datos.reglas.push(reg({ id: r.id, empleo: String(d.empleo ?? ""), tipo: TIPOS_DE_REGLA[String(d.tipo)] ?? "semana", desde_horas: n(d.desde_horas), hasta_horas: n(d.hasta_horas), multiplicador: n(d.multiplicador), recargo: n(d.recargo), dias: diasComoNumeros(d.dias), desde_hora: t(d.desde_hora), hasta_hora: t(d.hasta_hora), vigente_desde: t(d.vigente_desde), vigente_hasta: t(d.vigente_hasta) }));
        break;
      case "horarios":
        datos.horarios.push(reg({ id: r.id, empleo: String(d.empleo ?? ""), nombre: String(d.nombre ?? ""), dias: diasComoNumeros(d.dias), entrada: String(d.entrada ?? ""), salida: String(d.salida ?? ""), descanso_min: n(d.descanso_min) ?? 0, desde: t(d.desde), hasta: t(d.hasta) }));
        break;
      case "turnos":
        datos.turnos.push(reg({ id: r.id, empleo: String(d.empleo ?? ""), fecha: FECHA(d.fecha), entrada: String(d.entrada ?? ""), salida: t(d.salida), descanso_min: n(d.descanso_min) ?? 0, estado: ((ESTADOS_DE_TURNO as readonly string[]).includes(d.estado as string) ? d.estado : "Trabajado") as EstadoDeTurno, propinas: c(d.propinas), bono: c(d.bono), moneda: String(d.moneda ?? "MXN"), hora_estimada: d.hora_estimada === true, tipo_dia: (TIPOS_DE_DIA as readonly string[]).includes(d.tipo_dia as string) ? (d.tipo_dia as TipoDeDia) : null, origen: t(d.origen), nota: t(d.nota) }));
        break;
      case "pagos":
        datos.pagos.push(reg({ empleo: String(d.empleo ?? ""), fecha: FECHA(d.fecha), monto: c(d.monto), descuentos: c(d.descuentos), moneda: String(d.moneda ?? "MXN"), periodo_desde: t(d.periodo_desde), periodo_hasta: t(d.periodo_hasta), nota: t(d.nota) }));
        break;
      case "ausencias":
        datos.ausencias.push(reg({ empleo: t(d.empleo), tipo: String(d.tipo ?? "Otro"), desde: FECHA(d.desde), hasta: FECHA(d.hasta), dias: n(d.dias), estado: t(d.estado), goce: typeof d.goce === "boolean" ? d.goce : null, notas: t(d.notas) }));
        break;
      case "festivos":
        datos.festivos.push(reg({ empleo: t(d.empleo), fecha: FECHA(d.fecha), nombre: String(d.nombre ?? ""), medio_dia: d.medio_dia === true, tipo: t(d.tipo) }));
        break;
      case "tipos_de_concepto":
        datos.tipos.push(reg({ clase: enumDe(CLASES_DE_CONCEPTO, d.clase, "percepcion"), clave: String(d.clave ?? ""), nombre: String(d.nombre ?? ""), oficial: t(d.oficial), grupo: enumONull(GRUPOS_DE_CONCEPTO, d.grupo) }));
        break;
      case "recibos":
        datos.recibos.push(reg({ empleo: String(d.empleo ?? ""), periodo_desde: FECHA(d.periodo_desde), periodo_hasta: FECHA(d.periodo_hasta), fecha_pago: FECHA(d.fecha_pago), dias_pagados: n(d.dias_pagados), total_percepciones: c(d.total_percepciones), total_deducciones: c(d.total_deducciones), total_otros_pagos: c(d.total_otros_pagos), neto: c(d.neto), moneda: String(d.moneda ?? "MXN"), folio_fiscal: t(d.folio_fiscal), tipo_nomina: enumDe(TIPOS_DE_NOMINA, d.tipo_nomina, "ordinaria"), origen: enumDe(ORIGENES_DE_RECIBO, d.origen, "capturado"), periodicidad: t(d.periodicidad), salario_base_cotizacion: n(d.salario_base_cotizacion), salario_diario_integrado: n(d.salario_diario_integrado), ingreso_finanzas: t(d.ingreso_finanzas), nota: t(d.nota) }));
        break;
      case "conceptos":
        datos.conceptos.push(reg({ recibo: String(d.recibo ?? ""), clase: enumDe(CLASES_DE_CONCEPTO, d.clase, "percepcion"), tipo: String(d.tipo ?? ""), clave: t(d.clave), concepto: String(d.concepto ?? ""), grupo: enumONull(GRUPOS_DE_CONCEPTO, d.grupo), gravado: n(d.gravado), exento: n(d.exento), importe: c(d.importe), moneda: String(d.moneda ?? "MXN") }));
        break;
      case "fondos_de_ahorro":
        datos.fondos.push(reg({ empleo: String(d.empleo ?? ""), desde: FECHA(d.desde), hasta: t(d.hasta), porcentaje_trabajador: n(d.porcentaje_trabajador), empresa_iguala: d.empresa_iguala === true, porcentaje_empresa: n(d.porcentaje_empresa), base: t(d.base), tope_anual: n(d.tope_anual), moneda: String(d.moneda ?? "MXN"), entrega_mes: n(d.entrega_mes), entrega_dia: n(d.entrega_dia), nota: t(d.nota) }));
        break;
      case "entregas_de_fondo":
        datos.entregas.push(reg({ empleo: String(d.empleo ?? ""), fecha: FECHA(d.fecha), monto: c(d.monto), moneda: String(d.moneda ?? "MXN"), ingreso_finanzas: t(d.ingreso_finanzas), cuenta_destino: t(d.cuenta_destino), nota: t(d.nota) }));
        break;
      case "parametros_laborales":
        datos.parametros.push(reg({ ejercicio: c(d.ejercicio), clase: String(d.clase ?? ""), monto: c(d.monto), moneda: String(d.moneda ?? "MXN"), fundamento: t(d.fundamento), fuente: t(d.fuente), comprobado_el: t(d.comprobado_el), nota: t(d.nota) }));
        break;
      case "reparto_utilidades":
        datos.repartos.push(reg({ empleo: String(d.empleo ?? ""), ejercicio: c(d.ejercicio), a_repartir: n(d.a_repartir), dias_todos: n(d.dias_todos), sueldos_todos: n(d.sueldos_todos), mis_dias: n(d.mis_dias), mi_sueldo: n(d.mi_sueldo), confianza: d.confianza === true, sindicalizado_max_diario: n(d.sindicalizado_max_diario), promedio_3_anios: n(d.promedio_3_anios), patron: d.patron === "Persona" ? "persona" : "empresa", moneda: String(d.moneda ?? "MXN"), nota: t(d.nota) }));
        break;
      case "proyectos":
        datos.proyectos.push(reg({ nombre: String(d.nombre ?? ""), cliente: t(d.cliente), estado: String(d.estado ?? "Planeado"), entrega: t(d.entrega) }));
        break;
      case "tareas":
        datos.tareas.push(reg({ tarea: String(d.tarea ?? ""), proyecto: t(d.proyecto), estado: String(d.estado ?? "Por hacer"), prioridad: t(d.prioridad), vence: t(d.vence), nota: t(d.nota) }));
        break;
    }
  }
  // los días de horario sin fichar cuentan solos; ninguna lectura ni cálculo necesita distinguirlos salvo para pintarlos
  const supuestos = turnosSupuestos({ horarios: datos.horarios.map((h) => h.d), turnos: datos.turnos.map((x) => x.d), festivos: datos.festivos.map((f) => f.d), ausencias: datos.ausencias.map((a) => a.d), empleos: datos.empleos.map((e) => e.d), hasta: new Intl.DateTimeFormat("en-CA", { timeZone: datos.zona }).format(new Date(ahora)), ahora, zona: datos.zona });
  for (const s of supuestos) datos.turnos.push({ id: s.id, version: 0, d: { ...s, moneda: datos.empleos.find((e) => e.id === s.empleo)?.d.moneda ?? "MXN", hora_estimada: false, origen: "horario", nota: null } });
  return datos;
}

/** La zona de quien actúa. */
export async function zonaDe(tx: Tx): Promise<string> {
  const { rows } = await tx.query("select timezone from profiles where user_id = app.user_id()");
  return rows[0]?.timezone ?? "UTC";
}
/** Hoy en la zona de quien actúa. */
export async function hoyDe(tx: Tx): Promise<string> {
  return new Intl.DateTimeFormat("en-CA", { timeZone: await zonaDe(tx) }).format(new Date());
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Un registro por su id o por su nombre (sin importar mayúsculas ni acentos); dos con el mismo nombre no se adivinan. */
export function registroDe<T>(lista: Reg<T>[], texto: string, nombre: (d: T) => string, que: string): Reg<T> {
  if (UUID.test(texto)) {
    const por = lista.find((r) => r.id === texto);
    if (por) return por;
  }
  const buscado = normalizeConcept(texto);
  const hallados = lista.filter((r) => normalizeConcept(nombre(r.d)) === buscado);
  if (hallados.length === 1) return hallados[0]!;
  if (hallados.length > 1) throw new DomainError("invalido", `hay ${hallados.length} ${que} que se llaman «${texto}»: manda su id`);
  throw new DomainError("no_existe", `no hay ${que} «${texto}» en esta área; los que hay: ${lista.slice(0, 20).map((r) => nombre(r.d)).join(", ") || "ninguno"}`);
}

/** El empleo que se pide o, si solo hay uno, ese; con varios y sin decir cuál, se pide que se diga. */
export function empleoDe(datos: Datos, texto?: string): Reg<Empleo> {
  if (datos.empleos.length === 0) throw new DomainError("no_existe", "aún no hay empleos en esta área: crea uno con «definir_empleo»");
  if (texto) return registroDe(datos.empleos, texto, (d) => d.nombre, "un empleo");
  const vivos = datos.empleos.filter((e) => !e.d.hasta);
  const candidatos = vivos.length ? vivos : datos.empleos;
  if (candidatos.length === 1) return candidatos[0]!;
  throw new DomainError("invalido", `hay varios empleos (${candidatos.map((e) => e.d.nombre).join(", ")}): di cuál en «empleo»`);
}

/** Los datos del área y el instante de «ahora» (el pedido o el reloj) con el día local de quien actúa: los cálculos no leen el reloj. */
export async function ahoraDe(tx: Tx, area: string, pedido?: string): Promise<{ datos: Datos; ms: number; hoy: string }> {
  const ms = pedido ? Date.parse(pedido) : Date.now();
  const datos = await leer(tx, area, ms);
  return { datos, ms, hoy: new Intl.DateTimeFormat("en-CA", { timeZone: datos.zona }).format(new Date(ms)) };
}
