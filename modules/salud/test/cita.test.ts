import assert from "node:assert/strict";
import { test } from "node:test";
import { resumenParaCita } from "../src/cita.ts";
import type { Datos } from "../src/leer.ts";

const HOY = "2026-12-21"; // lunes
const reg = <T>(d: T) => ({ id: `r${Math.random()}`, version: 1, d });
const vacio = (extra: Partial<Datos> = {}): Datos => ({ area: "a", hoy: HOY, colecciones: {}, habitosDefinidos: [], pesajes: [], entrenos: [], ejercicios: [], series: [], comidas: [], metricas: [], habitos: [], agenda: [], metas: [], ...extra });
const peso = (fecha: string, kilos: number) => reg({ fecha, kilos, medido_en: null, origen: null, grasa: null, cintura: null });
const entreno = (fecha: string) => reg({ fecha, actividad: "Pierna", tipo: null, inicio: null, minutos: 50, esfuerzo: null, origen: null });
const metrica = (fecha: string, m: object) => reg({ fecha, pasos: null, sueno_min: null, pulso_reposo: null, hrv: null, parcial: null, confirmado: null, origen: null, ...m });
const dia = (dia: string, marcas: Record<string, boolean>) => reg({ dia, ...marcas });
const cita = (fecha: string, que: string, extra: object = {}) => reg({ fecha, que, tipo: "Cita médica", hora: null, detalle: null, hecho: null, cada_dias: null, ...extra });

test("sin datos no sale ninguna parte", () => {
  const r = resumenParaCita(vacio(), HOY, 90);
  assert.deepEqual([r.peso, r.entrenamientos, r.habitos, r.medidas, r.citas], [null, null, [], [], { pasadas: [], proxima: null }]);
  assert.equal(r.desde, "2026-09-23");
});

test("un solo pesaje: primero y último son el mismo y no hay cambio", () => {
  const r = resumenParaCita(vacio({ pesajes: [peso("2026-12-10", 80.4)] as never }), HOY, 30);
  assert.deepEqual(r.peso, { registros: 1, primero: { fecha: "2026-12-10", kg: 80.4 }, ultimo: { fecha: "2026-12-10", kg: 80.4 }, cambio_kg: null, puntos: [{ fecha: "2026-12-10", kg: 80.4 }] });
});

test("peso: dos pesajes dan el cambio y los límites del periodo cuentan solo lo de dentro", () => {
  // 30 días hasta el 21 de dic: del 22 de nov al 21 de dic
  const r = resumenParaCita(vacio({ pesajes: [peso("2026-11-21", 90), peso("2026-11-22", 82), peso("2026-12-21", 80.5), peso("2026-12-22", 70)] as never }), HOY, 30);
  assert.equal(r.peso?.primero.kg, 82);
  assert.equal(r.peso?.ultimo.kg, 80.5);
  assert.equal(r.peso?.cambio_kg, -1.5);
  assert.equal(r.peso?.registros, 2);
});

test("entrenamientos: cuántos y en cuántas semanas distintas, con los límites del periodo", () => {
  const r = resumenParaCita(vacio({ entrenos: ["2026-11-21", "2026-11-22", "2026-11-23", "2026-11-25", "2026-12-21", "2026-12-22"].map(entreno) as never }), HOY, 30);
  // el 22 y el 25 caen en la semana del 23 de nov; el 23 también; el 21 de dic abre otra
  assert.deepEqual(r.entrenamientos, { total: 4, semanas: 3 });
});

test("hábito diario creado a mitad del periodo: cuenta desde su primer registro", () => {
  const datos = vacio({
    habitosDefinidos: [{ clave: "agua", etiqueta: "Agua", meta_semanal: null }, { clave: "leer", etiqueta: "Leer", meta_semanal: null }],
    // «agua» existe desde el 1 de dic; «leer» se añadió el 15 (antes las filas no lo traen)
    habitos: [dia("2026-12-01", { agua: true }), dia("2026-12-05", { agua: false }), dia("2026-12-15", { agua: true, leer: true }), dia("2026-12-16", { agua: true, leer: false })] as never,
  });
  const r = resumenParaCita(datos, HOY, 90);
  const agua = r.habitos.find((h) => h.clave === "agua")!;
  assert.deepEqual([agua.por, agua.hechos, agua.posibles, agua.desde, agua.registros], ["dias", 3, 21, "2026-12-01", 4]);
  const leer = r.habitos.find((h) => h.clave === "leer")!;
  assert.deepEqual([leer.hechos, leer.posibles, leer.desde, leer.registros], [1, 7, "2026-12-15", 2]);
});

