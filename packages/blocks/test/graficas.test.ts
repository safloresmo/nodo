import assert from "node:assert/strict";
import { test } from "node:test";
import { DomainError, type Schema } from "@nodo/core";
import { FORMAS, arrancaEnCero, type Source, type SourceRecord, type Summaries, computeBlock, validateDashboard, widgetView } from "../src/index.ts";

const C = "00000000-0000-7000-8000-000000000001";
const HOY = "2026-12-13";
const esquema: Schema = {
  campos: {
    cosa: { tipo: "texto" },
    categoria: { tipo: "texto" },
    monto: { tipo: "dinero", moneda: "MXN" },
    fecha: { tipo: "fecha" },
    avance: { tipo: "entero" },
    hecho: { tipo: "booleano" },
  },
};
let n = 0;
const reg = (datos: Record<string, unknown>): SourceRecord => ({ id: `r${++n}`, version: 1, datos, creado: `2026-01-${String((n % 28) + 1).padStart(2, "0")}T10:00:00.000Z` });
const con = (...registros: SourceRecord[]) => (c: string): Source | undefined => (c === C ? { esquema, registros } : undefined);
const bloque = (tipo: string, opciones: object) => ({ id: "g", tipo, opciones: { coleccion: C, ...opciones } });
const calcula = (tipo: string, opciones: object, ...registros: SourceRecord[]) => computeBlock(bloque(tipo, opciones), con(...registros), HOY) as any;
const invalido = (re: RegExp) => (e: unknown) => e instanceof DomainError && e.code === "invalido" && re.test(e.message);
const tablero = (b: object) => ({ bloques: [b] });

// ---------------------------------------------------------------- validación

test("cada gráfica con formas las nombra en su esquema y rechaza otra", () => {
  for (const [tipo, formas] of Object.entries(FORMAS)) assert.ok(formas.length >= 2, tipo);
  const ok = (tipo: string, o: object) => validateDashboard(tablero({ id: "g", tipo, opciones: { coleccion: C, ...o } }));
  assert.equal(ok("composicion", { agrupar_por: { campo: "categoria" }, operacion: "cuenta", forma: "dona" }).bloques[0]!.opciones.forma, "dona");
  assert.throws(() => ok("composicion", { agrupar_por: { campo: "categoria" }, operacion: "cuenta", forma: "pastel" }), invalido(/forma/));
  assert.throws(() => ok("barras", { agrupar_por: { campo: "categoria" }, operacion: "cuenta", forma: "dona" }), invalido(/forma/));
});

test("composicion, comparacion y mapa piden lo que les toca", () => {
  const v = (tipo: string, o: object) => () => validateDashboard(tablero({ id: "g", tipo, opciones: o }));
  assert.throws(v("composicion", { coleccion: C, operacion: "cuenta" }), invalido(/agrupar_por/));
  assert.throws(v("composicion", { coleccion: C, agrupar_por: { campo: "categoria" }, operacion: "suma" }), invalido(/campo_valor/));
  assert.throws(v("composicion", { resumen: { clave: "x" } }), invalido(/campo_etiqueta/));
  assert.throws(v("comparacion", { coleccion: C }), invalido(/campo_fecha/));
  assert.throws(v("mapa", { coleccion: C, campo_fecha: "fecha", semanas: 2 }), invalido(/semanas/));
  assert.throws(v("mapa", { coleccion: C, resumen: { clave: "x" } }), invalido(/coleccion|resumen/));
  assert.equal(validateDashboard(tablero({ id: "g", tipo: "mapa", opciones: { coleccion: C, campo_fecha: "fecha" } })).bloques[0]!.opciones.semanas, 12);
  assert.equal(validateDashboard(tablero({ id: "g", tipo: "comparacion", opciones: { coleccion: C, campo_fecha: "fecha" } })).bloques[0]!.opciones.periodo, "mes");
});

