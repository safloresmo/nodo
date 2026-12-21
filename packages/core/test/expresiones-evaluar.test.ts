import assert from "node:assert/strict";
import { test } from "node:test";
import { type Almacen, HOY, compilar, esquemas, evaluar, fuenteDe } from "./expresiones-fixtura.ts";
import { compilarDefiniciones, crearEvaluador, redondeoMitad } from "../src/expresiones.ts";

const v = (f: string, datos: Record<string, unknown> = {}, caso = {}) => evaluar(f, datos, caso).valor;
const din = (centavos: number, moneda = "MXN") => ({ centavos, moneda });

test("aritmética y precedencia con valores", () => {
  assert.equal(v("1 + 2 * 3"), 7);
  assert.equal(v("(1 + 2) * 3"), 9);
  assert.equal(v("10 - 4 - 3"), 3);
  assert.equal(v("8 / 4 / 2"), 1);
  assert.equal(v("-km + 10", { km: 3 }), 7);
  assert.equal(v("km * factor", { km: 4, factor: 0.5 }), 2);
  assert.equal(v("km > 3 y km < 10", { km: 5 }), true);
  assert.equal(v("no (km = 5)", { km: 5 }), false);
  assert.equal(v("abs(-5) + abs(km)", { km: -2 }), 7);
  assert.equal(v("min(3, 1, 2) * max(1, 9)"), 9);
});

test("vacíos: se propagan con su motivo y nunca lanzan", () => {
  const r = evaluar("km + 1");
  assert.equal(r.valor, null);
  assert.match(r.motivo!, /«km» está vacío/);
  assert.equal(evaluar("km + 1", { km: null }).valor, null);
  assert.equal(evaluar("km + 1", { km: "x" }).motivo, "el campo «km» no tiene un valor válido");
  assert.equal(evaluar("km / 0", { km: 4 }).motivo, "división entre cero");
  assert.equal(evaluar("1 / (km - km)", { km: 4 }).motivo, "división entre cero");
  assert.equal(evaluar("precio / 0", { precio: 100 }).motivo, "división entre cero");
  assert.equal(evaluar("precio / (km - km)", { precio: 100, km: 3 }).motivo, "división entre cero");
  assert.equal(evaluar("precio / precio", { precio: 0 }).motivo, "división entre cero");
  assert.equal(evaluar("o_si_vacio(km, vacio)").motivo, "el valor es vacío");
});

test("vacio(), o_si_vacio() y la lógica con vacíos", () => {
  assert.equal(v("vacio(km)"), true);
  assert.equal(v("vacio(km)", { km: 0 }), false);
  assert.equal(v("vacio(nombre)", { nombre: "" }), true);
  assert.equal(v("o_si_vacio(km, 7)"), 7);
  assert.equal(v("o_si_vacio(km, 7)", { km: 2 }), 2);
  assert.equal(v("o_si_vacio(nombre, \"sin nombre\")"), "sin nombre");
  assert.equal(v("km > 1 o activo", { activo: true }), true);
  assert.equal(v("km > 1 y activo", { activo: false }), false);
  assert.equal(v("km > 1 y activo", { activo: true }), null);
  assert.equal(v("no (km > 1)"), null);
  assert.equal(v("o(km > 1, activo, vacio(nombre))"), true);
  assert.equal(v("y(activo, km > 1)", { activo: true }), null);
  assert.equal(evaluar("si(km > 1, 1, 2)").motivo, "el campo «km» está vacío");
  assert.equal(v("si(activo, 1, 1 / 0)", { activo: true }), 1);
  assert.equal(v("si(activo, 1 / 0, 2)", { activo: false }), 2);
});

