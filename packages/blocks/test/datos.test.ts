import assert from "node:assert/strict";
import { test } from "node:test";
import type { Schema } from "@nodo/core";
import { type Source, type SourceRecord, computeBlock, limpiarDatos } from "../src/index.ts";

const C = "00000000-0000-7000-8000-000000000001";
const D = "00000000-0000-7000-8000-000000000002";
const esquema: Schema = {
  campos: {
    cosa: { tipo: "texto", etiqueta: "Cosa" },
    categoria: { tipo: "texto" },
    monto: { tipo: "dinero", etiqueta: "Monto", moneda: "MXN" },
    fecha: { tipo: "fecha" },
    kilos: { tipo: "numero" },
    viejo: { tipo: "texto", oculto: true },
    comprado: { tipo: "booleano" },
  },
};
let n = 0;
const reg = (datos: Record<string, unknown>): SourceRecord => ({ id: `r${++n}`, version: 1, datos, creado: `2026-01-${String(n).padStart(2, "0")}T10:00:00.000Z` });
const fuente = (...registros: SourceRecord[]): Source => ({ esquema, registros });
const con = (...registros: SourceRecord[]) => (c: string) => (c === C ? fuente(...registros) : undefined);
const bloque = (tipo: string, opciones: object) => ({ id: "b", tipo, opciones: { coleccion: C, ...opciones } });
const HOY = "2026-12-13";

const gastos = () => (n = 0, [
  reg({ cosa: "pan", categoria: "comida", monto: 5000, fecha: "2026-12-01", comprado: true }),
  reg({ cosa: "luz", categoria: "casa", monto: 30000, fecha: "2026-12-10", comprado: false }),
  reg({ cosa: "leche", categoria: "comida", monto: 2500, fecha: "2026-12-13", comprado: true }),
  reg({ cosa: "nada", categoria: "casa", monto: null, fecha: "2026-11-30", comprado: false }),
]);

test("cifra: suma, cuenta, promedio y último; null se ignora", () => {
  const f = con(...gastos());
  const cifra = (o: object) => computeBlock(bloque("cifra", o), f, HOY);
  assert.deepEqual(cifra({ operacion: "suma", campo: "monto" }), { estado: "ok", tipo: "cifra", valor: 37500, formato: "dinero", moneda: "MXN" });
  assert.deepEqual(cifra({ operacion: "cuenta", meta: 10 }), { estado: "ok", tipo: "cifra", valor: 4, formato: "numero", meta: 10 });
  assert.equal((cifra({ operacion: "promedio", campo: "monto" }) as any).valor, 12500);
  assert.equal((cifra({ operacion: "ultimo", campo: "monto" }) as any).valor, 2500);
});

test("cero registros: suma y cuenta dan 0, promedio y último dan null", () => {
  const f = con();
  const valor = (o: object) => (computeBlock(bloque("cifra", o), f, HOY) as any).valor;
  assert.deepEqual([valor({ operacion: "suma", campo: "monto" }), valor({ operacion: "cuenta" }), valor({ operacion: "promedio", campo: "kilos" }), valor({ operacion: "ultimo", campo: "kilos" })], [0, 0, null, null]);
});

test("filtros: igual, desde, hasta y «hoy»", () => {
  const f = con(...gastos());
  const cuenta = (filtro: object[]) => (computeBlock(bloque("cifra", { operacion: "cuenta", filtro }), f, HOY) as any).valor;
  assert.equal(cuenta([{ campo: "categoria", op: "igual", valor: "comida" }]), 2);
  assert.equal(cuenta([{ campo: "fecha", op: "desde", valor: "2026-12-10" }]), 2);
  assert.equal(cuenta([{ campo: "fecha", op: "hasta", valor: "2026-12-01" }]), 2);
  assert.equal(cuenta([{ campo: "fecha", op: "desde", valor: "2026-12-01" }, { campo: "fecha", op: "hasta", valor: "2026-12-10" }]), 2);
  assert.equal(cuenta([{ campo: "fecha", op: "igual", valor: "hoy" }]), 1);
  assert.equal(cuenta([{ campo: "fecha", op: "hasta", valor: "hoy" }]), 4);
  assert.equal(cuenta([{ campo: "fecha", op: "desde", valor: "hoy" }]), 1);
  assert.equal(cuenta([{ campo: "comprado", op: "igual", valor: true }]), 2);
});

