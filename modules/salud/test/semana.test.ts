import assert from "node:assert/strict";
import { test } from "node:test";
import { semanaDeSalud } from "../src/semana.ts";

const HOY = "2026-12-21"; // la semana es del 15 al 21; la anterior, del 8 al 14
const reg = <T>(d: T) => ({ id: "x", version: 1, d });
const peso = (fecha: string, kilos: number) => reg({ fecha, kilos, medido_en: null, origen: null, grasa: null, cintura: null });
const entreno = (fecha: string) => reg({ fecha, actividad: "Pierna", tipo: null, inicio: null, minutos: 50, esfuerzo: null, origen: null });
const habitosDefinidos = [{ clave: "agua", etiqueta: "Agua", meta_semanal: null }];
const dia = (dia: string, agua: boolean) => reg({ dia, agua });

test("entrenos, peso y hábitos de la semana contra la anterior", () => {
  const r = semanaDeSalud(
    {
      entrenos: [entreno("2026-12-15"), entreno("2026-12-17"), entreno("2026-12-21"), entreno("2026-12-09"), entreno("2026-12-10")].map((e) => e as never),
      pesajes: [peso("2026-12-10", 80), peso("2026-12-14", 80), peso("2026-12-20", 79.5)].map((e) => e as never),
      habitos: [dia("2026-12-16", true), dia("2026-12-17", true), dia("2026-12-18", false), dia("2026-12-10", true)] as never,
      habitosDefinidos,
    },
    HOY,
  );
  assert.deepEqual(r, [
    { texto: "Entrenos", valor: "3", nota: "1 más que la semana anterior" },
    { texto: "Peso", valor: "79.5 kg", nota: "0.5 kg menos que la semana anterior" },
    { texto: "Hábitos cumplidos", valor: "2", nota: "1 más que la semana anterior" },
  ]);
});

test("sin datos de la semana no hay renglones; sin semana anterior, sin comparación", () => {
  assert.deepEqual(semanaDeSalud({ entrenos: [], pesajes: [], habitos: [], habitosDefinidos }, HOY), []);
  assert.deepEqual(semanaDeSalud({ entrenos: [entreno("2026-12-01") as never], pesajes: [peso("2026-12-01", 80) as never], habitos: [dia("2026-12-01", true)] as never, habitosDefinidos }, HOY), []);
  assert.deepEqual(semanaDeSalud({ entrenos: [entreno("2026-12-20") as never], pesajes: [peso("2026-12-20", 80) as never], habitos: [], habitosDefinidos }, HOY), [
    { texto: "Entrenos", valor: "1" },
    { texto: "Peso", valor: "80 kg" },
  ]);
});
