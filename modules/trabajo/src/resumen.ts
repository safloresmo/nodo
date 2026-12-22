import type { Summaries, SummarySource } from "@nodo/blocks";
import { centsToPesos } from "@nodo/core";
import {
  type Cuenta,
  type Desglose,
  type Empleo,
  type FilaDePeriodo,
  type Periodo,
  type Proximo,
  type TipoDeDia,
  type AguinaldoYVacaciones,
  type Vacaciones,
  aguinaldoYVacaciones,
  aInstante,
  aLocal,
  cuenta as calcularCuenta,
  diasEntre,
  domingoDe,
  filasDePeriodos,
  lunesDe,
  minutosBrutos,
  minutosNetos,
  pagarTurnos,
  periodoDeEmpleo,
  sueldoAcumulado,
  sueldoDelPeriodo,
  promedioPorHora,
  proximoTurno,
  sumar,
  sumarDias,
  tipoDeDia,
  vacaciones as calcularVacaciones,
} from "./calculos.ts";
import { cifra, columna, corta, tabla } from "./bloques-comun.ts";
import { CATEGORIAS_DE_CALENDARIO } from "./esquema.ts";
import type { Datos } from "./leer.ts";
import { fuentesDeNomina } from "./nomina-bloques.ts";
import { sinHoras } from "./tableros.ts";

// Lo que la página muestra, ya calculado: es el mismo resumen para los bloques del tablero y para los agentes. Todo en
// centavos; las acciones lo pasan a pesos (`enPesos`). Todo lo que depende de nómina es «estimado»: el empleo es quien paga.