test("tira: cada cifra con su título", () => {
  const r = computeBlock({ id: "t", tipo: "tira", opciones: { cifras: [{ titulo: "Gastado", coleccion: C, operacion: "suma", campo: "monto" }, { coleccion: C, operacion: "cuenta" }] } }, con(...gastos()), HOY);
  assert.deepEqual(r, {
    estado: "ok",
    tipo: "tira",
    cifras: [{ titulo: "Gastado", valor: 37500, formato: "dinero", moneda: "MXN" }, { titulo: "Cifra 2", valor: 4, formato: "numero" }],
  });
});

test("lista: columnas con su etiqueta, orden, límite y total antes del límite", () => {
  const f = con(...gastos());
  const r = computeBlock(bloque("lista", { campos: ["cosa", "categoria"], limite: 2, filtro: [{ campo: "monto", op: "desde", valor: 1 }] }), f, HOY) as any;
  assert.deepEqual(r.columnas, [{ campo: "cosa", etiqueta: "Cosa", tipo: "texto" }, { campo: "categoria", etiqueta: "categoria", tipo: "texto" }]);
  assert.deepEqual(r.filas.map((x: any) => [x.registro, x.version, x.valores]), [["r3", 1, { cosa: "leche", categoria: "comida" }], ["r2", 1, { cosa: "luz", categoria: "casa" }]]);
  assert.equal(r.total, 3);
  const asc = computeBlock(bloque("lista", { campos: ["cosa"], orden: { campo: "monto", sentido: "asc" } }), f, HOY) as any;
  assert.deepEqual(asc.filas.map((x: any) => x.valores.cosa), ["leche", "pan", "luz", "nada"]);
});

test("fichas: título y campos", () => {
  const r = computeBlock(bloque("fichas", { campo_titulo: "cosa", campos: ["monto"], limite: 1 }), con(...gastos()), HOY);
  assert.deepEqual(r, { estado: "ok", tipo: "fichas", fichas: [{ registro: "r4", version: 1, titulo: "nada", campos: [{ campo: "monto", etiqueta: "Monto", tipo: "dinero", moneda: "MXN", valor: null }] }], total: 4 });
});

test("línea: una semana que empieza en lunes y cruza de año, con meta", () => {
  const f = con(
    reg({ fecha: "2026-12-28", kilos: 80 }), // lunes
    reg({ fecha: "2027-01-03", kilos: 79 }), // domingo de esa semana
    reg({ fecha: "2027-01-04", kilos: 78 }),
    reg({ fecha: "2027-01-05", kilos: null }),
  );
  const linea = (o: object) => computeBlock(bloque("linea", { campo_fecha: "fecha", campo_valor: "kilos", ...o }), f, HOY);
  assert.deepEqual(linea({ operacion: "ultimo", agrupar: "semana", meta: 75 }), {
    estado: "ok",
    tipo: "linea",
    puntos: [{ fecha: "2026-12-28", valor: 79 }, { fecha: "2027-01-04", valor: 78 }],
    formato: "numero",
    meta: 75,
  });
  assert.deepEqual((linea({ operacion: "promedio", agrupar: "mes" }) as any).puntos, [{ fecha: "2026-12-01", valor: 80 }, { fecha: "2027-01-01", valor: 78.5 }]);
  assert.deepEqual((linea({ operacion: "suma", agrupar: "dia" }) as any).puntos.length, 3);
});