test("dinero: el redondeo es al centavo, mitades alejándose del cero", () => {
  assert.deepEqual(v("precio * 0.5", { precio: 5 }), din(3));
  assert.deepEqual(v("precio * 0.5", { precio: -5 }), din(-3));
  assert.deepEqual(v("precio * 0.5", { precio: 4 }), din(2));
  assert.deepEqual(v("precio / 3", { precio: 1000 }), din(333));
  assert.deepEqual(v("precio / 2", { precio: 1001 }), din(501));
  assert.deepEqual(v("precio / 2", { precio: -1001 }), din(-501));
  assert.deepEqual(v("precio * 1.1", { precio: 1005 }), din(1106));
  assert.deepEqual(v("precio * 1.16", { precio: 10000 }), din(11600));
  assert.deepEqual(v("2 * precio", { precio: 1999 }), din(3998));
  assert.deepEqual(v("precio * 0.1 * 3", { precio: 10 }), din(3));
  assert.deepEqual(v("precio + precio - precio", { precio: 100 }), din(100));
  assert.equal(v("precio / precio", { precio: 300 }), 1);
  assert.equal(v("(precio * 2) / precio", { precio: 300 }), 2);
  assert.deepEqual(v("-precio", { precio: 100 }), din(-100));
  assert.deepEqual(v("abs(-precio)", { precio: 100 }), din(100));
});

test("dinero: sin coma flotante en las sumas grandes y topes seguros", () => {
  assert.deepEqual(v("precio + precio", { precio: 4_000_000_000_000_001 }), din(8_000_000_000_000_002));
  assert.equal(evaluar("precio + precio", { precio: 4_600_000_000_000_000 }).motivo, "el monto es demasiado grande");
  assert.equal(evaluar("precio * 1000000", { precio: 9_000_000_000_000 }).motivo, "el monto es demasiado grande");
  assert.deepEqual(v("precio + 0 * precio", { precio: 123456789012345 }), din(123456789012345));
  assert.deepEqual(v("precio * 1", { precio: 123456789012345 }), din(123456789012345));
});

test("redondear: números y dinero", () => {
  assert.equal(v("redondear(2.5)"), 3);
  assert.equal(v("redondear(-2.5)"), -3);
  assert.equal(v("redondear(1.005, 2)"), 1.01);
  assert.equal(v("redondear(2.675, 2)"), 2.68);
  assert.equal(v("redondear(-1.005, 2)"), -1.01);
  assert.equal(v("redondear(1234.5678, 1)"), 1234.6);
  assert.equal(v("redondear(0.4)"), 0);
  assert.equal(Object.is(v("redondear(-0.4)"), 0), true);
  assert.deepEqual(v("redondear(precio, 0)", { precio: 12345 }), din(12300));
  assert.deepEqual(v("redondear(precio, 0)", { precio: 12350 }), din(12400));
  assert.deepEqual(v("redondear(precio, 0)", { precio: -12350 }), din(-12400));
  assert.deepEqual(v("redondear(precio, 1)", { precio: 12345 }), din(12350));
  assert.deepEqual(v("redondear(precio, 2)", { precio: 12345 }), din(12345));
  assert.deepEqual(v("redondear(precio)", { precio: 49 }), din(0));
  assert.deepEqual(v("redondear(precio)", { precio: -49 }), din(0));
  assert.equal(redondeoMitad(0.5), 1);
  assert.equal(redondeoMitad(-0.5), -1);
  assert.equal(redondeoMitad(2 ** 53), 2 ** 53);
  assert.equal(evaluar("redondear(km, factor)", { km: 1, factor: 1.5 }).motivo, "los decimales de redondear() deben ser un entero");
  assert.equal(evaluar("redondear(km, factor)", { km: 1, factor: 12 }).motivo, "los decimales de redondear() van de 0 a 9");
  assert.equal(evaluar("redondear(precio, factor)", { precio: 1, factor: 3 }).motivo, "los decimales de redondear() un monto van de 0 a 2");
});

test("dinero: monedas distintas dan vacío con motivo; la moneda puede venir de otro campo", () => {
  const r = evaluar("monto + precio", { monto: 100, moneda: "USD", precio: 100 });
  assert.equal(r.valor, null);
  assert.match(r.motivo!, /MXN|USD/);
  assert.deepEqual(v("monto + precio", { monto: 100, moneda: "MXN", precio: 50 }), din(150));
  assert.deepEqual(v("monto * 2", { monto: 100, moneda: "USD" }), din(200, "USD"));
  assert.equal(evaluar("monto * 2", { monto: 100 }).motivo, "no se sabe la moneda de «monto»");
  assert.equal(evaluar("monto * 2", { monto: 100, moneda: "EUR" }).valor, null);
  assert.equal(v("monto < precio", { monto: 10, moneda: "USD", precio: 50 }), null);
  assert.equal(v("monto < precio", { monto: 10, moneda: "MXN", precio: 50 }), true);
  assert.equal(evaluar("precio", { precio: 1.5 }).motivo, "el campo «precio» no tiene un valor válido");
  assert.equal(evaluar("precio", { precio: "100" }).valor, null);
});