export const dinero = (centavos: number, moneda = "MXN"): string => `${centavos < 0 ? "−" : ""}$${(Math.abs(centavos) / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${moneda === "MXN" ? "" : ` ${moneda}`}`;
const horas = (min: number): number => Math.round((min / 60) * 100) / 100;
export const hhmm = (instante: string, zona: string): string => {
  const { msDelDia } = aLocal(Date.parse(instante), zona);
  const m = Math.floor(msDelDia / 60_000);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

export interface ResumenDeEmpleo {
  empleo: string;
  nombre: string;
  moneda: string;
  /** Con sueldo por periodo: se marca el día trabajado, no se ficha. */
  sueldo_fijo: boolean;
  periodo: Periodo & { tipo: string };
  semana: Periodo;
  horas_periodo: number;
  horas_semana: number;
  horas_proyectadas_periodo: number;
  /** Lo que debe pagar el empleo por lo trabajado en el periodo (sin propinas). */
  ganado_periodo: number;
  /** Con propinas: lo que de verdad entró en el periodo. */
  total_periodo: number;
  propinas_periodo: number;
  proyectado_periodo: number;
  desglose_periodo: { base: number; extra: number; recargos: number; bono: number; propinas: number; sueldo: number };
  /** Horas extra de la semana por multiplicador. */
  tramos_semana: { multiplicador: number; horas: number }[];
  promedio_hora_real: number | null;
  turnos_sin_tarifa: number;
  pago_esperado: { fecha: string; monto: number; periodo_desde: string; estimado: true } | null;
  cuenta: Cuenta;
  periodos: FilaDePeriodo[];
  vacaciones: Vacaciones | null;
  /** Estimado bruto del aguinaldo y la prima vacacional (opcional: solo se pide con «campos»). */
  aguinaldo_y_vacaciones?: AguinaldoYVacaciones;
}
export interface Resumen {
  hoy: string;
  zona: string;
  partes: { turnos: boolean; tareas: boolean; nomina: boolean };
  /** Sueldo fijo y ningún turno: no hay horas que mostrar. */
  sin_horas: boolean;
  estimado: true;
  moneda_principal: string;
  /** Lo de la moneda principal, sumando los empleos que la usan. */
  totales: { horas_periodo: number; horas_semana: number; ganado_periodo: number; total_periodo: number; proyectado_periodo: number; te_deben: number; adelanto: number; atrasado: number; promedio_hora_real: number | null; vacaciones_restantes: number | null };
  empleos: ResumenDeEmpleo[];
  en_curso: { turno: string; version: number; empleo: string; empleo_nombre: string; desde: string; minutos: number } | null;
  proximo: (Proximo & { empleo_nombre: string; hora_entrada: string; hora_salida: string; cuando: string }) | null;
  /** El turno de hoy que ya empezó y no ha terminado, según lo programado o el horario: mientras dura, «proximo» ya habla del siguiente. */
  turno_de_ahora: { empleo: string; hora_entrada: string; hora_salida: string } | null;
  turnos_de_hoy: { turno: string; empleo: string; fecha: string; empleo_nombre: string; estado: string; supuesto: boolean; descanso_min: number; hora_entrada: string; hora_salida: string | null }[];
  turnos_recientes: { turno: string; version: number; fecha: string; empleo_nombre: string; hora_entrada: string; hora_salida: string | null; tipo_dia: TipoDeDia; horas: number; ganado: number; propinas: number; moneda: string; estado: string; supuesto: boolean }[];
  festivos_proximos: { fecha: string; nombre: string }[];
  tareas: { abiertas: number; vencidas: number; por_estado: Record<string, number>; lista: { tarea: string; version: number; registro: string; proyecto: string | null; estado: string; prioridad: string | null; vence: string | null }[] } | null;
}

/** Lo que le toca a un día trabajado de un empleo con sueldo fijo: el sueldo del periodo entre sus días, más el bono. */
// shortcut: un día con dos turnos muestra el fijo en cada uno; repartirlo por día si alguien parte sus jornadas
const fijoDelDia = (emp: Pick<Empleo, "periodo" | "ancla" | "sueldo_periodo" | "bono_por_dia"> | undefined, fecha: string): number => {
  if (!emp) return 0;
  const p = periodoDeEmpleo(emp, fecha);
  return (emp.sueldo_periodo ?? 0) / (diasEntre(p.hasta, p.desde) + 1) + (emp.bono_por_dia ?? 0);
};

/** Lo que ya traen los recibos extraordinarios de ese año como aguinaldo (percepción 002 del SAT); null si no hay. */
const aguinaldoRegistrado = (datos: Datos, empleo: string, anio: string): number | null => {
  const ids = new Set(datos.recibos.filter((r) => r.d.empleo === empleo && r.d.tipo_nomina === "extraordinaria" && r.d.fecha_pago.startsWith(anio)).map((r) => r.id));
  const monto = datos.conceptos.filter((c) => ids.has(c.d.recibo) && c.d.clase === "percepcion" && c.d.tipo === "002").reduce((a, c) => a + c.d.importe, 0);
  return monto > 0 ? monto : null;
};

/** Hoy es «ahora» (milisegundos) en la zona de quien mira: el resumen no lee el reloj. */
export function calcularResumen(datos: Datos, ahora: number, hoy: string): Resumen {
  const ctx = { zona: datos.zona, ahora, tarifas: datos.tarifas.map((r) => r.d), reglas: datos.reglas.map((r) => r.d), festivos: datos.festivos.map((r) => r.d), empleos: datos.empleos.map((r) => r.d) };
  const trabajados = datos.turnos.filter((t) => t.d.estado === "Trabajado");
  const futuros = datos.turnos.filter((t) => t.d.estado === "Programado" && t.d.salida !== null && Date.parse(t.d.entrada) >= ahora);
  const pago = pagarTurnos(trabajados.map((t) => t.d), ctx);
  const proy = pagarTurnos([...trabajados, ...futuros].map((t) => t.d), ctx);
  const nombreDe = (id: string) => datos.empleos.find((e) => e.id === id)?.d.nombre ?? "Empleo archivado";
  const d0 = (id: string): Desglose => pago.get(id)!;

  const empleos: ResumenDeEmpleo[] = datos.empleos.map((e) => {
    const items = trabajados.filter((t) => t.d.empleo === e.id).map((t) => ({ id: t.id, fecha: t.d.fecha, d: d0(t.id) }));
    const cobros = datos.pagos.filter((p) => p.d.empleo === e.id).map((p) => p.d);
    const p = periodoDeEmpleo(e.d, hoy);
    const semana = { desde: lunesDe(hoy), hasta: domingoDe(hoy) };
    const enP = (x: { fecha: string }) => x.fecha >= p.desde && x.fecha <= p.hasta;
    // sueldo fijo (y su bono por día): una cantidad por periodo que no sale de las horas; 0 sin sueldo ni bono
    const ausencias = datos.ausencias.map((a) => a.d);
    // lo ganado cuenta hasta hoy; lo proyectado, el periodo entero
    const fijoDe = (ts: typeof trabajados, hasta?: string) => (pp: Periodo) => sueldoDelPeriodo(e.d, pp, { turnos: ts.map((t) => t.d), ausencias, hasta });
    const fijo = fijoDe(trabajados, hoy);
    const sueldoP = fijo(p);
    const sueldoProy = fijoDe([...trabajados, ...futuros])(p);
    const delPeriodo = sumar(items.filter(enP).map((x) => x.d));
    const delaSemana = sumar(items.filter((x) => x.fecha >= semana.desde && x.fecha <= semana.hasta).map((x) => x.d));
    const proyectados = sumar([...trabajados, ...futuros].filter((t) => t.d.empleo === e.id && enP(t.d)).map((t) => proy.get(t.id)!));
    const ultimos30 = sumar(items.filter((x) => x.fecha > sumarDias(hoy, -30)).map((x) => x.d));
    // un recibo de nómina ordinario liquida su periodo: con recibo no hace falta anotar el cobro aparte (un cobro anotado
    // manda). Lo que difiera del recibo lo compara «nomina»; aquí solo cuenta que ese periodo ya se pagó.
    const reales = filasDePeriodos(e.d, items, cobros, hoy, 60, fijo);
    const conCobro = new Set(cobros.flatMap((c) => (c.periodo_desde ? [periodoDeEmpleo(e.d, c.periodo_desde).desde] : [])));
    for (const r of datos.recibos) {
      if (r.d.empleo !== e.id || r.d.tipo_nomina !== "ordinaria" || !r.d.periodo_desde) continue;
      const desde = periodoDeEmpleo(e.d, r.d.periodo_desde).desde;
      const fila = reales.find((f) => f.desde === desde);
      if (conCobro.has(desde) || !fila || fila.ganado <= 0) continue;
      conCobro.add(desde);
      cobros.push({ empleo: e.id, fecha: r.d.fecha_pago ?? fila.hasta, monto: fila.ganado, descuentos: 0, moneda: e.d.moneda, periodo_desde: desde, periodo_hasta: fila.hasta, nota: null } as (typeof cobros)[number]);
    }
    const todas = filasDePeriodos(e.d, items, cobros, hoy, 60, fijo);
    const filas = todas.slice(0, 8);
    const ganadoTotal = items.reduce((a, x) => a + x.d.ganado, 0) + sueldoAcumulado(e.d, hoy, { turnos: trabajados.map((t) => t.d), ausencias });
    const proximoPago = [...todas]
      .filter((f) => (f.estado === "Por cobrar" && f.falta > 0) || (f.estado === "En curso" && f.desde === p.desde && proyectados.ganado + sueldoProy > 0))
      .sort((a, b) => (a.paga_el < b.paga_el ? -1 : 1))[0];
    const vacacionesDe = calcularVacaciones(e.d, datos.ausencias.map((a) => a.d).filter((a) => a.empleo === null || a.empleo === e.id), hoy);
    return {
      empleo: e.id,
      nombre: e.d.nombre,
      moneda: e.d.moneda,
      periodo: { ...p, tipo: e.d.periodo ?? "Semanal" },
      semana,
      sueldo_fijo: (e.d.sueldo_periodo ?? 0) > 0,
      horas_periodo: horas(delPeriodo.minutos),
      horas_semana: horas(delaSemana.minutos),
      horas_proyectadas_periodo: horas(proyectados.minutos),
      ganado_periodo: delPeriodo.ganado + sueldoP,
      total_periodo: delPeriodo.total + sueldoP,
      propinas_periodo: delPeriodo.propinas,
      proyectado_periodo: proyectados.total + sueldoProy,
      desglose_periodo: { base: delPeriodo.base, extra: delPeriodo.extra, recargos: delPeriodo.recargos, bono: delPeriodo.bono, propinas: delPeriodo.propinas, sueldo: sueldoP },
      tramos_semana: delaSemana.tramos.map((x) => ({ multiplicador: x.multiplicador, horas: horas(x.minutos) })),
      // con sueldo fijo, el de los periodos que terminaron en los últimos 30 días: así entra el séptimo día que se paga sin ir
      promedio_hora_real: e.d.sueldo_periodo
        ? (() => {
            const cerrados = todas.filter((f) => f.estado !== "En curso" && f.hasta > sumarDias(hoy, -30) && f.horas > 0);
            const ps = cerrados.length ? cerrados : todas.filter((f) => f.horas > 0).slice(0, 1);
            const propinas = items.filter((x) => ps.some((f) => x.fecha >= f.desde && x.fecha <= f.hasta)).reduce((a, x) => a + x.d.propinas, 0);
            return promedioPorHora(ps.reduce((a, f) => a + f.ganado, 0) + propinas, ps.reduce((a, f) => a + f.horas * 60, 0));
          })()
        : promedioPorHora(ultimos30.total, ultimos30.minutos),
      turnos_sin_tarifa: delPeriodo.sin_tarifa,
      pago_esperado: proximoPago ? { fecha: proximoPago.paga_el, monto: proximoPago.estado === "En curso" ? proyectados.ganado + sueldoProy : proximoPago.falta, periodo_desde: proximoPago.desde, estimado: true } : null,
      cuenta: calcularCuenta(ganadoTotal, cobros, todas),
      periodos: filas,
      vacaciones: vacacionesDe,
      aguinaldo_y_vacaciones: aguinaldoYVacaciones(e.d, vacacionesDe, hoy, aguinaldoRegistrado(datos, e.id, hoy.slice(0, 4))),
    };
  });

  const monedas = empleos.map((e) => e.moneda);
  const principal = monedas.includes("MXN") || !monedas.length ? "MXN" : [...new Set(monedas)].sort((a, b) => monedas.filter((x) => x === b).length - monedas.filter((x) => x === a).length)[0]!;
  const enPrincipal = empleos.filter((e) => e.moneda === principal);
  const suma = (f: (e: ResumenDeEmpleo) => number) => enPrincipal.reduce((a, e) => a + f(e), 0);
  const minutosPromedio = enPrincipal.filter((e) => e.promedio_hora_real !== null);
  const restantes = enPrincipal.map((e) => e.vacaciones?.restantes).filter((x): x is number => x !== undefined);

  const abierto = trabajados.find((t) => t.d.salida === null);
  const queSigue = (desde: number) => proximoTurno({ turnos: datos.turnos.map((t) => t.d), horarios: datos.horarios.map((h) => h.d), festivos: datos.festivos.map((f) => f.d), ausencias: datos.ausencias.map((a) => a.d), ahora: desde, zona: datos.zona, hoy });
  const prox = queSigue(ahora);
  const deHoy = queSigue(Date.parse(aInstante(hoy, "00:00", datos.zona)));
  const enTurno = deHoy && Date.parse(deHoy.entrada) < ahora && ahora < Date.parse(deHoy.salida) ? deHoy : null;
  const cuando = (fecha: string) => {
    const n = diasEntre(fecha, hoy);
    return n === 0 ? "hoy" : n === 1 ? "mañana" : `en ${n} días`;
  };

  return {
    hoy,
    zona: datos.zona,
    partes: datos.partes,
    sin_horas: sinHoras(datos.empleos.map((e) => e.d), datos.turnos.filter((t) => !t.d.supuesto && !((datos.empleos.find((x) => x.id === t.d.empleo)?.d.sueldo_periodo ?? 0) > 0)).length),
    estimado: true,
    moneda_principal: principal,
    totales: {
      horas_periodo: Math.round(suma((e) => e.horas_periodo) * 100) / 100,
      horas_semana: Math.round(suma((e) => e.horas_semana) * 100) / 100,
      ganado_periodo: suma((e) => e.ganado_periodo),
      total_periodo: suma((e) => e.total_periodo),
      proyectado_periodo: suma((e) => e.proyectado_periodo),
      te_deben: suma((e) => e.cuenta.te_deben),
      adelanto: suma((e) => e.cuenta.adelanto),
      atrasado: suma((e) => e.cuenta.atrasado),
      promedio_hora_real: minutosPromedio.length ? Math.round(minutosPromedio.reduce((a, e) => a + e.promedio_hora_real!, 0) / minutosPromedio.length) : null,
      vacaciones_restantes: restantes.length ? restantes.reduce((a, x) => a + x, 0) : null,
    },
    empleos,
    en_curso: abierto ? { turno: abierto.id, version: abierto.version, empleo: abierto.d.empleo, empleo_nombre: nombreDe(abierto.d.empleo), desde: abierto.d.entrada, minutos: Math.round(minutosBrutos(abierto.d, ahora)) } : null,
    proximo: prox ? { ...prox, empleo_nombre: nombreDe(prox.empleo), hora_entrada: hhmm(prox.entrada, datos.zona), hora_salida: hhmm(prox.salida, datos.zona), cuando: cuando(prox.fecha) } : null,
    turno_de_ahora: enTurno ? { empleo: enTurno.empleo, hora_entrada: hhmm(enTurno.entrada, datos.zona), hora_salida: hhmm(enTurno.salida, datos.zona) } : null,
    turnos_de_hoy: datos.turnos
      .filter((t) => t.d.fecha === hoy && t.d.estado !== "Cancelado")
      .sort((a, b) => (a.d.entrada < b.d.entrada ? -1 : 1))
      .map((t) => ({ turno: t.id, empleo: t.d.empleo, fecha: t.d.fecha, empleo_nombre: nombreDe(t.d.empleo), estado: t.d.estado, supuesto: t.d.supuesto === true, descanso_min: t.d.descanso_min, hora_entrada: hhmm(t.d.entrada, datos.zona), hora_salida: t.d.salida ? hhmm(t.d.salida, datos.zona) : null })),
    turnos_recientes: trabajados
      .filter((t) => t.d.salida !== null)
      .sort((a, b) => (a.d.entrada < b.d.entrada ? 1 : -1))
      .slice(0, 10)
      .map((t) => ({ turno: t.id, version: t.version, fecha: t.d.fecha, empleo_nombre: nombreDe(t.d.empleo), hora_entrada: hhmm(t.d.entrada, datos.zona), hora_salida: hhmm(t.d.salida!, datos.zona), tipo_dia: tipoDeDia(t.d, d0(t.id).minutos, datos.empleos.find((e) => e.id === t.d.empleo)?.d), horas: horas(d0(t.id).minutos), ganado: d0(t.id).total + Math.round(fijoDelDia(datos.empleos.find((e) => e.id === t.d.empleo)?.d, t.d.fecha)), propinas: t.d.propinas, moneda: t.d.moneda, estado: t.d.estado, supuesto: t.d.supuesto === true })),
    festivos_proximos: datos.festivos.filter((f) => f.d.fecha >= hoy).sort((a, b) => (a.d.fecha < b.d.fecha ? -1 : 1)).slice(0, 5).map((f) => ({ fecha: f.d.fecha, nombre: f.d.nombre })),
    tareas: datos.partes.tareas
      ? (() => {
          const abiertas = datos.tareas.filter((x) => x.d.estado !== "Hecha");
          const por_estado: Record<string, number> = {};
          for (const x of datos.tareas) por_estado[x.d.estado] = (por_estado[x.d.estado] ?? 0) + 1;
          const nombreProyecto = (id: string | null) => datos.proyectos.find((p) => p.id === id)?.d.nombre ?? null;
          return {
            abiertas: abiertas.length,
            vencidas: abiertas.filter((x) => x.d.vence !== null && x.d.vence < hoy).length,
            por_estado,
            lista: [...abiertas].sort((a, b) => (a.d.vence ?? "9999") < (b.d.vence ?? "9999") ? -1 : 1).map((x) => ({ registro: x.id, version: x.version, tarea: x.d.tarea, proyecto: nombreProyecto(x.d.proyecto), estado: x.d.estado, prioridad: x.d.prioridad, vence: x.d.vence })),
          };
        })()
      : null,
  };
}

const DINERO = /^(ganado|total|proyectado|cobrado|te_deben|adelanto|atrasado|falta|base|extra|recargos|bono|propinas|promedio_hora|por_hora|monto|descuentos|sueldo)/;
/** Los centavos de un resumen pasan a pesos exactos, como los reciben y devuelven las acciones. */
export function enPesos(valor: unknown, clave = ""): unknown {
  if (Array.isArray(valor)) return valor.map((v) => enPesos(v, clave));
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, enPesos(v, k)]));
  return DINERO.test(clave) && typeof valor === "number" ? centsToPesos(valor) : valor;
}