test("barras: por texto de mayor a menor y por fecha en orden", () => {
  const f = con(...gastos());
  const porTexto = computeBlock(bloque("barras", { agrupar_por: { campo: "categoria" }, operacion: "suma", campo_valor: "monto" }), f, HOY);
  assert.deepEqual(porTexto, { estado: "ok", tipo: "barras", barras: [{ etiqueta: "casa", valor: 30000 }, { etiqueta: "comida", valor: 7500 }], formato: "dinero", moneda: "MXN" });
  const porMes = computeBlock(bloque("barras", { agrupar_por: { campo_fecha: "fecha", periodo: "mes" }, operacion: "cuenta" }), f, HOY);
  assert.deepEqual(porMes, { estado: "ok", tipo: "barras", barras: [{ etiqueta: "2026-11-01", valor: 1 }, { etiqueta: "2026-12-01", valor: 3 }], formato: "numero" });
});

test("progreso: valor y meta", () => {
  assert.deepEqual(computeBlock(bloque("progreso", { operacion: "suma", campo: "monto", meta: 50000 }), con(...gastos()), HOY), { estado: "ok", tipo: "progreso", valor: 37500, meta: 50000, formato: "dinero", moneda: "MXN" });
  assert.equal((computeBlock(bloque("progreso", { operacion: "promedio", campo: "kilos", meta: 5 }), con(), HOY) as any).valor, 0);
});

test("calendario: un mes de 28 días y una semana que cruza de mes", () => {
  const f = con(reg({ fecha: "2027-02-01", cosa: "uno" }), reg({ fecha: "2027-02-28", cosa: "dos" }), reg({ fecha: "2027-03-01", cosa: "fuera" }), reg({ fecha: "2027-01-31", cosa: "antes" }));
  const cal = (vista: string, hoy: string) => computeBlock(bloque("calendario", { campo_fecha: "fecha", campo_titulo: "cosa", vista }), f, hoy) as any;
  const mes = cal("mes", "2027-02-15");
  assert.deepEqual([mes.desde, mes.hasta, mes.eventos.map((e: any) => [e.fecha, e.titulo])], ["2027-02-01", "2027-02-28", [["2027-02-01", "uno"], ["2027-02-28", "dos"]]]);
  const semana = cal("semana", "2027-03-02"); // martes; la semana va del 1 de marzo al 7
  assert.deepEqual([semana.desde, semana.hasta, semana.eventos.map((e: any) => e.titulo)], ["2027-03-01", "2027-03-07", ["fuera"]]);
  assert.deepEqual(mes.eventos.map((e: any) => e.version), [1, 1]);
  const cruza = cal("semana", "2027-02-28"); // domingo: lunes 22 de febrero
  assert.deepEqual([cruza.desde, cruza.hasta, cruza.eventos.map((e: any) => e.titulo)], ["2027-02-22", "2027-02-28", ["dos"]]);
  const sale = cal("semana", "2027-01-31");
  assert.deepEqual([sale.desde, sale.hasta], ["2027-01-25", "2027-01-31"]);
});

test("sin_acceso cuando la colección no se puede leer, también en una tira", () => {
  assert.deepEqual(computeBlock(bloque("cifra", { operacion: "cuenta" }), () => undefined, HOY), { estado: "sin_acceso" });
  const tira = { id: "t", tipo: "tira", opciones: { cifras: [{ coleccion: C, operacion: "cuenta" }, { coleccion: D, operacion: "cuenta" }] } };
  assert.deepEqual(computeBlock(tira, con(), HOY), { estado: "sin_acceso" });
});

test("un campo oculto, inexistente o de otro tipo da error sin lanzar", () => {
  const f = con(...gastos());
  for (const [tipo, o] of [
    ["lista", { campos: ["viejo"] }],
    ["lista", { campos: ["nada_de_esto"] }],
    ["cifra", { operacion: "suma", campo: "cosa" }],
    ["cifra", { operacion: "cuenta", filtro: [{ campo: "viejo", op: "igual", valor: "x" }] }],
  ] as const) {
    const r = computeBlock(bloque(tipo, o), f, HOY);
    assert.equal(r.estado, "error", JSON.stringify(o));
    assert.ok((r as any).mensaje.length > 5);
  }
  assert.match((computeBlock(bloque("lista", { campos: ["viejo"] }), f, HOY) as any).mensaje, /oculto/);
  assert.equal(computeBlock({ id: "z", tipo: "pastel", opciones: {} }, f, HOY).estado, "error");
});

