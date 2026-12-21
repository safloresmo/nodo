import assert from "node:assert/strict";
import { test } from "node:test";
import { compilarDefiniciones, compilarFormula, dependenciasDe, descripcionTipo } from "../src/expresiones.ts";
import { compilar, esquemas } from "./expresiones-fixtura.ts";

const tipo = (f: string, col = "coches", extra = {}) => {
  const c = compilar(f, col, extra);
  assert.equal(c.ok, true, c.errores.map((e) => e.mensaje + " | " + e.arreglo).join(" || "));
  return descripcionTipo(c.compilados.get(`${col}\u0000r`)!.tipo);
};
const errores = (f: string, col = "coches", extra = {}) => {
  const c = compilar(f, col, extra);
  assert.equal(c.ok, false, `debió fallar: ${f}`);
  return c.errores;
};

test("tipos de los operadores con números, texto, fechas y verdadero/falso", () => {
  assert.equal(tipo("km + 1"), "un número");
  assert.equal(tipo("km * factor / 2 - 1"), "un número");
  assert.equal(tipo("km > 10 y activo"), "verdadero/falso");
  assert.equal(tipo("no activo o km = 3"), "verdadero/falso");
  assert.equal(tipo("nombre = \"x\""), "verdadero/falso");
  assert.equal(tipo("compra < hoy()"), "verdadero/falso");
  assert.equal(tipo("concatenar(nombre, km, compra, precio, activo)"), "un texto");
  assert.equal(tipo("dueno.nombre"), "un texto");
  assert.equal(tipo("dueno.edad + 1"), "un número");
});

test("dinero: misma moneda suma y resta, por número escala, entre dinero da número", () => {
  assert.equal(tipo("precio + precio - precio"), "dinero (MXN)");
  assert.equal(tipo("precio * 2"), "dinero (MXN)");
  assert.equal(tipo("2 * precio"), "dinero (MXN)");
  assert.equal(tipo("precio / 4"), "dinero (MXN)");
  assert.equal(tipo("precio / precio"), "un número");
  assert.equal(tipo("-precio"), "dinero (MXN)");
  assert.equal(tipo("precio > precio"), "verdadero/falso");
  assert.equal(tipo("monto + precio"), "dinero (MXN)");
  assert.equal(tipo("monto * 2"), "dinero");
  assert.equal(tipo("redondear(precio, 0)"), "dinero (MXN)");
});

test("dinero: monedas distintas, dinero con número y dinero por dinero son error con arreglo", () => {
  const m = errores("precio + dolares");
  assert.equal(m[0]!.codigo, "moneda");
  assert.match(m[0]!.mensaje, /MXN con USD/);
  assert.equal(errores("precio < dolares")[0]!.codigo, "moneda");
  assert.equal(errores("max(precio, dolares)")[0]!.codigo, "moneda");
  assert.equal(errores("si(activo, precio, dolares)")[0]!.codigo, "moneda");
  assert.match(errores("precio + 5")[0]!.mensaje, /dinero \(MXN\) y un número/);
  assert.match(errores("precio * precio")[0]!.arreglo, /multiplica el dinero por un número/);
  assert.match(errores("5 / precio")[0]!.arreglo, /divide el dinero entre el número/);
  assert.equal(errores("precio = km")[0]!.codigo, "tipo");
});

test("fechas y textos no se operan con +: el arreglo dice qué función usar", () => {
  assert.match(errores("compra + 1")[0]!.arreglo, /sumar_dias/);
  assert.match(errores("compra - compra")[0]!.arreglo, /dias_entre/);
  assert.match(errores("nombre + nombre")[0]!.arreglo, /concatenar/);
  assert.match(errores("activo + 1")[0]!.arreglo, /si\(cond, 1, 0\)/);
  assert.match(errores("km y activo")[0]!.arreglo, /compara antes/);
  assert.match(errores("no km")[0]!.mensaje, /verdadero\/falso/);
  assert.match(errores("-nombre")[0]!.mensaje, /signo/);
  assert.equal(errores("activo < activo")[0]!.codigo, "tipo");
});

test("todos los errores a la vez, cada uno con su posición", () => {
  const f = "kmm + nombr + foo(1) + si(km, 1, 2)";
  const es = errores(f);
  assert.equal(es.length, 4);
  assert.deepEqual(
    es.map((e) => f.slice(e.desde, e.hasta)),
    ["kmm", "nombr", "foo", "km"],
  );
  assert.match(es[0]!.arreglo, /¿Quisiste decir «km»\?/);
  assert.match(es[0]!.arreglo, /Los campos son: nombre, km/);
  assert.match(es[1]!.arreglo, /«nombre»/);
  assert.match(es[2]!.arreglo, /Las funciones son/);
  assert.equal(es.every((e) => e.coleccion === "coches" && e.campo === "r"), true);
});

