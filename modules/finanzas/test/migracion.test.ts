import assert from "node:assert/strict";
import { test } from "node:test";
import { leerExportacionYo } from "../src/lector.ts";
import { claveCategoria, planDeImportacion } from "../src/migracion.ts";
import { yo } from "./fixtures/yo.ts";

test("los saldos de apertura salen calculados a mano de la exportación inventada", () => {
  const plan = planDeImportacion(yo);
  // Nómina: −80,000 + 2,000,000 − 150,000 − 100,000 − 20,000 − 172,000 − 10,000 = 1,468,000 (el archivado no cuenta) contra 1,000,000.
  // Efectivo: +150,000 − 25,000 − 30,000 + 5,000 = 100,000 contra 50,000. Ahorro: +150,000 + 1,234 + 30,000 + 7,000 = 188,234 contra 200,000.
  // Dólares: +10,000 contra 10,000, sin apertura. Azul: +100,000 − 60,000 − 4,500 = 35,500 contra −300,000 de su deuda.
  // Verde (su deuda se llama distinto): +20,000 − 12,000 + 10,000 = 18,000 contra −50,000. Préstamo auto: sin movimientos, −1,200,000.
  assert.deepEqual(plan.reporte.aperturas, [
    { cuenta: "Nómina", saldo_en_yo: 1000000, suma_de_movimientos: 1468000, apertura: -468000 },
    { cuenta: "Efectivo", saldo_en_yo: 50000, suma_de_movimientos: 100000, apertura: -50000 },
    { cuenta: "Ahorro", saldo_en_yo: 200000, suma_de_movimientos: 188234, apertura: 11766 },
    { cuenta: "Azul", saldo_en_yo: -300000, suma_de_movimientos: 35500, apertura: -335500 },
    { cuenta: "Verde", saldo_en_yo: -50000, suma_de_movimientos: 18000, apertura: -68000 },
    { cuenta: "Préstamo auto", saldo_en_yo: -1200000, suma_de_movimientos: 0, apertura: -1200000 },
  ]);
  // la apertura va el día antes de su primer movimiento vivo; sin movimientos, el día de la exportación
  assert.deepEqual(plan.aperturas.map((a) => [a.cuenta, a.fecha]), [["c1", "2026-11-09"], ["c2", "2026-11-14"], ["c3", "2026-10-31"], ["t1", "2026-11-24"], ["t2", "2026-11-29"], ["d2", "2026-12-13"]]);
});

test("cuentas, tarjetas y deudas: el saldo que mostraba «yo», la deuda ligada por nombre y lo archivado en cero", () => {
  const plan = planDeImportacion(yo);
  assert.deepEqual(plan.cuentas.map((c) => [c.ref, c.clase, c.moneda, c.esperado, c.archivada]), [
    ["c1", "corriente", "MXN", 1000000, false],
    ["c2", "efectivo", "MXN", 50000, false],
    ["c3", "ahorro", "MXN", 200000, false],
    ["c4", "retiro", "MXN", 0, true],
    ["c5", "corriente", "USD", 10000, false],
    ["t1", "credito", "MXN", -300000, false],
    ["t2", "credito", "MXN", -50000, false],
    ["t3", "credito", "MXN", 0, false],
    ["d2", "prestamo", "MXN", -1200000, false],
    ["d4", "prestamo", "MXN", 0, true],
  ]);
  const azul = plan.cuentas.find((c) => c.ref === "t1")!.datos;
  assert.deepEqual([azul.dia_corte, azul.dia_pago, azul.limite, azul.tasa, azul.pago_minimo, azul.terminaciones], [5, 25, 5000000, 45.5, 20000, ["4242"]]);
  // sin día en la tarjeta, los de su deuda; la que falta por solicitar lo dice en la nota
  assert.deepEqual([plan.cuentas.find((c) => c.ref === "t2")!.datos.dia_corte, plan.cuentas.find((c) => c.ref === "t2")!.datos.dia_pago], [1, 20]);
  assert.equal(plan.cuentas.find((c) => c.ref === "t3")!.datos.nota, "En «yo»: por solicitar");
  assert.deepEqual(plan.cuentas.find((c) => c.ref === "c3")!.datos.terminaciones, ["1111", "2222"]);
  assert.equal(plan.cuentas.find((c) => c.ref === "c3")!.datos.capitaliza, "diario");
});

