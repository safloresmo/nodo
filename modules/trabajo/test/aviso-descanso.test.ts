import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { withActor } from "@nodo/db";
import { avisosTrabajo } from "../src/avisos.ts";
import { sumarDias } from "../src/calculos.ts";
import { HOY, type Mundo, preparar } from "./ayuda.ts";

// El texto de cuántos días faltan para el siguiente turno cuenta del día de hoy al del turno, nunca al revés.

let m: Mundo;
before(async () => {
  m = await preparar();
});
after(() => m?.cerrar());

test("el aviso de descanso dice en cuántos días es el siguiente turno, y «mañana» cuando es mañana", async () => {
  await m.correr(m.ana, "definir_empleo", { nombre: "Tienda", moneda: "MXN", periodo_pago: "Semanal", dias_para_pago: 0, motivo: "prueba" });
  const turno = sumarDias(HOY, 10);
  await m.correr(m.ana, "registrar_turno", { empleo: "Tienda", fecha: turno, entrada: "09:00", salida: "17:00", estado: "Programado", motivo: "prueba" });
  const detalle = async (hoy: string) => (await withActor(m.pool, m.ana, (tx) => avisosTrabajo.hoy({ tx, userId: m.ana.userId, area: m.area, hoy, completo: true }))).find((x) => x.tipo === "descanso")?.detalle;
  assert.equal(await detalle(sumarDias(turno, -3)), "Tu siguiente turno es en 3 días: Tienda, 09:00–17:00");
  assert.equal(await detalle(sumarDias(turno, -1)), "Tu siguiente turno es mañana: Tienda, 09:00–17:00");
});