test("funciones: nombre inexistente con sugerencia, cantidad de argumentos y tipos de argumento", () => {
  assert.match(errores("sumr(1, 2)")[0]!.arreglo, /«suma»|«sumar_dias»/);
  assert.match(errores("mayuscula(nombre)")[0]!.arreglo, /«mayusculas»/);
  const n = errores("si(activo, 1)");
  assert.equal(n[0]!.codigo, "argumentos");
  assert.match(n[0]!.arreglo, /si\(condicion, si_cierta, si_falsa\)/);
  assert.equal(errores("hoy(1)")[0]!.codigo, "argumentos");
  assert.equal(errores("redondear()")[0]!.codigo, "argumentos");
  assert.equal(errores("mes(km)")[0]!.codigo, "tipo");
  assert.equal(errores("longitud(km)")[0]!.codigo, "tipo");
  assert.equal(errores("sumar_dias(compra, nombre)")[0]!.codigo, "tipo");
  assert.match(errores("redondear(precio, 3)")[0]!.mensaje, /0 a 2/);
  assert.match(errores("redondear(km, 1.5)")[0]!.mensaje, /0 a 9/);
  assert.equal(errores("si(activo, nombre, km)")[0]!.codigo, "tipo");
  assert.equal(errores("min(km, compra)")[0]!.codigo, "tipo");
  assert.equal(errores("etiquetas")[0]!.codigo, "tipo");
  assert.equal(errores("vacio")[0]!.codigo, "tipo");
  assert.equal(errores("dueno")[0]!.codigo, "tipo");
});

test("alias en español y funciones lógicas", () => {
  assert.equal(tipo("unir(nombre, \"-\", nombre)"), "un texto");
  assert.equal(tipo("largo(nombre)"), "un número");
  assert.equal(tipo("y(activo, km > 1, vacio(nombre))"), "verdadero/falso");
  assert.equal(tipo("o_si_vacio(nombre, \"sin nombre\")"), "un texto");
  assert.equal(tipo("si(activo, km, vacio)"), "un número");
  assert.equal(tipo("si(vacio(dueno), precio, 0 * precio)"), "dinero (MXN)");
  assert.equal(tipo("sumar_meses(compra, 1)"), "una fecha");
  assert.equal(tipo("dias_entre(compra, hoy())"), "un número");
  assert.equal(tipo("min(km, 3, 4)"), "un número");
  assert.equal(tipo("max(compra, hoy())"), "una fecha");
  assert.equal(tipo("abs(precio)"), "dinero (MXN)");
  assert.equal(tipo("minimo(km, 3)"), "un número");
});

test("relaciones: un solo salto, y solo desde relaciones", () => {
  assert.match(errores("km.x")[0]!.mensaje, /no es una relación/);
  assert.match(errores("dueno.jefe")[0]!.arreglo, /campo calculado/);
  assert.match(errores("dueno.nada")[0]!.mensaje, /no tiene un campo «nada»/);
  assert.match(errores("fantasma.nombre")[0]!.arreglo, /relaciones de esta colección son: dueno/);
  assert.match(errores("servicios.costo")[0]!.arreglo, /suma\(servicios\.costo\)/);
  assert.match(errores("servicios")[0]!.arreglo, /cuenta\(servicios\)/);
  assert.equal(errores("dueno[x].nombre")[0]!.codigo, "campo");
});

test("resúmenes: tipos, relación única, relación elegida y condición", () => {
  assert.equal(tipo("suma(servicios.costo)"), "dinero (MXN)");
  assert.equal(tipo("promedio(servicios.km)"), "un número");
  assert.equal(tipo("cuenta(servicios)"), "un número");
  assert.equal(tipo("maximo(servicios.fecha)"), "una fecha");
  assert.equal(tipo("minimo(servicios[coche].costo, servicios.tipo = \"Aceite\")"), "dinero (MXN)");
  assert.equal(tipo("sumar_meses(maximo(servicios.fecha), 6)"), "una fecha");
  assert.equal(tipo("suma(servicios.costo, servicios.fecha > compra)"), "dinero (MXN)");
  assert.equal(tipo("cuenta(viajes[origen]) + cuenta(viajes[destino])"), "un número");
});

