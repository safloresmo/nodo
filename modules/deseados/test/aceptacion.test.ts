import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, undoBatch, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { avisosDeseados } from "../src/avisos.ts";
import { acciones } from "../src/index.ts";

// Por comprar con Postgres real: precios vistos a mano, lo que bajó, lo que falta ahorrar contra el presupuesto, la compra que ofrece el
// gasto sin escribir en Finanzas y las reglas de la base por cualquier vía de escritura. El resumen se pide «como si hoy fuera»
// 2026-12-16 y las fechas de los datos son fijas. Cifras inventadas, hechas a mano, en pesos.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";
let cols: Record<string, string> = {};
let tableros: string[] = [];

const HOY = "2026-12-16";
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, `deseados.${id}`, { area, ...(entrada as object) }) as Promise<any>;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const resumen = (extra: object = {}) => correr(ana, "resumen_deseados", { hoy: HOY, ...extra });
const registrosDe = (clave: string) => sql("select id, version, data, archived from records where collection_id = $1 order by id", [cols[clave]]);
const deseo = async (cosa: string) => (await registrosDe("deseados")).find((r) => r.data.cosa === cosa && !r.archived);
const motivo = "preparo la prueba";
/** Un deseo con sus precios vistos (fecha, precio en pesos); el último queda como el precio actual. */
async function desear(cosa: string, extra: object, vistos: [string, string][] = []) {
  const d = await correr(ana, "desear", { cosa, motivo, ...extra });
  for (const [fecha, precio] of vistos) await correr(ana, "anotar_precio", { deseado: cosa, precio, fecha, motivo });
  return d;
}

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const nueva = (await runAction(pool, registro, ana, "deseados.crear_deseados", { espacio, nombre: "Por comprar", motivo })) as any;
  area = nueva.area;
  cols = nueva.colecciones;
  tableros = nueva.tableros;
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("crear_deseados: tres colecciones del módulo y cuatro tableros", async () => {
  assert.deepEqual(Object.keys(cols).sort(), ["deseados", "precios", "presupuestos"]);
  assert.equal(tableros.length, 4);
  const filas = await sql("select key, owner_module from collections where area_id = $1 and key <> 'notas' order by key", [area]);
  assert.ok(filas.every((f) => f.owner_module === "deseados"));
});

test("la lista de ejemplo: ocho deseos con sus precios vistos, el apartado y el presupuesto", async () => {
  await desear("Audífonos", { prioridad: "Alta", normal: "3499.00", tienda: "Tienda A", para: "Mí", enlace: "https://tienda.example/audifonos" }, [["2026-11-20", "3300.00"], ["2026-12-01", "3100.00"], ["2026-12-13", "2899.00"]]);
  await correr(ana, "apartar", { deseado: "Audífonos", ahorrado: "1000.00", motivo });
  await desear("Mochila", { prioridad: "Media", para: "Viaje", cuando: "2026-12-17" }, [["2026-10-01", "1200.00"], ["2026-11-01", "1299.00"]]);
  await desear("Libro", { prioridad: "Media" }, [["2026-12-10", "450.00"]]);
  await correr(ana, "apartar", { deseado: "Libro", ahorrado: "450.00", motivo });
  await desear("Teclado", { prioridad: "Baja" });
  await desear("Lámpara", { prioridad: "Baja" }, [["2026-12-14", "600.00"]]);
  await desear("Cafetera", { prioridad: "Alta" }, [["2026-12-01", "800.00"]]);
  const compra = await correr(ana, "comprado", { deseado: "Cafetera", precio_pagado: "750.00", fecha: "2026-12-05", motivo });
  assert.equal(compra.estado, "Comprado");
  await desear("Reloj", { prioridad: "Alta" }, [["2026-12-01", "5000.00"]]);
  await correr(ana, "descartar", { deseado: "Reloj", motivo });
  await desear("Monitor", { prioridad: "Media", moneda: "USD" }, [["2026-12-12", "300.00"]]);
  await correr(ana, "fijar_presupuesto", { monto: "1000.00", desde: "2026-06-01", motivo });
  await correr(ana, "fijar_presupuesto", { monto: "1500.00", desde: "2026-12-01", motivo });
  assert.equal((await correr(ana, "desear", { cosa: " audífonos ", motivo })).repetido, true, "sin importar mayúsculas ni espacios");
  assert.equal((await registrosDe("deseados")).length, 8);
});