/** «7 h 30 min», «4 h», «45 min». */
export const duracion = (minutos: number): string => {
  const m = Math.round(minutos);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
};
const DE_AUSENCIA: Record<string, (typeof CATEGORIAS_DE_CALENDARIO)[number]> = { Vacaciones: "Vacaciones", Descanso: "Descanso o festivo", "Día libre": "Descanso o festivo", Permiso: "Permiso o incapacidad", Incapacidad: "Permiso o incapacidad", Otro: "Permiso o incapacidad" };

/**
 * Cada día con algo, como lo pinta el calendario: los turnos (de día completo, de medio día o por sus horas), las vacaciones, los
 * descansos y días libres, los permisos e incapacidades y los festivos. Una fila por registro; las ausencias de varios días llevan su
 * «hasta». Los turnos cancelados y las ausencias rechazadas no salen.
 */
export function diasDelCalendario(datos: Datos, ahora: number): { registro: string; fecha: string; hasta: string | null; titulo: string; tipo: string }[] {
  const filas: { registro: string; fecha: string; hasta: string | null; titulo: string; tipo: string }[] = [];
  const varios = datos.empleos.length > 1;
  const nombre = (id: string | null) => (varios && id ? `${datos.empleos.find((e) => e.id === id)?.d.nombre ?? "Empleo"}: ` : "");
  for (const t of datos.turnos) {
    if (t.d.estado === "Cancelado") continue;
    const minutos = minutosNetos(t.d, ahora);
    const abierto = t.d.salida === null;
    const horas = abierto ? "en curso" : duracion(minutos);
    filas.push({ registro: t.id, fecha: t.d.fecha, hasta: null, titulo: `${nombre(t.d.empleo)}${hhmm(t.d.entrada, datos.zona)}–${abierto ? "" : hhmm(t.d.salida!, datos.zona)} · ${horas}${t.d.estado === "Programado" ? " · programado" : ""}${t.d.supuesto ? " · según tu horario" : ""}`, tipo: tipoDeDia(t.d, minutos, datos.empleos.find((e) => e.id === t.d.empleo)?.d) });
  }
  for (const a of datos.ausencias) {
    if (a.d.estado === "Rechazada") continue;
    filas.push({ registro: a.id, fecha: a.d.desde, hasta: a.d.hasta > a.d.desde ? a.d.hasta : null, titulo: `${nombre(a.d.empleo)}${a.d.tipo}${a.d.estado === "Solicitada" ? " (solicitada)" : ""}`, tipo: DE_AUSENCIA[a.d.tipo] ?? "Permiso o incapacidad" });
  }
  for (const f of datos.festivos) filas.push({ registro: f.id, fecha: f.d.fecha, hasta: null, titulo: `${nombre(f.d.empleo)}${f.d.nombre}${f.d.medio_dia ? " (medio día)" : ""} · ${f.d.tipo === "Obligatorio por ley" ? "Festivo de ley" : "Lo da la empresa"}`, tipo: "Descanso o festivo" });
  return filas;
}

