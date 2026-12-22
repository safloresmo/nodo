// Los cálculos de Trabajo: horas netas, pago de cada turno con horas extra y recargos, periodos de pago, lo ganado contra lo
// cobrado, el próximo turno y las vacaciones. Puros: no tocan base, red ni reloj (el instante de «ahora» y la zona llegan como
// argumentos) y el dinero va en centavos enteros. Todo lo que dice «estimado» lo es: la nómina real la hace el empleo.
//
// Reglas de cuenta (las mismas que dice la guía):
// - Un turno cuenta, para la semana, el periodo de pago y las horas extra, en el día en que EMPIEZA (su `fecha`).
// - Los recargos por día de la semana, por festivo y por noche miran las horas reales: un turno que cruza la medianoche
//   reparte sus minutos entre los dos días calendario.
// - El descanso sin pago se resta del total y se reparte en proporción entre los pedazos del turno.

// ---------- fechas ----------

const diaMs = (f: string) => Date.parse(`${f}T00:00:00Z`);
const isoDe = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const sumarDias = (fecha: string, n: number): string => isoDe(diaMs(fecha) + n * 86_400_000);
/** Días de `a` menos días de `b`: positivo si `a` es posterior. */
export const diasEntre = (a: string, b: string): number => Math.round((diaMs(a) - diaMs(b)) / 86_400_000);
export const lunesDe = (fecha: string): string => sumarDias(fecha, -((new Date(diaMs(fecha)).getUTCDay() + 6) % 7));
export const domingoDe = (fecha: string): string => sumarDias(lunesDe(fecha), 6);
export const diaDeLaSemana = (fecha: string): number => new Date(diaMs(fecha)).getUTCDay();
export const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"] as const;

/** Suma meses sin pasarse del fin de mes. */
export function sumarMeses(fecha: string, meses: number): string {
  const [a, m, d] = fecha.split("-").map(Number) as [number, number, number];
  const total = a * 12 + (m - 1) + meses;
  const y = Math.floor(total / 12);
  const mm = total % 12;
  const ultimo = new Date(Date.UTC(y, mm + 1, 0)).getUTCDate();
  return `${String(y).padStart(4, "0")}-${String(mm + 1).padStart(2, "0")}-${String(Math.min(d, ultimo)).padStart(2, "0")}`;
}
const finDeMes = (fecha: string): string => isoDe(Date.UTC(Number(fecha.slice(0, 4)), Number(fecha.slice(5, 7)), 0));

// ---------- instantes y zonas ----------

const formatos = new Map<string, Intl.DateTimeFormat>();
function formato(zona: string): Intl.DateTimeFormat {
  let f = formatos.get(zona);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: zona, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formatos.set(zona, f);
  }
  return f;
}

/** El día calendario y los milisegundos transcurridos desde su medianoche, en la zona. */
export function aLocal(instante: number, zona: string): { fecha: string; msDelDia: number } {
  const p = Object.fromEntries(formato(zona).formatToParts(new Date(instante)).map((x) => [x.type, x.value]));
  const resto = ((instante % 1000) + 1000) % 1000;
  return { fecha: `${p.year}-${p.month}-${p.day}`, msDelDia: ((Number(p.hour) * 60 + Number(p.minute)) * 60 + Number(p.second)) * 1000 + resto };
}

/** La fecha local de un instante UTC («2026-12-14T13:30:00Z» en México es el 14). */
export const fechaLocalDe = (instante: string, zona: string): string => aLocal(Date.parse(instante), zona).fecha;