test("linea con resumen no lleva campos de colección, y su referencia solo va con resumen", () => {
  const v = (o: object) => () => validateDashboard(tablero({ id: "g", tipo: "linea", opciones: o }));
  validateDashboard(tablero({ id: "g", tipo: "linea", opciones: { resumen: { clave: "saldo" }, forma: "barras", referencia: { resumen: { clave: "aportado" }, nombre: "Aportado" } } }));
  assert.throws(v({ resumen: { clave: "s" }, campo_fecha: "fecha" }), invalido(/campo_fecha/));
  assert.throws(v({ coleccion: C, campo_fecha: "fecha", campo_valor: "monto", operacion: "suma" }), invalido(/agrupar/));
  assert.throws(v({ coleccion: C, campo_fecha: "fecha", campo_valor: "monto", operacion: "suma", agrupar: "mes", referencia: { resumen: { clave: "x" } } }), invalido(/referencia/));
});

test("progreso con varias filas pide valor y meta, y no se mezcla con una sola operación", () => {
  const v = (o: object) => () => validateDashboard(tablero({ id: "g", tipo: "progreso", opciones: { coleccion: C, ...o } }));
  validateDashboard(tablero({ id: "g", tipo: "progreso", opciones: { coleccion: C, campo_etiqueta: "cosa", campo_valor: "avance", meta: 100, forma: "anillo" } }));
  assert.throws(v({ campo_etiqueta: "cosa", meta: 100 }), invalido(/campo_valor/));
  assert.throws(v({ campo_etiqueta: "cosa", campo_valor: "avance" }), invalido(/meta/));
  assert.throws(v({ campo_etiqueta: "cosa", campo_valor: "avance", meta: 100, operacion: "cuenta" }), invalido(/operacion/));
  assert.throws(v({ operacion: "cuenta" }), invalido(/meta/));
});

test("una tendencia en la cifra: con resumen en una cifra de resumen, con fecha en una de colección", () => {
  const v = (o: object) => () => validateDashboard(tablero({ id: "g", tipo: "cifra", opciones: o }));
  validateDashboard(tablero({ id: "g", tipo: "cifra", opciones: { resumen: { clave: "disponible" }, tendencia: { resumen: { clave: "serie" } }, foco: true } }));
  validateDashboard(tablero({ id: "g", tipo: "cifra", opciones: { coleccion: C, operacion: "cuenta", tendencia: { campo_fecha: "fecha", agrupar: "semana" } } }));
  assert.throws(v({ coleccion: C, operacion: "cuenta", tendencia: { resumen: { clave: "x" } } }), invalido(/tendencia/));
  assert.throws(v({ resumen: { clave: "disponible" }, tendencia: { campo_fecha: "fecha", agrupar: "mes" } }), invalido(/tendencia/));
});

// ---------------------------------------------------------------- composicion

const gastos = () => [
  reg({ categoria: "comida", monto: 5000 }),
  reg({ categoria: "casa", monto: 30000 }),
  reg({ categoria: "comida", monto: 2500 }),
  reg({ categoria: "ocio", monto: 0 }),
  reg({ categoria: "ajuste", monto: -1000 }),
];

test("composicion: reparte de mayor a menor y deja fuera lo que no suma, avisando cuántos", () => {
  const r = calcula("composicion", { agrupar_por: { campo: "categoria" }, operacion: "suma", campo_valor: "monto" }, ...gastos());
  assert.deepEqual(r.partes, [{ etiqueta: "casa", valor: 30000 }, { etiqueta: "comida", valor: 7500 }]);
  assert.equal(r.total, 37500);
  assert.equal(r.descartadas, 2);
  assert.equal(r.formato, "dinero");
});

test("composicion: sin registros, con una sola parte y con más partes que las pedidas", () => {
  const vacio = calcula("composicion", { agrupar_por: { campo: "categoria" }, operacion: "cuenta" });
  assert.deepEqual([vacio.partes, vacio.total, vacio.descartadas], [[], 0, 0]);
  const una = calcula("composicion", { agrupar_por: { campo: "categoria" }, operacion: "cuenta" }, reg({ categoria: "a" }));
  assert.deepEqual(una.partes, [{ etiqueta: "a", valor: 1 }]);
  const muchas = Array.from({ length: 12 }, (_, i) => reg({ categoria: `c${String(i).padStart(2, "0")}`, monto: (12 - i) * 100 }));
  const r = calcula("composicion", { agrupar_por: { campo: "categoria" }, operacion: "suma", campo_valor: "monto", partes: 4 }, ...muchas);
  assert.equal(r.partes.length, 4);
  assert.equal(r.partes.at(-1).etiqueta, "Otros");
  assert.equal(r.partes.reduce((a: number, p: { valor: number }) => a + p.valor, 0), r.total);
});

