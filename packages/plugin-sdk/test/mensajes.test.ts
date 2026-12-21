import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { mensajeDeEntrada } from "../src/mensajes.ts";

const esquema = z.strictObject({
  nombre: z.string().min(2).max(5),
  edad: z.number().int().min(1),
  tipo: z.enum(["a", "b"]),
  lista: z.array(z.string()).min(1),
  id: z.uuid().optional(),
  clave: z.string().regex(/^[a-z]+$/, "solo minúsculas").optional(),
  raro: z.string().refine((v) => v !== "x", "no puede ser x").optional(),
});
const mensaje = (entrada: unknown) => {
  const r = esquema.safeParse(entrada);
  assert.ok(!r.success);
  return mensajeDeEntrada(r.error.issues);
};

test("los errores de la entrada salen en español y sin símbolos", () => {
  const m = mensaje({ nombre: "x", edad: "7", tipo: "c", lista: [], id: "no", raro: "x", sobra: 1 });
  assert.doesNotMatch(m, /[✖→]|Invalid|Unrecognized|expected|Too /);
  assert.match(m, /«nombre»: necesita al menos 2 caracteres/);
  assert.match(m, /«edad»: debe ser un número/);
  assert.match(m, /«tipo»: debe ser uno de «a», «b»/);
  assert.match(m, /«lista»: necesita al menos 1 elemento/);
  assert.match(m, /«id»: no tiene el formato esperado/);
  assert.match(m, /«raro»: no puede ser x/);
  assert.match(mensaje({ nombre: "ok", edad: 1, tipo: "a", lista: ["x"], clave: "A1" }), /«clave»: solo minúsculas/);
  assert.match(m, /La petición: no existe el campo «sobra»/);
});

test("un dato que falta se dice como tal", () => {
  assert.match(mensaje({}), /«nombre»: falta este dato \(debe ser un texto\)/);
  assert.match(mensaje({ nombre: "abcdefg", edad: 1, tipo: "a", lista: ["x"] }), /«nombre»: admite como máximo 5 caracteres/);
});
