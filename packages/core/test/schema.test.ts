import assert from "node:assert/strict";
import { test } from "node:test";
import { type FieldError, type Schema, validateRecord } from "../src/schema.ts";

const all: Schema = {
  campos: {
    t: { tipo: "texto" },
    n: { tipo: "numero" },
    i: { tipo: "entero" },
    d: { tipo: "dinero", moneda: "MXN" },
    f: { tipo: "fecha" },
    b: { tipo: "booleano" },
  },
};

const errorsOf = (schema: Schema, data: unknown, options = {}): FieldError[] => {
  const result = validateRecord(schema, data, options);
  assert.equal(result.ok, false, JSON.stringify(data));
  return result.ok ? [] : result.errors;
};
const messageOf = (schema: Schema, data: unknown, options = {}) => errorsOf(schema, data, options)[0]?.message;

test("valores de cada tipo", () => {
  const data = { t: "a", n: 1.5, i: 2, d: -300, f: "2026-02-28", b: false };
  assert.deepEqual(validateRecord(all, data, { unit: "centavos" }), { ok: true, data });
});

test("lo que falta es null, nunca cero ni cadena vacía", () => {
  const empty = { t: null, n: null, i: null, d: null, f: null, b: null };
  assert.deepEqual(validateRecord(all, {}), { ok: true, data: empty });
  assert.deepEqual(validateRecord(all, { t: null, d: null }), { ok: true, data: empty });
  assert.deepEqual(validateRecord(all, { t: "", n: undefined }), { ok: true, data: empty });
  assert.deepEqual(validateRecord(all, { t: "   " }), { ok: true, data: empty });
});

test("entradas malas por tipo", () => {
  const malos: object[] = [{ t: 1 }, { n: "1" }, { n: NaN }, { n: Infinity }, { i: 1.5 }, { i: 2 ** 53 }, { d: 0.5 }, { d: "10" }, { f: "2026-02-30" }, { f: "2026-13-45" }, { f: "0000-00-00" }, { f: "28/02/2026" }, { b: 1 }, { b: "true" }, { t: "x".repeat(2001) }];
  for (const malo of malos) assert.equal(validateRecord(all, malo, { unit: "centavos" }).ok, false, JSON.stringify(malo));
});

test("un campo que no está en el esquema se rechaza con su clave", () => {
  assert.deepEqual(errorsOf(all, { otro: 1 }), [{ key: "otro", code: "invalido", message: "el campo «otro» no está en el esquema" }]);
  const prototype = JSON.parse('{"__proto__": 1, "constructor": 2}');
  assert.deepEqual(errorsOf(all, prototype).map((e) => e.key).sort(), ["__proto__", "constructor"]);
});

test("el registro debe ser un objeto", () => {
  for (const malo of [null, undefined, [], "x", 5]) assert.equal(validateRecord(all, malo).ok, false, String(malo));
});

test("devuelve todos los errores, cada uno con la clave de su campo", () => {
  const errors = errorsOf(all, { n: "1", f: "2026-02-31", extra: true });
  assert.deepEqual(errors.map((e) => e.key).sort(), ["extra", "f", "n"]);
  assert.ok(errors.every((e) => e.code === "invalido"));
});

test("los rechazos dicen cómo corregirlo", () => {
  const schema: Schema = { campos: { renta: { tipo: "dinero", moneda: "MXN" }, recamaras: { tipo: "entero" }, m2: { tipo: "numero" }, visto: { tipo: "fecha" }, mascotas: { tipo: "booleano" } } };
  assert.match(messageOf(schema, { renta: 120.5 }, { unit: "centavos" }) ?? "", /«renta» debe ser un entero en centavos.*12050/);
  assert.match(messageOf(schema, { recamaras: "2" }) ?? "", /«recamaras» no es de tipo entero: debe ser un número entero, sin comillas/);
  assert.match(messageOf(schema, { m2: "80" }) ?? "", /«m2» no es de tipo numero: debe ser un número/);
  assert.match(messageOf(schema, { visto: "2026-02-31" }) ?? "", /«visto» no es de tipo fecha: debe ser una fecha que exista, como AAAA-MM-DD/);
  assert.match(messageOf(schema, { mascotas: "sí" }) ?? "", /«mascotas» no es de tipo booleano: debe ser true o false/);
});

