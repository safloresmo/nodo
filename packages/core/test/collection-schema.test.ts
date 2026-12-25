import assert from "node:assert/strict";
import { test } from "node:test";
import { DomainError } from "../src/errors.ts";
import { EJEMPLO_DE_CAMPO, planSchemaChange, problemasDeCambio, problemasDeEsquema, validateCollectionSchema } from "../src/collection-schema.ts";
import type { Schema } from "../src/schema.ts";

const invalido = (re: RegExp) => (e: unknown) => e instanceof DomainError && e.code === "invalido" && re.test(e.message);
const base: Schema = { campos: { cosa: { tipo: "texto", requerido: true }, monto: { tipo: "dinero", moneda: "MXN" } } };

test("un esquema bien armado pasa", () => {
  const s = { campos: { a_1: { tipo: "texto", opciones: ["x", "y"] }, m: { tipo: "dinero", moneda_en: "a_1", minimo: 0, maximo: 5 }, o: { tipo: "fecha", oculto: true } } };
  assert.equal(validateCollectionSchema(s), s);
});

test("rechaza lo mal armado, con un mensaje claro", () => {
  const casos: [unknown, RegExp][] = [
    [null, /objeto/],
    [{ campos: {} }, /al menos un campo/],
    [{ campos: { Mal: { tipo: "texto" } } }, /clave/],
    [{ campos: { "1a": { tipo: "texto" } } }, /clave/],
    [{ campos: { a: { tipo: "color" } } }, /tipo desconocido/],
    [{ campos: { a: { tipo: "entero", opciones: ["x"] } } }, /solo va en campos de texto/],
    [{ campos: { a: { tipo: "texto", opciones: [] } } }, /opciones/],
    [{ campos: { a: { tipo: "texto", moneda: "MXN" } } }, /solo va en campos de dinero/],
    [{ campos: { a: { tipo: "dinero", moneda_en: "z" } } }, /no existe/],
    [{ campos: { a: { tipo: "numero", minimo: 5, maximo: 1 } } }, /mínimo es mayor/],
    [{ campos: { a: { tipo: "texto", raro: 1 } } }, /propiedad/],
    [{ campos: { a: { tipo: "texto" }, b: { tipo: "texto" } }, orden: ["a"] }, /orden/],
    [{ campos: { a: { tipo: "texto" }, b: { tipo: "texto" } }, orden: ["a", "a"] }, /orden/],
    [{ campos: Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`c${i}`, { tipo: "texto" }])) }, /hasta 60/],
  ];
  for (const [s, re] of casos) assert.throws(() => validateCollectionSchema(s), invalido(re), JSON.stringify(s)?.slice(0, 60));
});

test("planSchemaChange permite añadir campos y cambiar lo que no rompe datos", () => {
  const nuevo = { campos: { cosa: { tipo: "texto", etiqueta: "Cosa", requerido: false }, monto: { tipo: "dinero", moneda: "MXN", oculto: true }, nota: { tipo: "texto", alta: true } } };
  assert.equal(planSchemaChange(base, nuevo), nuevo);
});

test("planSchemaChange no deja desaparecer un campo ni cambiar su tipo", () => {
  assert.throws(() => planSchemaChange(base, { campos: { cosa: { tipo: "texto" } } }), invalido(/«monto» no puede desaparecer.*oculto: true/));
  assert.throws(() => planSchemaChange(base, { campos: { cosa: { tipo: "entero" }, monto: { tipo: "dinero" } } }), invalido(/tipo del campo «cosa»/));
});

test("planSchemaChange rechaza un campo nuevo requerido y sugiere alta", () => {
  assert.throws(() => planSchemaChange(base, { campos: { ...base.campos, nota: { tipo: "texto", requerido: true } } }), invalido(/alta: true/));
});

test("relacion necesita la clave de su colección, y solo ella la lleva", () => {
  const ok = { campos: { cuenta: { tipo: "relacion", coleccion: "cuentas" } } };
  assert.equal(validateCollectionSchema(ok), ok);
  assert.throws(() => validateCollectionSchema({ campos: { cuenta: { tipo: "relacion" } } }), invalido(/necesita «coleccion»/));
  assert.throws(() => validateCollectionSchema({ campos: { cuenta: { tipo: "relacion", coleccion: "Cuentas!" } } }), invalido(/necesita «coleccion»/));
  assert.throws(() => validateCollectionSchema({ campos: { a: { tipo: "texto", coleccion: "cuentas" } } }), invalido(/solo va en campos de relación/));
});