test("fechas: días, cambio de mes y de año, bisiestos", () => {
  const f = (expr: string, datos = {}) => v(expr, datos);
  assert.equal(f('sumar_dias(compra, 1)', { compra: "2026-12-31" }), "2027-01-01");
  assert.equal(f('sumar_dias(compra, 1)', { compra: "2026-02-28" }), "2026-03-01");
  assert.equal(f('sumar_dias(compra, 2)', { compra: "2024-02-28" }), "2024-03-01");
  assert.equal(f('sumar_dias(compra, 1)', { compra: "2024-02-28" }), "2024-02-29");
  assert.equal(f('sumar_dias(compra, -1)', { compra: "2026-03-01" }), "2026-02-28");
  assert.equal(f('sumar_dias(compra, -1)', { compra: "2027-01-01" }), "2026-12-31");
  assert.equal(f('sumar_dias(compra, 366)', { compra: "2023-12-31" }), "2024-12-31");
  assert.equal(f('sumar_dias(compra, 36524)', { compra: "2000-01-01" }), "2099-12-31");
  assert.equal(f("sumar_dias(compra, 0)", { compra: "1900-02-28" }), "1900-02-28");
  assert.equal(f("sumar_dias(compra, 1)", { compra: "1900-02-28" }), "1900-03-01");
  assert.equal(f("sumar_dias(compra, 1)", { compra: "2000-02-28" }), "2000-02-29");
  assert.equal(f("sumar_meses(compra, 1)", { compra: "2026-01-31" }), "2026-02-28");
  assert.equal(f("sumar_meses(compra, 1)", { compra: "2024-01-31" }), "2024-02-29");
  assert.equal(f("sumar_meses(compra, 3)", { compra: "2026-11-15" }), "2027-02-15");
  assert.equal(f("sumar_meses(compra, -1)", { compra: "2026-01-15" }), "2025-12-15");
  assert.equal(f("sumar_meses(compra, -13)", { compra: "2026-01-31" }), "2024-12-31");
  assert.equal(f("sumar_meses(compra, 12)", { compra: "2026-12-31" }), "2027-12-31");
  assert.equal(f("sumar_meses(compra, 0)", { compra: "2026-12-31" }), "2026-12-31");
  assert.equal(f("dias_entre(compra, hoy())", { compra: "2026-12-01" }), 12);
  assert.equal(f("dias_entre(hoy(), compra)", { compra: "2026-12-01" }), -12);
  assert.equal(f("dias_entre(compra, hoy())", { compra: "2025-12-13" }), 365);
  assert.equal(f("dias_entre(compra, hoy())", { compra: "2024-12-13" }), 730);
  assert.equal(f("dias_entre(compra, compra)", { compra: "2026-12-13" }), 0);
  assert.equal(f("mes(compra) * 100 + anio(compra)", { compra: "2026-03-09" }), 2326);
  assert.equal(f("compra < hoy()", { compra: "2026-12-12" }), true);
  assert.equal(f("compra = hoy()", { compra: HOY }), true);
});