test("el dinero en pesos se lleva a centavos y el de centavos no se toca", () => {
  const schema: Schema = { campos: { d: { tipo: "dinero", moneda: "MXN" } } };
  assert.deepEqual(validateRecord(schema, { d: "$1,234.56" }, { unit: "pesos" }), { ok: true, data: { d: 123456 } });
  assert.deepEqual(validateRecord(schema, { d: 161 }, { unit: "pesos" }), { ok: true, data: { d: 16100 } });
  assert.deepEqual(validateRecord(schema, { d: 16100 }, { unit: "centavos" }), { ok: true, data: { d: 16100 } });
  assert.deepEqual(validateRecord(schema, { d: null }), { ok: true, data: { d: null } });
});

test("sin unidad un dinero con valor se rechaza", () => {
  const schema: Schema = { campos: { d: { tipo: "dinero", moneda: "MXN" } } };
  assert.match(messageOf(schema, { d: 100 }) ?? "", /es dinero: indica la unidad/);
});

test("el dinero en pesos con decimales de más, no finito o enorme se rechaza", () => {
  const schema: Schema = { campos: { d: { tipo: "dinero", moneda: "MXN" } } };
  for (const d of [10.005, 0.1 + 0.2, NaN, Infinity, "abc", "1e999", "$abc", 1e21, "1" + "0".repeat(30), {}, [10], true]) {
    assert.equal(validateRecord(schema, { d }, { unit: "pesos" }).ok, false, String(d));
  }
});

test("enlace solo acepta https completo, sin credenciales", () => {
  const schema: Schema = { campos: { u: { tipo: "enlace" } } };
  const url = "https://www.inmuebles24.com/casa-123.html?x=1";
  assert.deepEqual(validateRecord(schema, { u: url }), { ok: true, data: { u: url } });
  assert.equal(validateRecord(schema, { u: "https://ejemplo.com/a@b" }).ok, true);
  for (const u of ["http://sitio.com", "javascript:alert(1)", "data:text/html,x", "https://", "https://a b.com", "sitio.com", 5, `https://a.com/${"x".repeat(2000)}`]) {
    assert.equal(validateRecord(schema, { u }).ok, false, String(u));
  }
  for (const u of ["https://yo:clave@ejemplo.com/a", "https://yo@ejemplo.com/", "https://:p@ejemplo.com/"]) {
    assert.match(messageOf(schema, { u }) ?? "", /dirección https completa, sin espacios/, u);
  }
});

test("imagen guarda la dirección de origen: solo https, sin credenciales, de largo acotado", () => {
  const schema: Schema = { campos: { f: { tipo: "imagen" } } };
  const url = "https://cdn.ejemplo.com/p/zapatos.jpg?w=800";
  assert.deepEqual(validateRecord(schema, { f: url }), { ok: true, data: { f: url } });
  assert.deepEqual(validateRecord(schema, { f: null }), { ok: true, data: { f: null } });
  for (const f of ["http://cdn.ejemplo.com/a.jpg", "data:image/png;base64,AAAA", "javascript:alert(1)", "//cdn.ejemplo.com/a.jpg", "https://", "https://a b.com/x.png", "file:///etc/passwd", 7, ["https://a.com/x.png"], `https://a.com/${"x".repeat(2000)}`]) {
    assert.equal(validateRecord(schema, { f }).ok, false, String(f));
  }
  for (const f of ["https://yo:clave@ejemplo.com/a.png", "https://yo@ejemplo.com/a.png"]) assert.match(messageOf(schema, { f }) ?? "", /dirección https de la imagen/, f);
});

test("el tipo lista admite de 1 a 12 textos cortos", () => {
  const schema: Schema = { campos: { l: { tipo: "lista" } } };
  const long = "x".repeat(40);
  const ok = validateRecord(schema, { l: ["Acepta mascotas", long] });
  assert.equal(ok.ok, true);
  assert.equal(validateRecord(schema, { l: Array(12).fill("a") }).ok, true);
  assert.equal(validateRecord(schema, { l: null }).ok, true);
  for (const l of [[], Array(13).fill("a"), [""], ["  "], [`${long}x`], [1], [null], "a", {}]) {
    assert.match(messageOf(schema, { l }) ?? "", /lista de hasta 12 textos cortos \(40 caracteres\)/, JSON.stringify(l));
  }
});