test("traspasos y pagos de tarjeta dan dos lados con un mismo operacion; entre monedas, lo que llegó y su tipo de cambio", () => {
  const { movimientos } = planDeImportacion(yo);
  const lados = (ref: string) => movimientos.filter((m) => m.ref === ref || m.ref === `${ref}|2`).map((m) => [m.cuenta, m.importe, m.moneda, m.clase, m.operacion]);
  assert.deepEqual(lados("m3"), [["c1", -150000, "MXN", "traspaso", "m3"], ["c2", 150000, "MXN", "traspaso", "m3"]]);
  // «pago_deuda» con el nombre de la deuda en «destino», sin «traspaso»: es un pago a la tarjeta
  assert.deepEqual(lados("m6"), [["c1", -100000, "MXN", "pago_tarjeta", "m6"], ["t1", 100000, "MXN", "pago_tarjeta", "m6"]]);
  // la deuda de Verde se llama distinto que la tarjeta
  assert.deepEqual(lados("m11"), [["c1", -20000, "MXN", "pago_tarjeta", "m11"], ["t2", 20000, "MXN", "pago_tarjeta", "m11"]]);
  // un traspaso que dice «entrada» sale de su cuenta hacia su destino, como lo pintaba «yo»
  assert.deepEqual(lados("m10"), [["c2", -30000, "MXN", "traspaso", "m10"], ["c3", 30000, "MXN", "traspaso", "m10"]]);
  assert.deepEqual(lados("m12"), [["c1", -172000, "MXN", "traspaso", "m12"], ["c5", 10000, "USD", "traspaso", "m12"]]);
  assert.deepEqual(movimientos.filter((m) => m.operacion === "m12").map((m) => m.tipo_cambio), [17.2, 17.2]);
  assert.deepEqual(movimientos.filter((m) => m.ref.startsWith("m3")).map((m) => m.huella), ["yo|m3", "yo|m3|2"]);
  // capturados a mano: el pago va a la única tarjeta que nombra su concepto; el traspaso sin la otra cuenta queda de un lado
  assert.deepEqual(lados("m17"), [["c1", -10000, "MXN", "pago_tarjeta", "m17"], ["t2", 10000, "MXN", "pago_tarjeta", "m17"]]);
  assert.deepEqual(lados("m18"), [["c3", 7000, "MXN", "ajuste", null]]);
  assert.equal(movimientos.find((m) => m.ref === "m18")!.extra.nota, "En «yo» no decía la otra cuenta");
  assert.equal(movimientos.length, 23);
  assert.equal(movimientos.find((m) => m.ref === "m5")?.archivado, true);
});

test("signos, clases y campos de cada movimiento", () => {
  const { movimientos } = planDeImportacion(yo);
  const m = (ref: string) => movimientos.find((x) => x.ref === ref)!;
  assert.deepEqual([m("m1").importe, m("m1").clase], [-80000, "gasto"]);
  assert.deepEqual([m("m2").importe, m("m2").clase, m("m2").categoria], [2000000, "ingreso", null]);
  assert.deepEqual(m("m2").extra, { procedencia: "ganado", bruto: 2500000, retencion: 500000, cfdi: "0e4c2f6a-1b2c-4d5e-8f90-a1b2c3d4e5f6", origen: "yo" });
  // un cargo a la tarjeta resta en la cuenta de crédito
  assert.deepEqual([m("m7").cuenta, m("m7").importe, m("m7").clase], ["t1", -60000, "gasto"]);
  assert.equal(m("m14").extra.origen, "telefono");
  // un origen que es texto libre se guarda como nota
  assert.deepEqual([m("m16").extra.origen, m("m16").extra.nota], ["yo", "correo de la tienda"]);
});

test("categorías: el catálogo, las de fábrica de «yo» que se usan, las de fuera y las que no son categoría", () => {
  const plan = planDeImportacion(yo);
  assert.deepEqual(plan.reporte.categorias_creadas, ["Transporte", "Rendimientos", "Reventa", "Compras", "Casa"]);
  assert.deepEqual(plan.categorias.map((c) => [c.datos.clave, c.datos.tipo]), [["comida", "gasto"], ["musica", "gasto"], ["transporte", "gasto"], ["rendimientos", "ingreso"], ["reventa", "gasto"], ["compra", "gasto"], ["casa", "gasto"]]);
  const cat = (ref: string) => plan.movimientos.find((m) => m.ref === ref)!.categoria;
  // «Comida» y «comida» son la misma; «otros» es el «gasto» de siempre, que no es categoría; un traspaso no lleva
  assert.deepEqual([cat("m1"), cat("m4"), cat("m8"), cat("m3"), cat("m9")], ["cat1", "cat1", null, null, "categoria:rendimientos"]);
  assert.deepEqual([claveCategoria(" Súper  Mercado "), claveCategoria("Intereses"), claveCategoria("traspaso")], ["super_mercado", "rendimientos", "transferencia_interna"]);
});