test("fechas: fuera de rango, inválidas y hoy sin entorno", () => {
  assert.equal(evaluar("sumar_dias(compra, 1)", { compra: "9999-12-31" }).motivo, "la fecha resultante se sale de los años 1 a 9999");
  assert.equal(evaluar("sumar_dias(compra, -1)", { compra: "0001-01-01" }).valor, null);
  assert.equal(evaluar("sumar_meses(compra, 1)", { compra: "9999-12-31" }).valor, null);
  assert.equal(evaluar("sumar_dias(compra, 5000000)", { compra: "2026-01-01" }).valor, null);
  assert.equal(evaluar("sumar_dias(compra, 1)", { compra: "2026-02-30" }).motivo, "el campo «compra» no tiene un valor válido");
  assert.equal(evaluar("anio(compra)", { compra: "0000-05-05" }).valor, null);
  assert.equal(evaluar("hoy()", {}, { entorno: {} }).motivo, "no se pudo saber la fecha de hoy");
  assert.equal(evaluar("hoy()", {}, { entorno: { hoy: "2026-02-30" } }).valor, null);
  assert.equal(evaluar("hoy()", {}, { entorno: { ahora: new Date("2026-12-14T03:00:00Z"), zona: "America/Mexico_City" } }).valor, "2026-12-13");
  assert.equal(evaluar("hoy()", {}, { entorno: { ahora: new Date("2026-12-14T07:00:00Z"), zona: "America/Mexico_City" } }).valor, "2026-12-14");
  assert.equal(evaluar("hoy()", {}, { entorno: { ahora: new Date("2026-12-14T03:00:00Z"), zona: "Marte/Olimpo" } }).valor, null);
  assert.equal(evaluar("hoy()", {}, { entorno: { ahora: new Date(Number.NaN), zona: "UTC" } }).valor, null);
});

test("texto: concatenar, longitud, mayúsculas y el tope del resultado", () => {
  assert.equal(v('concatenar(nombre, " - ", km, " ", activo, " ", precio, " ", compra)', { nombre: "A", km: 3, activo: true, precio: 150050, compra: "2026-01-02" }), "A - 3 verdadero $1,500.50 MXN 2026-01-02");
  assert.equal(v('concatenar("a", nombre, "b")'), "ab");
  assert.equal(v('unir("a", "b")'), "ab");
  assert.equal(v("longitud(nombre)", { nombre: "😀a" }), 2);
  assert.equal(v("largo(nombre)", { nombre: "hola" }), 4);
  assert.equal(v("mayusculas(nombre)", { nombre: "señor ß" }), "SEÑOR SS");
  assert.equal(v("minusculas(nombre)", { nombre: "HOLA Ñ" }), "hola ñ");
  assert.equal(v("longitud(nombre)"), null);
  const base = { nombre: "x".repeat(2000) };
  assert.equal(v("concatenar(nombre, nombre)", base), null);
  assert.match(evaluar("concatenar(nombre, nombre)", base).motivo!, /supera 2000/);
  assert.equal(v("longitud(concatenar(nombre, \"y\"))", { nombre: "x".repeat(1999) }), 2000);
  assert.equal(v("mayusculas(nombre)", { nombre: "ß".repeat(1500) }), null);
  assert.equal(v('nombre = "a"', { nombre: "a" }), true);
  assert.equal(v('nombre < "b"', { nombre: "a" }), true);
  assert.equal(v('nombre = "A"', { nombre: "a" }), false);
});

const almacen = (): Almacen => ({
  personas: [
    { id: "p1", datos: { nombre: "Ana", edad: 30, jefe: "p2" } },
    { id: "p2", datos: { nombre: "Beto", edad: 50 } },
  ],
  coches: [
    { id: "c1", datos: { nombre: "Sedán", dueno: "p1", compra: "2026-01-31", km: 1000 } },
    { id: "c2", datos: { nombre: "Moto", dueno: "pX", km: 5 } },
    { id: "c3", datos: { nombre: "Vacío" } },
  ],
  servicios: [
    { id: "s1", datos: { coche: "c1", fecha: "2026-03-01", tipo: "Aceite", costo: 150000, km: 100 } },
    { id: "s2", datos: { coche: "c1", fecha: "2026-09-15", tipo: "Frenos", costo: 250001, km: 200 } },
    { id: "s3", datos: { coche: "c1", fecha: "2026-06-10", tipo: "Aceite", costo: null, km: 300 } },
    { id: "s4", datos: { coche: "c2", fecha: "2026-01-01", tipo: "Aceite", costo: 99, km: 1 } },
  ],
});
const sobre = (f: string, id = "c1", extra: Record<string, Record<string, unknown>> = {}, entorno = { hoy: HOY }) => {
  const a = almacen();
  const c = compilar(f, "coches", extra);
  assert.equal(c.ok, true, c.errores.map((e) => e.mensaje).join("|"));
  return crearEvaluador(c, fuenteDe(a), entorno).evaluar("coches", a.coches!.find((r) => r.id === id)!, "r");
};