/** Lo que leen los bloques con «resumen»: cifras, tablas y series de este tablero, calculadas con las reglas de arriba. */
export function paraBloques(r: Resumen, datos: Datos, ahora: number): Summaries {
  const m = r.moneda_principal;
  const mios = r.empleos.filter((e) => e.moneda === m);
  const ctx = { zona: datos.zona, ahora, tarifas: datos.tarifas.map((x) => x.d), reglas: datos.reglas.map((x) => x.d), festivos: datos.festivos.map((x) => x.d), empleos: datos.empleos.map((x) => x.d) };
  const trabajados = datos.turnos.filter((t) => t.d.estado === "Trabajado" && t.d.moneda === m);
  const pago = () => pagarTurnos(trabajados.map((t) => t.d), ctx);
  const serie = (puntos: { fecha: string; valor: number }[], formato: "dinero" | "numero", nombre: string): SummarySource => ({ serie: { puntos: puntos.sort((a, b) => (a.fecha < b.fecha ? -1 : 1)), formato, ...(formato === "dinero" ? { moneda: m } : {}), nombre } });
  const porClave = <T>(xs: T[], clave: (x: T) => string, valor: (x: T) => number) => {
    const mapa = new Map<string, number>();
    for (const x of xs) mapa.set(clave(x), (mapa.get(clave(x)) ?? 0) + valor(x));
    return [...mapa].map(([fecha, v]) => ({ fecha, valor: v }));
  };
  const desglose = mios.reduce((a, e) => ({ base: a.base + e.desglose_periodo.base, extra: a.extra + e.desglose_periodo.extra, recargos: a.recargos + e.desglose_periodo.recargos, bono: a.bono + e.desglose_periodo.bono, propinas: a.propinas + e.desglose_periodo.propinas, sueldo: a.sueldo + e.desglose_periodo.sueldo }), { base: 0, extra: 0, recargos: 0, bono: 0, propinas: 0, sueldo: 0 });
  const fuentes: Record<string, () => SummarySource> = {
    horas_periodo: () => cifra(r.totales.horas_periodo),
    horas_semana: () => cifra(r.totales.horas_semana),
    ganado_periodo: () => cifra(r.totales.total_periodo, "dinero", m),
    ganado_proyectado: () => cifra(r.totales.proyectado_periodo, "dinero", m),
    te_deben: () => cifra(r.totales.te_deben, "dinero", m),
    atrasado: () => cifra(r.totales.atrasado, "dinero", m),
    promedio_hora: () => cifra(r.totales.promedio_hora_real, "dinero", m),
    vacaciones_restantes: () => cifra(r.totales.vacaciones_restantes),
    tareas_abiertas: () => cifra(r.tareas?.abiertas ?? 0),
    tareas_vencidas: () => cifra(r.tareas?.vencidas ?? 0),
    proximo: () =>
      tabla(
        [columna("turno", "Turno", "texto"), columna("fecha", "Día", "fecha"), columna("hora", "Hora", "texto")],
        r.proximo ? [{ registro: r.proximo.turno ?? `${r.proximo.empleo}:${r.proximo.fecha}`, version: 1, valores: { turno: `${r.proximo.empleo_nombre} ${r.proximo.hora_entrada}–${r.proximo.hora_salida}`, fecha: r.proximo.fecha, hora: `${r.proximo.hora_entrada}–${r.proximo.hora_salida}` } }] : [],
      ),
    calendario_dias: () =>
      tabla(
        [columna("fecha", "Día", "fecha"), columna("hasta", "Hasta", "fecha"), columna("titulo", "Qué", "texto"), columna("tipo", "Tipo", "texto")],
        diasDelCalendario(datos, ahora).map((x) => ({ registro: x.registro, version: 1, valores: { fecha: x.fecha, hasta: x.hasta, titulo: x.titulo, tipo: x.tipo } })),
      ),
    turnos_recientes: () =>
      tabla(
        [columna("fecha", "Día", "fecha"), columna("empleo", "Empleo", "texto"), columna("horas", "Horas", "numero"), columna("ganado", "Ganado", "dinero")],
        r.turnos_recientes.filter((t) => t.moneda === m).map((t) => ({ registro: t.turno, version: t.version, valores: { fecha: t.fecha, empleo: t.empleo_nombre, horas: t.horas, ganado: t.ganado, moneda: t.moneda } })),
      ),
    periodos: () =>
      tabla(
        [columna("periodo", "Periodo", "texto"), columna("horas", "Horas", "numero"), columna("ganado", "Ganado", "dinero"), columna("estado", "Estado", "texto")],
        mios.flatMap((e) => e.periodos.filter((f) => f.estado !== "Sin movimiento").map((f) => ({ registro: `${e.empleo}:${f.desde}`, version: 1, valores: { periodo: `${corta(f.desde)} al ${corta(f.hasta)}`, horas: Math.round(f.horas * 100) / 100, ganado: f.ganado, estado: f.estado, moneda: m } }))),
      ),
    ganado_cobrado: () =>
      tabla(
        [columna("nombre", "Empleo", "texto"), columna("cobrado", "Cobrado", "dinero"), columna("ganado", "Ganado", "dinero")],
        mios.filter((e) => e.cuenta.ganado > 0 || e.cuenta.cobrado > 0).map((e) => ({ registro: e.empleo, version: 1, valores: { nombre: e.nombre, cobrado: e.cuenta.cobrado, ganado: Math.max(e.cuenta.ganado, e.cuenta.cobrado), moneda: m } })),
      ),
    vacaciones: () =>
      tabla(
        [columna("nombre", "Empleo", "texto"), columna("tomados", "Tomados", "numero"), columna("derecho", "Te tocan", "numero")],
        mios.filter((e) => e.vacaciones && e.vacaciones.derecho > 0).map((e) => ({ registro: e.empleo, version: 1, valores: { nombre: e.nombre, tomados: e.vacaciones!.tomados, derecho: e.vacaciones!.derecho } })),
      ),
    horas_semanas: () => {
      const d = pago();
      const por = porClave(trabajados, (t) => lunesDe(t.d.fecha), (t) => d.get(t.id)!.minutos / 60);
      return tabla([columna("semana", "Semana", "texto"), columna("horas", "Horas", "numero")], por.sort((a, b) => (a.fecha < b.fecha ? 1 : -1)).slice(0, 12).reverse().map((x) => ({ registro: x.fecha, version: 1, valores: { semana: `Sem. ${corta(x.fecha)}`, horas: Math.round(x.valor * 100) / 100 } })));
    },
    horas_dia: () => {
      const d = pago();
      return serie(porClave(trabajados, (t) => t.d.fecha, (t) => Math.round((d.get(t.id)!.minutos / 60) * 100) / 100), "numero", "Horas");
    },
    ganado_semana: () => {
      const d = pago();
      return serie(porClave(trabajados, (t) => lunesDe(t.d.fecha), (t) => d.get(t.id)!.total), "dinero", "Ganado por semana");
    },
    composicion_periodo: () =>
      tabla(
        [columna("concepto", "Concepto", "texto"), columna("monto", "Monto", "dinero")],
        ([["Sueldo fijo", desglose.sueldo], ["Horas normales", desglose.base], ["Horas extra", desglose.extra], ["Recargos", desglose.recargos], ["Bono", desglose.bono], ["Propinas", desglose.propinas]] as [string, number][]).filter(([, v]) => v > 0).map(([concepto, monto]) => ({ registro: concepto, version: 1, valores: { concepto, monto, moneda: m } })),
      ),
    tareas: () =>
      tabla(
        [columna("tarea", "Tarea", "texto"), columna("proyecto", "Proyecto", "texto"), columna("vence", "Vence", "fecha")],
        (r.tareas?.lista ?? []).map((x) => ({ registro: x.registro, version: x.version, valores: { tarea: x.tarea, proyecto: x.proyecto ?? "", vence: x.vence } })),
      ),
    tareas_por_estado: () => tabla([columna("estado", "Estado", "texto"), columna("tareas", "Tareas", "numero")], Object.entries(r.tareas?.por_estado ?? {}).map(([estado, tareas]) => ({ registro: estado, version: 1, valores: { estado, tareas } }))),
  };
  const todas = datos.partes.nomina ? { ...fuentes, ...fuentesDeNomina(datos, r.hoy, ahora, m) } : fuentes;
  return (clave) => {
    const f = todas[clave];
    if (!f) throw new Error(`Trabajo no tiene un resumen «${clave}»; los hay: ${Object.keys(todas).join(", ")}`);
    return f();
  };
}