test("composicion desde un resumen usa el formato de su columna", () => {
  const resumenes: Summaries = () => ({ tabla: { columnas: [{ campo: "nombre", etiqueta: "N", tipo: "texto" }, { campo: "gasto", etiqueta: "G", tipo: "dinero" }], filas: [{ registro: "a", version: 1, valores: { nombre: "Casa", gasto: 900, moneda: "MXN" } }, { registro: "b", version: 1, valores: { nombre: "Ocio", gasto: 100, moneda: "MXN" } }] } });
  const r = computeBlock({ id: "g", tipo: "composicion", opciones: { resumen: { clave: "c" }, campo_etiqueta: "nombre", campo_valor: "gasto" } }, () => undefined, HOY, resumenes) as any;
  assert.deepEqual([r.estado, r.total, r.formato, r.moneda], ["ok", 1000, "dinero", "MXN"]);
  const sinAcceso = computeBlock({ id: "g", tipo: "composicion", opciones: { resumen: { clave: "c" }, campo_etiqueta: "nombre", campo_valor: "gasto" } }, () => undefined, HOY, () => undefined);
  assert.equal(sinAcceso.estado, "sin_acceso");
});

// ---------------------------------------------------------------- comparacion

test("comparacion: acumulado día a día de este mes (hasta hoy) y del anterior (entero)", () => {
  const r = calcula("comparacion", { campo_fecha: "fecha", campo_valor: "monto" },
    reg({ fecha: "2026-12-01", monto: 1000 }), reg({ fecha: "2026-12-13", monto: 500 }), reg({ fecha: "2026-12-14", monto: 9999 }),
    reg({ fecha: "2026-11-02", monto: 700 }), reg({ fecha: "2026-11-30", monto: 300 }));
  assert.equal(r.dia, 13);
  assert.equal(r.actual.length, 13);
  assert.deepEqual([r.actual[0], r.actual[11], r.actual[12]], [1000, 1000, 1500]);
  assert.equal(r.anterior.length, 30);
  assert.deepEqual([r.anterior[0], r.anterior[1], r.anterior[29]], [0, 700, 1000]);
  assert.deepEqual([r.desde, r.desde_anterior, r.periodo], ["2026-12-01", "2026-11-01", "mes"]);
});

test("comparacion por semana: de lunes a hoy contra la semana anterior; sin valor cuenta registros", () => {
  const r = calcula("comparacion", { campo_fecha: "fecha", periodo: "semana" }, reg({ fecha: "2026-12-07" }), reg({ fecha: "2026-12-13" }), reg({ fecha: "2026-12-02" }));
  assert.equal(r.desde, "2026-12-07");
  assert.equal(r.dia, 7);
  assert.deepEqual([r.actual.at(-1), r.anterior.length, r.anterior.at(-1)], [2, 7, 1]);
});

test("comparacion sin datos, el primer día del mes y un mes anterior más corto", () => {
  const vacio = computeBlock(bloque("comparacion", { campo_fecha: "fecha", periodo: "mes" }), con(), "2026-03-01") as any;
  assert.deepEqual([vacio.actual, vacio.anterior.length, vacio.dia], [[0], 28, 1]);
  const marzo = computeBlock(bloque("comparacion", { campo_fecha: "fecha" }), con(reg({ fecha: "2026-02-28", monto: 1 })), "2026-03-31") as any;
  assert.equal(marzo.actual.length, 31);
  assert.equal(marzo.anterior.length, 28);
});

// ---------------------------------------------------------------- mapa