/** El instante UTC de una hora de pared en una zona. */
export function aInstante(fechaLocal: string, horaLocal: string, zona: string): string {
  const [h, m] = horaLocal.split(":").map(Number) as [number, number];
  const base = diaMs(fechaLocal) + (h * 60 + m) * 60_000;
  let t = base;
  for (let i = 0; i < 2; i++) {
    const l = aLocal(t, zona);
    t += base - (diaMs(l.fecha) + Math.floor(l.msDelDia / 60_000) * 60_000);
  }
  return new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export const aMinutos = (hora: string): number => {
  const [h, m] = hora.split(":").map(Number) as [number, number];
  return h * 60 + m;
};

export interface PedazoDeDia {
  fecha: string;
  /** Minutos desde la medianoche local. */
  desde: number;
  hasta: number;
}

/**
 * Parte un rato en pedazos por día calendario de la zona. Supone días de 24 horas: en un cambio de horario el reparto
 * entre los dos días se desfasa una hora (México ya no lo tiene).
 */
export function partirPorDia(inicio: number, fin: number, zona: string): PedazoDeDia[] {
  const pedazos: PedazoDeDia[] = [];
  let actual = inicio;
  while (actual < fin) {
    const { fecha, msDelDia } = aLocal(actual, zona);
    const topeDelDia = actual + (86_400_000 - msDelDia);
    const hasta = Math.min(fin, topeDelDia);
    if (hasta <= actual) break;
    pedazos.push({ fecha, desde: msDelDia / 60_000, hasta: msDelDia / 60_000 + (hasta - actual) / 60_000 });
    actual = hasta;
  }
  return pedazos;
}

// ---------- tipos ----------

export type EstadoDeTurno = "Programado" | "Trabajado" | "Cancelado";
export type TipoDePeriodo = "Semanal" | "Catorcenal" | "Quincenal" | "Mensual";
export type TipoDeRegla = "semana" | "dia" | "dia_semana" | "festivo" | "noche";

/** Cómo se cuenta un día trabajado: entero, de medio día o por sus horas. */
export type TipoDeDia = "Día completo" | "Medio día" | "Por horas";
/** Un día completo son 7 horas 30 minutos; hasta 4 horas cuenta como medio día. Cada empleo puede decir otra cosa. */
export const JORNADA_POR_OMISION = 7.5;
export const MEDIO_DIA_POR_OMISION = 4;

export interface Empleo {
  id: string;
  nombre: string;
  moneda: string;
  periodo: TipoDePeriodo | null;
  ancla: string | null;
  dias_para_pago: number;
  ingreso: string | null;
  vacaciones_dias: number | null;
  /** Días de aguinaldo al año; null, los 15 de la ley. */
  aguinaldo_dias?: number | null;
  /** Porcentaje de la prima vacacional; null, el 25 % de la ley. */
  prima_vacacional?: number | null;
  hasta: string | null;
  /** Horas de un día completo; null, las de la omisión. */
  jornada_horas?: number | null;
  /** Hasta cuántas horas cuenta como medio día; null, las de la omisión. */
  medio_dia_horas?: number | null;
  /** La cuenta de Finanzas que representa el fondo de ahorro de este empleo. */
  fondo_cuenta?: string | null;
  /** Centavos del sueldo bruto por periodo de pago; null, solo se paga por hora. */
  sueldo_periodo?: number | null;
  /** Centavos de bono por cada día trabajado del periodo. */
  bono_por_dia?: number | null;
}
export interface Tarifa {
  empleo: string;
  desde: string;
  hasta: string | null;
  /** Centavos por hora. */
  por_hora: number;
}
export interface Regla {
  id: string;
  empleo: string;
  tipo: TipoDeRegla;
  /** Horas extra: desde qué hora de la semana o del día cuenta el tramo. */
  desde_horas: number | null;
  hasta_horas: number | null;
  /** Se paga a tantas veces la tarifa (2 es el doble). */
  multiplicador: number | null;
  /** Recargo en por ciento sobre la tarifa (25 es un cuarto más). */
  recargo: number | null;
  dias: number[];
  desde_hora: string | null;
  hasta_hora: string | null;
  vigente_desde: string | null;
  vigente_hasta: string | null;
}
export interface Festivo {
  empleo: string | null;
  fecha: string;
  medio_dia: boolean;
  /** «Obligatorio por ley», «De la empresa» o «Puente»; null en lo anterior a este campo. */
  tipo?: string | null;
}
export interface Turno {
  id: string;
  empleo: string;
  /** Día local en que empieza. */
  fecha: string;
  entrada: string;
  /** null: el turno sigue abierto (se fichó la entrada y falta la salida). */
  salida: string | null;
  descanso_min: number;
  estado: EstadoDeTurno;
  propinas: number;
  bono: number;
  /** Lo que se dijo a mano; sin decir nada, el tipo sale de las horas. */
  tipo_dia?: TipoDeDia | null;
  /** Turno que no se fichó: lo dice el horario y cuenta solo («según tu horario»). */
  supuesto?: boolean;
}
export interface Horario {
  id: string;
  empleo: string;
  nombre: string;
  dias: number[];
  entrada: string;
  salida: string;
  descanso_min: number;
  desde: string | null;
  hasta: string | null;
}
export interface Ausencia {
  empleo: string | null;
  tipo: string;
  desde: string;
  hasta: string;
  dias: number | null;
  estado: string | null;
}
export interface Cobro {
  empleo: string;
  fecha: string;
  monto: number;
  descuentos: number;
  periodo_desde: string | null;
}

export interface ContextoDePago {
  zona: string;
  /** El instante de ahora en milisegundos: un turno abierto cuenta hasta aquí. */
  ahora: number;
  tarifas: Tarifa[];
  reglas: Regla[];
  festivos: Festivo[];
  /** Los empleos con sueldo fijo: sus horas normales ya van en el sueldo y la hora extra se paga con su equivalente por hora. */
  empleos?: Pick<Empleo, "id" | "periodo" | "ancla" | "jornada_horas" | "sueldo_periodo">[];
}

export interface Desglose {
  /** Minutos netos trabajados (sin el descanso). */
  minutos: number;
  /** Todas las horas netas a la tarifa normal. */
  base: number;
  /** Lo que las horas extra pagan de más sobre la tarifa normal. */
  extra: number;
  recargos: number;
  /** Lo que el empleo paga por el turno además de las horas. */
  bono: number;
  /** Lo que se recibió en mano: no lo debe el empleo. */
  propinas: number;
  /** Lo que el empleo debe pagar: base, extra, recargos y bono. */
  ganado: number;
  total: number;
  sin_tarifa: boolean;
  /** Minutos de horas extra por cada multiplicador, para decir «9 dobles y 3 triples». */
  tramos: { multiplicador: number; minutos: number }[];
}

// ---------- horas de un turno ----------

/**
 * El tipo de un día trabajado: el que se fijó a mano o, si no, el que dicen las horas netas: de la jornada de un día completo
 * (7 h 30 min por omisión) en adelante es «Día completo»; hasta las horas de medio día (4 por omisión), «Medio día»; lo de en
 * medio, «Por horas». Un turno aún abierto no tiene horas definitivas: va «Por horas».
 */
export function tipoDeDia(t: Pick<Turno, "salida" | "tipo_dia">, minutosNetos: number, empleo?: Pick<Empleo, "jornada_horas" | "medio_dia_horas">): TipoDeDia {
  if (t.tipo_dia) return t.tipo_dia;
  if (t.salida === null) return "Por horas";
  const horas = minutosNetos / 60;
  if (horas >= (empleo?.jornada_horas ?? JORNADA_POR_OMISION) - 1e-9) return "Día completo";
  if (horas <= (empleo?.medio_dia_horas ?? MEDIO_DIA_POR_OMISION) + 1e-9) return "Medio día";
  return "Por horas";
}

export function minutosBrutos(t: Pick<Turno, "entrada" | "salida">, ahora: number): number {
  const ini = Date.parse(t.entrada);
  const fin = t.salida ? Date.parse(t.salida) : Math.min(ahora, ini + 86_400_000);
  return Math.max(0, (fin - ini) / 60_000);
}
export const minutosNetos = (t: Pick<Turno, "entrada" | "salida" | "descanso_min">, ahora: number): number => Math.max(0, minutosBrutos(t, ahora) - t.descanso_min);

/** Dos turnos del mismo empleo no se encimen; uno abierto termina «ahora» (a lo más 24 horas después de entrar). */
export function seEncima(a: Pick<Turno, "entrada" | "salida">, b: Pick<Turno, "entrada" | "salida">, ahora: number): boolean {
  const fin = (t: Pick<Turno, "entrada" | "salida">) => (t.salida ? Date.parse(t.salida) : Math.max(Date.parse(t.entrada), Math.min(ahora, Date.parse(t.entrada) + 86_400_000)));
  return Date.parse(a.entrada) < fin(b) && Date.parse(b.entrada) < fin(a);
}

const redondear = (x: number): number => Math.round(x + 1e-7);
const solape = (a: number, b: number, c: number, d: number): number => Math.max(0, Math.min(b, d) - Math.max(a, c));

export function tarifaEn(tarifas: Tarifa[], empleo: string, fecha: string): number | null {
  return tarifas.find((t) => t.empleo === empleo && t.desde <= fecha && (t.hasta === null || fecha <= t.hasta))?.por_hora ?? null;
}
const vigenteEn = (r: Regla, fecha: string) => (r.vigente_desde === null || r.vigente_desde <= fecha) && (r.vigente_hasta === null || fecha <= r.vigente_hasta);
const festivoEn = (festivos: Festivo[], empleo: string, fecha: string) => festivos.find((f) => f.fecha === fecha && (f.empleo === null || f.empleo === empleo));

const sinTramos = (m: Map<number, number>) => [...m].sort((a, b) => a[0] - b[0]).map(([multiplicador, minutos]) => ({ multiplicador, minutos: Math.round(minutos * 1e6) / 1e6 }));

/**
 * Lo que paga cada turno. Las horas extra se miden por semana (lunes a domingo) y por día; las del día van primero, y las
 * horas que ya se pagaron como extra del día no cuentan para el umbral de la semana. El tramo cae en las últimas horas
 * (se llega a él trabajando), así que cada hora extra se paga con la tarifa del turno en que ocurrió. Los recargos se suman a
 * la tarifa normal de las horas que tocan; no se multiplican entre sí ni con las horas extra.
 */
export function pagarTurnos(turnos: Turno[], c: ContextoDePago): Map<string, Desglose> {
  const salida = new Map<string, Desglose>();
  const porSemana = new Map<string, Turno[]>();
  for (const t of turnos) {
    const k = `${t.empleo}|${lunesDe(t.fecha)}`;
    (porSemana.get(k) ?? porSemana.set(k, []).get(k)!).push(t);
  }
  for (const grupo of porSemana.values()) {
    grupo.sort((a, b) => (a.entrada < b.entrada ? -1 : a.entrada > b.entrada ? 1 : 0));
    const reglas = c.reglas.filter((r) => r.empleo === grupo[0]!.empleo);
    const acumuladoDelDia = new Map<string, number>();
    let regularesDeLaSemana = 0;
    for (const t of grupo) {
      const minutos = minutosNetos(t, c.ahora);
      const tarifa = tarifaEn(c.tarifas, t.empleo, t.fecha);
      const emp = c.empleos?.find((x) => x.id === t.empleo);
      const sueldo = emp?.sueldo_periodo && emp.sueldo_periodo > 0 ? emp.sueldo_periodo : 0;
      // con sueldo y sin tarifa, la hora vale el sueldo diario entre las horas de la jornada
      const porHora = tarifa ?? (sueldo > 0 ? sueldo / diasDelPeriodo(periodoDeEmpleo(emp!, t.fecha)) / (emp!.jornada_horas ?? JORNADA_POR_OMISION) : 0);
      const tarifaMin = porHora / 60;
      const vigentes = reglas.filter((r) => vigenteEn(r, t.fecha));
      const tramos = new Map<number, number>();
      let extra = 0;

      const antes = acumuladoDelDia.get(t.fecha) ?? 0;
      let extraDelDia = 0;
      for (const r of vigentes.filter((x) => x.tipo === "dia")) {
        const m = solape(antes, antes + minutos, (r.desde_horas ?? 0) * 60, (r.hasta_horas ?? Number.POSITIVE_INFINITY) * 60);
        if (m <= 0) continue;
        extraDelDia += m;
        extra += m * tarifaMin * (r.multiplicador! - 1);
        tramos.set(r.multiplicador!, (tramos.get(r.multiplicador!) ?? 0) + m);
      }
      acumuladoDelDia.set(t.fecha, antes + minutos);

      const regulares = minutos - extraDelDia;
      for (const r of vigentes.filter((x) => x.tipo === "semana")) {
        const m = solape(regularesDeLaSemana, regularesDeLaSemana + regulares, (r.desde_horas ?? 0) * 60, (r.hasta_horas ?? Number.POSITIVE_INFINITY) * 60);
        if (m <= 0) continue;
        extra += m * tarifaMin * (r.multiplicador! - 1);
        tramos.set(r.multiplicador!, (tramos.get(r.multiplicador!) ?? 0) + m);
      }
      regularesDeLaSemana += regulares;

      // recargos: los minutos reales de cada día calendario, con el descanso repartido en proporción
      const bruto = minutosBrutos(t, c.ahora);
      const pedazos = bruto > 0 ? partirPorDia(Date.parse(t.entrada), Date.parse(t.entrada) + bruto * 60_000, c.zona) : [];
      const proporcion = bruto > 0 ? minutos / bruto : 0;
      let recargos = 0;
      for (const r of vigentes) {
        let m = 0;
        for (const p of pedazos) {
          if (r.tipo === "dia_semana" && r.dias.includes(diaDeLaSemana(p.fecha))) m += p.hasta - p.desde;
          else if (r.tipo === "festivo") {
            const f = festivoEn(c.festivos, t.empleo, p.fecha);
            if (f) m += solape(p.desde, p.hasta, f.medio_dia ? 720 : 0, 1440);
          } else if (r.tipo === "noche" && r.desde_hora && r.hasta_hora) {
            const a = aMinutos(r.desde_hora);
            const b = aMinutos(r.hasta_hora);
            m += a < b ? solape(p.desde, p.hasta, a, b) : solape(p.desde, p.hasta, a, 1440) + solape(p.desde, p.hasta, 0, b);
          }
        }
        if (r.tipo === "dia_semana" || r.tipo === "festivo" || r.tipo === "noche") recargos += m * proporcion * tarifaMin * ((r.recargo ?? 0) / 100);
      }

      // con sueldo fijo, solo la hora extra suma por hora: las normales ya van en el sueldo
      const base = redondear((sueldo > 0 ? [...tramos.values()].reduce((a, m) => a + m, 0) : minutos) * tarifaMin);
      const d: Desglose = { minutos, base, extra: redondear(extra), recargos: redondear(recargos), bono: t.bono, propinas: t.propinas, ganado: 0, total: 0, sin_tarifa: tarifa === null && sueldo === 0 && minutos > 0, tramos: sinTramos(tramos) };
      d.ganado = d.base + d.extra + d.recargos + d.bono;
      d.total = d.ganado + d.propinas;
      salida.set(t.id, d);
    }
  }
  return salida;
}

export interface Totales {
  minutos: number;
  base: number;
  extra: number;
  recargos: number;
  bono: number;
  propinas: number;
  ganado: number;
  total: number;
  turnos: number;
  sin_tarifa: number;
  tramos: { multiplicador: number; minutos: number }[];
}
export function sumar(desgloses: Desglose[]): Totales {
  const t: Totales = { minutos: 0, base: 0, extra: 0, recargos: 0, bono: 0, propinas: 0, ganado: 0, total: 0, turnos: desgloses.length, sin_tarifa: 0, tramos: [] };
  const tramos = new Map<number, number>();
  for (const d of desgloses) {
    for (const k of ["minutos", "base", "extra", "recargos", "bono", "propinas", "ganado", "total"] as const) t[k] += d[k];
    if (d.sin_tarifa) t.sin_tarifa++;
    for (const x of d.tramos) tramos.set(x.multiplicador, (tramos.get(x.multiplicador) ?? 0) + x.minutos);
  }
  t.tramos = sinTramos(tramos);
  return t;
}

/** El promedio por hora de lo que de verdad entró (con recargos, extras, bono y propinas), en centavos; null sin 1 hora de datos. */
export const promedioPorHora = (totalCentavos: number, minutos: number): number | null => (minutos < 60 ? null : redondear((totalCentavos * 60) / minutos));

// ---------- periodos de pago ----------

export interface Periodo {
  desde: string;
  hasta: string;
}

/**
 * El periodo de pago que contiene una fecha. Semanal y catorcenal cuentan desde un día de ancla (sin ancla, desde el lunes);
 * quincenal es del 1 al 15 y del 16 al fin de mes; mensual, el mes calendario.
 */
export function periodoDe(fecha: string, tipo: TipoDePeriodo, ancla: string | null): Periodo {
  if (tipo === "Mensual") return { desde: `${fecha.slice(0, 7)}-01`, hasta: finDeMes(fecha) };
  if (tipo === "Quincenal") return fecha.slice(8) <= "15" ? { desde: `${fecha.slice(0, 7)}-01`, hasta: `${fecha.slice(0, 7)}-15` } : { desde: `${fecha.slice(0, 7)}-16`, hasta: finDeMes(fecha) };
  const largo = tipo === "Catorcenal" ? 14 : 7;
  const origen = ancla ?? (largo === 7 ? lunesDe(fecha) : "2024-01-01");
  const k = Math.floor(diasEntre(fecha, origen) / largo);
  const desde = sumarDias(origen, k * largo);
  return { desde, hasta: sumarDias(desde, largo - 1) };
}
export const periodoAnterior = (p: Periodo, tipo: TipoDePeriodo, ancla: string | null): Periodo => periodoDe(sumarDias(p.desde, -1), tipo, ancla);
export const periodoSiguiente = (p: Periodo, tipo: TipoDePeriodo, ancla: string | null): Periodo => periodoDe(sumarDias(p.hasta, 1), tipo, ancla);

const diasDelPeriodo = (p: Periodo): number => diasEntre(p.hasta, p.desde) + 1;

export const periodoDeEmpleo = (e: Pick<Empleo, "periodo" | "ancla">, fecha: string): Periodo => periodoDe(fecha, e.periodo ?? "Semanal", e.ancla);

// ---------- sueldo fijo por periodo ----------

const SIN_GOCE = ["Permiso", "Falta"];

/**
 * Lo estimado de un periodo para un empleo con sueldo fijo: el sueldo prorrateado por los días desde el ingreso (y hasta que se
 * dejó el empleo), menos el sueldo diario por cada día con permiso o falta (vacaciones y festivos no descuentan), más el bono por
 * cada día trabajado. `turnos` son los que cuentan como trabajados (reales y supuestos); un día cuenta una vez. Con `o.hasta` (el
 * día de hoy) solo se cuenta lo que ya corrió de un periodo abierto; sin él, el periodo entero.
 */
export function sueldoDelPeriodo(emp: Pick<Empleo, "id" | "ingreso" | "hasta" | "sueldo_periodo" | "bono_por_dia">, p: Periodo, o: { turnos: Pick<Turno, "empleo" | "fecha">[]; ausencias: Ausencia[]; hasta?: string }): number {
  const sueldo = emp.sueldo_periodo ?? 0;
  const bono = emp.bono_por_dia ?? 0;
  if (sueldo <= 0 && bono <= 0) return 0;
  const desde = emp.ingreso && emp.ingreso > p.desde ? emp.ingreso : p.desde;
  const tope = [emp.hasta, o.hasta].filter((x): x is string => !!x && x < p.hasta).sort()[0];
  const hasta = tope ?? p.hasta;
  if (desde > hasta) return 0;
  const dias = diasDelPeriodo(p);
  let sinGoce = 0;
  for (let f = desde; f <= hasta; f = sumarDias(f, 1)) {
    if (o.ausencias.some((a) => SIN_GOCE.includes(a.tipo) && (a.empleo === null || a.empleo === emp.id) && a.estado !== "Rechazada" && a.estado !== "Solicitada" && a.desde <= f && f <= a.hasta)) sinGoce++;
  }
  const trabajados = new Set(o.turnos.filter((t) => t.empleo === emp.id && t.fecha >= desde && t.fecha <= hasta).map((t) => t.fecha)).size;
  return Math.max(0, redondear((sueldo * (diasEntre(hasta, desde) + 1)) / dias - (sueldo / dias) * sinGoce)) + bono * trabajados;
}

/** Lo estimado de todos los periodos desde el ingreso (o el primer turno) hasta el de hoy. */
export function sueldoAcumulado(emp: Pick<Empleo, "id" | "periodo" | "ancla" | "ingreso" | "hasta" | "sueldo_periodo" | "bono_por_dia">, hoy: string, o: { turnos: Pick<Turno, "empleo" | "fecha">[]; ausencias: Ausencia[] }): number {
  const inicio = emp.ingreso ?? o.turnos.filter((t) => t.empleo === emp.id).map((t) => t.fecha).sort()[0] ?? hoy;
  let total = 0;
  let p = periodoDeEmpleo(emp, hoy);
  for (let i = 0; i < 600; i++) {
    total += sueldoDelPeriodo(emp, p, { ...o, hasta: hoy });
    if (p.desde <= inicio) break;
    p = periodoAnterior(p, emp.periodo ?? "Semanal", emp.ancla);
  }
  return total;
}

// ---------- lo ganado contra lo cobrado ----------

export type EstadoDePeriodo = "En curso" | "Cobrado" | "Por cobrar" | "Atrasado" | "Sin movimiento";
export interface FilaDePeriodo extends Periodo {
  horas: number;
  turnos: number;
  ganado: number;
  cobrado: number;
  /** Ganado menos cobrado; negativo si te pagaron de más (un adelanto). */
  falta: number;
  paga_el: string;
  estado: EstadoDePeriodo;
}

const bruto = (c: Cobro) => c.monto + c.descuentos;

/**
 * Los últimos periodos de un empleo con lo ganado, lo cobrado y cuándo toca el pago. Un cobro se cuenta en el periodo que dice
 * su `periodo_desde`; uno sin él solo entra a los totales.
 */
export function filasDePeriodos(emp: Pick<Empleo, "periodo" | "ancla" | "dias_para_pago">, turnos: { fecha: string; d: Desglose }[], cobros: Cobro[], hoy: string, cuantos = 8, fijo?: (p: Periodo) => number): FilaDePeriodo[] {
  const tipo = emp.periodo ?? "Semanal";
  const filas: FilaDePeriodo[] = [];
  let p = periodoDe(hoy, tipo, emp.ancla);
  const primera = [...turnos.map((t) => t.fecha), ...cobros.flatMap((c) => (c.periodo_desde ? [c.periodo_desde] : []))].sort()[0];
  for (let i = 0; i < cuantos; i++) {
    const delPeriodo = turnos.filter((t) => t.fecha >= p.desde && t.fecha <= p.hasta);
    const cobrado = cobros.filter((c) => c.periodo_desde !== null && periodoDe(c.periodo_desde, tipo, emp.ancla).desde === p.desde).reduce((a, c) => a + bruto(c), 0);
    const ganado = delPeriodo.reduce((a, t) => a + t.d.ganado, 0) + (fijo?.(p) ?? 0);
    const paga_el = sumarDias(p.hasta, emp.dias_para_pago);
    const falta = ganado - cobrado;
    const estado: EstadoDePeriodo = p.hasta >= hoy ? "En curso" : ganado === 0 && cobrado === 0 ? "Sin movimiento" : falta <= 0 ? "Cobrado" : paga_el < hoy ? "Atrasado" : "Por cobrar";
    filas.push({ ...p, horas: delPeriodo.reduce((a, t) => a + t.d.minutos, 0) / 60, turnos: delPeriodo.length, ganado, cobrado, falta, paga_el, estado });
    if (primera === undefined || p.desde <= primera) break;
    p = periodoAnterior(p, tipo, emp.ancla);
  }
  return filas;
}

export interface Cuenta {
  ganado: number;
  cobrado: number;
  /** Lo que el empleo te debe: todo lo ganado que aún no te han pagado. */
  te_deben: number;
  /** Lo que te pagaron de más. */
  adelanto: number;
  /** Lo que ya debieron haberte pagado según la fecha de pago de cada periodo. */
  atrasado: number;
}
export function cuenta(ganado: number, cobros: Cobro[], filas: FilaDePeriodo[]): Cuenta {
  const cobrado = cobros.reduce((a, c) => a + bruto(c), 0);
  return { ganado, cobrado, te_deben: Math.max(0, ganado - cobrado), adelanto: Math.max(0, cobrado - ganado), atrasado: filas.filter((f) => f.estado === "Atrasado").reduce((a, f) => a + f.falta, 0) };
}

/** El periodo al que se acomoda un cobro que no dice cuál es: el más viejo ya cerrado que aún se debe; si no hay, el último cerrado con horas. */
export function periodoParaCobro(emp: Pick<Empleo, "periodo" | "ancla" | "dias_para_pago">, turnos: { fecha: string; d: Desglose }[], cobros: Cobro[], hoy: string, fijo?: (p: Periodo) => number): string | null {
  const cerrados = filasDePeriodos(emp, turnos, cobros, hoy, 60, fijo).filter((f) => f.hasta < hoy && f.ganado > 0);
  const debido = [...cerrados].reverse().find((f) => f.falta > 0);
  return (debido ?? cerrados[0])?.desde ?? null;
}

// ---------- próximo turno ----------

export interface Proximo {
  origen: "programado" | "horario";
  empleo: string;
  /** El registro del turno programado; null si sale de un horario. */
  turno: string | null;
  fecha: string;
  entrada: string;
  salida: string;
}

const enAusencia = (a: Ausencia[], empleo: string, fecha: string) => a.some((x) => (x.empleo === null || x.empleo === empleo) && x.estado !== "Rechazada" && x.estado !== "Solicitada" && x.desde <= fecha && fecha <= x.hasta);

/**
 * Lo que sigue: el primer turno programado que aún no empieza y, si no hay, el que dice un horario (sin contar días
 * festivos ni ausencias aprobadas) en los próximos 60 días. Un turno programado gana a un horario del mismo empleo ese día.
 */
export function proximoTurno(o: { turnos: Turno[]; horarios: Horario[]; festivos: Festivo[]; ausencias: Ausencia[]; ahora: number; zona: string; hoy: string; empleo?: string }): Proximo | null {
  const programados = o.turnos
    .filter((t) => t.estado === "Programado" && t.salida !== null && Date.parse(t.entrada) >= o.ahora && (!o.empleo || t.empleo === o.empleo))
    .sort((a, b) => (a.entrada < b.entrada ? -1 : 1));
  const candidatos: Proximo[] = programados.slice(0, 1).map((t) => ({ origen: "programado", empleo: t.empleo, turno: t.id, fecha: t.fecha, entrada: t.entrada, salida: t.salida! }));
  const delHorario: Proximo[] = [];
  for (let n = 0; n <= 60 && delHorario.length < 1; n++) {
    const fecha = sumarDias(o.hoy, n);
    for (const h of o.horarios) {
      if (o.empleo && h.empleo !== o.empleo) continue;
      if (!h.dias.includes(diaDeLaSemana(fecha)) || (h.desde && fecha < h.desde) || (h.hasta && fecha > h.hasta)) continue;
      if (festivoEn(o.festivos, h.empleo, fecha) || enAusencia(o.ausencias, h.empleo, fecha)) continue;
      // ya hay un turno (de cualquier estado menos cancelado) ese día: el horario no se repite
      if (o.turnos.some((t) => t.empleo === h.empleo && t.fecha === fecha && t.estado !== "Cancelado")) continue;
      const entrada = aInstante(fecha, h.entrada, o.zona);
      if (Date.parse(entrada) < o.ahora) continue;
      const cruza = aMinutos(h.salida) <= aMinutos(h.entrada);
      delHorario.push({ origen: "horario", empleo: h.empleo, turno: null, fecha, entrada, salida: aInstante(cruza ? sumarDias(fecha, 1) : fecha, h.salida, o.zona) });
    }
    delHorario.sort((a, b) => (a.entrada < b.entrada ? -1 : 1));
  }
  candidatos.push(...delHorario.slice(0, 1));
  return candidatos.sort((a, b) => (a.entrada < b.entrada ? -1 : 1))[0] ?? null;
}

/**
 * Los días de horario sin turno real, festivo ni ausencia cuentan como trabajados, con las horas del horario, desde el ingreso del
 * empleo (sin ingreso no hay nada que suponer) y solo si la hora de salida ya pasó. Un turno real ese día, del estado que sea, manda.
 */
export function turnosSupuestos(o: { horarios: Horario[]; turnos: Pick<Turno, "empleo" | "fecha">[]; festivos: Festivo[]; ausencias: Ausencia[]; empleos: Pick<Empleo, "id" | "ingreso" | "hasta">[]; desde?: string; hasta: string; ahora: number; zona: string }): Turno[] {
  const salida: Turno[] = [];
  for (const emp of o.empleos) {
    if (!emp.ingreso) continue;
    const inicio = o.desde && o.desde > emp.ingreso ? o.desde : emp.ingreso;
    const fin = emp.hasta && emp.hasta < o.hasta ? emp.hasta : o.hasta;
    const reales = new Set(o.turnos.filter((t) => t.empleo === emp.id).map((t) => t.fecha));
    for (let fecha = inicio; fecha <= fin; fecha = sumarDias(fecha, 1)) {
      if (reales.has(fecha) || festivoEn(o.festivos, emp.id, fecha) || enAusencia(o.ausencias, emp.id, fecha)) continue;
      const h = o.horarios.find((x) => x.empleo === emp.id && x.dias.includes(diaDeLaSemana(fecha)) && (!x.desde || fecha >= x.desde) && (!x.hasta || fecha <= x.hasta));
      if (!h) continue;
      const cruza = aMinutos(h.salida) <= aMinutos(h.entrada);
      const fin_ = aInstante(cruza ? sumarDias(fecha, 1) : fecha, h.salida, o.zona);
      if (Date.parse(fin_) > o.ahora) continue;
      salida.push({ id: `supuesto:${emp.id}:${fecha}`, empleo: emp.id, fecha, entrada: aInstante(fecha, h.entrada, o.zona), salida: fin_, descanso_min: h.descanso_min, estado: "Trabajado", propinas: 0, bono: 0, supuesto: true });
    }
  }
  return salida;
}

// ---------- vacaciones ----------

/** Los días de vacaciones por año de servicio cumplido, art. 76 de la Ley Federal del Trabajo (reforma de 2022): estimado. */
export function diasDeVacacionesPorLey(anios: number): number {
  if (anios < 1) return 0;
  if (anios <= 5) return 10 + 2 * anios;
  return 20 + 2 * Math.ceil((anios - 5) / 5);
}

export const aniosCumplidos = (ingreso: string, hoy: string): number => {
  const a = Number(hoy.slice(0, 4)) - Number(ingreso.slice(0, 4));
  return hoy.slice(5) < ingreso.slice(5) ? a - 1 : a;
};

/** Los días que cubre una ausencia: los que dice, o los del rango, de punta a punta. */
export const diasDeAusencia = (a: Pick<Ausencia, "desde" | "hasta" | "dias">): number => a.dias ?? diasEntre(a.hasta, a.desde) + 1;

const esBisiesto = (a: number): boolean => (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
/** El aniversario número `n` del ingreso; quien entró un 29 de febrero lo cumple el 1 de marzo en un año sin 29 (así cuenta `aniosCumplidos`). */
export const aniversarioDe = (ingreso: string, n: number): string => {
  const a = Number(ingreso.slice(0, 4)) + n;
  return ingreso.slice(5) === "02-29" && !esBisiesto(a) ? `${a}-03-01` : `${a}${ingreso.slice(4)}`;
};

export interface Vacaciones {
  anios: number;
  /** Los días de este año de servicio; con 0 años, 0. */
  derecho: number;
  tomados: number;
  restantes: number;
  /** El aniversario que abrió este año de servicio. */
  desde: string | null;
  proximo_aniversario: string | null;
  /** Los días que darán al próximo aniversario. */
  proximo_derecho: number;
  estimado: true;
  fuente: string;
}

export function vacaciones(emp: Pick<Empleo, "ingreso" | "vacaciones_dias">, ausencias: Ausencia[], hoy: string): Vacaciones | null {
  if (!emp.ingreso) return null;
  const anios = aniosCumplidos(emp.ingreso, hoy);
  const aniversario = anios >= 1 ? aniversarioDe(emp.ingreso, anios) : null;
  const siguiente = aniversarioDe(emp.ingreso, Math.max(anios, 0) + 1);
  const derecho = emp.vacaciones_dias ?? diasDeVacacionesPorLey(anios);
  const tomados = ausencias.filter((a) => a.tipo === "Vacaciones" && (a.estado === "Aprobada" || a.estado === "Tomada") && (aniversario === null || a.desde >= aniversario)).reduce((s, a) => s + diasDeAusencia(a), 0);
  return {
    anios: Math.max(anios, 0),
    derecho,
    tomados,
    restantes: Math.max(0, derecho - tomados),
    desde: aniversario,
    proximo_aniversario: siguiente,
    proximo_derecho: emp.vacaciones_dias ?? diasDeVacacionesPorLey(Math.max(anios, 0) + 1),
    estimado: true,
    fuente: "Ley Federal del Trabajo, art. 76 (reforma de 2022); el empleo puede dar más",
  };
}

// ---------- aguinaldo y vacaciones (estimado bruto) ----------

const DIAS_DEL_PERIODO: Record<TipoDePeriodo, number> = { Semanal: 7, Catorcenal: 14, Quincenal: 15, Mensual: 30 };

export interface AguinaldoYVacaciones {
  /** Lo que impide calcular: sin fecha de ingreso no hay nada que estimar. */
  falta: "ingreso" | null;
  /** Sin sueldo por periodo (empleo por hora) solo hay días: ningún importe. */
  sin_sueldo: boolean;
  /** Centavos, redondeado solo para mostrarlo: los importes salen del sueldo exacto. */
  sueldo_diario: number | null;
  /** El sueldo del periodo y sus días, para mostrar la cuenta. */
  sueldo_periodo: number | null;
  dias_del_periodo: number;
  terminado: boolean;
  aguinaldo: {
    dias_al_anio: number;
    dias_trabajados: number;
    dias_del_anio: number;
    /** Hasta dónde cuenta: hoy, o el día en que terminó el empleo si fue antes. */
    cuenta_hasta: string;
    monto_al_cierre: number | null;
    monto_acumulado: number | null;
    /** Lo que ya registraste en un recibo extraordinario de este año. */
    monto_registrado: number | null;
  } | null;
  prima: { dias: number; porcentaje: number; monto: number | null; fecha: string; ya_toco: boolean } | null;
  vacaciones: { restantes: number; derecho: number; aniversario: string | null; proximo_aniversario: string; proximo_derecho: number; limite: string | null } | null;
  estimado: true;
  fuente: string;
  nota: string;
}

/**
 * El aguinaldo del año y la prima vacacional, brutos, y las vacaciones que quedan con su fecha límite. Salario diario = sueldo
 * del periodo ÷ días del periodo (art. 89); aguinaldo = días × salario diario × (días trabajados del año ÷ días del año)
 * (art. 87); prima = días de vacaciones × salario diario × porcentaje (art. 80). Cada importe se redondea una sola vez, al final.
 * No incluye el bono por día, impuestos, PTU ni finiquito. `registrado` son los centavos de aguinaldo de recibos extraordinarios.
 */
export function aguinaldoYVacaciones(
  emp: Pick<Empleo, "ingreso" | "hasta" | "periodo" | "sueldo_periodo" | "aguinaldo_dias" | "prima_vacacional">,
  vac: Vacaciones | null,
  hoy: string,
  registrado: number | null = null,
): AguinaldoYVacaciones {
  const base = {
    estimado: true as const,
    fuente: "Ley Federal del Trabajo, arts. 76, 80, 81, 87 y 89 (última reforma DOF 14-05-2026); estimado bruto",
    nota: "Antes de impuestos; lo exento y lo que retengan lo dice tu recibo. Sin el bono por día.",
  };
  if (!emp.ingreso || !vac) return { falta: "ingreso", sin_sueldo: !(emp.sueldo_periodo && emp.sueldo_periodo > 0), sueldo_diario: null, sueldo_periodo: null, dias_del_periodo: DIAS_DEL_PERIODO[emp.periodo ?? "Semanal"], terminado: false, aguinaldo: null, prima: null, vacaciones: null, ...base };
  const sueldo = emp.sueldo_periodo && emp.sueldo_periodo > 0 ? emp.sueldo_periodo : null;
  const dp = DIAS_DEL_PERIODO[emp.periodo ?? "Semanal"];
  // importe = centavos del sueldo del periodo × factor ÷ días del periodo, redondeado una vez
  const importe = (factor: number): number | null => (sueldo === null ? null : redondear((sueldo * factor) / dp));

  const anio = hoy.slice(0, 4);
  const inicio = `${anio}-01-01`;
  const fin = `${anio}-12-31`;
  const diasDelAnio = diasEntre(fin, inicio) + 1;
  const terminado = emp.hasta !== null && emp.hasta < hoy;
  const topeLaboral = emp.hasta !== null && emp.hasta < fin ? emp.hasta : fin;
  const desde = emp.ingreso > inicio ? emp.ingreso : inicio;
  const diasHasta = (corte: string) => Math.max(0, diasEntre(corte, desde) + 1);
  const cuentaHasta = hoy < topeLaboral ? hoy : topeLaboral;
  const diasAnio = emp.aguinaldo_dias ?? 15;
  const trabCierre = diasHasta(topeLaboral);
  const trabHoy = diasHasta(cuentaHasta);

  const pct = emp.prima_vacacional ?? 25;
  const cumplidos = vac.anios;
  const diasPrima = cumplidos >= 1 ? vac.derecho : vac.proximo_derecho;
  const fechaPrima = cumplidos >= 1 ? vac.desde! : vac.proximo_aniversario!;
  const aniversarioDeVac = cumplidos >= 1 ? vac.desde : vac.proximo_aniversario;
  const limite = terminado || (vac.restantes === 0 && cumplidos >= 1) ? null : sumarMeses(aniversarioDeVac!, 6);

  return {
    falta: null,
    sin_sueldo: sueldo === null,
    sueldo_diario: sueldo === null ? null : redondear(sueldo / dp),
    sueldo_periodo: sueldo,
    dias_del_periodo: dp,
    terminado,
    aguinaldo: { dias_al_anio: diasAnio, dias_trabajados: trabCierre, dias_del_anio: diasDelAnio, cuenta_hasta: cuentaHasta, monto_al_cierre: importe((diasAnio * trabCierre) / diasDelAnio), monto_acumulado: importe((diasAnio * trabHoy) / diasDelAnio), monto_registrado: registrado },
    prima: { dias: diasPrima, porcentaje: pct, monto: importe((diasPrima * pct) / 100), fecha: fechaPrima, ya_toco: cumplidos >= 1 },
    vacaciones: { restantes: vac.restantes, derecho: vac.derecho, aniversario: vac.desde, proximo_aniversario: vac.proximo_aniversario!, proximo_derecho: vac.proximo_derecho, limite },
    ...base,
  };
}