test("el resumen: lo pendiente por prioridad, lo que bajó, lo que falta ahorrar y el presupuesto, con cifras a mano", async () => {
  const r = await resumen();
  assert.equal(r.moneda_principal, "MXN");
  // 2,899.00 + 1,299.00 + 450.00 + 600.00 = 5,248.00; el teclado aún sin precio; el reloj descartado y la cafetera comprada no cuentan
  assert.deepEqual([r.pendientes.MXN.n, r.pendientes.MXN.total, r.pendientes.MXN.sin_precio], [5, "5248.00", 1]);
  assert.deepEqual(r.pendientes.MXN.por_prioridad.map((p: any) => [p.prioridad, p.total]), [["Alta", "2899.00"], ["Media", "1749.00"], ["Baja", "600.00"]]);
  assert.equal(r.pendientes.USD.total, "300.00", "los dólares no se suman a los pesos");
  const audifonos = r.deseados.find((d: any) => d.cosa === "Audífonos");
  assert.deepEqual([audifonos.precio, audifonos.normal, audifonos.descuento, audifonos.ahorrado, audifonos.falta, audifonos.estado], ["2899.00", "3499.00", 17.1, "1000.00", "1899.00", "Apartado"]);
  assert.equal(audifonos.enlace, "https://tienda.example/audifonos");
  // la mochila se revisó el 1 de noviembre: 45 días
  assert.deepEqual(r.sin_confirmar.map((s: any) => [s.cosa, s.dias]), [["Mochila", 45]]);
  // 3,100.00 a 2,899.00 en la misma tienda: 201.00, 6.5 %
  assert.deepEqual(r.bajadas.map((b: any) => [b.cosa, b.antes, b.ahora, b.baja, b.pct, b.minimo_historico]), [["Audífonos", "3100.00", "2899.00", "201.00", 6.5, true]]);
  const a = r.ahorro.MXN;
  assert.deepEqual([a.total, a.ahorrado, a.falta, a.listos], ["5248.00", "1450.00", "3798.00", ["Libro"]]);
  // rige el presupuesto de diciembre (1,500.00); la cafetera costó 750.00 este mes; 3,798.00 / 1,500.00 son tres meses; solo la lámpara cabe
  assert.deepEqual(a.presupuesto, { mensual: "1500.00", gastado_mes: "750.00", restante_mes: "750.00", meses_para_cubrir: 3, cabe_este_mes: ["Lámpara"] });
  assert.equal(r.comprados_este_mes, 1);
  assert.deepEqual(Object.keys(await resumen({ campos: ["bajadas"] })).sort(), ["bajadas", "hoy", "moneda_principal"]);
});

test("los tableros se calculan con esas cifras", async () => {
  for (const t of tableros) {
    const v = await runAction(pool, registro, ana, "deseados.ver_tablero_deseados", { tablero: t, hoy: HOY }) as any;
    assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), [], v.nombre);
  }
  const hoy = await runAction(pool, registro, ana, "deseados.ver_tablero_deseados", { tablero: tableros[0], hoy: HOY }) as any;
  assert.equal(hoy.datos.prioridad.barras.reduce((a: number, b: any) => a + b.valor, 0), 524800);
  const ahorro = await runAction(pool, registro, ana, "deseados.ver_tablero_deseados", { tablero: tableros[1], hoy: HOY }) as any;
  assert.deepEqual([ahorro.datos.falta.valor, ahorro.datos.restante.valor], [379800, 75000]);
});