test("planSchemaChange: una relación no cambia de colección y los campos propios no se tocan", () => {
  const actual: Schema = { campos: { cuenta: { tipo: "relacion", coleccion: "cuentas" }, nombre: { tipo: "texto" } } };
  assert.throws(() => planSchemaChange(actual, { campos: { cuenta: { tipo: "relacion", coleccion: "otra" }, nombre: { tipo: "texto" } } }), invalido(/no se puede apuntar a otra/));
  assert.throws(() => planSchemaChange(actual, { campos: { ...actual.campos, nombre: { tipo: "texto", etiqueta: "Nombre" } } }, ["nombre"]), invalido(/de un módulo/));
  const con = { campos: { ...actual.campos, nota: { tipo: "texto" } } };
  assert.equal(planSchemaChange(actual, con, ["nombre", "cuenta"]), con);
});

test("un esquema con varios fallos los devuelve todos, con su ruta y su arreglo, y el mensaje es el del primero", () => {
  const malo = { campos: { Mal: { tipo: "texto" }, a: { tipo: "color" }, b: { tipo: "entero", opciones: ["x"] }, c: { tipo: "relacion" }, d: { tipo: "numero", minimo: 5, maximo: 1 } } };
  const problemas = problemasDeEsquema(malo);
  assert.deepEqual(problemas.map((p) => p.donde), ["campos.Mal", "campos.a.tipo", "campos.b.opciones", "campos.c.coleccion", "campos.d.minimo"]);
  for (const p of problemas) assert.ok(p.mensaje && p.arreglo, p.donde);
  assert.match(problemas[3]!.arreglo, /"tipo":"relacion"/);
  try {
    validateCollectionSchema(malo);
    assert.fail("debía lanzar");
  } catch (e) {
    assert.ok(e instanceof DomainError && e.code === "invalido");
    assert.match(e.message, /^la clave «Mal» no vale.*\(y 4 problemas más: mira «detalle\.errores»\)$/);
    assert.equal((e.detail as { errores: unknown[]; total: number }).errores.length, 5);
  }
});

test("el ejemplo de cada tipo de campo es un esquema válido", () => {
  for (const [tipo, def] of Object.entries(EJEMPLO_DE_CAMPO)) assert.equal(problemasDeEsquema({ campos: { x: def, v: { tipo: "texto" } } }).length, 0, tipo);
  assert.deepEqual(Object.keys(EJEMPLO_DE_CAMPO).sort(), ["booleano", "dinero", "enlace", "entero", "fecha", "imagen", "lista", "numero", "relacion", "texto"]);
});

test("planSchemaChange junta todos los problemas del cambio", () => {
  const nuevo = { campos: { cosa: { tipo: "entero" }, nota: { tipo: "texto", requerido: true } } };
  assert.deepEqual(problemasDeCambio(base, nuevo).map((p) => p.donde), ["campos.cosa.tipo", "campos.monto", "campos.nota.requerido"]);
  assert.throws(() => planSchemaChange(base, nuevo), invalido(/tipo del campo «cosa».*\(y 2 problemas más/));
});

test("un enlace pasa a imagen y vuelve; ningún otro cambio de tipo", () => {
  const con = (tipo: string): Schema => ({ campos: { foto: { tipo } as never } });
  assert.equal(planSchemaChange(con("enlace"), con("imagen")).campos.foto!.tipo, "imagen");
  assert.equal(planSchemaChange(con("imagen"), con("enlace")).campos.foto!.tipo, "enlace");
  assert.throws(() => planSchemaChange(con("texto"), con("imagen")), invalido(/tipo del campo «foto»/));
  assert.throws(() => planSchemaChange(con("imagen"), con("texto")), invalido(/tipo del campo «foto»/));
});

test("«opciones_propias» solo va en un texto con opciones y es booleano", () => {
  const donde = (campo: object) => problemasDeEsquema({ campos: { lugar: campo } }).map((p) => p.donde);
  assert.deepEqual(donde({ tipo: "texto", opciones: ["a"], opciones_propias: true }), []);
  assert.deepEqual(donde({ tipo: "texto", opciones_propias: true }), ["campos.lugar.opciones_propias"]);
  assert.deepEqual(donde({ tipo: "entero", opciones_propias: true }), ["campos.lugar.opciones_propias"]);
  assert.deepEqual(donde({ tipo: "texto", opciones: ["a"], opciones_propias: "si" }), ["campos.lugar.opciones_propias"]);
});

test("«propio» es booleano", () => {
  const donde = (propio: unknown) => problemasDeEsquema({ campos: { x_color: { tipo: "texto", propio } } }).map((p) => p.donde);
  assert.deepEqual(donde(true), []);
  assert.deepEqual(donde("si"), ["campos.x_color.propio"]);
});