test("relación de un salto: valor, relación vacía y relación rota", () => {
  assert.equal(sobre("dueno.nombre").valor, "Ana");
  assert.equal(sobre("dueno.edad + 1").valor, 31);
  const rota = sobre("dueno.nombre", "c2");
  assert.equal(rota.valor, null);
  assert.match(rota.motivo!, /no existe o que no se puede leer/);
  assert.equal(sobre("dueno.nombre", "c3").motivo, "la relación «dueno» está vacía");
  assert.equal(sobre("o_si_vacio(dueno.nombre, \"sin dueño\")", "c2").valor, "sin dueño");
});

test("resúmenes: suma, cuenta, promedio, mínimo y máximo, saltando vacíos", () => {
  assert.deepEqual(sobre("suma(servicios.costo)").valor, din(400001));
  assert.equal(sobre("cuenta(servicios)").valor, 3);
  assert.deepEqual(sobre("promedio(servicios.costo)").valor, din(200001));
  assert.equal(sobre("promedio(servicios.km)").valor, 200);
  assert.equal(sobre("maximo(servicios.fecha)").valor, "2026-09-15");
  assert.equal(sobre("minimo(servicios.fecha)").valor, "2026-03-01");
  assert.deepEqual(sobre("minimo(servicios.costo)").valor, din(150000));
  assert.equal(sobre("minimo(servicios.km) + maximo(servicios.km)").valor, 400);
  assert.deepEqual(sobre("suma(servicios.costo, servicios.tipo = \"Aceite\")").valor, din(150000));
  assert.equal(sobre("cuenta(servicios, servicios.tipo = \"Aceite\")").valor, 2);
  assert.equal(sobre("cuenta(servicios, servicios.km > km / 5)").valor, 1);
  assert.equal(sobre("sumar_meses(maximo(servicios.fecha), 6)").valor, "2027-03-15");
  assert.equal(sobre("cuenta(servicios, servicios.costo > servicios.costo / 2)").valor, 2);
  assert.equal(sobre("cuenta(servicios[coche], servicios.tipo = \"Frenos\")", "c2").valor, 0);
});

test("resúmenes sin registros: suma da cero con su moneda, lo demás da vacío con motivo", () => {
  assert.deepEqual(sobre("suma(servicios.costo)", "c3").valor, din(0));
  assert.equal(sobre("suma(servicios.km)", "c3").valor, 0);
  assert.equal(sobre("cuenta(servicios)", "c3").valor, 0);
  assert.match(sobre("promedio(servicios.km)", "c3").motivo!, /no hay valores que promediar/);
  assert.match(sobre("maximo(servicios.fecha)", "c3").motivo!, /no hay valores/);
  assert.deepEqual(sobre("suma(servicios.costo, servicios.tipo = \"Nada\")").valor, din(0));
});

test("resumen de dinero con moneda variable: mezclar monedas da vacío; vacío sin registros da vacío", () => {
  const extra = { servicios: { importe: { tipo: "dinero", moneda_en: "mon" }, mon: { tipo: "texto" } } };
  const a = almacen();
  a.servicios![0]!.datos.importe = 100;
  a.servicios![0]!.datos.mon = "MXN";
  a.servicios![1]!.datos.importe = 5;
  a.servicios![1]!.datos.mon = "USD";
  const c = compilar("suma(servicios.importe)", "coches", extra);
  const ev = crearEvaluador(c, fuenteDe(a), { hoy: HOY });
  const mezcla = ev.evaluar("coches", a.coches![0]!, "r");
  assert.equal(mezcla.valor, null);
  assert.match(mezcla.motivo!, /monedas distintas/);
  assert.equal(ev.evaluar("coches", a.coches![2]!, "r").motivo, "no hay registros para saber la moneda");
  a.servicios![1]!.datos.mon = "MXN";
  assert.deepEqual(crearEvaluador(c, fuenteDe(a), { hoy: HOY }).evaluar("coches", a.coches![0]!, "r").valor, din(105));
});