test("anotar un precio: dice si bajó y si es el más bajo; repetir no escribe; el mismo día y tienda se corrige", async () => {
  const a = await correr(ana, "anotar_precio", { deseado: "Audífonos", precio: "2799.00", fecha: "2026-12-14", motivo });
  assert.deepEqual([a.precio_anterior, a.precio, a.baja, a.minimo_historico, a.ya_estaba], ["2899.00", "2799.00", { antes: "2899.00", ahora: "2799.00", pct: 3.4 }, true, false]);
  const fila = await deseo("Audífonos");
  assert.deepEqual([fila.data.precio, fila.data.revisado], [279900, "2026-12-14"], "el precio actual es el de la anotación más reciente");
  const otra = await correr(ana, "anotar_precio", { deseado: "Audífonos", precio: "2799.00", fecha: "2026-12-14", motivo });
  assert.deepEqual([otra.ya_estaba, otra.lote, otra.version], [true, null, a.version]);
  const corregida = await correr(ana, "anotar_precio", { deseado: "Audífonos", precio: "2750.00", fecha: "2026-12-14", motivo });
  assert.deepEqual([corregida.corregido, corregida.ya_estaba], [true, false]);
  assert.equal((await registrosDe("precios")).filter((p) => p.data.deseado === fila.id && p.data.fecha === "2026-12-14").length, 1, "una sola anotación ese día y esa tienda");
  // una anotación vieja no cambia el precio actual
  await correr(ana, "anotar_precio", { deseado: "Audífonos", precio: "3000.00", fecha: "2026-12-02", tienda: "Tienda B", motivo });
  assert.equal((await deseo("Audífonos")).data.precio, 275000);
  // sin precio se confirma el actual: la mochila deja de estar sin confirmar
  const confirmada = await correr(ana, "anotar_precio", { deseado: "Mochila", fecha: "2026-12-14", motivo });
  assert.equal(confirmada.precio, "1299.00");
  assert.deepEqual((await resumen()).sin_confirmar, []);
  await assert.rejects(correr(ana, "anotar_precio", { deseado: "Teclado", motivo }), falla("invalido", /aún no tiene precio/));
  await assert.rejects(correr(ana, "anotar_precio", { deseado: "Libro", precio: "10.5555", motivo }), falla("invalido"));
  await assert.rejects(correr(ana, "anotar_precio", { deseado: "Libro", precio: "0", motivo }), falla("invalido"));
});

test("apartar no pasa del precio; con 0 el deseo vuelve a «Deseado»", async () => {
  await assert.rejects(correr(ana, "apartar", { deseado: "Lámpara", ahorrado: "700.00", motivo }), falla("invalido", /pasa del precio/));
  const a = await correr(ana, "apartar", { deseado: "Lámpara", ahorrado: "250.00", motivo });
  assert.deepEqual([a.estado, a.ahorrado, a.falta, a.completo], ["Apartado", "250.00", "350.00", false]);
  const b = await correr(ana, "apartar", { deseado: "Lámpara", ahorrado: "0", motivo });
  assert.deepEqual([b.estado, b.ahorrado, b.falta], ["Deseado", "0.00", "600.00"]);
  await assert.rejects(correr(ana, "apartar", { deseado: "Cafetera", ahorrado: "10.00", motivo }), falla("invalido", /ya está comprado/));
});

test("lo compré: ofrece el gasto (sin escribir en ningún otro lado), repetir no escribe y se puede deshacer", async () => {
  await desear("Cámara", { prioridad: "Media" }, [["2026-12-12", "1000.00"]]);
  const antes = Number((await sql("select count(*) as n from records where area_id <> $1", [area]))[0].n);
  const c = await correr(ana, "comprado", { deseado: "Cámara", precio_pagado: "950.50", fecha: "2026-12-12", motivo });
  const fila = await deseo("Cámara");
  assert.deepEqual([c.ya_estaba, c.estado, c.comprado_el, c.precio_pagado], [false, "Comprado", "2026-12-12", "950.50"]);
  assert.deepEqual(c.gasto_sugerido, { concepto: "Cámara", monto: "950.50", moneda: "MXN", fecha: "2026-12-12", huella: `deseado|${fila.id}` });
  assert.deepEqual([fila.data.estado, fila.data.comprado, fila.data.precio_pagado], ["Comprado", true, 95050], "la casilla de la plantilla y el estado van juntos");
  assert.equal(Number((await sql("select count(*) as n from records where area_id <> $1", [area]))[0].n), antes, "no escribió en ninguna otra área");
  const dos = await correr(ana, "comprado", { deseado: "Cámara", motivo });
  assert.deepEqual([dos.ya_estaba, dos.version], [true, c.version]);
  // sin precio_pagado, lo que costaba
  await desear("Funda", { prioridad: "Baja" }, [["2026-12-12", "120.00"]]);
  assert.equal((await correr(ana, "comprado", { deseado: "Funda", fecha: "2026-12-12", motivo })).gasto_sugerido.monto, "120.00");
  // un deseo sin precio se compra, pero no hay gasto que ofrecer
  await desear("Pila", { prioridad: "Baja" });
  assert.equal((await correr(ana, "comprado", { deseado: "Pila", motivo })).gasto_sugerido, null);
  // un error se deshace
  const deshecho = await correr(ana, "comprado", { deseado: "Cámara", comprado: false, motivo });
  assert.deepEqual([deshecho.estado, deshecho.gasto_sugerido], ["Deseado", null]);
  const vuelta = await deseo("Cámara");
  assert.deepEqual([vuelta.data.comprado, vuelta.data.comprado_el ?? null, vuelta.data.precio_pagado ?? null], [false, null, null]);
});