test("pagos pendientes, metas, cargos fijos, avisos, notas y colecciones sin lógica", () => {
  const plan = planDeImportacion(yo);
  // solo los pendientes vivos; el de Verde va a su tarjeta por el nombre de su deuda
  assert.deepEqual(plan.cuotas.map((q) => [q.cuenta, q.fecha, q.monto, q.concepto]), [["t1", "2026-12-25", 100000, "Azul · diciembre"], ["t1", "2027-01-25", 50000, "Azul · Compra 2/3"], ["t2", "2026-12-20", 30000, "Verde · diciembre"]]);
  assert.deepEqual(plan.metas.map((m) => [m.guardado, m.datos.objetivo]), [[120000, 5000000]]);
  assert.deepEqual(plan.recurrentes[0]!.datos, { nombre: "Luz", monto: 60000, moneda: "MXN", frecuencia: "mensual", dia: 15, siguiente_fecha: "2026-12-15", estado: "activo", como_cancelar: "En la app del proveedor" });
  assert.equal(plan.recurrentes[0]!.cuenta, "t1");
  assert.deepEqual(plan.porConfirmar.map((p) => [p.datos.origen, p.datos.monto ?? null, p.archivado]), [["telefono", 4500, false], ["yo", null, false], ["telefono", 4500, true]]);
  assert.deepEqual(plan.notas.map((n) => [n.datos.clase, n.archivado]), [["pendiente", false], ["observacion", true]]);
  // la colección vacía no se importa
  assert.deepEqual(plan.genericas.map((g) => [g.clave, g.nombre, g.registros.length]), [["cobros", "Cobros", 2]]);
});

test("lo que no se puede importar se omite y se avisa por su id, sin conceptos ni cifras", () => {
  const plan = planDeImportacion(yo);
  assert.deepEqual(plan.reporte.advertencias, [
    "el traspaso m10 dice «entrada»: se toma como salida de su cuenta hacia su destino, como lo mostraba «yo»",
    "el movimiento m15 no trae una cuenta que exista: se omite",
    "el pago m17 no dice a qué tarjeta va: se toma la que nombra su concepto",
    "el traspaso m18 no dice la otra cuenta: queda como ajuste de un solo lado",
    "categorías usadas fuera del catálogo de «yo», creadas al importar: 1",
  ]);
  const raro = planDeImportacion({ ...yo, colecciones: { ...yo.colecciones, movimientos: [
    { id: "z1", datos: { fecha: "2026-11-01", concepto: "Sin sentido", monto: 100, moneda: "MXN", cuenta: "Nómina" }, archivado: false },
    { id: "z2", datos: { fecha: "2026-11-01", concepto: "Cambio (sin lo que llegó)", monto: 100, moneda: "MXN", sentido: "salida", cuenta: "Nómina", traspaso: true, destino: "Dólares" }, archivado: false },
    { id: "z3", datos: { fecha: "", concepto: "Sin fecha", monto: 100, moneda: "MXN", sentido: "salida", cuenta: "Nómina" }, archivado: false },
    { id: "z4", datos: { fecha: "2026-11-01", concepto: "En dólares", monto: 100, moneda: "USD", sentido: "salida", cuenta: "Nómina" }, archivado: false },
  ] } });
  assert.equal(raro.movimientos.length, 0);
  assert.deepEqual(raro.reporte.advertencias.slice(0, 4), [
    "el movimiento z1 no dice si entra o sale (en «yo» no movía nada): se omite",
    "el traspaso z2 es entre monedas y su concepto no dice cuánto llegó: se omite",
    "el movimiento z3 no trae fecha: se omite",
    "el movimiento z4 no está en la moneda de su cuenta: se omite",
  ]);
});

test("una cuenta archivada en «yo» con saldo o con algo vivo que la usa se queda viva", () => {
  const cuentas = [...yo.colecciones.cuentas!, { id: "c6", datos: { nombre: "Cerrada", tipo: "corriente", saldo: 500, moneda: "MXN" }, archivado: true }];
  const plan = planDeImportacion({ ...yo, colecciones: { ...yo.colecciones, cuentas } });
  assert.equal(plan.cuentas.find((c) => c.ref === "c6")!.archivada, false);
  assert.match(plan.reporte.advertencias.join("\n"), /la cuenta c6 está archivada en «yo» pero tiene saldo/);
});

