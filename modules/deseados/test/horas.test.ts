import assert from "node:assert/strict";
import { test } from "node:test";
import { type EmpleoDeHoras, type HorarioDeHoras, type ReciboDeHoras, type TurnoDeHoras, MESES_DE_RECIBOS, valorDeLaHora } from "../src/horas.ts";

// Cifras inventadas y hechas a mano. Hoy es 2026-12-16 (miércoles).
const HOY = "2026-12-16";
const empleos: EmpleoDeHoras[] = [{ id: "E1", jornada_horas: 8 }, { id: "E2", jornada_horas: null }];
const recibo = (empleo: string, desde: string, hasta: string, neto: number, extra: Partial<ReciboDeHoras> = {}): ReciboDeHoras => ({ empleo, periodo_desde: desde, periodo_hasta: hasta, fecha_pago: hasta, neto, moneda: "MXN", ...extra });
const valor = (recibos: ReciboDeHoras[], extra: { turnos?: TurnoDeHoras[]; horarios?: HorarioDeHoras[]; hoy?: string } = {}) => valorDeLaHora({ hoy: extra.hoy ?? HOY, recibos, empleos, turnos: extra.turnos ?? [], horarios: extra.horarios ?? [] });
const turno = (fecha: string, entrada: string, salida: string, extra: Partial<TurnoDeHoras> = {}): TurnoDeHoras => ({ empleo: "E1", fecha, entrada: `${fecha}T${entrada}:00Z`, salida: `${fecha}T${salida}:00Z`, descanso_min: 0, estado: "Trabajado", ...extra });

test("sueldo fijo con jornada de 8 h: 10 días hábiles de noviembre son 80 horas y $10,000 netos son $125 la hora", () => {
  const r = valor([recibo("E1", "2026-11-02", "2026-11-15", 1_000_000)]);
  assert.equal(r.falta, null);
  assert.deepEqual([r.valores[0]!.por_hora, r.valores[0]!.horas, r.valores[0]!.jornada_horas, r.valores[0]!.horas_de, r.valores[0]!.meses], [12_500, 80, 8, ["jornada"], ["2026-11"]]);
});

test("sin jornada propia se usan las 7 h 30 min de la omisión", () => {
  const r = valor([recibo("E2", "2026-11-02", "2026-11-15", 750_000)]);
  assert.deepEqual([r.valores[0]!.horas, r.valores[0]!.por_hora, r.valores[0]!.jornada_horas], [75, 10_000, 7.5]);
});

test("con turnos reales mandan las horas fichadas, con su descanso y la jornada real de cada turno", () => {
  const turnos = [turno("2026-11-03", "09:00", "17:30", { descanso_min: 30 }), turno("2026-11-04", "09:00", "16:00"), turno("2026-11-05", "09:00", "17:00", { estado: "Cancelado" }), turno("2026-11-06", "09:00", "11:00", { salida: null })];
  const r = valor([recibo("E1", "2026-11-02", "2026-11-15", 1_500_000)], { turnos });
  assert.deepEqual([r.valores[0]!.horas, r.valores[0]!.por_hora, r.valores[0]!.jornada_horas, r.valores[0]!.horas_de], [15, 100_000, 7.5, ["turnos"]]);
});

test("sin turnos pero con horario, valen las horas del horario en los días que toca, dentro de su vigencia", () => {
  const horarios: HorarioDeHoras[] = [{ empleo: "E1", dias: [1, 2, 3], entrada: "10:00", salida: "18:00", descanso_min: 60, desde: null, hasta: null }];
  const r = valor([recibo("E1", "2026-11-02", "2026-11-15", 1_400_000)], { horarios });
  // lunes a miércoles de dos semanas: 6 días de 7 h
  assert.deepEqual([r.valores[0]!.horas, r.valores[0]!.por_hora, r.valores[0]!.horas_de], [42, 33_333, ["horario"]]);
  const vencido = valor([recibo("E1", "2026-11-02", "2026-11-15", 1_400_000)], { horarios: [{ ...horarios[0]!, hasta: "2026-10-31" }] });
  assert.deepEqual(vencido.valores[0]!.horas_de, ["jornada"]);
});

test("dos empleos: el neto y las horas de ambos se suman", () => {
  const r = valor([recibo("E1", "2026-11-02", "2026-11-15", 1_000_000), recibo("E2", "2026-11-02", "2026-11-15", 500_000)]);
  // 80 h + 75 h, $15,000
  assert.deepEqual([r.valores[0]!.recibos, r.valores[0]!.horas, r.valores[0]!.por_hora], [2, 155, 9_677]);
});

test("solo cuentan los últimos tres meses completos con recibo; el mes en curso no", () => {
  const rs = [recibo("E1", "2026-12-01", "2026-12-15", 9_900_000), recibo("E1", "2026-11-02", "2026-11-15", 1_000_000), recibo("E1", "2026-10-02", "2026-10-15", 1_000_000), recibo("E1", "2026-09-01", "2026-09-15", 1_000_000), recibo("E1", "2026-07-01", "2026-07-15", 9_900_000)];
  const r = valor(rs);
  assert.equal(MESES_DE_RECIBOS, 3);
  assert.deepEqual(r.valores[0]!.meses, ["2026-09", "2026-10", "2026-11"]);
  assert.equal(r.valores[0]!.neto, 3_000_000);
  // un mes sin recibo no cuenta como uno de los tres: se salta
  const salto = valor([recibo("E1", "2026-11-02", "2026-11-15", 1_000_000), recibo("E1", "2026-08-03", "2026-08-14", 1_000_000)]);
  assert.deepEqual(salto.valores[0]!.meses, ["2026-08", "2026-11"]);
});

test("el primer día del mes siguiente aún no cuenta el mes anterior como completo hasta que termina", () => {
  assert.equal(valor([recibo("E1", "2026-12-01", "2026-12-15", 1_000_000)], { hoy: "2026-12-31" }).falta, "recibos");
  assert.equal(valor([recibo("E1", "2026-12-01", "2026-12-15", 1_000_000)], { hoy: "2027-01-01" }).falta, null);
});

test("sin recibos, o solo del mes en curso, no hay valor y se dice qué falta", () => {
  assert.deepEqual(valor([]), { valores: [], falta: "recibos" });
  assert.equal(valor([recibo("E1", "2026-12-01", "2026-12-15", 1_000_000)]).falta, "recibos");
});

test("recibos sin horas que repartir: no hay valor y se dice que faltan horas", () => {
  // un fin de semana sin turnos ni horario: ningún día hábil
  const r = valor([recibo("E1", "2026-11-07", "2026-11-08", 1_000_000)]);
  assert.deepEqual(r, { valores: [], falta: "horas" });
  // el recibo sin horas no arrastra el neto de los demás
  const mezcla = valor([recibo("E1", "2026-11-07", "2026-11-08", 9_000_000), recibo("E1", "2026-11-02", "2026-11-15", 1_000_000)]);
  assert.deepEqual([mezcla.valores[0]!.neto, mezcla.valores[0]!.por_hora, mezcla.valores[0]!.recibos], [1_000_000, 12_500, 1]);
});

test("otra moneda: cada una tiene su valor y no se mezclan", () => {
  const r = valor([recibo("E1", "2026-11-02", "2026-11-15", 1_000_000), recibo("E1", "2026-11-02", "2026-11-15", 80_000, { moneda: "USD" })]);
  assert.deepEqual(r.valores.map((v) => [v.moneda, v.por_hora]), [["MXN", 12_500], ["USD", 1_000]]);
});