test("descartar y devolver; archivar un deseo con sus precios y devolverlo con el lote", async () => {
  await desear("Tapete", { prioridad: "Baja" });
  const d = await correr(ana, "descartar", { deseado: "Tapete", motivo });
  assert.deepEqual([d.estado, d.ya_estaba], ["Descartado", false]);
  assert.equal((await correr(ana, "descartar", { deseado: "Tapete", motivo })).ya_estaba, true);
  assert.equal((await correr(ana, "descartar", { deseado: "Tapete", descartado: false, motivo })).estado, "Deseado");
  await assert.rejects(correr(ana, "descartar", { deseado: "Cafetera", motivo }), falla("invalido", /ya está comprado/));
  // la base no deja archivar un deseo con precios vivos; la acción archiva todo junto
  const funda = await deseo("Funda");
  await assert.rejects(withActor(pool, ana, (tx) => applyChange(tx, { collectionId: cols.deseados!, recordId: funda.id, change: { kind: "archive", version: funda.version }, reason: "directo" })), falla("invalido", /precios vistos vivos/));
  const hecho = await correr(ana, "archivar_deseado", { deseado: "Funda", motivo });
  assert.equal(hecho.precios_archivados, 1);
  assert.equal(await deseo("Funda"), undefined);
  await withActor(pool, ana, (tx) => undoBatch(tx, hecho.lote, "me equivoqué"));
  assert.ok(await deseo("Funda"));
  assert.equal((await registrosDe("precios")).filter((p) => p.data.deseado === funda.id && !p.archived).length, 1);
});

