import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Ausencia,
  type Cobro,
  type ContextoDePago,
  type Festivo,
  type Horario,
  type Regla,
  type Tarifa,
  type Turno,
  aInstante,
  aguinaldoYVacaciones,
  aniversarioDe,
  aLocal,
  aniosCumplidos,
  cuenta,
  diaDeLaSemana,
  diasDeVacacionesPorLey,
  domingoDe,
  fechaLocalDe,
  filasDePeriodos,
  lunesDe,
  minutosBrutos,
  minutosNetos,
  pagarTurnos,
  partirPorDia,
  periodoAnterior,
  periodoDe,
  periodoParaCobro,
  periodoSiguiente,
  promedioPorHora,
  proximoTurno,
  seEncima,
  sumar,
  sueldoDelPeriodo,
  sumarMeses,
  tipoDeDia,
  turnosSupuestos,
  vacaciones,
} from "../src/calculos.ts";

// Cifras calculadas a mano. La zona es México (UTC-6 en diciembre, sin cambio de horario); el dinero, en centavos.
// El 14 de diciembre de 2026 es lunes; el 31 es jueves y el 1 de enero de 2027, viernes.

const Z = "America/Mexico_City";
const AHORA = Date.parse("2026-12-30T12:00:00Z");

const turno = (fecha: string, de: string, a: string, extra: Partial<Turno> = {}): Turno => {
  const cruza = a <= de;
  const dia = cruza ? new Date(Date.parse(`${fecha}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : fecha;
  return { id: `${fecha}-${de}`, empleo: "e1", fecha, entrada: aInstante(fecha, de, Z), salida: aInstante(dia, a, Z), descanso_min: 0, estado: "Trabajado", propinas: 0, bono: 0, ...extra };
};
const regla = (extra: Partial<Regla>): Regla => ({ id: `r${Math.random()}`, empleo: "e1", tipo: "semana", desde_horas: null, hasta_horas: null, multiplicador: null, recargo: null, dias: [], desde_hora: null, hasta_hora: null, vigente_desde: null, vigente_hasta: null, ...extra });
const tarifa = (por_hora: number, extra: Partial<Tarifa> = {}): Tarifa => ({ empleo: "e1", desde: "2026-01-01", hasta: null, por_hora, ...extra });
const ctx = (extra: Partial<ContextoDePago> = {}): ContextoDePago => ({ zona: Z, ahora: AHORA, tarifas: [tarifa(10000)], reglas: [], festivos: [], ...extra });
const pagar = (turnos: Turno[], c: ContextoDePago = ctx()) => pagarTurnos(turnos, c);

test("fechas: lunes y domingo de la semana, día de la semana y meses que no se pasan del fin de mes", () => {
  assert.equal(lunesDe("2026-12-20"), "2026-12-14");
  assert.equal(lunesDe("2026-12-14"), "2026-12-14");
  assert.equal(domingoDe("2026-12-16"), "2026-12-20");
  assert.equal(diaDeLaSemana("2026-12-20"), 0);
  assert.equal(diaDeLaSemana("2026-12-14"), 1);
  assert.equal(sumarMeses("2026-01-31", 1), "2026-02-28");
});

test("instantes: la hora de pared a UTC y de vuelta, con el cambio de día", () => {
  assert.equal(aInstante("2026-12-14", "07:30", Z), "2026-12-14T13:30:00Z");
  assert.equal(aInstante("2026-12-31", "22:00", Z), "2027-01-01T04:00:00Z");
  assert.deepEqual(aLocal(Date.parse("2027-01-01T04:00:00Z"), Z), { fecha: "2026-12-31", msDelDia: 22 * 3_600_000 });
  assert.equal(fechaLocalDe("2026-12-14T03:00:00Z", Z), "2026-12-13");
});

test("un turno que cruza la medianoche y el fin de año se reparte entre los dos días", () => {
  const t = turno("2026-12-31", "22:00", "06:00");
  assert.equal(t.salida, "2027-01-01T12:00:00Z");
  assert.deepEqual(partirPorDia(Date.parse(t.entrada), Date.parse(t.salida!), Z), [
    { fecha: "2026-12-31", desde: 1320, hasta: 1440 },
    { fecha: "2027-01-01", desde: 0, hasta: 360 },
  ]);
});

test("horas: netas con el descanso, un turno abierto cuenta hasta ahora y nunca pasa de 24 horas", () => {
  const t = turno("2026-12-14", "08:00", "17:00", { descanso_min: 60 });
  assert.equal(minutosBrutos(t, AHORA), 540);
  assert.equal(minutosNetos(t, AHORA), 480);
  const abierto = { ...turno("2026-12-14", "08:00", "17:00"), salida: null };
  assert.equal(minutosBrutos(abierto, Date.parse("2026-12-14T15:30:00Z")), 90);
  assert.equal(minutosBrutos(abierto, Date.parse("2026-12-16T00:00:00Z")), 1440);
  assert.equal(minutosBrutos(abierto, Date.parse("2026-12-14T10:00:00Z")), 0, "ahora antes de la entrada: nada");
});

test("solapes: lo que termina cuando otro empieza no se encima; uno abierto termina ahora", () => {
  const a = turno("2026-12-14", "08:00", "16:00");
  assert.equal(seEncima(a, turno("2026-12-14", "16:00", "20:00"), AHORA), false);
  assert.equal(seEncima(a, turno("2026-12-14", "15:00", "20:00"), AHORA), true);
  const abierto = { ...a, salida: null };
  assert.equal(seEncima(abierto, turno("2026-12-14", "10:00", "12:00"), Date.parse("2026-12-14T20:00:00Z")), true, "ya van 6 horas");
  assert.equal(seEncima(abierto, turno("2026-12-15", "10:00", "12:00"), Date.parse("2026-12-14T20:00:00Z")), false, "uno de mañana no choca con el que corre ahora");
  assert.equal(seEncima(abierto, turno("2026-12-20", "08:00", "10:00"), AHORA), false, "uno olvidado se corta a las 24 horas");
  assert.equal(seEncima(turno("2026-12-13", "22:00", "06:00"), a, AHORA), false, "el de noche termina a las 6 y el otro empieza a las 8");
  assert.equal(seEncima(turno("2026-12-13", "22:00", "09:00"), a, AHORA), true);
});

test("periodos: semanal con y sin ancla, catorcenal, quincenal y mensual (también bisiesto), y sus vecinos", () => {
  assert.deepEqual(periodoDe("2026-12-16", "Semanal", null), { desde: "2026-12-14", hasta: "2026-12-20" });
  assert.deepEqual(periodoDe("2026-12-16", "Semanal", "2026-12-12"), { desde: "2026-12-12", hasta: "2026-12-18" });
  assert.deepEqual(periodoDe("2026-12-11", "Semanal", "2026-12-12"), { desde: "2026-12-05", hasta: "2026-12-11" });
  assert.deepEqual(periodoDe("2026-12-16", "Catorcenal", "2026-12-04"), { desde: "2026-12-04", hasta: "2026-12-17" });
  assert.deepEqual(periodoDe("2026-12-18", "Catorcenal", "2026-12-04"), { desde: "2026-12-18", hasta: "2026-12-31" });
  assert.deepEqual(periodoDe("2026-12-15", "Quincenal", null), { desde: "2026-12-01", hasta: "2026-12-15" });
  assert.deepEqual(periodoDe("2026-12-16", "Quincenal", null), { desde: "2026-12-16", hasta: "2026-12-31" });
  assert.deepEqual(periodoDe("2027-02-20", "Quincenal", null), { desde: "2027-02-16", hasta: "2027-02-28" });
  assert.deepEqual(periodoDe("2028-02-10", "Mensual", null), { desde: "2028-02-01", hasta: "2028-02-29" });
  assert.deepEqual(periodoSiguiente({ desde: "2026-12-16", hasta: "2026-12-31" }, "Quincenal", null), { desde: "2027-01-01", hasta: "2027-01-15" });
  assert.deepEqual(periodoAnterior({ desde: "2027-01-01", hasta: "2027-01-31" }, "Mensual", null), { desde: "2026-12-01", hasta: "2026-12-31" });
});

test("pago simple: 8 horas a 125.00 son 1,000.00; el descanso sin pago se resta; el bono entra al pago y las propinas no", () => {
  const sin = pagar([turno("2026-12-14", "08:00", "16:00")], ctx({ tarifas: [tarifa(12500)] })).values().next().value!;
  assert.deepEqual([sin.minutos, sin.base, sin.ganado], [480, 100000, 100000]);
  const con = pagar([turno("2026-12-14", "08:00", "16:30", { descanso_min: 30, propinas: 5000, bono: 2000 })], ctx({ tarifas: [tarifa(12500)] })).values().next().value!;
  // 480 minutos netos = 8 horas
  assert.deepEqual([con.minutos, con.base, con.bono, con.ganado, con.propinas, con.total], [480, 100000, 2000, 102000, 5000, 107000]);
  // 7 h 30 min netos: 450 × 125.00 / 60 = 937.50
  const medio = pagar([turno("2026-12-14", "08:00", "16:00", { descanso_min: 30 })], ctx({ tarifas: [tarifa(12500)] })).values().next().value!;
  assert.deepEqual([medio.minutos, medio.base], [450, 93750]);
});

test("horas extra por semana (plan 5.9): 60 horas con tarifa de 100.00 y tramos de 48 a 57 al doble y de 57 en adelante al triple → 9 dobles y 3 triples, 2,700.00", () => {
  const reglas = [regla({ tipo: "semana", desde_horas: 48, hasta_horas: 57, multiplicador: 2 }), regla({ tipo: "semana", desde_horas: 57, multiplicador: 3 })];
  const turnos = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"].map((f) => turno(f, "08:00", "20:00"));
  const r = pagar(turnos, ctx({ reglas }));
  const total = sumar([...r.values()]);
  assert.deepEqual(total.tramos, [{ multiplicador: 2, minutos: 540 }, { multiplicador: 3, minutos: 180 }]);
  // lo que pagan las horas extra completas: 9 × 100.00 × 2 + 3 × 100.00 × 3 = 2,700.00
  assert.equal(total.tramos.reduce((a, t) => a + (t.minutos / 60) * 10000 * t.multiplicador, 0), 270000);
  assert.equal(total.base, 600000);
  assert.equal(total.extra, 150000, "el sobrepago: 9 × 100.00 + 3 × 200.00");
  assert.equal(total.ganado, 750000);
  // las horas extra caen en el último turno de la semana
  assert.deepEqual([...r.values()].map((d) => d.extra), [0, 0, 0, 0, 150000]);
});

test("horas extra del día: 13 horas con 8 a 12 a 1.5 y de 12 en adelante al doble", () => {
  const reglas = [regla({ tipo: "dia", desde_horas: 8, hasta_horas: 12, multiplicador: 1.5 }), regla({ tipo: "dia", desde_horas: 12, multiplicador: 2 })];
  const d = pagar([turno("2026-12-14", "07:00", "20:00")], ctx({ reglas })).values().next().value!;
  assert.deepEqual([d.base, d.extra, d.ganado], [130000, 30000, 160000]);
  assert.deepEqual(d.tramos, [{ multiplicador: 1.5, minutos: 240 }, { multiplicador: 2, minutos: 60 }]);
  // dos turnos el mismo día suman sus horas: 6 + 6 son 12, y 4 de ellas pasan de 8
  const dos = pagar([turno("2026-12-14", "06:00", "12:00"), turno("2026-12-14", "14:00", "20:00")], ctx({ reglas }));
  assert.deepEqual([...dos.values()].map((x) => x.extra), [0, 20000]);
});

test("día y semana juntos: lo que ya fue extra del día no cuenta para el umbral de la semana", () => {
  const reglas = [regla({ tipo: "dia", desde_horas: 8, multiplicador: 1.5 }), regla({ tipo: "semana", desde_horas: 48, multiplicador: 2 })];
  const seis = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"].map((f) => turno(f, "08:00", "17:00"));
  const a = sumar([...pagar(seis, ctx({ reglas })).values()]);
  // 54 horas: 6 de extra del día (6 × 1 hora × 100.00 × 0.5) y 48 regulares, justo el umbral de la semana
  assert.deepEqual([a.base, a.extra, a.tramos], [540000, 30000, [{ multiplicador: 1.5, minutos: 360 }]]);
  // un domingo de 4 horas: 4 regulares pasan de 48 y se pagan al doble
  const siete = sumar([...pagar([...seis, turno("2026-12-20", "08:00", "12:00")], ctx({ reglas })).values()]);
  assert.deepEqual([siete.extra, siete.tramos], [30000 + 40000, [{ multiplicador: 1.5, minutos: 360 }, { multiplicador: 2, minutos: 240 }]]);
});

test("recargo del domingo en un turno de sábado a domingo: solo las horas que caen en domingo", () => {
  const reglas = [regla({ tipo: "dia_semana", dias: [0], recargo: 25 })];
  const d = pagar([turno("2026-12-19", "22:00", "06:00")], ctx({ reglas })).values().next().value!;
  // 6 horas de domingo × 100.00 × 25 % = 150.00; las 8 horas valen 800.00
  assert.deepEqual([d.base, d.recargos, d.ganado], [80000, 15000, 95000]);
});

test("recargo nocturno de 22:00 a 06:00 en un turno de 20:00 a 04:00: seis horas", () => {
  const reglas = [regla({ tipo: "noche", desde_hora: "22:00", hasta_hora: "06:00", recargo: 25 })];
  const d = pagar([turno("2026-12-14", "20:00", "04:00")], ctx({ reglas })).values().next().value!;
  assert.deepEqual([d.base, d.recargos], [80000, 15000]);
  // una ventana que no cruza la medianoche
  const tarde = pagar([turno("2026-12-14", "13:00", "21:00")], ctx({ reglas: [regla({ tipo: "noche", desde_hora: "18:00", hasta_hora: "20:00", recargo: 50 })] })).values().next().value!;
  assert.equal(tarde.recargos, 10000, "dos horas × 100.00 × 50 %");
});

test("cambio de mes: el turno del 31 al 1 se paga en diciembre y el festivo de enero recarga solo las horas de enero", () => {
  const reglas = [regla({ tipo: "festivo", recargo: 100 }), regla({ tipo: "noche", desde_hora: "22:00", hasta_hora: "06:00", recargo: 20 })];
  const festivos: Festivo[] = [{ empleo: null, fecha: "2027-01-01", medio_dia: false }];
  const t = turno("2026-12-31", "22:00", "06:00");
  const d = pagar([t], ctx({ reglas, festivos })).get(t.id)!;
  // festivo: 6 h de enero × 100.00 × 100 % = 600.00; noche: 8 h × 100.00 × 20 % = 160.00
  assert.deepEqual([d.base, d.recargos, d.ganado], [80000, 76000, 156000]);
  const emp = { periodo: "Mensual" as const, ancla: null, dias_para_pago: 5 };
  const filas = filasDePeriodos(emp, [{ fecha: t.fecha, d }], [], "2027-01-20", 3);
  assert.deepEqual(filas.map((f) => [f.desde, f.horas, f.ganado, f.estado]), [["2027-01-01", 0, 0, "En curso"], ["2026-12-01", 8, 156000, "Atrasado"]]);
  // un medio día festivo solo recarga desde las 12:00: a las 0 a 6 no toca
  const medio = pagar([t], ctx({ reglas: [regla({ tipo: "festivo", recargo: 100 })], festivos: [{ empleo: null, fecha: "2027-01-01", medio_dia: true }] })).get(t.id)!;
  assert.equal(medio.recargos, 0);
  // el festivo de otro empleo no cuenta
  assert.equal(pagar([t], ctx({ reglas: [regla({ tipo: "festivo", recargo: 100 })], festivos: [{ empleo: "otro", fecha: "2027-01-01", medio_dia: false }] })).get(t.id)!.recargos, 0);
});

test("el descanso se reparte en proporción entre los días de un turno con recargo", () => {
  const reglas = [regla({ tipo: "dia_semana", dias: [0], recargo: 25 })];
  const d = pagar([turno("2026-12-19", "22:00", "06:00", { descanso_min: 60 })], ctx({ reglas })).values().next().value!;
  // 420 minutos netos de 480; 360 de domingo × 420/480 = 315 minutos × 100.00/60 × 25 % = 131.25
  assert.deepEqual([d.minutos, d.base, d.recargos], [420, 70000, 13125]);
});

test("sin tarifa vigente las horas cuentan y el dinero no: se dice", () => {
  const d = pagar([turno("2025-06-02", "08:00", "16:00")], ctx()).values().next().value!;
  assert.deepEqual([d.minutos, d.ganado, d.sin_tarifa], [480, 0, true]);
});

test("una tarifa con vigencia: cada turno se paga con la que regía su día", () => {
  const tarifas = [tarifa(10000, { hasta: "2026-12-15" }), tarifa(12000, { desde: "2026-12-16" })];
  const r = pagar([turno("2026-12-15", "08:00", "16:00"), turno("2026-12-16", "08:00", "16:00")], ctx({ tarifas }));
  assert.deepEqual([...r.values()].map((d) => d.base), [80000, 96000]);
  // las horas extra de la semana se pagan con la tarifa del turno donde ocurren
  const reglas = [regla({ tipo: "semana", desde_horas: 8, multiplicador: 2 })];
  const ext = pagar([turno("2026-12-15", "08:00", "16:00"), turno("2026-12-16", "08:00", "16:00")], ctx({ tarifas, reglas }));
  assert.deepEqual([...ext.values()].map((d) => d.extra), [0, 96000]);
});

test("una regla con vigencia no toca lo de antes", () => {
  const reglas = [regla({ tipo: "dia", desde_horas: 8, multiplicador: 2, vigente_desde: "2026-12-15" })];
  const r = pagar([turno("2026-12-14", "08:00", "20:00"), turno("2026-12-15", "08:00", "20:00")], ctx({ reglas }));
  assert.deepEqual([...r.values()].map((d) => d.extra), [0, 40000]);
});

test("lo ganado contra lo cobrado: periodos, lo que falta, lo atrasado y lo que te deben", () => {
  const emp = { periodo: "Semanal" as const, ancla: null, dias_para_pago: 5 };
  const turnos = [turno("2026-12-08", "08:00", "16:00"), turno("2026-12-09", "08:00", "16:00"), turno("2026-12-10", "08:00", "16:00"), turno("2026-12-11", "08:00", "16:00"), turno("2026-12-15", "08:00", "16:00"), turno("2026-12-16", "08:00", "16:00")];
  const r = pagar(turnos);
  const filasDe = (hoy: string, cobros: Cobro[]) => filasDePeriodos(emp, turnos.map((t) => ({ fecha: t.fecha, d: r.get(t.id)! })), cobros, hoy, 4);
  const ganado = sumar([...r.values()]).ganado;
  assert.equal(ganado, 480000);
  // pagaron 2,500.00 y retuvieron 200.00 de la semana del 7 (bruto 2,700.00 de 3,200.00): faltan 500.00
  const cobros: Cobro[] = [{ empleo: "e1", fecha: "2026-12-18", monto: 250000, descuentos: 20000, periodo_desde: "2026-12-07" }];
  const antes = filasDe("2026-12-16", cobros);
  assert.deepEqual(antes.map((f) => [f.desde, f.horas, f.ganado, f.cobrado, f.falta, f.paga_el, f.estado]), [
    ["2026-12-14", 16, 160000, 0, 160000, "2026-12-25", "En curso"],
    ["2026-12-07", 32, 320000, 270000, 50000, "2026-12-18", "Por cobrar"],
  ]);
  const despues = filasDe("2026-12-21", cobros);
  assert.deepEqual(despues.map((f) => f.estado), ["En curso", "Por cobrar", "Atrasado"]);
  const c = cuenta(ganado, cobros, despues);
  assert.deepEqual(c, { ganado: 480000, cobrado: 270000, te_deben: 210000, adelanto: 0, atrasado: 50000 });
  // un cobro de más es un adelanto
  const mas = cuenta(ganado, [{ empleo: "e1", fecha: "2026-12-18", monto: 500000, descuentos: 0, periodo_desde: null }], despues);
  assert.deepEqual([mas.te_deben, mas.adelanto], [0, 20000]);
  // un cobro sin decir periodo se acomoda en el más viejo que se debe; con ese cubierto, en el siguiente
  assert.equal(periodoParaCobro(emp, turnos.map((t) => ({ fecha: t.fecha, d: r.get(t.id)! })), [], "2026-12-21"), "2026-12-07");
  assert.equal(periodoParaCobro(emp, turnos.map((t) => ({ fecha: t.fecha, d: r.get(t.id)! })), [{ empleo: "e1", fecha: "2026-12-18", monto: 320000, descuentos: 0, periodo_desde: "2026-12-07" }], "2026-12-21"), "2026-12-14");
});

test("promedio por hora real: lo que entró entre las horas; con menos de una hora no se dice", () => {
  assert.equal(promedioPorHora(150000, 600), 15000);
  assert.equal(promedioPorHora(150000, 59), null);
  // con propinas: 10 horas a 100.00 y 500.00 de propina son 150.00 por hora
  const d = pagar([turno("2026-12-14", "08:00", "18:00", { propinas: 50000 })]).values().next().value!;
  assert.equal(promedioPorHora(d.total, d.minutos), 15000);
});

const horario = (extra: Partial<Horario> = {}): Horario => ({ id: "h1", empleo: "e1", nombre: "Matutino", dias: [1, 2, 3, 4, 5], entrada: "08:00", salida: "16:00", descanso_min: 0, desde: null, hasta: null, ...extra });

test("próximo turno: el programado o, sin él, el del horario; salta festivos y ausencias aprobadas", () => {
  const ahora = Date.parse("2026-12-14T12:00:00Z"); // lunes 06:00 en México
  const base = { turnos: [] as Turno[], horarios: [horario()], festivos: [] as Festivo[], ausencias: [] as Ausencia[], ahora, zona: Z, hoy: "2026-12-14" };
  assert.deepEqual(proximoTurno(base), { origen: "horario", empleo: "e1", turno: null, fecha: "2026-12-14", entrada: "2026-12-14T14:00:00Z", salida: "2026-12-14T22:00:00Z" });
  // el lunes es festivo y el martes ya hay un turno programado: gana el programado
  const p1 = { ...turno("2026-12-15", "09:00", "17:00"), id: "p1", estado: "Programado" as const };
  const fest: Festivo[] = [{ empleo: null, fecha: "2026-12-14", medio_dia: false }];
  const conProg = proximoTurno({ ...base, turnos: [p1], festivos: fest })!;
  assert.deepEqual([conProg.origen, conProg.turno, conProg.fecha], ["programado", "p1", "2026-12-15"]);
  // vacaciones aprobadas del 15 al 18 y sin programados: el lunes 21 (el fin de semana no está en el horario)
  const aus: Ausencia[] = [{ empleo: null, tipo: "Vacaciones", desde: "2026-12-14", hasta: "2026-12-18", dias: null, estado: "Aprobada" }];
  assert.equal(proximoTurno({ ...base, ausencias: aus })!.fecha, "2026-12-21");
  // una solicitada aún no cuenta
  assert.equal(proximoTurno({ ...base, ausencias: [{ ...aus[0]!, estado: "Solicitada" }] })!.fecha, "2026-12-14");
  // sin nada, nada
  assert.equal(proximoTurno({ ...base, horarios: [] }), null);
  // un horario de noche cruza la medianoche: entra el lunes a las 22:00 y sale el martes a las 06:00
  const noche = proximoTurno({ ...base, horarios: [horario({ dias: [1], entrada: "22:00", salida: "06:00" })] })!;
  assert.deepEqual([noche.entrada, noche.salida], ["2026-12-15T04:00:00Z", "2026-12-15T12:00:00Z"]);
  // un horario que acaba de empezar ya no es «el próximo»
  assert.equal(proximoTurno({ ...base, ahora: Date.parse("2026-12-14T15:00:00Z") })!.fecha, "2026-12-15");
});

test("vacaciones por ley: 12 días al primer año, 2 más por año hasta 20 y 2 más cada cinco años (con 2 años, 14)", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 10, 11, 15, 16, 21].map(diasDeVacacionesPorLey), [0, 12, 14, 16, 18, 20, 22, 22, 24, 24, 26, 28]);
  assert.equal(aniosCumplidos("2024-12-15", "2026-12-14"), 1);
  assert.equal(aniosCumplidos("2024-12-14", "2026-12-14"), 2);
  const aus: Ausencia[] = [
    { empleo: null, tipo: "Vacaciones", desde: "2025-07-01", hasta: "2025-07-05", dias: null, estado: "Tomada" },
    { empleo: null, tipo: "Vacaciones", desde: "2026-12-21", hasta: "2026-12-23", dias: null, estado: "Aprobada" },
    { empleo: null, tipo: "Vacaciones", desde: "2026-12-28", hasta: "2026-12-30", dias: null, estado: "Solicitada" },
    { empleo: null, tipo: "Día libre", desde: "2026-12-15", hasta: "2026-12-15", dias: null, estado: "Tomada" },
  ];
  const v = vacaciones({ ingreso: "2024-12-01", vacaciones_dias: null }, aus, "2026-12-14")!;
  // 2 años cumplidos: 14 días; este año de servicio empezó el 1 de diciembre y solo cuentan los 3 días aprobados
  assert.deepEqual([v.anios, v.derecho, v.tomados, v.restantes, v.desde, v.proximo_aniversario, v.proximo_derecho, v.estimado], [2, 14, 3, 11, "2026-12-01", "2027-12-01", 16, true]);
  // aún sin un año: nada de derecho, y lo que darán al cumplirlo
  const nuevo = vacaciones({ ingreso: "2026-06-01", vacaciones_dias: null }, [], "2026-12-14")!;
  assert.deepEqual([nuevo.anios, nuevo.derecho, nuevo.proximo_derecho, nuevo.proximo_aniversario], [0, 0, 12, "2027-06-01"]);
  // un empleo que da más que la ley manda lo suyo
  assert.equal(vacaciones({ ingreso: "2024-12-01", vacaciones_dias: 20 }, [], "2026-12-14")!.derecho, 20);
  assert.equal(vacaciones({ ingreso: null, vacaciones_dias: null }, [], "2026-12-14"), null);
});

test("sumar: horas, dinero y tramos de varios turnos; cuenta los que no tienen tarifa", () => {
  const r = pagar([turno("2026-12-14", "08:00", "16:00"), turno("2025-01-06", "08:00", "16:00")]);
  const t = sumar([...r.values()]);
  assert.deepEqual([t.turnos, t.minutos, t.ganado, t.sin_tarifa], [2, 960, 80000, 1]);
});

test("tipo de día: un día completo son 7 h 30 min netos; hasta 4 h es medio día; lo de en medio, por horas; lo fijado a mano manda", () => {
  const t = (tipo_dia: any = null, salida: string | null = "x") => ({ salida, tipo_dia });
  assert.deepEqual([450, 480, 600].map((m) => tipoDeDia(t(), m)), ["Día completo", "Día completo", "Día completo"]);
  assert.deepEqual([449, 300, 241].map((m) => tipoDeDia(t(), m)), ["Por horas", "Por horas", "Por horas"]);
  assert.deepEqual([240, 180, 30].map((m) => tipoDeDia(t(), m)), ["Medio día", "Medio día", "Medio día"]);
  assert.equal(tipoDeDia(t(null, null), 600), "Por horas", "uno abierto aún no tiene horas definitivas");
  assert.equal(tipoDeDia(t("Medio día"), 600), "Medio día");
  assert.equal(tipoDeDia(t("Día completo"), 120), "Día completo");
  // los umbrales son del empleo
  const emp = { jornada_horas: 8, medio_dia_horas: 5 };
  assert.deepEqual([450, 480, 300, 301].map((m) => tipoDeDia(t(), m, emp)), ["Por horas", "Día completo", "Medio día", "Por horas"]);
});

const emp = { id: "e1", ingreso: "2026-12-01" as string | null, hasta: null };
const supuestos = (extra: Partial<Parameters<typeof turnosSupuestos>[0]> = {}) => turnosSupuestos({ horarios: [horario({ dias: [1, 2, 3, 4, 5, 6] })], turnos: [], festivos: [], ausencias: [], empleos: [emp], hasta: "2026-12-19", ahora: Date.parse("2026-12-20T12:00:00Z"), zona: Z, ...extra });

test("turnos supuestos: la semana de horario sin fichar cuenta 6 días y su nómina estimada son 6 jornadas", () => {
  const t = supuestos({ desde: "2026-12-14" });
  assert.deepEqual(t.map((x) => x.fecha), ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19"]);
  assert.ok(t.every((x) => x.supuesto && x.estado === "Trabajado" && x.entrada.endsWith("T14:00:00Z")));
  const total = sumar([...pagar(t, ctx({ ahora: Date.parse("2026-12-20T12:00:00Z") })).values()]);
  assert.equal(total.minutos, 6 * 8 * 60);
});

test("turnos supuestos: festivo, ausencia y turno real mandan; antes del ingreso y con vigencia del horario no hay nada", () => {
  const dias = (t: Turno[]) => t.map((x) => x.fecha.slice(8));
  assert.deepEqual(dias(supuestos({ festivos: [{ empleo: null, fecha: "2026-12-14", medio_dia: false }] })), ["01", "02", "03", "04", "05", "07", "08", "09", "10", "11", "12", "15", "16", "17", "18", "19"].filter((d) => d !== "06" && d !== "13"));
  const ausente = supuestos({ ausencias: [{ empleo: "e1", tipo: "Permiso", desde: "2026-12-15", hasta: "2026-12-16", dias: null, estado: "Aprobada" }], desde: "2026-12-14" });
  assert.deepEqual(dias(ausente), ["14", "17", "18", "19"]);
  assert.deepEqual(dias(supuestos({ turnos: [{ empleo: "e1", fecha: "2026-12-15" }], desde: "2026-12-14" })), ["14", "16", "17", "18", "19"]);
  assert.deepEqual(supuestos({ empleos: [{ ...emp, ingreso: "2026-12-18" }] }).map((x) => x.fecha), ["2026-12-18", "2026-12-19"]);
  assert.deepEqual(supuestos({ empleos: [{ ...emp, ingreso: null }] }), []);
  assert.deepEqual(supuestos({ horarios: [horario({ dias: [1, 2, 3, 4, 5, 6], desde: "2026-12-17", hasta: "2026-12-18" })] }).map((x) => x.fecha), ["2026-12-17", "2026-12-18"]);
});

test("turnos supuestos: hoy cuenta solo cuando ya pasó la hora de salida", () => {
  const hoy = (hora: string) => supuestos({ horarios: [horario({ dias: [1] })], desde: "2026-12-21", hasta: "2026-12-21", ahora: Date.parse(`2026-12-21T${hora}:00Z`) }).length;
  assert.equal(hoy("21:00"), 0);
  assert.equal(hoy("22:00"), 1);
});

// ---------- sueldo fijo por periodo ----------

const fijo = { id: "e1", ingreso: "2026-01-05" as string | null, hasta: null, sueldo_periodo: 315000, bono_por_dia: 1500, periodo: "Semanal" as const, ancla: null, jornada_horas: 8 };
const semana = { desde: "2026-12-14", hasta: "2026-12-20" };
const lunAsab = ["14", "15", "16", "17", "18", "19"].map((d) => ({ empleo: "e1", fecha: `2026-12-${d}` }));
const falta = (tipo: string, desde: string, hasta = desde): Ausencia => ({ empleo: null, tipo, desde, hasta, dias: null, estado: "Aprobada" });

test("sueldo fijo: semana completa sin ausencias, sueldo más bono por 6 días", () => {
  assert.equal(sueldoDelPeriodo(fijo, semana, { turnos: lunAsab, ausencias: [] }), 315000 + 9000);
});
test("sueldo fijo: un permiso descuenta un día de sueldo y su bono", () => {
  assert.equal(sueldoDelPeriodo(fijo, semana, { turnos: lunAsab.filter((t) => t.fecha !== "2026-12-16"), ausencias: [falta("Permiso", "2026-12-16")] }), 315000 - 45000 + 7500);
});
test("sueldo fijo: el ingreso a media semana prorratea y un día con dos turnos cuenta una vez", () => {
  const e = { ...fijo, ingreso: "2026-12-17" };
  const turnos = [...lunAsab.slice(3), { empleo: "e1", fecha: "2026-12-17" }];
  assert.equal(sueldoDelPeriodo(e, semana, { turnos, ausencias: [] }), 45000 * 4 + 1500 * 3);
  assert.equal(sueldoDelPeriodo({ ...fijo, ingreso: "2026-12-21" }, semana, { turnos: [], ausencias: [] }), 0);
});
test("sueldo fijo: con «hasta» un periodo abierto solo cuenta lo que ya corrió", () => {
  // a media semana (jueves 17): 4 de 7 días de sueldo y el bono de 4 días trabajados
  assert.equal(sueldoDelPeriodo(fijo, semana, { turnos: lunAsab.slice(0, 4), ausencias: [], hasta: "2026-12-17" }), 45000 * 4 + 1500 * 4);
  // un periodo ya cerrado no cambia
  assert.equal(sueldoDelPeriodo(fijo, semana, { turnos: lunAsab, ausencias: [], hasta: "2026-12-30" }), 315000 + 9000);
});
test("sueldo fijo: vacaciones no descuentan", () => {
  assert.equal(sueldoDelPeriodo(fijo, semana, { turnos: lunAsab.slice(2), ausencias: [falta("Vacaciones", "2026-12-14", "2026-12-15")] }), 315000 + 1500 * 4);
});
test("sueldo fijo: sin sueldo ni bono no suma y las horas siguen pagando por tarifa", () => {
  assert.equal(sueldoDelPeriodo({ ...fijo, sueldo_periodo: null, bono_por_dia: null }, semana, { turnos: lunAsab, ausencias: [] }), 0);
  const t = turno("2026-12-14", "08:00", "16:00");
  assert.equal(pagarTurnos([t], ctx({ empleos: [{ ...fijo, sueldo_periodo: null }] })).get(t.id)!.ganado, 80000);
});
test("sueldo fijo: la hora extra va con el equivalente por hora y las normales no suman", () => {
  const reglas = [regla({ tipo: "dia", desde_horas: 8, multiplicador: 2 })];
  const t = turno("2026-12-14", "08:00", "18:00");
  const d = pagarTurnos([t], ctx({ tarifas: [], reglas, empleos: [fijo] })).get(t.id)!;
  // 315000 / 7 / 8 = 5625 por hora: 2 h extra al doble
  assert.equal(d.base + d.extra, 2 * 2 * 5625);
  assert.equal(d.sin_tarifa, false);
});

const empA = (extra: Partial<Parameters<typeof aguinaldoYVacaciones>[0]> = {}) => ({ ingreso: "2020-03-15" as string | null, hasta: null, periodo: "Semanal" as const, sueldo_periodo: 700_000 as number | null, ...extra });
const estimar = (e: ReturnType<typeof empA>, hoy: string, registrado: number | null = null) => aguinaldoYVacaciones(e, e.ingreso ? vacaciones({ ingreso: e.ingreso, vacaciones_dias: null }, [], hoy) : null, hoy, registrado);

test("aguinaldo y vacaciones: 7,000 por semana son 1,000 al día y 15,000 de aguinaldo completo", () => {
  const r = estimar(empA(), "2026-12-22");
  assert.equal(r.sueldo_diario, 100_000);
  assert.equal(r.aguinaldo!.monto_al_cierre, 1_500_000);
  // 356 de 365 días del año
  assert.equal(r.aguinaldo!.monto_acumulado, 1_463_014);
  // 6 años: 22 días de vacaciones, 25 % de prima
  assert.deepEqual([r.prima!.dias, r.prima!.porcentaje, r.prima!.monto, r.prima!.fecha, r.prima!.ya_toco], [22, 25, 550_000, "2026-03-15", true]);
  assert.deepEqual([r.vacaciones!.restantes, r.vacaciones!.limite], [22, "2026-09-15"]);
  assert.equal(r.estimado, true);
  assert.match(r.nota, /Antes de impuestos/);
  assert.equal(estimar(empA(), "2026-12-22", 1_000_000).aguinaldo!.monto_registrado, 1_000_000);
});

test("aguinaldo y vacaciones: pago mensual se divide entre 30, quincenal entre 15, catorcenal entre 14", () => {
  assert.equal(estimar(empA({ periodo: "Mensual", sueldo_periodo: 3_000_000 }), "2026-12-22").sueldo_diario, 100_000);
  assert.equal(estimar(empA({ periodo: "Quincenal", sueldo_periodo: 1_500_000 }), "2026-12-22").sueldo_diario, 100_000);
  assert.equal(estimar(empA({ periodo: "Catorcenal", sueldo_periodo: 1_400_000 }), "2026-12-22").aguinaldo!.monto_al_cierre, 1_500_000);
});

test("aguinaldo y vacaciones: año bisiesto cuenta 366 días", () => {
  const r = estimar(empA(), "2028-07-01");
  assert.equal(r.aguinaldo!.dias_del_anio, 366);
  assert.equal(r.aguinaldo!.monto_al_cierre, 1_500_000);
  // 183 días corridos hasta el 1 de julio de 2028: 15 × 100,000 × 183 / 366
  assert.equal(r.aguinaldo!.monto_acumulado, 750_000);
});

test("aguinaldo y vacaciones: ingreso a mitad de año es proporcional y con menos de un año muestra el primer aniversario", () => {
  const r = estimar(empA({ ingreso: "2026-07-01" }), "2026-12-22");
  assert.equal(r.aguinaldo!.dias_trabajados, 184);
  assert.equal(r.aguinaldo!.monto_al_cierre, 756_164);
  assert.deepEqual([r.prima!.dias, r.prima!.monto, r.prima!.fecha, r.prima!.ya_toco], [12, 300_000, "2027-07-01", false]);
  assert.deepEqual([r.vacaciones!.restantes, r.vacaciones!.proximo_aniversario, r.vacaciones!.limite], [0, "2027-07-01", "2028-01-01"]);
});

test("aguinaldo y vacaciones: un empleo que terminó corta ahí y no promete vacaciones", () => {
  const r = estimar(empA({ hasta: "2026-06-30" }), "2026-12-22");
  assert.equal(r.terminado, true);
  assert.deepEqual([r.aguinaldo!.dias_trabajados, r.aguinaldo!.monto_al_cierre, r.aguinaldo!.monto_acumulado], [181, 743_836, 743_836]);
  assert.equal(r.vacaciones!.limite, null);
});

test("aguinaldo y vacaciones: el día del aniversario ya toca el primer año; con 29 de febrero se cumple el 1 de marzo", () => {
  const r = estimar(empA({ ingreso: "2025-12-22" }), "2026-12-22");
  assert.deepEqual([r.prima!.dias, r.prima!.monto, r.prima!.fecha, r.prima!.ya_toco, r.vacaciones!.limite], [12, 300_000, "2026-12-22", true, "2027-06-22"]);
  assert.equal(aniversarioDe("2024-02-29", 1), "2025-03-01");
  assert.equal(aniversarioDe("2024-02-29", 4), "2028-02-29");
  const b = estimar(empA({ ingreso: "2024-02-29" }), "2027-02-28");
  assert.deepEqual([b.prima!.fecha, b.vacaciones!.proximo_aniversario], ["2026-03-01", "2027-03-01"]);
});

test("aguinaldo y vacaciones: días de aguinaldo y prima propios", () => {
  const r = estimar(empA({ aguinaldo_dias: 30, prima_vacacional: 50 }), "2026-12-22");
  assert.equal(r.aguinaldo!.monto_al_cierre, 3_000_000);
  assert.deepEqual([r.prima!.porcentaje, r.prima!.monto], [50, 1_100_000]);
  assert.equal(estimar(empA({ aguinaldo_dias: 0, prima_vacacional: 0 }), "2026-12-22").aguinaldo!.monto_al_cierre, 0);
});

test("aguinaldo y vacaciones: sin sueldo solo días, sin ingreso dice qué falta", () => {
  const h = estimar(empA({ sueldo_periodo: null }), "2026-12-22");
  assert.deepEqual([h.sin_sueldo, h.sueldo_diario, h.aguinaldo!.monto_al_cierre, h.aguinaldo!.monto_acumulado, h.prima!.monto, h.prima!.dias], [true, null, null, null, null, 22]);
  const s = estimar(empA({ ingreso: null }), "2026-12-22");
  assert.deepEqual([s.falta, s.aguinaldo, s.prima, s.vacaciones], ["ingreso", null, null, null]);
});

test("aguinaldo y vacaciones: redondea una sola vez, al final de cada importe", () => {
  // 1,000.00 por semana: 142.857… al día; 15 días son 2,142.857…, no 15 × 142.86
  const r = estimar(empA({ sueldo_periodo: 100_000 }), "2026-12-22");
  assert.equal(r.sueldo_diario, 14_286);
  assert.equal(r.aguinaldo!.monto_al_cierre, 214_286);
});