test("resúmenes: errores claros", () => {
  const amb = errores("cuenta(viajes)");
  assert.match(amb[0]!.mensaje, /varias relaciones/);
  assert.match(amb[0]!.arreglo, /viajes\[origen\]/);
  assert.match(errores("cuenta(personas)")[0]!.mensaje, /ninguna relación hacia «coches»/);
  assert.match(errores("suma(serviciox.costo)")[0]!.arreglo, /«servicios»/);
  assert.match(errores("suma(km)")[0]!.mensaje, /campo de esta colección/);
  assert.match(errores("suma(servicios.tipo)")[0]!.mensaje, /un texto/);
  assert.match(errores("suma(servicios.nada)")[0]!.mensaje, /no tiene un campo/);
  assert.match(errores("suma(servicios)")[0]!.mensaje, /necesita el campo/);
  assert.match(errores("cuenta(servicios.km)")[0]!.mensaje, /no lleva campo/);
  assert.match(errores("suma(servicios.costo, servicios.km)")[0]!.mensaje, /condición/);
  assert.match(errores("suma(servicios.costo, suma(servicios.costo) > 1)")[0]!.mensaje, /anidar/);
  assert.match(errores("suma(1)")[0]!.mensaje, /coleccion\.campo/);
  assert.match(errores("suma(viajes[otra].km)")[0]!.mensaje, /no tiene una relación «otra»/);
  const cuatro = errores("cuenta(servicios) + cuenta(servicios) + cuenta(servicios) + cuenta(servicios)");
  assert.equal(cuatro[0]!.codigo, "limite");
  assert.match(cuatro[0]!.mensaje, /más de 3 resúmenes/);
  assert.equal(compilar("cuenta(servicios) + cuenta(servicios) + cuenta(servicios) + cuenta(servicios)", "coches", {}, { limites: { agregados: 4 } }).ok, true);
});

test("la fórmula debe dar un valor", () => {
  assert.match(errores("nulo")[0]!.mensaje, /siempre da vacío/);
  const e = esquemas();
  e.coches!.campos.r = { tipo: "calculado", formula: "dueno" };
  assert.match(compilarDefiniciones(e).errores[0]!.mensaje, /relación/);
  e.coches!.campos.r = { tipo: "calculado", formula: 5 as unknown as string };
  assert.equal(compilarDefiniciones(e).ok, false);
});

test("nombres de campo y de función raros no tocan las propiedades internas", () => {
  for (const f of ["__proto__", "constructor", "toString", "hasOwnProperty", "prototype", "constructor.nombre", "dueno.__proto__", "dueno.constructor", "suma(__proto__.x)", "suma(constructor.costo)", "constructor(1)", "__proto__(1)", "toString()", "cuenta(hasOwnProperty)"]) {
    const es = errores(f);
    assert.ok(es.length >= 1, f);
  }
  const e = esquemas();
  Object.defineProperty(e.coches!.campos, "__proto__", { value: { tipo: "numero" }, enumerable: true });
  e.coches!.campos.r = { tipo: "calculado", formula: "__proto__ + 1" };
  const c = compilarDefiniciones(e);
  assert.equal(c.ok, true);
});

test("dependencias: campos, relaciones seguidas, colecciones y uso de hoy", () => {
  const d = dependenciasDe("dueno.nombre & 1", "coches", esquemas());
  assert.ok(d.errores.length > 0);
  const ok = dependenciasDe("concatenar(dueno.nombre, nombre) + si(compra < hoy(), suma(servicios.costo), 0)", "coches", esquemas());
  assert.equal(ok.errores.length > 0, true); // texto + dinero no cuadra, pero las dependencias salen igual
  assert.deepEqual(ok.dependencias.campos, [
    { coleccion: "coches", campo: "compra" },
    { coleccion: "coches", campo: "dueno" },
    { coleccion: "coches", campo: "nombre" },
    { coleccion: "personas", campo: "nombre" },
    { coleccion: "servicios", campo: "coche" },
    { coleccion: "servicios", campo: "costo" },
  ]);
  assert.deepEqual(ok.dependencias.colecciones, ["coches", "personas", "servicios"]);
  assert.equal(ok.dependencias.usaHoy, true);
  const simple = dependenciasDe("km * 2", "coches", esquemas());
  assert.deepEqual(simple.errores, []);
  assert.deepEqual(simple.dependencias, { campos: [{ coleccion: "coches", campo: "km" }], colecciones: ["coches"], usaHoy: false });
  const roto = dependenciasDe("km +", "coches", esquemas());
  assert.equal(roto.errores.length, 1);
  assert.equal(dependenciasDe("km", "nada", esquemas()).errores.length, 1);
});