test("monedas mezcladas en un campo con moneda por registro dan error; una sola, se informa", () => {
  const esq: Schema = { campos: { monto: { tipo: "dinero", moneda_en: "moneda" }, moneda: { tipo: "texto" } } };
  const fuentes = (...datos: Record<string, unknown>[]) => (c: string) => (c === C ? { esquema: esq, registros: datos.map(reg) } : undefined);
  const suma = { operacion: "suma", campo: "monto" };
  const mezcla = computeBlock(bloque("cifra", suma), fuentes({ monto: 100, moneda: "MXN" }, { monto: 100, moneda: "USD" }), HOY);
  assert.equal(mezcla.estado, "error");
  assert.match((mezcla as any).mensaje, /monedas distintas/);
  assert.deepEqual(computeBlock(bloque("cifra", suma), fuentes({ monto: 100, moneda: "USD" }, { monto: 250, moneda: "USD" }), HOY), { estado: "ok", tipo: "cifra", valor: 350, formato: "dinero", moneda: "USD" });
  // si el filtro deja fuera la otra moneda, ya se puede sumar
  const filtrada = computeBlock(bloque("cifra", { ...suma, filtro: [{ campo: "moneda", op: "igual", valor: "MXN" }] }), fuentes({ monto: 100, moneda: "MXN" }, { monto: 100, moneda: "USD" }), HOY);
  assert.equal((filtrada as any).valor, 100);
});

test("resumen: una cifra y una tabla ya calculadas por el módulo, sin leer ninguna colección", () => {
  const resumenes = (clave: string) =>
    clave === "disponible" ? { cifra: { valor: 1050000, formato: "dinero" as const, moneda: "MXN" } }
    : clave === "saldos" ? { tabla: { columnas: [{ campo: "nombre", etiqueta: "Cuenta", tipo: "texto" as const }, { campo: "saldo", etiqueta: "Saldo", tipo: "dinero" as const }], filas: [{ registro: "a", version: 1, valores: { nombre: "Nómina", saldo: 1000000, moneda: "MXN" } }, { registro: "b", version: 1, valores: { nombre: "Efectivo", saldo: 50000, moneda: "MXN" } }] } }
    : (() => { throw new Error(`no hay un resumen «${clave}»`); })();
  const ver = (tipo: string, opciones: object) => computeBlock({ id: "b", tipo, opciones }, () => undefined, HOY, resumenes);
  assert.deepEqual(ver("cifra", { resumen: { clave: "disponible" }, meta: 2000000 }), { estado: "ok", tipo: "cifra", valor: 1050000, formato: "dinero", moneda: "MXN", meta: 2000000 });
  const lista = ver("lista", { resumen: { clave: "saldos" }, campos: ["nombre", "saldo"], limite: 1 }) as any;
  assert.deepEqual(lista.filas, [{ registro: "a", version: 1, valores: { nombre: "Nómina", saldo: 1000000, moneda: "MXN" } }]);
  assert.equal(lista.total, 2);
  assert.deepEqual(lista.columnas.map((c: any) => c.campo), ["nombre", "saldo"]);
  const tira = ver("tira", { cifras: [{ titulo: "Disponible", resumen: { clave: "disponible" } }, { titulo: "Registros", coleccion: C, operacion: "cuenta" }] }) as any;
  // la colección de la segunda cifra no se puede leer: la tira entera es «sin_acceso»
  assert.equal(tira.estado, "sin_acceso");
  const tiraOk = computeBlock({ id: "t", tipo: "tira", opciones: { cifras: [{ titulo: "Disponible", resumen: { clave: "disponible" } }, { titulo: "Cuántos", resumen: { clave: "disponible" } }] } }, () => undefined, HOY, resumenes) as any;
  assert.deepEqual(tiraOk.cifras.map((c: any) => [c.titulo, c.valor]), [["Disponible", 1050000], ["Cuántos", 1050000]]);
  // una clave que no existe, o una cifra pedida como tabla, es un bloque de error y no tumba nada
  assert.match((ver("cifra", { resumen: { clave: "no_hay" } }) as any).mensaje, /no hay un resumen/);
  assert.match((ver("lista", { resumen: { clave: "disponible" }, campos: ["x"] }) as any).mensaje, /no es una tabla/);
  assert.match((ver("lista", { resumen: { clave: "saldos" }, campos: ["otra"] }) as any).mensaje, /no tiene la columna «otra»/);
  // sin permiso sobre el área, el proveedor responde undefined
  assert.deepEqual(computeBlock({ id: "b", tipo: "cifra", opciones: { resumen: { clave: "disponible" } } }, () => undefined, HOY, () => undefined), { estado: "sin_acceso" });
});