test("el lector carga el volcado SQL con node:sqlite y trae solo Finanzas, sus esquemas y su libro", () => {
  const sql = `
    PRAGMA defer_foreign_keys=TRUE;
    CREATE TABLE areas (id TEXT PRIMARY KEY, nombre TEXT NOT NULL, cerrada INTEGER NOT NULL DEFAULT 0, creada TEXT, de TEXT);
    CREATE TABLE colecciones (id TEXT PRIMARY KEY, area TEXT NOT NULL REFERENCES areas(id), nombre TEXT NOT NULL, esquema TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, archivado INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE registros (id TEXT PRIMARY KEY, coleccion TEXT NOT NULL REFERENCES colecciones(id), area TEXT NOT NULL REFERENCES areas(id), datos TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, archivado INTEGER NOT NULL DEFAULT 0, huella TEXT);
    CREATE TABLE libro (id INTEGER PRIMARY KEY, cuando TEXT NOT NULL, quien TEXT NOT NULL, area TEXT NOT NULL, tipo TEXT NOT NULL, objeto TEXT NOT NULL, accion TEXT NOT NULL, antes TEXT, despues TEXT, motivo TEXT NOT NULL, deshace INTEGER, lote TEXT, huella TEXT);
    CREATE TABLE llaves (id TEXT PRIMARY KEY, secreto TEXT);
    INSERT INTO areas VALUES ('finanzas', 'Finanzas', 0, null, null), ('salud', 'Salud', 0, null, null);
    INSERT INTO colecciones VALUES ('k1', 'finanzas', 'cuentas', '{"campos":{"nombre":{"tipo":"texto"}}}', 1, 0), ('k2', 'salud', 'pesajes', '{"campos":{}}', 1, 0), ('k3', 'finanzas', 'billetes', '{"campos":{}}', 1, 0);
    INSERT INTO registros VALUES ('c1', 'k1', 'finanzas', '{"nombre":"Nómina","saldo":1000}', 1, 0, null), ('c2', 'k1', 'finanzas', '{"nombre":"Vieja","saldo":0}', 2, 1, 'x|1'), ('w1', 'k2', 'salud', '{"kilos":80}', 1, 0, null);
    INSERT INTO libro VALUES (1, '2026-11-01T00:00:00Z', 'yo', 'finanzas', 'coleccion', 'k1', 'crear', null, '{"nombre":"cuentas"}', 'alta', null, null, null),
      (2, '2026-11-01T00:00:01Z', 'yo', 'finanzas', 'registro', 'c1', 'crear', null, '{"saldo":1000}', 'alta', null, null, null),
      (3, '2026-11-02T00:00:00Z', 'yo', 'salud', 'registro', 'w1', 'crear', null, '{}', 'peso', null, null, null);
    INSERT INTO llaves VALUES ('l1', 'no se lee');
  `;
  const exp = leerExportacionYo(sql, "2026-12-13");
  assert.deepEqual(Object.keys(exp.colecciones), ["cuentas", "billetes"]);
  assert.deepEqual(exp.colecciones.cuentas!.map((f) => [f.id, f.datos.nombre, f.archivado, f.huella]), [["c1", "Nómina", false, null], ["c2", "Vieja", true, "x|1"]]);
  assert.deepEqual(exp.esquemas?.cuentas, { campos: { nombre: { tipo: "texto" } } });
  assert.deepEqual(exp.libro.map((l) => [l.id, l.registro, l.tipo, l.accion]), [["1", null, "coleccion", "crear"], ["2", "c1", "registro", "crear"]]);
  assert.throws(() => leerExportacionYo(sql, "2026-12-13", "inexistente"), /no tiene el área/);
});

test("las notas de clase «regla» de un archivo entran como «propuesta» y el informe lo dice", () => {
  const notas = [...yo.colecciones.notas!, { id: "n3", datos: { texto: "Registra siempre los pagos sin confirmación", clase: "regla" }, archivado: false, huella: null }, { id: "n4", datos: { texto: "algo raro", clase: "otra" }, archivado: false, huella: null }];
  const plan = planDeImportacion({ ...yo, colecciones: { ...yo.colecciones, notas } });
  assert.deepEqual(plan.notas.map((n) => n.datos.clase), ["pendiente", "observacion", "propuesta", "propuesta"]);
  assert.ok(plan.reporte.advertencias.some((a) => /2 notas venían como «regla».*«propuesta»/.test(a)));
  assert.ok(!planDeImportacion(yo).reporte.advertencias.some((a) => /«regla»/.test(a)));
});

test("un concepto con miles de comas no cuelga la importación, y una colección genérica con clave del módulo no entra", () => {
  const largo = `Traspaso (llegan US$ ${",".repeat(200_000)}`;
  const t0 = performance.now();
  const plan = planDeImportacion({ ...yo, colecciones: { ...yo.colecciones, tipos_de_cambio: [{ id: "x1", datos: { fecha: "2026-12-01", moneda: "USD", pesos: 99 }, archivado: false, huella: null }], movimientos: [...yo.colecciones.movimientos!, { id: "m-largo", datos: { concepto: largo, fecha: "2026-12-01", monto: 100, moneda: "MXN", sentido: "salida", categoria: "gasto", cuenta: "Nómina", traspaso: true, destino: "Dólares" }, archivado: false, huella: null }] } });
  assert.ok(performance.now() - t0 < 2000, "la expresión no debe ser cuadrática");
  assert.deepEqual(plan.genericas.map((g) => g.clave), ["cobros"]);
  assert.ok(plan.reporte.advertencias.some((a) => /«tipos_de_cambio» lleva la clave de una colección propia/.test(a)));
});