test("calculados que leen calculados, en varias colecciones, y evaluarTodos en orden", () => {
  const e = esquemas();
  e.coches!.campos.total = { tipo: "calculado", formula: "suma(servicios.doble)" };
  e.coches!.campos.mitad = { tipo: "calculado", formula: "total / 2" };
  e.servicios!.campos.doble = { tipo: "calculado", formula: "costo * 2" };
  const c = compilarDefiniciones(e);
  assert.equal(c.ok, true);
  const a = almacen();
  const ev = crearEvaluador(c, fuenteDe(a), { hoy: HOY });
  const todos = ev.evaluarTodos("coches", a.coches![0]!);
  assert.deepEqual([...todos.keys()], ["total", "mitad"]);
  assert.deepEqual(todos.get("total")!.valor, din(800002));
  assert.deepEqual(todos.get("mitad")!.valor, din(400001));
  assert.deepEqual([...ev.evaluarTodos("servicios", a.servicios![0]!).keys()], ["doble"]);
  assert.equal(ev.evaluar("coches", a.coches![0]!, "no_existe").valor, null);
  assert.equal(ev.evaluar("nada", a.coches![0]!, "total").valor, null);
});

test("límites al evaluar: registros relacionados y presupuesto de pasos", () => {
  const a = almacen();
  const c = compilar("suma(servicios.km)");
  const poco = crearEvaluador(c, fuenteDe(a), { hoy: HOY }, { registrosRelacionados: 2 });
  const r = poco.evaluar("coches", a.coches![0]!, "r");
  assert.equal(r.valor, null);
  assert.match(r.motivo!, /3 registros relacionados y el límite para una fórmula es 2/);
  const e = crearEvaluador(c, fuenteDe(a), { hoy: HOY }, { pasos: 2 });
  const gastado = e.evaluar("coches", a.coches![0]!, "r");
  assert.equal(gastado.valor, null);
  assert.match(gastado.motivo!, /demasiado costosa/);
  assert.equal(e.evaluar("coches", a.coches![1]!, "r").valor, null);
  const grande: Almacen = { coches: [{ id: "g", datos: {} }], servicios: Array.from({ length: 20_000 }, (_, i) => ({ id: `s${i}`, datos: { coche: "g", km: 1 } })) };
  const t = Date.now();
  const muchos = crearEvaluador(compilar("suma(servicios.km)"), fuenteDe(grande), { hoy: HOY }, { registrosRelacionados: 50_000, pasos: 1000 });
  assert.match(muchos.evaluar("coches", grande.coches![0]!, "r").motivo!, /demasiado costosa/);
  assert.ok(Date.now() - t < 1000);
});

test("la fuente y los datos hostiles no hacen lanzar", () => {
  const c = compilar("suma(servicios.km) + dueno.edad");
  const reg = { id: "c1", datos: { dueno: "p1" } };
  const malas = [
    { obtener: () => { throw new Error("x"); }, hijos: () => { throw new Error("y"); } },
    { obtener: () => ({ id: "p1", datos: null as unknown as Record<string, unknown> }), hijos: () => null as unknown as [] },
    { obtener: () => undefined, hijos: () => ({ length: 1e9 }) as unknown as [] },
    { obtener: () => ({ id: "p1", datos: { edad: Number.NaN } }), hijos: () => [{ id: "s", datos: { km: Number.POSITIVE_INFINITY } }, null as never] },
  ];
  for (const f of malas) {
    const r = crearEvaluador(c, f, { hoy: HOY }).evaluar("coches", reg, "r");
    assert.equal(r.valor, null);
    assert.ok(r.motivo);
  }
  const proto = JSON.parse('{"__proto__": 5, "constructor": 6, "km": 2}');
  assert.equal(evaluar("km + 1", proto).valor, 3);
  assert.equal(crearEvaluador(c, fuenteDe({}), { hoy: HOY }).evaluar("coches", { id: 5 as unknown as string, datos: undefined as never }, "r").valor, null);
  assert.equal(v("km * 2", Object.create({ km: 4 })), null);
});