test("mapa: un valor por día desde el lunes de hace N semanas hasta hoy, con ceros donde no hay nada", () => {
  const r = calcula("mapa", { campo_fecha: "fecha", campo_valor: "monto", semanas: 4 }, reg({ fecha: "2026-12-13", monto: 300 }), reg({ fecha: "2026-12-13", monto: 200 }), reg({ fecha: "2026-11-23", monto: 50 }), reg({ fecha: "2026-11-01", monto: 999 }));
  // hoy es domingo: la cuarta semana empieza el lunes 16
  assert.equal(r.desde, "2026-11-16");
  assert.equal(r.hasta, HOY);
  assert.equal(r.valores.length, 28);
  assert.deepEqual([r.valores[0], r.valores[7], r.valores.at(-1)], [0, 50, 500]);
});

test("mapa: sin valor cuenta los registros de cada día y con filtro solo los que cumplen", () => {
  const r = calcula("mapa", { campo_fecha: "fecha", semanas: 4, filtro: [{ campo: "hecho", op: "igual", valor: true }] }, reg({ fecha: HOY, hecho: true }), reg({ fecha: HOY, hecho: true }), reg({ fecha: HOY, hecho: false }));
  assert.equal(r.valores.at(-1), 2);
  assert.equal(calcula("mapa", { campo_fecha: "fecha", semanas: 4 }).valores.every((v: number) => v === 0), true);
});

test("mapa: la unidad de las opciones llega al dato", () => {
  assert.equal(calcula("mapa", { campo_fecha: "fecha", campo_valor: "monto", semanas: 4, unidad: "min" }, reg({ fecha: HOY, monto: 30 })).unidad, "min");
  assert.equal(calcula("mapa", { campo_fecha: "fecha", semanas: 4 }).unidad, undefined);
});

// ---------------------------------------------------------------- linea y barras

const serie = (puntos: { fecha: string; valor: number }[], extra = {}): Summaries => (k) => ({ serie: { puntos, formato: "dinero", moneda: "MXN", ...(k === "ref" ? { nombre: "Aportado" } : {}), ...extra } });

test("linea desde un resumen ordena los puntos y trae la serie de referencia con su nombre", () => {
  const r = computeBlock({ id: "g", tipo: "linea", opciones: { resumen: { clave: "a" }, agrupar: "mes", nombre: "Vale", referencia: { resumen: { clave: "ref" } } } }, () => undefined, HOY, serie([{ fecha: "2026-12-01", valor: 5 }, { fecha: "2026-11-01", valor: 3 }])) as any;
  assert.deepEqual(r.puntos.map((p: { fecha: string }) => p.fecha), ["2026-11-01", "2026-12-01"]);
  assert.deepEqual([r.nombre, r.referencia.puntos.length], ["Vale", 2]);
  assert.throws(() => { throw new Error(computeBlock({ id: "g", tipo: "linea", opciones: { resumen: { clave: "a" } } }, () => undefined, HOY, () => ({ cifra: { valor: 1, formato: "numero" } })).estado === "error" ? "error" : "ok"); }, /error/);
});

test("barras: valores negativos se conservan; con muchas, por texto el resto se junta en «Otros»", () => {
  const r = calcula("barras", { agrupar_por: { campo: "categoria" }, operacion: "suma", campo_valor: "monto", limite: 3 }, ...gastos());
  assert.deepEqual(r.barras.map((b: { etiqueta: string }) => b.etiqueta), ["casa", "comida", "Otros"]);
  assert.equal(r.barras.at(-1).valor, -1000);
  const porFecha = calcula("barras", { agrupar_por: { campo_fecha: "fecha", periodo: "dia" }, operacion: "cuenta", limite: 2 }, reg({ fecha: "2026-12-01" }), reg({ fecha: "2026-12-02" }), reg({ fecha: "2026-12-03" }));
  assert.deepEqual(porFecha.barras.map((b: { etiqueta: string }) => b.etiqueta), ["2026-12-02", "2026-12-03"]);
});

test("barras desde una tabla de resumen, con negativos y un solo dato", () => {
  const tabla: Summaries = () => ({ tabla: { columnas: [{ campo: "mes", etiqueta: "M", tipo: "texto" }, { campo: "neto", etiqueta: "N", tipo: "dinero" }], filas: [{ registro: "a", version: 1, valores: { mes: "dic", neto: -500, moneda: "MXN" } }] } });
  const r = computeBlock({ id: "g", tipo: "barras", opciones: { resumen: { clave: "f" }, campo_etiqueta: "mes", campo_valor: "neto" } }, () => undefined, HOY, tabla) as any;
  assert.deepEqual(r.barras, [{ etiqueta: "dic", valor: -500 }]);
  assert.equal(r.formato, "dinero");
});

