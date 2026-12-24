import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { type Actor, type Pool, applyChange, createDashboard, createPool, updateDashboard, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";
import { ingresoPorFuente } from "../src/series.ts";
import { BLOQUES_ANTERIORES, deudasAnterior, proyeccionesAnteriores, tableroFinanzas, finanzasAnterior, ingresosAnterior, finanzasAnteriorAlReparto, ingresosAnteriorAlReparto, inversionesAnterior, inversionesAntiguas, inversionesUnidoAnterior, inversionesSinTitulosAnterior, inversionesSinPeriodo, ingresosSinPeriodo, retiroAnterior, tableroDeRendimientos } from "../src/tableros.ts";

// Los cinco tableros con gráficas de un área de Finanzas: todos válidos, todos calculables (con datos y vacía)
// y la forma de ponerse al día de un área hecha antes.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let espacio = "";
const HOY = "2026-12-13";
const correr = (id: string, entrada: unknown) => runAction(pool, registro, ana, id, entrada) as Promise<any>;
const crearArea = (motivo = "preparo la prueba") => correr("finanzas.crear_finanzas", { espacio, motivo });
const registrar = (colecciones: Record<string, string>, clave: string, datos: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: colecciones[clave]!, change: { kind: "create", data: datos as Record<string, unknown> }, reason: "preparo la prueba", unit: "centavos" }));
const tableros = async (area: string) => (await withActor(pool, ana, (tx) => tx.query("select id as tablero, name as nombre, version from dashboards where area_id = $1 order by id", [area]))).rows as { tablero: string; nombre: string; version: number }[];
// lo que hace «cambiar_tablero» al guardar: la definición pasa por el validador y queda con los valores por omisión puestos
const guardarComoEditor = (tablero: string, version: number, definicion: unknown) => withActor(pool, ana, (tx) => updateDashboard(tx, { dashboardId: tablero, version, reason: "edito", definition: validateDashboard(definicion) }));
const ver = (tablero: string) => correr("finanzas.ver_tablero_finanzas", { tablero, hoy: HOY });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("un área nueva trae cinco tableros y cada uno es válido y calcula todos sus bloques, también sin un solo dato", async () => {
  const { area } = await crearArea();
  const lista = await tableros(area);
  assert.deepEqual(lista.map((t) => t.nombre), ["Finanzas", "Inversiones", "Deudas", "Ingresos", "Proyecciones"]);
  for (const t of lista) {
    const v = await ver(t.tablero);
    assert.doesNotThrow(() => validateDashboard(v.definicion), t.nombre);
    const malos = Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok");
    assert.deepEqual(malos, [], t.nombre);
  }
});