test("ciclos: directo, entre colecciones, y lo que depende de un ciclo", () => {
  const e = esquemas();
  e.coches!.campos.a = { tipo: "calculado", formula: "b + 1" };
  e.coches!.campos.b = { tipo: "calculado", formula: "a + 1" };
  e.coches!.campos.c = { tipo: "calculado", formula: "a * 2" };
  e.coches!.campos.solo = { tipo: "calculado", formula: "solo + 1" };
  e.coches!.campos.ok = { tipo: "calculado", formula: "km + 1" };
  const c = compilarDefiniciones(e);
  assert.equal(c.ok, false);
  const ciclos = c.errores.filter((x) => x.codigo === "ciclo");
  assert.equal(ciclos.length, 3);
  assert.ok(ciclos.some((x) => x.mensaje.includes("coches.a → coches.b → coches.a")));
  assert.ok(ciclos.some((x) => x.mensaje.includes("coches.solo → coches.solo")));
  assert.ok(ciclos.some((x) => x.campo === "c" && /está en un ciclo/.test(x.mensaje)));
  assert.deepEqual(c.orden, [{ coleccion: "coches", campo: "ok" }]);

  const e2 = esquemas();
  e2.coches!.campos.total = { tipo: "calculado", formula: "suma(servicios.doble)" };
  e2.servicios!.campos.doble = { tipo: "calculado", formula: "coche.total * 2" };
  const c2 = compilarDefiniciones(e2);
  assert.equal(c2.errores.filter((x) => x.codigo === "ciclo").length, 1);
  assert.match(c2.errores[0]!.mensaje, /coches\.total → servicios\.doble → coches\.total|servicios\.doble → coches\.total → servicios\.doble/);
});

test("orden de evaluación y tipos encadenados entre colecciones", () => {
  const e = esquemas();
  e.coches!.campos.z_final = { tipo: "calculado", formula: "gastado + gastado" };
  e.coches!.campos.gastado = { tipo: "calculado", formula: "suma(servicios.doble)" };
  e.servicios!.campos.doble = { tipo: "calculado", formula: "costo * 2" };
  const c = compilarDefiniciones(e);
  assert.equal(c.ok, true, c.errores.map((x) => x.mensaje).join("|"));
  const pos = (col: string, campo: string) => c.orden.findIndex((o) => o.coleccion === col && o.campo === campo);
  assert.ok(pos("servicios", "doble") < pos("coches", "gastado"));
  assert.ok(pos("coches", "gastado") < pos("coches", "z_final"));
  assert.equal(descripcionTipo(c.compilados.get("coches\u0000z_final")!.tipo), "dinero (MXN)");
  assert.deepEqual(c.compilados.get("coches\u0000z_final")!.dependencias.campos, [{ coleccion: "coches", campo: "gastado" }]);
});

test("un error en un calculado no se contagia en cascada a los que lo leen", () => {
  const e = esquemas();
  e.coches!.campos.mal = { tipo: "calculado", formula: "nombre + 1" };
  e.coches!.campos.lee = { tipo: "calculado", formula: "mal * 2" };
  const c = compilarDefiniciones(e);
  assert.equal(c.errores.length, 1);
  assert.equal(c.errores[0]!.campo, "mal");
});

test("compilarFormula: vista previa de una fórmula suelta, con ciclos que formaría", () => {
  const e = esquemas();
  e.coches!.campos.gastado = { tipo: "calculado", formula: "suma(servicios.costo)" };
  const bien = compilarFormula("gastado / km", "coches", e);
  assert.equal(bien.ok, true);
  assert.equal(bien.tipoTexto, "dinero (MXN)");
  assert.deepEqual(bien.dependencias!.campos.map((d) => d.campo), ["gastado", "km"]);
  const mal = compilarFormula("gastado + km", "coches", e);
  assert.equal(mal.ok, false);
  assert.equal(mal.errores[0]!.codigo, "tipo");
  assert.equal(compilarFormula("1 +", "coches", e).errores[0]!.codigo, "sintaxis");
  assert.equal(compilarFormula("1", "nada", e).ok, false);
  e.servicios!.campos.vuelta = { tipo: "calculado", formula: "coche.copia" };
  const ciclo = compilarFormula("suma(servicios.vuelta)", "coches", { ...e, coches: { campos: { ...e.coches!.campos, copia: { tipo: "calculado", formula: "km" } } } });
  assert.equal(ciclo.ok, true);
  // la fórmula de prueba no queda en las definiciones del llamador
  assert.equal(Object.hasOwn(e.coches!.campos, "\u0001prueba"), false);
  e.coches!.campos.otra = { tipo: "calculado", formula: "previa + 1" };
  e.coches!.campos.previa = { tipo: "calculado", formula: "km" };
  const forma = compilarFormula("otra", "coches", e);
  assert.equal(forma.ok, true);
});