test("relacion: lista, fichas y barras muestran el texto del registro apuntado", () => {
  const cuentas = { n1: "Nómina", n2: "Efectivo" };
  const esquemaRel: Schema = { campos: { cuenta: { tipo: "relacion", coleccion: "cuentas", etiqueta: "Cuenta" }, importe: { tipo: "dinero", moneda: "MXN" } } };
  const f: Source = { esquema: esquemaRel, etiquetas: cuentas, registros: [reg({ cuenta: "n1", importe: -100 }), reg({ cuenta: "n2", importe: -50 }), reg({ cuenta: "n1", importe: -25 }), reg({ cuenta: null, importe: -5 })] };
  const ver = (tipo: string, opciones: object) => computeBlock({ id: "b", tipo, opciones: { coleccion: C, ...opciones } }, (c) => (c === C ? f : undefined), HOY) as any;
  const lista = ver("lista", { campos: ["cuenta", "importe"] });
  assert.deepEqual(lista.columnas.map((c: any) => c.tipo), ["texto", "dinero"]);
  assert.deepEqual(lista.filas.map((x: any) => x.valores.cuenta), [null, "Nómina", "Efectivo", "Nómina"]);
  assert.equal(ver("fichas", { campo_titulo: "cuenta", campos: [] }).fichas[1].titulo, "Nómina");
  assert.deepEqual(ver("barras", { agrupar_por: { campo: "cuenta" }, operacion: "suma", campo_valor: "importe" }).barras, [{ etiqueta: "Sin valor", valor: -5 }, { etiqueta: "Nómina", valor: -125 }, { etiqueta: "Efectivo", valor: -50 }].sort((x, y) => y.valor - x.valor || (x.etiqueta < y.etiqueta ? -1 : 1)));
});

test("progreso sobre un resumen: metas de monedas distintas no se suman", () => {
  const tabla = (filas: Record<string, unknown>[]) => () => ({ tabla: { columnas: [{ campo: "nombre", etiqueta: "Meta", tipo: "texto" as const }, { campo: "guardado", etiqueta: "Guardado", tipo: "dinero" as const }, { campo: "objetivo", etiqueta: "Objetivo", tipo: "dinero" as const }], filas: filas.map((valores, i) => ({ registro: `m${i}`, version: 1, valores })) } });
  const ver = (filas: Record<string, unknown>[]) => computeBlock({ id: "b", tipo: "progreso", opciones: { resumen: { clave: "metas" }, campo_etiqueta: "nombre", campo_valor: "guardado", campo_meta: "objetivo" } }, () => undefined, HOY, tabla(filas)) as any;
  const mixtas = ver([{ nombre: "Viaje", guardado: 100, objetivo: 1000, moneda: "MXN" }, { nombre: "Laptop", guardado: 50, objetivo: 500, moneda: "USD" }]);
  assert.equal(mixtas.estado, "error");
  assert.match(mixtas.mensaje, /monedas distintas \(MXN, USD\)/);
  const unica = ver([{ nombre: "Viaje", guardado: 100, objetivo: 1000, moneda: "MXN" }, { nombre: "Casa", guardado: 300, objetivo: 2000, moneda: "MXN" }, { nombre: "Sin meta", guardado: 9, objetivo: 0, moneda: "USD" }]);
  assert.deepEqual([unica.valor, unica.meta, unica.moneda], [400, 3000, "MXN"]);
});

