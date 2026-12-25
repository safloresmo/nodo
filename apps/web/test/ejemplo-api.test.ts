import assert from "node:assert/strict";
import { test } from "node:test";
import { camposDe, ejemploDe } from "../src/integraciones/ejemplo-api.ts";

const esquema = {
  type: "object",
  required: ["area", "nivel", "motivo", "lineas", "datos"],
  properties: {
    area: { type: "string", format: "uuid" },
    nivel: { type: "string", enum: ["leer", "datos"] },
    motivo: { type: "string" },
    nota: { type: "string" },
    lineas: { type: "array", items: { type: "object", required: ["monto"], properties: { monto: { type: "string" }, extra: { type: "number" } } } },
    datos: { type: "object", required: ["activo"], properties: { activo: { type: "boolean" } } },
  },
};

test("el ejemplo trae solo los campos obligatorios con valores verosímiles", () => {
  assert.deepEqual(ejemploDe(esquema), {
    area: "00000000-0000-7000-8000-000000000000",
    nivel: "leer",
    motivo: "Prueba desde la API",
    lineas: [{ monto: "150.00" }],
    datos: { activo: false },
  });
});

test("un valor por defecto y una unión con nulo se respetan", () => {
  assert.deepEqual(ejemploDe({ type: "object", required: ["a", "b"], properties: { a: { type: "integer", default: 5 }, b: { anyOf: [{ type: "null" }, { type: "string", enum: ["x"] }] } } }), { a: 5, b: "x" });
});

test("sin campos obligatorios sale un objeto vacío", () => {
  assert.deepEqual(ejemploDe({ type: "object", properties: { a: { type: "string" } } }), {});
});

test("los campos dicen tipo, obligatoriedad y opciones", () => {
  const c = camposDe(esquema);
  assert.deepEqual(c.find((x) => x.nombre === "nivel"), { nombre: "nivel", tipo: "opción", obligatorio: true, valores: ["leer", "datos"], descripcion: undefined });
  assert.equal(c.find((x) => x.nombre === "nota")?.obligatorio, false);
  assert.equal(c.find((x) => x.nombre === "lineas")?.tipo, "lista de objeto");
});
