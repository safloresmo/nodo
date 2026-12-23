import assert from "node:assert/strict";
import { test } from "node:test";
import { validarDatos } from "../src/validar.ts";
import type { Datos } from "../src/leer.ts";

// El texto «venció hace N días» de un trámite pendiente: cuenta de la fecha de vencimiento a hoy, nunca al revés.

const auto = { id: "a1", version: 1, d: { id: "a1", nombre: "Norvia", motor: "Gasolina", tanque_l: 50, bateria_kwh: null, consumo_ref: null, tarifa_luz: null, moneda: "MXN", marca: null, modelo: null, variante: null, anio: null, tipo: null, color: null, foto: null, desde: null, nota: null } };
const tramite = (vence: string | null, estado = "Pendiente") => ({ id: "t1", version: 1, d: { id: "t1", auto: "a1", tipo: "Seguro", nombre: null, vence, costo: null, quien: null, estado, cumplido_el: null, moneda: "MXN" } });
const datos = (...tramites: ReturnType<typeof tramite>[]) => ({ area: "x", colecciones: {}, autos: [auto], placas: [], cargas: [], gastos: [], servicios: [], tramites }) as unknown as Datos;
const mensajes = (d: Datos) => validarDatos(d, "2026-12-22").avisos.map((a) => a.mensaje);

test("un trámite vencido dice cuántos días lleva vencido, y uno vigente o ya pagado no dice nada", () => {
  assert.deepEqual(mensajes(datos(tramite("2026-12-19"))), ["Norvia: el trámite «Seguro» venció hace 3 días"]);
  assert.deepEqual(mensajes(datos(tramite("2026-11-22"))), ["Norvia: el trámite «Seguro» venció hace 30 días"]);
  assert.deepEqual(mensajes(datos(tramite("2026-12-22"))), [], "vence hoy: todavía no venció");
  assert.deepEqual(mensajes(datos(tramite("2027-01-05"))), []);
  assert.deepEqual(mensajes(datos(tramite("2026-12-01", "Pagado"))), []);
});