// ---------------------------------------------------------------- progreso y cifra

test("progreso con varias filas: una por registro, con su meta o la común, y sin meta no entra al total", () => {
  const r = calcula("progreso", { campo_etiqueta: "cosa", campo_valor: "avance", meta: 100 }, reg({ cosa: "a", avance: 40 }), reg({ cosa: "b", avance: 120 }));
  assert.equal(r.filas.length, 2);
  assert.deepEqual([r.valor, r.meta], [160, 200]);
  const vacio = calcula("progreso", { campo_etiqueta: "cosa", campo_valor: "avance", meta: 100 });
  assert.deepEqual([vacio.filas, vacio.valor, vacio.meta], [[], 0, 0]);
});

test("cifra con tendencia de colección: un punto por periodo con la misma operación", () => {
  const r = calcula("cifra", { operacion: "suma", campo: "monto", tendencia: { campo_fecha: "fecha", agrupar: "mes" } }, reg({ fecha: "2026-11-05", monto: 100 }), reg({ fecha: "2026-12-05", monto: 200 }), reg({ fecha: "2026-12-06", monto: 50 }));
  assert.deepEqual(r.serie, [{ fecha: "2026-11-01", valor: 100 }, { fecha: "2026-12-01", valor: 250 }]);
  assert.equal(r.valor, 350);
});

test("cifra con porcentaje desde un resumen", () => {
  const r = computeBlock({ id: "g", tipo: "cifra", opciones: { resumen: { clave: "p" } } }, () => undefined, HOY, () => ({ cifra: { valor: 10.91, formato: "porcentaje" } })) as any;
  assert.deepEqual([r.valor, r.formato], [10.91, "porcentaje"]);
});

// ---------------------------------------------------------------- widgets

test("el widget dice las gráficas nuevas en texto, sin ids", () => {
  const dato = (o: object) => widgetView("Gráfica", "Finanzas", { estado: "ok", ...o } as never, new Date("2026-12-13T12:00:00Z"));
  const comp = dato({ tipo: "composicion", partes: [{ etiqueta: "Casa", valor: 30000 }, { etiqueta: "Ocio", valor: 10000 }], total: 40000, descartadas: 0, formato: "dinero", moneda: "MXN" });
  assert.match(comp.principal, /Casa: \$300\.00 \(75 %\)/);
  const cmp = dato({ tipo: "comparacion", periodo: "mes", desde: "2026-12-01", desde_anterior: "2026-11-01", actual: [100, 300], anterior: [50, 100, 200], dia: 2, formato: "dinero", moneda: "MXN" });
  assert.match(cmp.texto, /\$3\.00/);
  const mapa = dato({ tipo: "mapa", desde: "2026-12-07", hasta: "2026-12-13", valores: [0, 1, 0, 2, 0, 0, 3], formato: "numero" });
  assert.match(mapa.principal, /3 de 7 días/);
  const prog = dato({ tipo: "progreso", valor: 10, meta: 20, formato: "numero", filas: [{ etiqueta: "a", valor: 10, meta: 20 }] });
  assert.equal(prog.porcentaje, 50);
});

test("el eje vertical: barras siempre en cero; área en cero salvo desde_cero false; línea ajustada salvo desde_cero true", () => {
  assert.deepEqual([arrancaEnCero("barras", false), arrancaEnCero("area"), arrancaEnCero("area", false), arrancaEnCero("linea"), arrancaEnCero("linea", true)], [true, true, false, false, true]);
  validateDashboard(tablero({ id: "g", tipo: "linea", opciones: { resumen: { clave: "peso" }, forma: "area", desde_cero: false } }));
  assert.throws(() => validateDashboard(tablero({ id: "g", tipo: "linea", opciones: { resumen: { clave: "peso" }, desde_cero: "no" } })), invalido(/desde_cero/));
});