test("hábito semanal: semanas de lunes a domingo; la que sigue abierta solo cuenta si ya cumple", () => {
  const datos = vacio({
    habitosDefinidos: [{ clave: "correr", etiqueta: "Correr", meta_semanal: 2 }],
    habitos: [
      // semana del 30 nov: cumple (2); del 7 dic: no (1); del 14 dic: cumple (3)
      dia("2026-11-30", { correr: true }), dia("2026-12-02", { correr: true }),
      dia("2026-12-08", { correr: true }),
      dia("2026-12-14", { correr: true }), dia("2026-12-15", { correr: true }), dia("2026-12-18", { correr: true }),
    ] as never,
  });
  // hoy lunes 21: la semana en curso va en 0 y no cuenta como posible
  const r = resumenParaCita(datos, HOY, 90).habitos[0]!;
  assert.deepEqual([r.por, r.hechos, r.posibles, r.desde], ["semanas", 2, 3, "2026-11-30"]);
  // el miércoles 23 con la meta ya cumplida, la semana abierta sí suma
  const cumple = { ...datos, habitos: [...datos.habitos, dia("2026-12-21", { correr: true }), dia("2026-12-22", { correr: true })] };
  const r2 = resumenParaCita(cumple as never, "2026-12-23", 90).habitos[0]!;
  assert.deepEqual([r2.hechos, r2.posibles], [3, 4]);
});

test("medidas con un solo registro: promedio, mínimo y máximo coinciden; el sueño va en horas", () => {
  const r = resumenParaCita(vacio({ metricas: [metrica("2026-12-20", { sueno_min: 450 })] as never }), HOY, 30);
  assert.deepEqual(r.medidas, [{ clave: "sueno_horas", etiqueta: "Sueño por noche", unidad: "h", promedio: 7.5, minimo: 7.5, maximo: 7.5, registros: 1 }]);
});

test("medidas: promedio, mínimo, máximo y registros; sin días parciales ni fuera del periodo", () => {
  const r = resumenParaCita(vacio({ metricas: [metrica("2026-12-18", { pulso_reposo: 58 }), metrica("2026-12-19", { pulso_reposo: 62 }), metrica("2026-12-20", { pulso_reposo: 70, parcial: true }), metrica("2026-11-21", { pulso_reposo: 99 })] as never }), HOY, 30);
  assert.deepEqual(r.medidas.map((m) => [m.clave, m.promedio, m.minimo, m.maximo, m.registros]), [["pulso_reposo", 60, 58, 62, 2]]);
});

test("citas: las pasadas del periodo (sin medicamentos) y la próxima sin hacer", () => {
  const r = resumenParaCita(
    vacio({ agenda: [cita("2026-11-20", "Muy vieja"), cita("2026-12-02", "Análisis", { tipo: "Estudio", hecho: true }), cita("2026-12-10", "Pastilla", { tipo: "Medicamento" }), cita("2026-12-21", "Hoy sin hacer"), cita("2026-12-30", "Cardiólogo", { hora: "09:00" }), cita("2026-12-25", "Ya hecha", { hecho: true })] as never }),
    HOY,
    30,
  );
  assert.deepEqual(r.citas.pasadas.map((c) => c.que), ["Análisis"]);
  assert.equal(r.citas.proxima?.que, "Hoy sin hacer");
  assert.equal(resumenParaCita(vacio({ agenda: [cita("2026-12-22", "Dentista")] as never }), HOY, 30).citas.proxima?.fecha, "2026-12-22");
});