test("la base: montos enteros, estado y casilla juntos, enlace https, la moneda del deseo y un precio por día y tienda, por cualquier vía", async () => {
  const libro = await deseo("Libro");
  const actualiza = (id: string, parche: string) => sql(`update records set data = data || '${parche}'::jsonb where id = $1`, [id]);
  await assert.rejects(actualiza(libro.id, '{"precio": 10.5}'), /entero de centavos/);
  await assert.rejects(actualiza(libro.id, '{"precio": 0}'), /mayor que cero/);
  await assert.rejects(actualiza(libro.id, '{"estado": "Comprado"}'), /se contradicen/);
  await assert.rejects(actualiza(libro.id, '{"estado": "Perdido"}'), /no existe/);
  await assert.rejects(actualiza(libro.id, '{"enlace": "javascript:alert(1)"}'), /https/);
  await assert.rejects(actualiza(libro.id, '{"enlace": "https://usuario:clave@tienda.example/"}'), /https/);
  await assert.rejects(actualiza(libro.id, '{"enlace": "http://tienda.example/"}'), /https/);
  await assert.rejects(actualiza(libro.id, '{"comprado_el": "2099-01-01"}'), /futura/);
  await assert.rejects(actualiza(libro.id, '{"moneda": "USD"}'), /ya tiene precios vistos/);
  // por la acción, el mismo enlace se rechaza con su motivo; uno bueno se guarda como texto
  await assert.rejects(correr(ana, "cambiar_deseado", { deseado: "Libro", enlace: "http://tienda.example/libro", motivo }), falla("invalido", /https/));
  const ok = await correr(ana, "cambiar_deseado", { deseado: "Libro", enlace: "https://tienda.example/libro", para: "Regalo de cumpleaños", motivo });
  assert.deepEqual(ok.cambios, ["enlace", "para"]);
  await assert.rejects(correr(ana, "cambiar_deseado", { deseado: "Libro", motivo }), falla("invalido", /no cambias nada/));
  // un precio visto en otra moneda que su deseo, o repetido el mismo día en la misma tienda
  const crear = (clave: string, data: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: cols[clave]!, change: { kind: "create", data: data as Record<string, unknown> }, reason: "directo", unit: "centavos" }));
  await assert.rejects(crear("precios", { deseado: libro.id, fecha: "2026-12-11", precio: 1000, moneda: "USD", tienda: "Tienda A" }), falla("invalido", /moneda del deseo/));
  await crear("precios", { deseado: libro.id, fecha: "2026-12-11", precio: 44000, moneda: "MXN", tienda: "Tienda A" });
  await assert.rejects(crear("precios", { deseado: libro.id, fecha: "2026-12-11", precio: 43000, moneda: "MXN", tienda: "Tienda A" }), falla("invalido", /ya hay un precio/));
  await crear("precios", { deseado: libro.id, fecha: "2026-12-11", precio: 43000, moneda: "MXN", tienda: "Tienda B" });
  await assert.rejects(crear("precios", { deseado: libro.id, fecha: "2099-01-01", precio: 43000, moneda: "MXN" }), falla("invalido", /futura/));
  // un presupuesto por fecha y moneda; con la acción se corrige
  await assert.rejects(crear("presupuestos", { desde: "2026-12-01", monto: 99900, moneda: "MXN" }), falla("invalido", /ya hay un presupuesto/));
  const p = await correr(ana, "fijar_presupuesto", { monto: "1600.00", desde: "2026-12-01", motivo });
  assert.equal(p.corregido, true);
  assert.equal((await resumen()).ahorro.MXN.presupuesto.mensual, "1600.00");
  await correr(ana, "fijar_presupuesto", { monto: "1500.00", desde: "2026-12-01", motivo });
});

test("los enlaces llegan al resumen como texto de un dato ajeno; no hay nada en el módulo que visite una dirección", async () => {
  const r = await resumen();
  assert.equal(r.deseados.find((d: any) => d.cosa === "Libro").enlace, "https://tienda.example/libro");
  const { readFile, readdir } = await import("node:fs/promises");
  const carpeta = new URL("../src/", import.meta.url);
  for (const f of await readdir(carpeta)) {
    const codigo = await readFile(new URL(f, carpeta), "utf8");
    assert.doesNotMatch(codigo, /\bfetch\(|node:http|node:https|XMLHttpRequest/, f);
  }
});

test("avisos: lo que bajó esta semana y lo que se quiere para hoy o mañana llegan al resumen de la mañana; solo a quien tiene acceso", async () => {
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
  await correr(ana, "cambiar_deseado", { deseado: "Teclado", cuando: hoy, motivo });
  await correr(ana, "anotar_precio", { deseado: "Lámpara", precio: "650.00", fecha: hoy, tienda: "Tienda C", motivo });
  await correr(ana, "anotar_precio", { deseado: "Lámpara", precio: "560.00", fecha: hoy, tienda: "Tienda D", motivo });
  const p = await withActor(pool, ana, (tx) => avisosDeseados.hoy({ tx, userId: ana.userId, area, hoy }));
  const teclado = p.find((x) => x.tipo === "deseado_cuando" && x.texto === "Teclado");
  assert.ok(teclado, "el teclado que se quiere para hoy");
  assert.equal(teclado.monto, undefined, "sin precio no hay monto");
  assert.match(teclado.clave, /^deseados:cuando:/);
  await assert.rejects(withActor(pool, beto, (tx) => avisosDeseados.hoy({ tx, userId: beto.userId, area, hoy })));
});