test("con cinco meses de datos, cada gráfica trae lo que dice", async () => {
  const { area, colecciones } = await crearArea();
  const cuenta = async (datos: object) => (await registrar(colecciones, "cuentas", datos)).recordId as string;
  const nomina = await cuenta({ nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  const fondo = await cuenta({ nombre: "Fondo", clase: "inversion", moneda: "MXN" });
  const azul = await cuenta({ nombre: "Azul", clase: "credito", moneda: "MXN", limite: 1000000, dia_corte: 5, dia_pago: 25, paga_con: nomina });
  const comida = (await registrar(colecciones, "categorias", { nombre: "Comida" })).recordId as string;
  const casa = (await registrar(colecciones, "categorias", { nombre: "Casa" })).recordId as string;
  await registrar(colecciones, "movimientos", { fecha: "2026-07-01", cuenta: nomina, importe: 5000000, moneda: "MXN", concepto: "Saldo inicial", clase: "saldo_inicial" });
  for (const [fecha, importe, categoria] of [["2026-11-10", -100000, comida], ["2026-12-02", -50000, comida], ["2026-12-05", -150000, casa], ["2026-12-13", -20000, comida]] as const) await registrar(colecciones, "movimientos", { fecha, cuenta: nomina, importe, moneda: "MXN", concepto: "gasto", clase: "gasto", categoria });
  await registrar(colecciones, "movimientos", { fecha: "2026-12-01", cuenta: nomina, importe: 1450000, moneda: "MXN", concepto: "Nómina", clase: "ingreso" });
  await registrar(colecciones, "movimientos", { fecha: "2026-12-04", cuenta: azul, importe: -300000, moneda: "MXN", concepto: "Muebles", clase: "gasto", categoria: casa });
  await correr("finanzas.registrar_traspaso", { area, de: "Nómina", a: "Fondo", monto: "2000.00", fecha: "2026-09-10", motivo: "aporte" });
  await correr("finanzas.capturar_valor", { area, cuenta: "Fondo", valor: "2300.00", fecha: "2026-11-30", motivo: "valor" });
  await registrar(colecciones, "metas", { nombre: "Viaje", objetivo: 1000000, moneda: "MXN" });

  const lista = await tableros(area);
  const por = Object.fromEntries(await Promise.all(lista.map(async (t) => [t.nombre, (await ver(t.tablero)).datos])));
  const f = por.Finanzas;
  const disponible = 5000000 - 100000 - 50000 - 150000 - 20000 + 1450000 - 200000;
  assert.equal(f.desglose.cifras[2].valor, disponible - 300000);
  // patrimonio: lo disponible y la inversión a su valor capturado, menos lo que se debe en la tarjeta
  assert.equal(f.patrimonio.valor, disponible + 230000 - 300000);
  assert.deepEqual(f.desglose.cifras.map((c: any) => c.valor), [disponible + 230000, 300000, disponible - 300000]);
  assert.equal(f.patrimonio.serie.at(-1).valor, f.patrimonio.valor);
  assert.deepEqual(f.categorias.partes.map((p: any) => p.etiqueta), ["Casa", "Comida"]);
  assert.deepEqual(f.categorias.partes.map((p: any) => p.enlace), [`/a/${area}/movimientos?periodo=mes&categoria=${casa}`, `/a/${area}/movimientos?periodo=mes&categoria=${comida}`]);
  assert.equal(f["gasto-vs"].dia, 13);
  assert.equal(f["gasto-vs"].actual.at(-1), 150000 + 50000 + 20000 + 300000);
  assert.equal(f["gasto-vs"].anterior.at(-1), 100000);
  assert.equal(f.dias.valores.length, 105);
  assert.ok(f.proyeccion.puntos.length >= 2 && por.Proyecciones["pro-flujo"].barras.length === 6);
  assert.deepEqual(f.deudas.partes.map((p: any) => p.etiqueta), ["Azul"]);
  assert.equal(f.metas.filas[0].etiqueta, "Viaje");
  const i = por.Inversiones;
  assert.deepEqual([i["inv-valor"].valor, i["inv-tira"].cifras[0].valor, i["inv-tira"].cifras[1].valor], [230000, 200000, 30000]);
  // arriba, lo que crece: solo la inversión tiene algo; las otras dos partes no dicen cero
  assert.equal(i["crec-valor"].valor, 230000);
  assert.deepEqual(i["crec-tira"].cifras.map((c: any) => c.valor), [null, 230000, null, 30000]);
  assert.equal(i["inv-tira"].cifras[2].formato, "porcentaje");
  assert.equal(i["inv-tira"].cifras[2].valor, 15);
  assert.equal(i["inv-evolucion"].nombre, "Vale");
  assert.equal(i["inv-evolucion"].referencia.nombre, "Aportado");
  assert.deepEqual(i["inv-rendimiento"].barras, [{ etiqueta: "Fondo", valor: 30000 }]);
  assert.deepEqual([por.Deudas["deu-total"].valor, por.Deudas["deu-uso"].filas[0].valor, por.Deudas["deu-uso"].filas[0].meta], [300000, 300000, 1000000]);
  assert.equal(por.Ingresos["ing-mes"].valor, 1450000);
  assert.equal(por.Ingresos["ing-meses"].puntos.length, 6);
  assert.ok(typeof por.Proyecciones["pro-minimo"].valor === "number");
});

test("poner al día un área con el tablero de antes: lo reemplaza si nadie lo tocó, añade los demás y repetir no cambia nada", async () => {
  const { area, tablero } = await crearArea();
  // el tablero de antes: los mismos ocho bloques, sin gráficas
  const antes = { bloques: BLOQUES_ANTERIORES.map((id) => ({ id, tipo: "cifra", ancho: 6, opciones: { resumen: { clave: "disponible" } } })) };
  const admin = createPool(base.adminUrl, 1);
  try {
    await admin.query("delete from dashboards where area_id = $1 and id <> $2", [area, tablero]);
    await admin.query("update dashboards set definition = $2 where id = $1", [tablero, JSON.stringify(antes)]);
  } finally {
    await admin.end();
  }
  const r = await correr("finanzas.actualizar_area", { area, motivo: "pongo al día" });
  assert.deepEqual(r.tableros_cambiados, ["Finanzas", "Inversiones", "Deudas", "Ingresos", "Proyecciones"]);
  const lista = await tableros(area);
  assert.equal(lista.find((t) => t.nombre === "Finanzas")!.tablero, tablero);
  assert.ok((await ver(tablero)).definicion.bloques.some((b: any) => b.id === "patrimonio"));
  assert.deepEqual((await correr("finanzas.actualizar_area", { area, motivo: "otra vez" })).tableros_cambiados, []);
});

test("un tablero que alguien editó se respeta y el nuevo se añade aparte", async () => {
  const { area, tablero } = await crearArea();
  const editado = { bloques: [{ id: "mio", tipo: "cifra", ancho: 12, opciones: { titulo: "Lo mío", resumen: { clave: "disponible" } }}] };
  const admin = createPool(base.adminUrl, 1);
  try {
    await admin.query("delete from dashboards where area_id = $1 and id <> $2", [area, tablero]);
    await admin.query("update dashboards set definition = $2 where id = $1", [tablero, JSON.stringify(editado)]);
  } finally {
    await admin.end();
  }
  const r = await correr("finanzas.actualizar_area", { area, motivo: "pongo al día" });
  assert.deepEqual(r.tableros_cambiados[0], "Finanzas con patrimonio");
  assert.deepEqual((await ver(tablero)).definicion, editado);
});

test("el tablero de Finanzas de antes del patrimonio, intacto, se reemplaza sin perder nada; si lo editaron, queda el suyo", async () => {
  const { area, tablero, colecciones } = await crearArea();
  const poner = async (definicion: unknown) => {
    const admin = createPool(base.adminUrl, 1);
    try {
      await admin.query("delete from dashboards where area_id = $1 and id <> $2", [area, tablero]);
      await admin.query("update dashboards set definition = $2, version = version + 1 where id = $1", [tablero, JSON.stringify(definicion)]);
    } finally {
      await admin.end();
    }
  };
  const anterior = finanzasAnterior(colecciones) as { bloques: unknown[] };
  assert.doesNotThrow(() => validateDashboard(anterior));
  await poner(anterior);
  const r = await correr("finanzas.actualizar_area", { area, motivo: "pongo al día" });
  assert.ok(r.tableros_cambiados.includes("Finanzas"));
  assert.ok(!r.tableros_cambiados.includes("Finanzas con patrimonio"));
  assert.equal((await ver(tablero)).definicion.bloques[0].id, "patrimonio");
  assert.equal((await tableros(area)).filter((t) => t.nombre.startsWith("Finanzas")).length, 1);
  assert.deepEqual((await correr("finanzas.actualizar_area", { area, motivo: "otra vez" })).tableros_cambiados, []);

  const editado = { ...anterior, bloques: anterior.bloques.map((b: any) => (b.id === "disponible" ? { ...b, ancho: 6 } : b)) };
  await poner(editado);
  const e = await correr("finanzas.actualizar_area", { area, motivo: "pongo al día" });
  assert.ok(e.tableros_cambiados.includes("Finanzas con patrimonio"));
  assert.deepEqual((await ver(tablero)).definicion, editado);
});

test("«De dónde viene» del tablero de Ingresos agrupa por categoría: dos nombres del mismo ingreso son una rebanada", async () => {
  const { area, colecciones } = await crearArea();
  const nomina = (await registrar(colecciones, "cuentas", { nombre: "Nómina", clase: "corriente", moneda: "MXN" })).recordId as string;
  const sueldo = (await registrar(colecciones, "categorias", { nombre: "Sueldo", tipo: "ingreso" })).recordId as string;
  const extras = (await registrar(colecciones, "categorias", { nombre: "Extras", tipo: "ingreso" })).recordId as string;
  for (const [fecha, importe, concepto, categoria] of [["2026-12-01", 100000, "Nómina quincena 1", sueldo], ["2026-11-28", 100000, "NOMINA Q2", sueldo], ["2026-12-03", 50000, "Bono", extras], ["2026-12-04", 700, "Venta", null]] as const) {
    await registrar(colecciones, "movimientos", { fecha, cuenta: nomina, importe, moneda: "MXN", concepto, clase: "ingreso", categoria });
  }
  const ingresos = (await tableros(area)).find((t) => t.nombre === "Ingresos")!;
  const v = await ver(ingresos.tablero);
  assert.equal(v.datos["ing-fuentes"].estado, "ok");
  assert.deepEqual(v.datos["ing-fuentes"].partes.map((p: any) => [p.etiqueta, p.valor]), [["Sueldo", 200000], ["Extras", 50000], ["Sin categoría", 700]]);
  assert.deepEqual(v.datos["ing-fuentes"].periodos.map((p: any) => p.etiqueta), ["7 días", "30 días", "60 días", "90 días"]);
  assert.deepEqual(v.datos["ing-fuentes"].periodos.at(-1).partes, v.datos["ing-fuentes"].partes, "sin elegir se ven 90 días");
});

test("«De dónde viene» cuenta los días pedidos con hoy incluido", () => {
  const m = (fecha: string, importe: number) => ({ fecha, importe, moneda: "MXN", clase: "ingreso", cuenta: "c", concepto: "Pago" }) as never;
  const movs = [m("2026-12-21", 1), m("2026-12-15", 10), m("2026-12-14", 100), m("2026-11-22", 1000), m("2026-11-21", 10000), m("2026-12-22", 100000)];
  const total = (dias: number) => ingresoPorFuente(movs, "2026-12-21", "concepto", new Map(), dias)[0]!.monto;
  assert.deepEqual([7, 30, 60].map(total), [11, 1111, 11111]);
});

test("el tablero de Ingresos de antes (por concepto), intacto, pasa a agrupar por categoría al poner al día; si lo editaron, queda el suyo", async () => {
  const { area, colecciones } = await crearArea();
  const ingresos = (await tableros(area)).find((t) => t.nombre === "Ingresos")!;
  const poner = async (definicion: unknown) => {
    const admin = createPool(base.adminUrl, 1);
    try {
      await admin.query("update dashboards set definition = $2, version = version + 1 where id = $1", [ingresos.tablero, JSON.stringify(definicion)]);
    } finally {
      await admin.end();
    }
  };
  const clave = (def: any) => def.bloques.find((b: any) => b.id === "ing-fuentes").opciones.resumen.clave;
  const anterior = ingresosAnterior(colecciones) as { bloques: unknown[] };
  assert.doesNotThrow(() => validateDashboard(anterior));
  assert.equal(clave(anterior), "ingreso_fuentes");
  await poner(anterior);
  const r = await correr("finanzas.actualizar_area", { area, motivo: "pongo al día" });
  assert.deepEqual(r.tableros_cambiados, ["Ingresos"]);
  assert.equal(clave((await ver(ingresos.tablero)).definicion), "ingreso_categorias");
  assert.equal((await tableros(area)).filter((t) => t.nombre.startsWith("Ingresos")).length, 1);
  assert.deepEqual((await correr("finanzas.actualizar_area", { area, motivo: "otra vez" })).tableros_cambiados, []);

  const editado = { ...anterior, bloques: anterior.bloques.map((b: any) => (b.id === "ing-mes" ? { ...b, ancho: 6 } : b)) };
  await poner(editado);
  assert.deepEqual((await correr("finanzas.actualizar_area", { area, motivo: "pongo al día" })).tableros_cambiados, []);
  assert.deepEqual((await ver(ingresos.tablero)).definicion, editado);
});

// cambiar_tablero guarda la definición con los valores por omisión puestos y otro orden de claves: no deja de ser la plantilla
test("un tablero de plantilla guardado con cambiar_tablero se sigue reconociendo y se actualiza; uno con un cambio real, no", async () => {
  const { area, tablero, colecciones } = await crearArea();
  const guardar = async (definicion: unknown) => guardarComoEditor(tablero, (await ver(tablero)).version, definicion);
  const anterior = finanzasAnterior(colecciones) as { bloques: any[]; orden_movil: string[] };
  const admin = createPool(base.adminUrl, 1);
  try {
    await admin.query("delete from dashboards where area_id = $1 and id <> $2", [area, tablero]);
  } finally {
    await admin.end();
  }
  await guardar(anterior);
  const guardado = (await withActor(pool, ana, (tx) => tx.query("select definition from dashboards where id = $1", [tablero]))).rows[0].definition;
  assert.notDeepEqual(guardado, anterior, "el esquema rellena valores por omisión");
  const r = await correr("finanzas.actualizar_area", { area, motivo: "pongo al día" });
  assert.ok(r.tableros_cambiados.includes("Finanzas") && !r.tableros_cambiados.includes("Finanzas con patrimonio"));
  assert.equal((await ver(tablero)).definicion.bloques[0].id, "patrimonio");

  // un bloque quitado o un título cambiado ya no es la plantilla: queda el suyo y el nuevo va aparte
  for (const editado of [{ bloques: anterior.bloques.slice(1), orden_movil: anterior.orden_movil.filter((x) => x !== "disponible") }, { ...anterior, bloques: anterior.bloques.map((b) => (b.id === "disponible" ? { ...b, opciones: { ...b.opciones, titulo: "Lo mío" } } : b)) }]) {
    await guardar(editado);
    const e = await correr("finanzas.actualizar_area", { area, motivo: "pongo al día" });
    assert.ok(e.tableros_cambiados.includes("Finanzas con patrimonio"));
    const mio = (await ver(tablero)).definicion;
    assert.equal(mio.bloques.some((b: any) => b.id === "patrimonio"), false);
    const admin2 = createPool(base.adminUrl, 1);
    try {
      await admin2.query("delete from dashboards where area_id = $1 and id <> $2", [area, tablero]);
    } finally {
      await admin2.end();
    }
  }
});

test("«Inversiones» junta rendimientos y retiro: reemplaza el suyo sin editar, archiva «Rendimientos» y «Retiro» sin editar y deja los editados diciéndolo", async () => {
  // un área de antes: «Inversiones» de antes (guardado con cambiar_tablero) y los tableros aparte «Rendimientos» y «Retiro»
  const deAntes = async () => {
    const { area, colecciones } = await crearArea();
    const inv = (await tableros(area)).find((t) => t.nombre === "Inversiones")!;
    await guardarComoEditor(inv.tablero, inv.version, inversionesAnterior(colecciones));
    const crear = async (nombre: string, definicion: unknown) => (await withActor(pool, ana, (tx) => createDashboard(tx, { areaId: area, name: nombre, definition: definicion, reason: "como antes" }))).id as string;
    return { area, inv: inv.tablero, rendimientos: await crear("Rendimientos", tableroDeRendimientos(colecciones)), retiro: await crear("Retiro", retiroAnterior(colecciones)) };
  };
  const estado = async (area: string) => Object.fromEntries((await withActor(pool, ana, (tx) => tx.query("select name, visible from dashboards where area_id = $1", [area]))).rows.map((t: any) => [t.name, t.visible]));
  const quitar = async (tablero: string, bloque: string) => {
    const v = await ver(tablero);
    return guardarComoEditor(tablero, v.version, { ...v.definicion, bloques: v.definicion.bloques.filter((b: any) => b.id !== bloque), orden_movil: v.definicion.orden_movil?.filter((x: string) => x !== bloque) });
  };

  // todo sin editar: «Inversiones» pasa al de ahora y los otros dos se archivan (siguen en la base)
  const a = await deAntes();
  const r = await correr("finanzas.actualizar_area", { area: a.area, motivo: "pongo al día" });
  assert.deepEqual([r.tableros_cambiados, r.tableros_archivados, r.tableros_editados], [["Inversiones"], ["Rendimientos", "Retiro"], []]);
  assert.deepEqual(await estado(a.area), { Finanzas: true, Inversiones: true, Deudas: true, Ingresos: true, Proyecciones: true, Rendimientos: false, Retiro: false });
  const nuevo = await ver(a.inv);
  assert.deepEqual(nuevo.definicion.bloques.slice(0, 2).map((b: any) => b.id), ["crec-valor", "crec-tira"]);
  assert.deepEqual(Object.entries(nuevo.datos).filter(([, d]: any) => d.estado !== "ok"), []);
  assert.deepEqual(await correr("finanzas.actualizar_area", { area: a.area, motivo: "otra vez" }), { creadas: [], campos_anadidos: {}, tableros_cambiados: [], tableros_archivados: [], tableros_editados: [] });

  // uno de los dos editado: se deja, visible, y la salida lo dice
  const b = await deAntes();
  await quitar(b.retiro, "retiro-deducibles");
  const e = await correr("finanzas.actualizar_area", { area: b.area, motivo: "pongo al día" });
  assert.deepEqual([e.tableros_cambiados, e.tableros_archivados, e.tableros_editados], [["Inversiones"], ["Rendimientos"], ["Retiro"]]);
  assert.deepEqual([(await estado(b.area)).Rendimientos, (await estado(b.area)).Retiro], [false, true]);

  // «Inversiones» editado: queda el suyo y el nuevo va aparte; los otros dos, sin editar, ya tienen dónde ir y se archivan
  const c = await deAntes();
  await quitar(c.inv, "inv-lista");
  const w = await correr("finanzas.actualizar_area", { area: c.area, motivo: "pongo al día" });
  assert.deepEqual([w.tableros_cambiados, w.tableros_archivados], [["Inversiones con rendimientos y retiro"], ["Rendimientos", "Retiro"]]);
  assert.equal((await ver(c.inv)).definicion.bloques.some((x: any) => x.id === "inv-lista"), false);
});

test("«Inversiones» de las dos primeras versiones, sin editar, también se reemplaza y no crea otro tablero", async () => {
  for (const i of [0, 1]) {
    const { area, colecciones } = await crearArea();
    const inv = (await tableros(area)).find((t) => t.nombre === "Inversiones")!;
    await guardarComoEditor(inv.tablero, inv.version, inversionesAntiguas(colecciones)[i]);
    const r = await correr("finanzas.actualizar_area", { area, motivo: "pongo al día" });
    assert.deepEqual(r.tableros_cambiados, ["Inversiones"], `versión ${i}`);
    assert.deepEqual((await tableros(area)).map((t) => t.nombre), ["Finanzas", "Inversiones", "Deudas", "Ingresos", "Proyecciones"]);
    assert.equal((await ver(inv.tablero)).definicion.bloques[0].id, "crec-valor");
  }
});

test("«Finanzas» e «Inversiones» de antes de repartir las hojas y de quitar el rótulo repetido, sin editar, pasan a los de ahora", async () => {
  const { area, colecciones } = await crearArea();
  const lista = await tableros(area);
  const fin = lista.find((t) => t.nombre === "Finanzas")!;
  const inv = lista.find((t) => t.nombre === "Inversiones")!;
  await guardarComoEditor(fin.tablero, fin.version, finanzasAnteriorAlReparto(colecciones));
  await guardarComoEditor(inv.tablero, inv.version, inversionesUnidoAnterior(colecciones));
  const ing = lista.find((t) => t.nombre === "Ingresos")!;
  await guardarComoEditor(ing.tablero, ing.version, ingresosAnteriorAlReparto(colecciones));
  const r = await correr("finanzas.actualizar_area", { area, motivo: "pongo al día" });
  assert.deepEqual([...r.tableros_cambiados].sort(), ["Finanzas", "Ingresos", "Inversiones"]);
  assert.ok((await ver(ing.tablero)).definicion.bloques[0].opciones.tendencia);
  assert.deepEqual((await tableros(area)).map((t) => t.nombre), ["Finanzas", "Inversiones", "Deudas", "Ingresos", "Proyecciones"]);
  assert.deepEqual((await ver(fin.tablero)).definicion.bloques.slice(2, 5).map((b: any) => b.id), ["partes", "vence", "por-confirmar"]);
  const titulos = (await ver(inv.tablero)).definicion.bloques.map((b: any) => b.opciones.titulo ?? "");
  assert.equal(titulos.some((t: string) => /^(Con rendimiento|Inversiones|Retiro): /.test(t)), false);
  assert.deepEqual(await correr("finanzas.actualizar_area", { area, motivo: "otra vez" }), { creadas: [], campos_anadidos: {}, tableros_cambiados: [], tableros_archivados: [], tableros_editados: [] });
});

test("«Inversiones» de antes de partir las barras, sin editar, pasa al de ahora con lo que rinde al mes", async () => {
  const { area, colecciones } = await crearArea();
  const inv = (await tableros(area)).find((t) => t.nombre === "Inversiones")!;
  // la persona eligió ver las barras en columnas: sigue contando como sin editar y la forma se conserva
  const conColumnas = inversionesSinTitulosAnterior(colecciones);
  (conColumnas.bloques.find((b) => b.id === "rend-barras")!.opciones as Record<string, unknown>).forma = "columnas";
  await guardarComoEditor(inv.tablero, inv.version, conColumnas);
  const r = await correr("finanzas.actualizar_area", { area, motivo: "pongo al día" });
  assert.deepEqual(r.tableros_cambiados, ["Inversiones"]);
  const ids = (await ver(inv.tablero)).definicion.bloques.map((b: any) => b.id);
  assert.ok(ids.includes("rend-al-mes") && !ids.includes("rend-mes"));
  assert.equal((await ver(inv.tablero)).definicion.bloques.find((b: any) => b.id === "rend-barras").opciones.forma, "columnas");
});

test("«Ingresos» e «Inversiones» de antes de decir el periodo de cada cifra, sin editar, pasan a los de ahora", async () => {
  const { area, colecciones } = await crearArea();
  const lista = await tableros(area);
  const ing = lista.find((t) => t.nombre === "Ingresos")!;
  const inv = lista.find((t) => t.nombre === "Inversiones")!;
  await guardarComoEditor(ing.tablero, ing.version, ingresosSinPeriodo(colecciones));
  await guardarComoEditor(inv.tablero, inv.version, inversionesSinPeriodo(colecciones));
  const r = await correr("finanzas.actualizar_area", { area, motivo: "pongo al día" });
  assert.deepEqual([...r.tableros_cambiados].sort(), ["Ingresos", "Inversiones"]);
  const titulos = (d: any) => d.bloques.flatMap((b: any) => [b.opciones.titulo, ...(b.opciones.cifras ?? []).map((c: any) => c.titulo)]);
  assert.ok(titulos((await ver(ing.tablero)).definicion).includes("Ingreso de este mes, hasta hoy"));
  const t = titulos((await ver(inv.tablero)).definicion);
  assert.ok(t.includes("Ganado en total (estimado)") && t.includes("Ganado en el año, hasta hoy (estimado)") && !t.includes("Este año (estimado)"));
  assert.deepEqual(await correr("finanzas.actualizar_area", { area, motivo: "otra vez" }), { creadas: [], campos_anadidos: {}, tableros_cambiados: [], tableros_archivados: [], tableros_editados: [] });
});

test("la lista de cuentas muestra lo que vale una inversión, no lo aportado: igual que las posiciones y el patrimonio", async () => {
  const { area, colecciones } = await crearArea();
  const cuenta = async (datos: object) => (await registrar(colecciones, "cuentas", datos)).recordId as string;
  const nomina = await cuenta({ nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  await cuenta({ nombre: "Fondo", clase: "inversion", moneda: "MXN" });
  await registrar(colecciones, "movimientos", { fecha: "2026-07-01", cuenta: nomina, importe: 5000000, moneda: "MXN", concepto: "Saldo inicial", clase: "saldo_inicial" });
  await correr("finanzas.registrar_traspaso", { area, de: "Nómina", a: "Fondo", monto: "1400.00", fecha: "2026-09-10", motivo: "aporte" });
  await correr("finanzas.capturar_valor", { area, cuenta: "Fondo", valor: "1360.00", fecha: "2026-11-30", motivo: "valor" });
  const fin = (await tableros(area)).find((t) => t.nombre === "Finanzas")!;
  const saldos = (await ver(fin.tablero)).datos.saldos.filas.find((f: any) => f.valores.nombre === "Fondo");
  assert.equal(saldos.valores.saldo, 136000);
});

test("«Deudas» ya no repite las cantidades: el de antes, sin editar, se reemplaza; uno editado se deja como está", async () => {
  const ids = (d: any) => d.bloques.map((b: { id: string }) => b.id);
  const ahora = tableroFinanzas({}).find((t) => t.nombre === "Deudas")!.definicion;
  assert.deepEqual(ids(ahora), ["deu-total", "deu-uso", "deu-composicion", "deu-pagos", "deu-vence"]);
  assert.deepEqual((ahora as any).bloques.find((b: any) => b.id === "deu-composicion").opciones.campo_meta, "total");

  const sinEditar = await crearArea();
  const deu = (await tableros(sinEditar.area)).find((t) => t.nombre === "Deudas")!;
  await guardarComoEditor(deu.tablero, deu.version, deudasAnterior());
  assert.ok(ids((await ver(deu.tablero)).definicion).includes("deu-cuentas"));
  const r = await correr("finanzas.actualizar_area", { area: sinEditar.area, motivo: "pongo al día" });
  assert.deepEqual(r.tableros_cambiados, ["Deudas"]);
  assert.deepEqual(ids((await ver(deu.tablero)).definicion), ["deu-total", "deu-uso", "deu-composicion", "deu-pagos", "deu-vence"]);

  const editado = await crearArea();
  const mio = (await tableros(editado.area)).find((t) => t.nombre === "Deudas")!;
  const propio = deudasAnterior();
  (propio.bloques[0] as any).opciones.titulo = "Mi deuda";
  await guardarComoEditor(mio.tablero, mio.version, propio);
  const e = await correr("finanzas.actualizar_area", { area: editado.area, motivo: "pongo al día" });
  assert.equal(e.tableros_cambiados.includes("Deudas"), false);
  assert.equal((await ver(mio.tablero)).definicion.bloques[0].opciones.titulo, "Mi deuda");
  assert.ok(ids((await ver(mio.tablero)).definicion).includes("deu-cuentas"));
});

test("«Proyecciones» de antes, sin editar, pasa a mostrar tu dinero día por día, también el que tenía el eje desde cero", async () => {
  for (const viejo of proyeccionesAnteriores()) {
    const { area } = await crearArea();
    const pro = (await tableros(area)).find((t) => t.nombre === "Proyecciones")!;
    await guardarComoEditor(pro.tablero, pro.version, viejo);
    const r = await correr("finanzas.actualizar_area", { area, motivo: "pongo al día" });
    assert.deepEqual(r.tableros_cambiados, ["Proyecciones"]);
    assert.deepEqual((await ver(pro.tablero)).definicion.bloques.slice(0, 3).map((b: any) => b.opciones.titulo), ["Libre después de deudas", "Tu dinero, día por día", "Lo que te quedaría cada mes"]);
  }
});

test("actualizar_area automática: reemplaza dos veces sin copia, respeta lo editado y lo archivado, y no la hace quien solo lee", async () => {
  const { area, colecciones } = await crearArea();
  const automatica = (actor: Actor = ana) => runAction(pool, registro, actor, "finanzas.actualizar_area", { area, motivo: "al actualizarse", automatico: true }) as Promise<any>;
  const cuantos = async () => (await tableros(area)).length;
  const total = await cuantos();
  const finanzas = async () => (await withActor(pool, ana, (tx) => tx.query("select id, version, factory_version from dashboards where area_id = $1 and name = 'Finanzas'", [area]))).rows[0];
  const tocar = (id: string, set: string, args: unknown[] = []) => withActor(pool, ana, (tx) => tx.query(`update dashboards set ${set} where id = $1`, [id, ...args]));

  // el de antes del patrimonio, intacto, se reemplaza y queda de fábrica; una segunda con otra definición lo reemplaza otra vez
  const { id } = await finanzas();
  await tocar(id, "definition = $2, version = version + 1", [JSON.stringify(finanzasAnterior(colecciones))]);
  assert.deepEqual((await automatica()).tableros_cambiados, ["Finanzas"]);
  assert.equal((await finanzas()).factory_version, (await finanzas()).version);
  await tocar(id, "definition = jsonb_set(definition, '{bloques}', '[]')");
  assert.deepEqual((await automatica()).tableros_cambiados, ["Finanzas"]);
  assert.equal(await cuantos(), total);
  assert.deepEqual((await automatica()).tableros_cambiados, []);

  // editado: se respeta, sin «con patrimonio»; sin «automatico» sí se añade aparte
  await tocar(id, "definition = jsonb_set(definition, '{bloques}', '[]'), version = version + 1");
  assert.deepEqual((await automatica()).tableros_cambiados, []);
  assert.equal(await cuantos(), total);

  // archivado y con otro nombre: no vuelve
  await tocar(id, "visible = false, name = 'Mío', version = version + 1");
  assert.deepEqual((await automatica()).tableros_cambiados, []);
  assert.equal(await cuantos(), total);
  assert.deepEqual((await correr("finanzas.actualizar_area", { area, motivo: "a mano" })).tableros_cambiados, ["Finanzas"]);

  const lector = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'lee', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k, area, espacio]);
    return { userId: ana.userId, keyId: k as string };
  });
  await assert.rejects(automatica(lector), (e: any) => e.code === "sin_permiso");
});