test("desbordes de número dan vacío con motivo, y el cero negativo no existe", () => {
  assert.equal(evaluar("km * km * km * km * km", { km: 1e100 }).valor, null);
  assert.match(evaluar("km * km * km * km", { km: 1e100 }).motivo!, /finito|vacío|válido/);
  assert.equal(Object.is(v("km * -1", { km: 0 }), 0), true);
  assert.equal(Object.is(v("-km", { km: 0 }), 0), true);
});

test("determinista: mismo registro, mismas respuestas; el hoy cambia solo con el entorno", () => {
  const f = 'si(compra < hoy(), "pasada", "futura")';
  const d = { compra: "2026-12-13" };
  assert.equal(v(f, d), "futura");
  assert.equal(v(f, d), "futura");
  assert.equal(v(f, d, { entorno: { hoy: "2026-12-14" } }), "pasada");
});

// Generador pseudoaleatorio fijo: la prueba es repetible
const lcg = (s: number) => () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;

test("fuzz: fórmulas al azar nunca lanzan al compilar ni al evaluar", () => {
  const trozos = ["km", "precio", "dolares", "monto", "compra", "nombre", "dueno.nombre", "servicios.costo", "suma(", "cuenta(", "servicios)", "si(", "hoy()", "sumar_dias(", "sumar_meses(", "redondear(", "(", ")", ",", "+", "-", "*", "/", "=", "<", ">=", "<>", " y ", " o ", "no ", "1", "0", "2.5", '"a"', "vacio", "verdadero", "min(", "max(", "concatenar(", "__proto__", "constructor", ".", "[", "]", "servicios[coche].km", "dias_entre("];
  const azar = lcg(42);
  const a = almacen();
  for (let i = 0; i < 400; i++) {
    const n = 1 + Math.floor(azar() * 14);
    let f = "";
    for (let j = 0; j < n; j++) f += trozos[Math.floor(azar() * trozos.length)]! + (azar() < 0.3 ? " " : "");
    const c = compilar(f);
    if (!c.ok) assert.ok(c.errores.length >= 1 && c.errores.every((e) => e.mensaje && e.arreglo && e.desde >= 0 && e.hasta >= e.desde));
  }
  // y expresiones bien formadas con datos de todo tipo: compilan y evalúan sin lanzar
  const num = (d: number): string => {
    const hojas = ["km", "factor", "1", "0", "2.5", "dueno.edad", "cuenta(servicios)", "suma(servicios.km)", "mes(compra)", "dias_entre(compra, hoy())"];
    if (d === 0) return hojas[Math.floor(azar() * hojas.length)]!;
    const x = num(d - 1);
    const y = num(d - 1);
    switch (Math.floor(azar() * 6)) {
      case 0:
        return `(${x} + ${y})`;
      case 1:
        return `(${x} - ${y})`;
      case 2:
        return `(${x} * ${y})`;
      case 3:
        return `(${x} / ${y})`;
      case 4:
        return `si(${x} > ${y}, abs(${x}), redondear(${y}, 1))`;
      default:
        return `min(${x}, ${y}, max(${x}, 1))`;
    }
  };
  let nulos = 0;
  let con = 0;
  for (let i = 0; i < 150; i++) {
    const f = num(1 + Math.floor(azar() * 2));
    const c = compilar(f, "coches", {}, { limites: { texto: 5000, nodos: 1000, profundidad: 64, agregados: 20 } });
    assert.equal(c.ok, true, f + " :: " + c.errores.map((e) => e.mensaje).join("|"));
    const ev = crearEvaluador(c, fuenteDe(a), { hoy: HOY });
    for (const reg of a.coches!) {
      const r = ev.evaluar("coches", reg, "r");
      if (r.valor === null) {
        nulos++;
        assert.ok(r.motivo);
      } else {
        con++;
        assert.equal(typeof r.valor, "number");
        assert.ok(Number.isFinite(r.valor as number));
      }
    }
  }
  assert.ok(nulos > 0 && con > 0);
});