test("opciones: una escrita con otras mayúsculas se guarda como la opción", () => {
  const schema: Schema = { campos: { sentido: { tipo: "texto", opciones: ["entrada", "salida"] } } };
  assert.deepEqual(validateRecord(schema, { sentido: "  Salida " }), { ok: true, data: { sentido: "salida" } });
  assert.match(messageOf(schema, { sentido: "otro" }) ?? "", /es uno de: entrada, salida/);
});

test("minimo y maximo rechazan lo que se pasa del tope", () => {
  const schema: Schema = { campos: { animo: { tipo: "entero", minimo: 1, maximo: 5 } } };
  assert.equal(validateRecord(schema, { animo: 5 }).ok, true);
  assert.equal(validateRecord(schema, { animo: 1 }).ok, true);
  assert.match(messageOf(schema, { animo: 6 }) ?? "", /a lo más 5/);
  assert.match(messageOf(schema, { animo: 0 }) ?? "", /al menos 1/);
  const money: Schema = { campos: { d: { tipo: "dinero", moneda: "MXN", maximo: 10000 } } };
  assert.match(messageOf(money, { d: 10001 }, { unit: "centavos" }) ?? "", /a lo más \$100\.00/);
});

test("requerido y alta: lo de alta se pide al crear y no al editar", () => {
  const schema: Schema = { campos: { tz: { tipo: "texto", alta: true, etiqueta: "Zona horaria" }, nombre: { tipo: "texto", requerido: true } } };
  assert.deepEqual(errorsOf(schema, {}, { create: true }).map((e) => e.key), ["tz", "nombre"]);
  assert.match(messageOf(schema, {}, { create: true }) ?? "", /falta el campo «tz» \(Zona horaria\)/);
  assert.deepEqual(errorsOf(schema, {}).map((e) => e.key), ["nombre"]);
  assert.equal(validateRecord(schema, { nombre: "x" }).ok, true);
  assert.equal(validateRecord(schema, { nombre: "  " }).ok, false);
});

test("un dinero con moneda_en necesita una moneda válida en ese campo", () => {
  const schema: Schema = { campos: { moneda: { tipo: "texto" }, monto: { tipo: "dinero", moneda_en: "moneda" } } };
  assert.equal(validateRecord(schema, { moneda: "USD", monto: 500 }, { unit: "centavos" }).ok, true);
  assert.equal(validateRecord(schema, { monto: null }).ok, true);
  for (const moneda of [undefined, "usd", "EUR"]) {
    assert.match(messageOf(schema, { moneda, monto: 500 }, { unit: "centavos" }) ?? "", /necesita su moneda en «moneda»/, String(moneda));
  }
});

test("un tipo desconocido en el esquema se rechaza sin romper", () => {
  const schema = { campos: { a: { tipo: "constructor" } } } as unknown as Schema;
  assert.match(messageOf(schema, { a: 1 }) ?? "", /tipo desconocido/);
});

test("relacion: solo la forma del id; que exista lo comprueba la base", () => {
  const rel: Schema = { campos: { cuenta: { tipo: "relacion", coleccion: "cuentas", requerido: true } } };
  const id = "0192f0b2-3c4d-7e5f-8a9b-0c1d2e3f4a5b";
  assert.deepEqual(validateRecord(rel, { cuenta: id }), { ok: true, data: { cuenta: id } });
  for (const malo of ["Nómina", 5, "0192f0b2", id.toUpperCase().slice(0, 35)]) assert.equal(validateRecord(rel, { cuenta: malo }).ok, false, String(malo));
  assert.match(messageOf(rel, { cuenta: "Nómina" }) ?? "", /«cuenta» no es de tipo relacion.*id \(uuid\)/);
  assert.match(messageOf(rel, {}) ?? "", /falta el campo «cuenta»/);
});

test("un campo llamado «constructor» (o «toString») no toma lo heredado cuando el registro no lo trae", () => {
  const schema = JSON.parse('{"campos":{"constructor":{"tipo":"texto"},"toString":{"tipo":"texto"},"nombre":{"tipo":"texto","requerido":true}}}') as Schema;
  const r = validateRecord(schema, { nombre: "x" });
  assert.deepEqual(r, { ok: true, data: { constructor: null, toString: null, nombre: "x" } });
  assert.deepEqual(validateRecord(schema, { nombre: "x", constructor: "propio" }), { ok: true, data: { constructor: "propio", toString: null, nombre: "x" } });
});