test("galería: una tarjeta por registro con su título, sus datos, su enlace y si trae foto; los más nuevos primero", () => {
  const esquemaDeCompras: Schema = { campos: { cosa: { tipo: "texto", etiqueta: "Cosa" }, foto: { tipo: "imagen" }, precio: { tipo: "dinero", etiqueta: "Precio", moneda: "MXN" }, url: { tipo: "enlace" }, nota: { tipo: "texto" }, viejo: { tipo: "texto", oculto: true } } };
  n = 0;
  const filas = [
    reg({ cosa: "Zapatos", foto: "https://cdn.ejemplo.com/z.jpg", precio: 150000, url: "https://tienda.ejemplo.com/z", nota: "Rojos, talla 27" }),
    reg({ cosa: "Lámpara", foto: null, precio: null, url: null, nota: null }),
    reg({ cosa: "Mesa", foto: "https://cdn.ejemplo.com/m.jpg", precio: 990000, url: "https://tienda.ejemplo.com/m", nota: null }),
  ];
  const f = (c: string) => (c === C ? { esquema: esquemaDeCompras, registros: filas } : undefined);
  const g = (o: object) => computeBlock({ id: "g", tipo: "galeria", opciones: { coleccion: C, campo_imagen: "foto", campo_titulo: "cosa", campos: [], ...o } }, f, HOY) as any;
  const r = g({ campos: ["precio"], campo_enlace: "url", campo_alt: "nota", limite: 2 });
  assert.equal(r.estado, "ok");
  assert.equal(r.campo_imagen, "foto");
  assert.equal(r.total, 3);
  assert.deepEqual(r.tarjetas.map((t: any) => t.titulo), ["Mesa", "Lámpara"]);
  assert.deepEqual(r.tarjetas[0], { registro: "r3", version: 1, titulo: "Mesa", alt: "Mesa", imagen: true, enlace: "https://tienda.ejemplo.com/m", campos: [{ campo: "precio", etiqueta: "Precio", tipo: "dinero", moneda: "MXN", valor: 990000 }] });
  assert.deepEqual([r.tarjetas[1].imagen, r.tarjetas[1].enlace], [false, null]);
  // el texto alternativo es el del campo si lo hay y, si no, el título
  assert.equal(g({ campo_alt: "nota" }).tarjetas.find((t: any) => t.titulo === "Zapatos").alt, "Rojos, talla 27");
  // no hay foto en la respuesta: solo el campo, para que la web pida cada una al servidor
  assert.ok(!JSON.stringify(r).includes("cdn.ejemplo.com"));
  // un campo oculto no se muestra, ni como foto
  assert.equal(g({ campos: ["viejo"] }).estado, "error");
  assert.equal(computeBlock({ id: "g", tipo: "galeria", opciones: { coleccion: C, campo_imagen: "cosa", campo_titulo: "cosa", campos: [] } }, f, HOY).estado, "error");
});

test("progreso: la frase de cada fila solo viaja con cifras de dinero, y un enlace público sin montos no la deja ver", () => {
  const resumen = (clave: string) => (clave === "metas" ? { tabla: { columnas: [{ campo: "nombre", etiqueta: "Meta", tipo: "texto" }, { campo: "guardado", etiqueta: "Guardado", tipo: "dinero" }, { campo: "avance", etiqueta: "Avance", tipo: "numero" }], filas: [{ registro: "m", version: 1, valores: { nombre: "Viaje", moneda: "MXN", guardado: 100_00, objetivo: 600_00, avance: 16, nota_de_avance: "Aparta $500.00 al mes" } }] } } : undefined);
  const ver = (campo_valor: string) => computeBlock({ id: "b", tipo: "progreso", ancho: 4, opciones: { resumen: { clave: "metas" }, campo_etiqueta: "nombre", campo_valor, campo_meta: "objetivo" } } as any, () => undefined, HOY, resumen as any) as any;
  assert.equal(ver("guardado").filas[0].nota, "Aparta $500.00 al mes");
  assert.equal("nota" in ver("avance").filas[0], false);
  assert.doesNotMatch(JSON.stringify(limpiarDatos(ver("guardado"), { montos: false, autores: false })), /500/);
});
