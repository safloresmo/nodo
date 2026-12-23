import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, undoBatch, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { avisosAuto } from "../src/avisos.ts";
import { acciones } from "../src/index.ts";
import { semanaAuto } from "../src/semana.ts";

// Auto con Postgres real: las cargas de las láminas del diseño (25 L por $600, 10 kWh en casa y el mes de un enchufable), los servicios y
// trámites con su gasto una sola vez, la placa que solo sale en la ficha, los avisos y las reglas de la base por cualquier vía de
// escritura. Cifras inventadas y redondas, en pesos.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const ajena: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";
let cols: Record<string, string> = {};
let tableros: string[] = [];
let lector: Actor;
let escritor: Actor;

const motivo = "preparo la prueba";
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id.includes(".") ? id : `auto.${id}`, id.includes(".") ? entrada : { area, ...(entrada as object) }) as Promise<any>;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const registrosDe = (clave: string) => sql("select id, version, data, archived from records where collection_id = $1 order by id", [cols[clave]]);
const resumen = (extra: object = {}, actor: Actor = ana) => correr(actor, "resumen_auto", { hoy: "2026-12-31", ...extra });
const de = (r: any, nombre: string) => r.autos.find((a: any) => a.nombre === nombre);
const PLACA = "NDO·30·24";

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    await tx.query("select app.register_user($1, 'ajena', 'Ajena')", [ajena.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const nueva = await correr(ana, "auto.crear_auto", { espacio, nombre: "Auto", motivo });
  area = nueva.area;
  cols = nueva.colecciones;
  tableros = nueva.tableros;
  const llave = (nivel: "read" | "write") =>
    withActor(pool, ana, async (tx) => {
      const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, nivel, randomUUID()])).rows[0].id;
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
      return { userId: ana.userId, keyId: k as string };
    });
  lector = await llave("read");
  escritor = await llave("write");
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("crear_auto: seis colecciones del módulo y dos tableros que se calculan aunque no haya nada", async () => {
  assert.deepEqual(Object.keys(cols).sort(), ["autos", "cargas", "gastos", "placas", "servicios", "tramites"]);
  assert.equal(tableros.length, 2);
  const filas = await sql("select key, owner_module from collections where area_id = $1 and key <> 'notas'", [area]);
  assert.ok(filas.length === 6 && filas.every((f) => f.owner_module === "auto"));
  for (const t of tableros) {
    const v = await correr(ana, "auto.ver_tablero_auto", { tablero: t, hoy: "2026-12-31" });
    assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), [], v.nombre);
  }
  const vacio = await resumen();
  assert.deepEqual([vacio.autos, vacio.lo_que_sigue, vacio.mes_total, vacio.moneda_principal], [[], [], [], "MXN"]);
});

test("definir_auto: crea tres autos, no repite el nombre y la placa se guarda aparte", async () => {
  const norvia = await correr(ana, "definir_auto", { nombre: "Norvia", marca: "Norvia", modelo: "Alba", variante: "Confort 2.0", anio: 2021, tipo: "Sedán", motor: "Gasolina", color: "Azul", tanque_l: 50, moneda: "MXN", placa: { numero: "NDO·20·21", franja: "VALLE", fondo: "Blanco", color_franja: "Vino", posicion: "Arriba" }, motivo });
  assert.deepEqual([norvia.creado, norvia.repetido, norvia.con_placa], [true, false, true]);
  const monteal = await correr(ana, "definir_auto", { nombre: "Monteal", tipo: "SUV", motor: "Híbrido enchufable", color: "Arena", bateria_kwh: 20, consumo_ref: 20, tarifa_luz: "3.00", moneda: "MXN", desde: "2024-04-01", placa: { numero: PLACA, franja: "SIERRA", fondo: "Crema", color_franja: "Verde", posicion: "Arriba" }, motivo });
  await correr(ana, "definir_auto", { nombre: "Lumea", tipo: "Hatchback", motor: "Eléctrico", color: "Naranja", bateria_kwh: 60, moneda: "MXN", placa: { numero: "NDO·40·25", posicion: "Abajo" }, motivo });
  const otra = await correr(ana, "definir_auto", { nombre: " MONTEAL ", motor: "Gasolina", placa: { numero: "OTRA-999" }, motivo });
  assert.deepEqual([otra.auto, otra.creado, otra.repetido], [monteal.auto, false, true]);
  assert.equal((await registrosDe("autos")).length, 3);
  // la placa no está en el registro del auto: vive en su colección
  const datos = (await registrosDe("autos")).find((r) => r.id === monteal.auto)!.data;
  assert.equal(JSON.stringify(datos).includes("NDO"), false);
  assert.ok(!("placa" in datos));
  assert.equal((await registrosDe("placas")).length, 3);
  assert.equal((await registrosDe("placas")).some((p) => p.data.numero === "OTRA-999"), false, "un auto que ya estaba no se toca: tampoco su placa");
  // un cambio parcial y quitar un dato con null
  const c = await correr(ana, "definir_auto", { auto: "Norvia", anio: 2022, variante: null, motivo });
  assert.deepEqual([...c.cambios].sort(), ["anio", "variante"]);
  await assert.rejects(correr(ana, "definir_auto", { auto: "Norvia", motivo }), falla("invalido", /no cambias nada/));
  await assert.rejects(correr(ana, "definir_auto", { auto: "Norvia", nombre: "Lumea", motivo }), falla("invalido", /ya hay otro auto/));
  await assert.rejects(correr(ana, "definir_auto", { auto: "Norvia", foto: "http://x.example/a.jpg", motivo }), falla("invalido", /https/));
  await correr(ana, "definir_auto", { auto: "Norvia", variante: "Confort 2.0", motivo });
});

test("anotar_carga: 25 L por $600 en 400 km rinden 16 km/L a $1.50 el km (el ejemplo del diseño)", async () => {
  const primera = await correr(ana, "anotar_carga", { auto: "Norvia", fecha: "2026-12-13", energia: "Gasolina", cantidad: 30, costo: "720.00", km: 31250, lleno: true, motivo });
  assert.equal(primera.rinde, null);
  assert.match(primera.porque, /primer tanque lleno/);
  const parcial = await correr(ana, "anotar_carga", { auto: "Norvia", fecha: "2026-12-14", energia: "Gasolina", cantidad: 1, costo: "24.00", km: 31300, motivo, prueba: true });
  assert.match(parcial.porque, /entre dos tanques llenos/);
  assert.equal(parcial.prueba, true);
  const segunda = await correr(ana, "anotar_carga", { auto: "Norvia", fecha: "2026-12-15", energia: "Gasolina", cantidad: 25, costo: "600.00", km: 31650, lleno: true, huella: "carga-1", motivo });
  assert.deepEqual(segunda.rinde, { km: 400, km_por_l: 16, kwh_100km: null, por_km: "1.50" });
  assert.deepEqual([segunda.costo, segunda.costo_estimado, segunda.porque, segunda.repetido, segunda.moneda], ["600.00", false, null, false, "MXN"]);
  assert.deepEqual(segunda.gasto_sugerido, { concepto: "Gasolina, Norvia", monto: "600.00", moneda: "MXN", fecha: "2026-12-15", huella: `auto|carga|${segunda.carga}` });
  // repetir con la misma huella no duplica
  const otra = await correr(ana, "anotar_carga", { auto: "Norvia", fecha: "2026-12-15", energia: "Gasolina", cantidad: 25, costo: "600.00", km: 31650, lleno: true, huella: "carga-1", motivo });
  assert.deepEqual([otra.carga, otra.repetido], [segunda.carga, true]);
  assert.equal((await registrosDe("cargas")).length, 2);
  // reglas: la energía va con el motor, los litros y el costo son necesarios, y la batería no termina con menos de la que empezó
  await assert.rejects(correr(ana, "anotar_carga", { auto: "Norvia", energia: "Diésel", cantidad: 10, costo: "10.00", motivo }), falla("invalido", /Diésel/));
  await assert.rejects(correr(ana, "anotar_carga", { auto: "Norvia", energia: "Carga en casa", cantidad: 10, costo: "10.00", motivo }), falla("invalido", /Híbrido|Gasolina/));
  await assert.rejects(correr(ana, "anotar_carga", { auto: "Norvia", energia: "Gasolina", costo: "10.00", motivo }), falla("invalido", /cuántos litros/));
  await assert.rejects(correr(ana, "anotar_carga", { auto: "Norvia", energia: "Gasolina", cantidad: 10, motivo }), falla("invalido", /falta el costo/));
  await assert.rejects(correr(ana, "anotar_carga", { auto: "Monteal", energia: "Carga pública", cantidad: 10, costo: "10.00", bateria_ini: 80, bateria_fin: 20, motivo }), falla("invalido", /menos de la que empezó/));
  await assert.rejects(correr(ana, "anotar_carga", { auto: "Norvia", energia: "Gasolina", cantidad: 10, costo: "10.00", km_bateria: 5, motivo }), falla("invalido", /enchufables/));
  await assert.rejects(correr(ana, "anotar_carga", { energia: "Gasolina", cantidad: 10, costo: "10.00", motivo }), falla("invalido", /hay 3 autos/));
  // un kilometraje que baja se guarda pero ese intervalo no cuenta, y se avisa
  const baja = await correr(ana, "anotar_carga", { auto: "Norvia", fecha: "2026-12-16", energia: "Gasolina", cantidad: 20, costo: "480.00", km: 31600, lleno: true, motivo });
  assert.equal(baja.rinde, null);
  assert.match(baja.avisos[0], /es menor que el de la carga anterior \(31650\)/);
  const v = await correr(ana, "validar_auto", {});
  assert.ok(v.avisos.some((x: any) => /Norvia: el kilometraje de la carga del 2026-12-16 baja/.test(x.mensaje)));
  // corregirla deja el intervalo bueno: 150 km menos de 20 L = no; 31650 → 31650+400
  const buena = await correr(ana, "corregir_carga", { carga: baja.carga, km: 32050, motivo });
  assert.deepEqual(buena.rinde, { km: 400, km_por_l: 20, kwh_100km: null, por_km: "1.20" });
  await assert.rejects(correr(ana, "corregir_carga", { carga: baja.carga, motivo }), falla("invalido", /no cambias nada/));
  await assert.rejects(correr(ana, "corregir_carga", { carga: baja.carga, costo: null, motivo }), falla("invalido", /falta el costo/));
});

test("una carga en casa: 10 kWh a $3.00 cuestan $30 (estimado) y alcanzan para 50 km a $0.60; sin kWh salen del %", async () => {
  const c = await correr(ana, "anotar_carga", { auto: "Monteal", fecha: "2026-12-20", energia: "Carga en casa", cantidad: 10, bateria_ini: 15, bateria_fin: 95, motivo, prueba: true });
  assert.deepEqual([c.costo, c.costo_estimado, c.alcance], ["30.00", true, { km: 50, por_km: "0.60" }]);
  assert.equal(c.gasto_sugerido.monto, "30.00");
  // sin kWh y con % y capacidad: 20 kWh × 80 % = 16 kWh, estimados
  const d = await correr(ana, "anotar_carga", { auto: "Monteal", fecha: "2026-12-20", energia: "Carga en casa", bateria_ini: 15, bateria_fin: 95, motivo, prueba: true });
  assert.deepEqual([d.cantidad, d.kwh_estimados, d.costo, d.costo_estimado, d.alcance], [null, true, "48.00", true, { km: 80, por_km: "0.60" }]);
  // sin tarifa de luz y sin costo, no hay cómo calcularlo; sin kWh ni capacidad, tampoco los kWh
  await assert.rejects(correr(ana, "anotar_carga", { auto: "Lumea", energia: "Carga en casa", bateria_ini: 15, bateria_fin: 95, motivo, prueba: true }), falla("invalido", /tarifa de luz/));
  await assert.rejects(correr(ana, "anotar_carga", { auto: "Lumea", energia: "Carga en casa", costo: "100.00", motivo, prueba: true }), falla("invalido", /cuántos kWh/));
  assert.equal((await registrosDe("cargas")).length, 3);
});

test("el mes de un enchufable: 1,000 km, $1,200, 400 con gasolina a 16 km/L y 600 con batería a 20 kWh/100 km, y $1.08 de energía por km", async () => {
  const carga = (extra: object) => correr(ana, "anotar_carga", { auto: "Monteal", motivo, ...extra });
  const gasto = (extra: object) => correr(ana, "anotar_gasto_auto", { auto: "Monteal", motivo, ...extra });
  await carga({ fecha: "2026-11-28", energia: "Gasolina", cantidad: 30, costo: "720.00", km: 31000, lleno: true });
  await gasto({ fecha: "2026-11-30", que: "Lavado", costo: "50.00", km: 31000 });
  await carga({ fecha: "2026-12-05", energia: "Carga en casa", cantidad: 50, km: 31250, km_bateria: 250 });
  await carga({ fecha: "2026-12-12", energia: "Carga en casa", cantidad: 50, km: 31600, km_bateria: 250 });
  await carga({ fecha: "2026-12-18", energia: "Carga pública", cantidad: 20, costo: "180.00", km: 31800, km_bateria: 100 });
  const lavado = await gasto({ fecha: "2026-12-15", que: "Lavado", costo: "120.00", km: 31700 });
  assert.deepEqual([lavado.gasto_sugerido.concepto, lavado.gasto_sugerido.monto, lavado.avisos], ["Lavado, Monteal", "120.00", []]);
  const cierre = await carga({ fecha: "2026-12-31", energia: "Gasolina", cantidad: 25, costo: "600.00", km: 32000, lleno: true });
  assert.deepEqual(cierre.rinde, { km: 400, km_por_l: 16, kwh_100km: null, por_km: "1.50" });
  // Lumea (eléctrico): dos cargas llenas, 30 kWh por 150 km: 20 kWh cada 100 km a $1.80 el km
  await correr(ana, "anotar_carga", { auto: "Lumea", fecha: "2026-12-01", energia: "Carga pública", cantidad: 30, costo: "270.00", km: 1000, bateria_fin: 95, motivo });
  const l2 = await correr(ana, "anotar_carga", { auto: "Lumea", fecha: "2026-12-10", energia: "Carga pública", cantidad: 30, costo: "270.00", km: 1150, bateria_fin: 95, motivo });
  assert.deepEqual(l2.rinde, { km: 150, km_por_l: null, kwh_100km: 20, por_km: "1.80" });

  const r = await resumen();
  const m = de(r, "Monteal");
  assert.deepEqual([m.mes.km, m.mes.km_parcial, m.mes.km_desde, m.mes.km_hasta, m.mes.costo, m.mes.energia, m.mes.por_km, m.mes.energia_por_km, m.mes.estimado], [1000, false, "2026-12-01", "2026-12-31", "1200.00", "1080.00", "1.20", "1.08", true]);
  assert.deepEqual(m.mes.por_concepto, [{ concepto: "Gasolina", total: "600.00" }, { concepto: "Carga en casa", total: "300.00" }, { concepto: "Carga pública", total: "180.00" }, { concepto: "Lavado", total: "120.00" }]);
  assert.deepEqual(m.rinde_mes.gasolina, { km: 400, litros: 25, km_por_l: 16, por_km: "1.50", intervalos: 1 });
  assert.deepEqual(m.rinde_mes.bateria, { km: 600, kwh: 120, kwh_100km: 20, por_km: "0.80", estimado: false, intervalos: 3 });
  assert.deepEqual(m.rinde_mes.reparto, { km_gasolina: 400, km_bateria: 600, estimado: false });
  assert.deepEqual([m.km_actual, m.km_actual_fecha, m.ultima_carga], [32000, "2026-12-31", { fecha: "2026-12-31", km: 32000, energia: "Gasolina" }]);
  // Lumea no llega al fin de mes: dice hasta qué día
  const l = de(r, "Lumea");
  assert.deepEqual([l.mes.km, l.mes.km_parcial, l.mes.km_hasta, l.rinde_mes.bateria.kwh_100km, l.mes.por_km], [150, true, "2026-12-10", 20, "3.60"]);
  const n = de(r, "Norvia");
  assert.deepEqual([n.mes.km, n.mes.costo, n.mes.por_km], [800, "1800.00", "2.25"]);
  // el total del mes no mezcla monedas: una sola, la suma de los tres
  assert.equal(r.mes_total.length, 1);
  assert.deepEqual([r.mes_total[0].moneda, r.mes_total[0].costo, r.mes_total[0].km, r.mes_total[0].por_km], ["MXN", "3540.00", 1950, "1.82"]);
  assert.deepEqual(r.mes_total[0].por_auto.map((x: any) => x.nombre).sort(), ["Lumea", "Monteal", "Norvia"]);
  // y solo una parte del resumen
  const solo = await resumen({ campos: ["mes_total"] });
  assert.deepEqual(Object.keys(solo).sort(), ["hoy", "mes", "mes_total", "moneda_principal", "placas_visibles"]);
});

test("servicios: hacer uno con costo deja su gasto una sola vez, y el costo no se suma dos veces", async () => {
  const s = await correr(ana, "definir_servicio", { auto: "Monteal", que: "Rotar llantas", cada_km: 5000, ultimo_fecha: "2026-06-01", ultimo_km: 28000, motivo });
  assert.deepEqual([s.creado, s.repetido], [true, false]);
  assert.deepEqual([s.siguiente.por, s.siguiente.en_km, s.siguiente.faltan_km, s.siguiente.estimada], ["km", 33000, 1000, true]);
  assert.equal(typeof s.siguiente.dias, "number");
  const repetido = await correr(ana, "definir_servicio", { auto: "Monteal", que: "rotar LLANTAS", cada_km: 5000, motivo });
  assert.deepEqual([repetido.servicio, repetido.repetido], [s.servicio, true]);
  await assert.rejects(correr(ana, "definir_servicio", { auto: "Monteal", que: "Sin periodo", motivo }), falla("invalido", /cada cuántos km/));
  await assert.rejects(correr(ana, "definir_servicio", { servicio: "Rotar llantas", auto: "Monteal", cada_km: null, motivo }), falla("invalido", /sin «cada_km» ni «cada_meses»/));
  await correr(ana, "definir_servicio", { auto: "Monteal", que: "Líquido de frenos", cada_km: 1000, ultimo_fecha: "2026-06-01", ultimo_km: 31500, motivo });

  const antes = de(await resumen(), "Monteal").mes.costo;
  assert.equal(antes, "1200.00");
  const h = await correr(ana, "hacer_servicio", { servicio: "Rotar llantas", auto: "Monteal", fecha: "2026-12-30", km: 31950, costo: "1500.00", motivo });
  assert.deepEqual([h.ya_estaba, h.ultimo_km, h.km_de, h.siguiente.en_km, h.siguiente.faltan_km, h.gasto_sugerido.monto], [false, 31950, "tablero", 36950, 4950, "1500.00"]);
  assert.ok(h.gasto && h.lote);
  assert.equal(de(await resumen(), "Monteal").mes.costo, "2700.00");
  const otra = await correr(ana, "hacer_servicio", { servicio: "Rotar llantas", auto: "Monteal", fecha: "2026-12-30", km: 31950, costo: "1500.00", motivo });
  assert.deepEqual([otra.ya_estaba, otra.lote, otra.gasto], [true, null, h.gasto]);
  assert.equal(de(await resumen(), "Monteal").mes.costo, "2700.00");
  assert.equal((await registrosDe("gastos")).filter((g) => g.data.servicio === h.servicio && !g.archived).length, 1);
  // sin km, usa la última lectura y lo dice
  const sin = await correr(ana, "hacer_servicio", { servicio: "Líquido de frenos", auto: "Monteal", fecha: "2026-12-31", motivo });
  assert.deepEqual([sin.ultimo_km, sin.km_de, sin.gasto], [32000, "ultima_lectura", null]);
});

test("trámites: cumplir uno deja el siguiente con la fecha que se diga y su gasto una sola vez", async () => {
  const t = await correr(ana, "definir_tramite", { auto: "Monteal", tipo: "Seguro", vence: "2027-01-15", quien: "Seguros Faro", costo: "12000.00", motivo });
  assert.deepEqual([t.creado, t.vence, typeof t.dias], [true, "2027-01-15", "number"]);
  assert.equal((await correr(ana, "definir_tramite", { auto: "Monteal", tipo: "Seguro", vence: "2027-01-15", motivo })).repetido, true);
  await correr(ana, "definir_tramite", { auto: "Monteal", tipo: "Verificación", estado: "No le toca", vence: "2032-12-31", nota: "Exenta por ser híbrida enchufable", motivo });
  await correr(ana, "definir_tramite", { auto: "Norvia", tipo: "Verificación", vence: "2027-01-07", motivo });
  await correr(ana, "definir_tramite", { auto: "Monteal", tipo: "Tenencia", vence: "2027-03-31", motivo });
  await assert.rejects(correr(ana, "cumplir_tramite", { tramite: "Verificación", auto: "Monteal", motivo }), falla("invalido", /No le toca/));
  await assert.rejects(correr(ana, "cumplir_tramite", { tramite: "Seguro", auto: "Monteal", fecha: "2026-12-30", siguiente_vence: "2026-12-29", motivo }), falla("invalido", /después de la fecha/));

  const base0 = de(await resumen(), "Monteal").mes.costo;
  const c = await correr(ana, "cumplir_tramite", { tramite: "Seguro", auto: "Monteal", fecha: "2026-12-30", costo: "12000.00", siguiente_vence: "2028-01-15", motivo });
  assert.deepEqual([c.ya_estaba, c.cumplido_el, c.costo, c.gasto_sugerido.monto, c.siguiente.vence], [false, "2026-12-30", "12000.00", "12000.00", "2028-01-15"]);
  const despues = de(await resumen(), "Monteal").mes.costo;
  assert.equal(Number(despues) - Number(base0), 12000);
  const otra = await correr(ana, "cumplir_tramite", { tramite: c.tramite, motivo });
  assert.deepEqual([otra.ya_estaba, otra.lote, otra.siguiente], [true, null, null]);
  assert.equal(de(await resumen(), "Monteal").mes.costo, despues);
  const tramites = await registrosDe("tramites");
  assert.deepEqual(tramites.filter((r) => r.data.tipo === "Seguro").map((r) => [r.data.estado, r.data.vence]).sort(), [["Pagado", "2027-01-15"], ["Pendiente", "2028-01-15"]]);
  assert.equal((await registrosDe("gastos")).filter((g) => g.data.tramite === c.tramite).length, 1);
  // el gasto del seguro se cuenta como «Seguro»
  assert.ok(de(await resumen(), "Monteal").mes.por_concepto.some((x: any) => x.concepto === "Seguro" && x.total === "12000.00"));
});

test("lo que sigue: servicios y trámites de todos los autos en orden, y la ficha con los días de cada trámite", async () => {
  const r = await resumen({ hoy: "2026-12-31" });
  assert.deepEqual(r.lo_que_sigue.map((x: any) => x.texto), ["Verificación", "Líquido de frenos", "Tenencia", "Rotar llantas", "Seguro"]);
  const dias = Object.fromEntries(r.lo_que_sigue.map((x: any) => [x.texto, [x.dias, x.estimada, x.auto_nombre]]));
  assert.deepEqual([dias["Verificación"], dias["Tenencia"], dias["Seguro"]], [[7, false, "Norvia"], [90, false, "Monteal"], [380, false, "Monteal"]]);
  assert.equal(dias["Líquido de frenos"][1] && dias["Rotar llantas"][1], true);
  const orden = r.lo_que_sigue.map((x: any) => x.fecha ?? "9999");
  assert.deepEqual(orden, [...orden].sort());
  assert.equal(de(r, "Norvia").siguiente.texto, "Verificación");
  const ficha = await correr(ana, "ficha_auto", { auto: "Monteal", hoy: "2026-12-31" });
  assert.equal(ficha.auto.placa.numero, PLACA);
  assert.deepEqual(ficha.tramites.map((t: any) => [t.tipo, t.estado, t.dias]), [["Tenencia", "Pendiente", 90], ["Seguro", "Pendiente", 380], ["Verificación", "No le toca", 2192]]);
  const seguro = ficha.tramites.find((t: any) => t.tipo === "Seguro");
  assert.deepEqual(seguro.anterior, { cumplido_el: "2026-12-30", costo: "12000.00" });
  assert.equal(ficha.tramites.find((t: any) => t.tipo === "Verificación").estado, "No le toca");
  assert.ok(ficha.cargas.length === 5 && ficha.cargas[0].fecha >= ficha.cargas[1].fecha);
  assert.deepEqual(ficha.cargas.find((c: any) => c.fecha === "2026-12-31").rinde, { km: 400, km_por_l: 16, kwh_100km: null, por_km: "1.50" });
  assert.equal(ficha.mes_pasado.mes, "2026-11");
});

test("la placa solo sale en la ficha y para la persona: ni una llave, ni el tablero, ni los avisos, ni «Tu semana» la traen", async () => {
  const conSesion = await resumen();
  assert.equal(conSesion.placas_visibles, true);
  assert.equal(de(conSesion, "Monteal").placa.numero, PLACA);
  const conLlave = await resumen({}, lector);
  assert.equal(conLlave.placas_visibles, false);
  assert.ok(conLlave.autos.every((a: any) => a.placa === null));
  assert.equal(JSON.stringify(conLlave).includes("NDO"), false);
  // la ficha sí se pide a propósito, también con llave
  assert.equal((await correr(lector, "ficha_auto", { auto: "Monteal" })).auto.placa.numero, PLACA);
  // los tableros nunca la leen
  for (const t of tableros) assert.equal(JSON.stringify(await correr(lector, "auto.ver_tablero_auto", { tablero: t, hoy: "2026-12-31" })).includes("NDO"), false);
  // la lectura genérica de los autos no la trae
  const genericos = await withActor(pool, lector, (tx) => tx.query("select data from records where collection_id = $1", [cols.autos]));
  assert.equal(genericos.rows.length, 3);
  assert.equal(JSON.stringify(genericos.rows).includes("NDO"), false);
  // avisos y semana
  const hoy = "2026-12-31";
  const avisos = await withActor(pool, ana, (tx) => avisosAuto.hoy({ tx, userId: ana.userId, area, hoy }));
  const semana = await withActor(pool, ana, (tx) => semanaAuto({ tx, userId: ana.userId, area, hoy }));
  assert.equal(JSON.stringify([avisos, semana]).includes("NDO"), false);
  assert.ok(semana.some((s) => s.texto === "Kilómetros") && semana.some((s) => s.texto === "Gasto en tus autos"));
  // quitar la placa
  const q = await correr(ana, "definir_auto", { auto: "Lumea", placa: null, motivo });
  assert.equal(q.con_placa, false);
  assert.equal((await correr(ana, "ficha_auto", { auto: "Lumea" })).auto.placa, null);
});

test("avisos: lo de hoy, mañana y lo atrasado va al teléfono con su fecha real; 30 y 7 días y los km, en el Inicio; sin la placa", async () => {
  const ir = (hoy: string, completo = false) => withActor(pool, ana, (tx) => avisosAuto.hoy({ tx, userId: ana.userId, area, hoy, completo }));
  const verif = (r: any[]) => r.find((p) => p.tipo === "auto_tramite" && p.texto.startsWith("Verificación"));
  // 31 de dic: la verificación de Norvia vence en 7 días (el 7 de enero): al teléfono no va todavía, al Inicio sí
  assert.equal(verif(await ir("2026-12-31")), undefined);
  const info = verif(await ir("2026-12-31", true));
  assert.deepEqual([info.texto, info.detalle, info.fecha, info.urgencia], ["Verificación de Norvia", "Vence en 7 días", "2026-12-31", "info"]);
  assert.match(info.clave, /^auto:tramite:[0-9a-f-]+:2027-01-07:7$/);
  assert.equal((await ir("2026-12-31")).some((p) => p.tipo === "auto_servicio"), false);
  // a 30 días, el umbral de 30
  assert.match(verif(await ir("2026-12-08", true)).clave, /:2027-01-07:30$/);
  // mañana: al teléfono, con la fecha del vencimiento (el resumen dice «Mañana vence…»)
  const manana = verif(await ir("2027-01-06"));
  assert.deepEqual([manana.fecha, manana.detalle, manana.urgencia], ["2027-01-07", "Vence mañana", undefined]);
  assert.match(manana.clave, /^auto:tramite:[0-9a-f-]+:2027-01-07$/);
  // vencido hace 3 días: sale con la fecha pasada y deja de salir pasados 7 días de atraso (queda en el Inicio)
  const v = verif(await ir("2027-01-10"));
  assert.deepEqual([v.fecha, v.detalle], ["2027-01-07", "Venció hace 3 días"]);
  assert.equal(verif(await ir("2027-01-20")), undefined);
  assert.equal(verif(await ir("2027-01-20", true)).urgencia, "ahora");
  // por kilómetros: Monteal hizo el líquido a 32,000 y toca cada 1,000: a 400 km de los 33,000, avisa
  const km = await correr(ana, "anotar_carga", { auto: "Monteal", fecha: "2027-01-05", energia: "Carga en casa", cantidad: 10, km: 32600, km_bateria: 600, motivo });
  assert.ok(km.carga);
  const sk = (await ir("2027-01-05")).find((p) => p.tipo === "auto_servicio" && p.texto === "Líquido de frenos de Monteal")!;
  assert.deepEqual([sk.detalle, sk.urgencia, sk.fecha], ["Faltan 400 km", "hoy", "2027-01-05"]);
  assert.match(sk.clave, /^auto:servicio:[0-9a-f-]+:33000:km500$/);
  assert.ok((await ir("2027-01-05")).every((p) => p.urgencia !== "info"), "el aviso al teléfono solo trae lo que toca");
  assert.equal(JSON.stringify([await ir("2026-12-31", true), await ir("2027-01-06")]).includes("NDO"), false);
});

test("archivar_auto: se va con todo lo suyo en un lote que se deshace entero", async () => {
  const antes = (await registrosDe("cargas")).filter((r) => !r.archived).length;
  const a = await correr(ana, "archivar_auto", { auto: "Lumea", motivo });
  assert.deepEqual(a.archivados, { gastos: 0, cargas: 2, servicios: 0, tramites: 0, placas: 0 });
  assert.equal((await registrosDe("cargas")).filter((r) => !r.archived).length, antes - 2);
  assert.equal((await resumen()).autos.some((x: any) => x.nombre === "Lumea"), false);
  await withActor(pool, ana, (tx) => undoBatch(tx, a.lote, "me equivoqué"));
  assert.equal((await registrosDe("cargas")).filter((r) => !r.archived).length, antes);
  assert.equal((await resumen()).autos.some((x: any) => x.nombre === "Lumea"), true);
  const prueba = await correr(ana, "archivar_auto", { auto: "Lumea", motivo, prueba: true });
  assert.equal(prueba.prueba, true);
  assert.equal((await resumen()).autos.some((x: any) => x.nombre === "Lumea"), true);
});

test("las reglas de la base valen por la vía genérica: monedas, energía que el motor no usa, dos placas, un auto archivado con cosas vivas", async () => {
  const norvia = (await registrosDe("autos")).find((r) => r.data.nombre === "Norvia")!.id;
  // la misma puerta de escritura que usan las acciones genéricas del núcleo
  const crear = (clave: string, datos: Record<string, unknown>) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: cols[clave]!, change: { kind: "create", data: datos }, reason: motivo, unit: "centavos" }));
  const versionDe = async (registro: string) => (await sql("select version from records where id = $1", [registro]))[0].version as number;
  await assert.rejects(crear("cargas", { auto: norvia, fecha: "2026-12-01", energia: "Diésel", cantidad: 10, costo: 1000, moneda: "MXN" }), (e) => e instanceof DomainError && /diésel solo va/.test(e.message));
  await assert.rejects(crear("cargas", { auto: norvia, fecha: "2026-12-01", energia: "Gasolina", cantidad: 10, costo: 1000, moneda: "USD" }), (e) => e instanceof DomainError && /moneda del auto/.test(e.message));
  await assert.rejects(crear("gastos", { auto: norvia, fecha: "2026-12-01", que: "Lavado", costo: 1050.5, moneda: "MXN" }), (e) => e instanceof DomainError);
  await assert.rejects(crear("placas", { auto: norvia, numero: "OTRA-1" }), (e) => e instanceof DomainError && /ya tiene placa/.test(e.message));
  await assert.rejects(withActor(pool, ana, async (tx) => applyChange(tx, { collectionId: cols.autos!, recordId: norvia, change: { kind: "archive", version: await versionDe(norvia) }, reason: motivo })), (e) => e instanceof DomainError && /se archiva con todo lo suyo/.test(e.message));
  // la moneda de un auto con gastos no cambia
  await assert.rejects(correr(ana, "definir_auto", { auto: "Norvia", moneda: "USD", motivo }), falla("invalido", /ya tiene gastos/));
});

test("aislamiento: otra persona no ve nada de este área ni entra a ella, y una llave de lectura no escribe", async () => {
  const mio = await withActor(pool, beto, async (tx) => (await tx.query("select id from workspaces where owner_id = $1", [beto.userId])).rows[0].id as string);
  const otra = await correr(beto, "auto.crear_auto", { espacio: mio, nombre: "Auto de Beto", motivo });
  await runAction(pool, registro, beto, "auto.definir_auto", { area: otra.area, nombre: "Betomóvil", motor: "Diésel", motivo });
  const deBeto = (await runAction(pool, registro, beto, "auto.resumen_auto", { area: otra.area, hoy: "2026-12-31" })) as any;
  assert.deepEqual(deBeto.autos.map((a: any) => a.nombre), ["Betomóvil"]);
  for (const id of ["resumen_auto", "ficha_auto", "validar_auto"]) await assert.rejects(correr(beto, id, {}), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), id);
  await assert.rejects(correr(ajena, "anotar_carga", { auto: "Norvia", energia: "Gasolina", cantidad: 1, costo: "1.00", motivo }), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  await assert.rejects(correr(lector, "anotar_carga", { auto: "Norvia", energia: "Gasolina", cantidad: 1, costo: "1.00", motivo }), falla("sin_permiso"));
  // una llave de datos escribe, pero crear el área o ponerla al día no es de llaves
  assert.ok((await correr(escritor, "anotar_gasto_auto", { auto: "Norvia", que: "Casetas", costo: "85.00", fecha: "2026-12-20", motivo })).gasto);
  await assert.rejects(correr(escritor, "actualizar_auto", { motivo }), falla("sin_permiso"));
  // los registros de otra área no se cuelan: un auto ajeno no existe aquí
  await assert.rejects(runAction(pool, registro, ana, "auto.anotar_carga", { area: otra.area, auto: "Betomóvil", energia: "Diésel", cantidad: 5, costo: "100.00", motivo }), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
});

test("sin doble conteo: un gasto ya anotado se liga al trámite o al servicio, «sin_gasto» no deja ninguno, y deshacer y cumplir otra vez lo vuelve a dejar", async () => {
  const costoDelMes = async () => Number(de(await resumen(), "Monteal").mes.costo);
  const vivos = async (campo: string, quien: string) => (await registrosDe("gastos")).filter((g) => g.data[campo] === quien && !g.archived);
  await correr(ana, "definir_tramite", { auto: "Monteal", tipo: "Licencia", nombre: "Licencia de manejo", vence: "2027-06-30", motivo });
  const anotado = await correr(ana, "anotar_gasto_auto", { auto: "Monteal", que: "Otro", costo: "800.00", fecha: "2026-12-29", nota: "licencia", motivo });
  const antes = await costoDelMes();
  const ligado = await correr(ana, "cumplir_tramite", { tramite: "Licencia de manejo", auto: "Monteal", fecha: "2026-12-29", gasto: anotado.gasto, motivo });
  assert.deepEqual([ligado.gasto, ligado.gasto_sugerido, ligado.costo], [anotado.gasto, null, "800.00"]);
  assert.equal(await costoDelMes(), antes, "el gasto ya estaba contado: no se suma otra vez");
  assert.equal((await vivos("tramite", ligado.tramite)).length, 1);
  await assert.rejects(correr(ana, "cumplir_tramite", { tramite: "Seguro", auto: "Monteal", gasto: anotado.gasto, motivo }), falla("invalido", /ya está ligado a otro/));
  await assert.rejects(correr(ana, "cumplir_tramite", { tramite: "Seguro", auto: "Monteal", gasto: randomUUID(), motivo }), falla("no_existe"));
  await assert.rejects(correr(ana, "cumplir_tramite", { tramite: "Seguro", auto: "Monteal", gasto: anotado.gasto, sin_gasto: true, motivo }), falla("invalido", /se contradicen/));

  // «sin_gasto»: el costo del trámite informa, pero no deja gasto
  await correr(ana, "definir_tramite", { auto: "Monteal", tipo: "Verificación", nombre: "Revisión extra", vence: "2027-02-01", costo: "300.00", motivo });
  const sin = await correr(ana, "cumplir_tramite", { tramite: "Revisión extra", auto: "Monteal", fecha: "2026-12-29", sin_gasto: true, motivo });
  assert.deepEqual([sin.gasto, sin.gasto_sugerido, sin.costo], [null, null, "300.00"]);
  assert.equal(await costoDelMes(), antes);

  // lo mismo con un servicio
  await correr(ana, "definir_servicio", { auto: "Monteal", que: "Revisar batería", cada_meses: 6, motivo });
  const g2 = await correr(ana, "anotar_gasto_auto", { auto: "Monteal", que: "Servicio", costo: "200.00", fecha: "2026-12-29", motivo });
  await assert.rejects(correr(ana, "hacer_servicio", { servicio: "Revisar batería", auto: "Monteal", gasto: g2.gasto, costo: "200.00", motivo }), falla("invalido", /no mandes «costo»/));
  const hecho = await correr(ana, "hacer_servicio", { servicio: "Revisar batería", auto: "Monteal", fecha: "2026-12-29", gasto: g2.gasto, motivo });
  assert.deepEqual([hecho.gasto, hecho.gasto_sugerido, hecho.ya_estaba], [g2.gasto, null, false]);
  assert.equal((await vivos("servicio", hecho.servicio)).length, 1);
  assert.equal((await correr(ana, "hacer_servicio", { servicio: "Revisar batería", auto: "Monteal", fecha: "2026-12-29", gasto: g2.gasto, motivo })).ya_estaba, true);

  // deshacer el lote y cumplir otra vez: el gasto vuelve, una sola vez
  await correr(ana, "definir_tramite", { auto: "Monteal", tipo: "Otro", nombre: "Placas nuevas", vence: "2027-05-01", motivo });
  const base0 = await costoDelMes();
  const uno = await correr(ana, "cumplir_tramite", { tramite: "Placas nuevas", auto: "Monteal", fecha: "2026-12-28", costo: "400.00", motivo });
  assert.equal(await costoDelMes(), base0 + 400);
  await withActor(pool, ana, (tx) => undoBatch(tx, uno.lote, "me equivoqué"));
  assert.equal(await costoDelMes(), base0);
  assert.equal((await registrosDe("tramites")).find((t) => t.id === uno.tramite)!.data.estado, "Pendiente");
  const dos = await correr(ana, "cumplir_tramite", { tramite: "Placas nuevas", auto: "Monteal", fecha: "2026-12-28", costo: "400.00", motivo });
  assert.equal(dos.ya_estaba, false);
  assert.ok(dos.gasto);
  assert.equal(await costoDelMes(), base0 + 400);
  assert.equal((await vivos("tramite", uno.tramite)).length, 1);
});

test("actualizar_auto: un área al día no cambia, y una con el tablero viejo sin editar lo recibe nuevo", async () => {
  const igual = await correr(ana, "actualizar_auto", { motivo });
  assert.deepEqual([igual.reemplazados, igual.anadidos, igual.conservados], [[], [], []]);
  await sql("update dashboards set definition = jsonb_set(definition, '{bloques,0,opciones,titulo}', '\"Viejo\"') where id = $1", [tableros[0]]);
  const r = await correr(ana, "actualizar_auto", { motivo });
  assert.deepEqual(r.reemplazados, ["Auto"]);
});

test("actualizar_auto automática: dos puestas seguidas reemplazan sin copia; lo editado y lo archivado se respetan; sin «automatico» es como siempre", async () => {
  const viejo = (t: string) => sql("update dashboards set definition = jsonb_set(definition, '{bloques,0,opciones,titulo}', $2::jsonb) where id = $1", [tableros[0], JSON.stringify(t)]);
  await correr(ana, "actualizar_auto", { motivo });
  await viejo("Uno");
  assert.deepEqual((await correr(ana, "actualizar_auto", { motivo, automatico: true })).reemplazados, ["Auto"]);
  await viejo("Dos");
  assert.deepEqual((await correr(ana, "actualizar_auto", { motivo, automatico: true })).reemplazados, ["Auto"]);
  assert.equal((await sql("select count(*)::int as n from dashboards where area_id = $1", [area]))[0].n, 2);

  // editado (la versión pasa la de fábrica): se respeta, sin «(nuevo)»; sin «automatico» sí se añade
  await sql("update dashboards set definition = jsonb_set(definition, '{bloques,0,opciones,titulo}', '\"Mío\"'), version = version + 1 where id = $1", [tableros[0]]);
  const e = await correr(ana, "actualizar_auto", { motivo, automatico: true });
  assert.deepEqual([e.reemplazados, e.anadidos, e.conservados], [[], [], ["Auto"]]);
  assert.deepEqual((await correr(ana, "actualizar_auto", { motivo })).anadidos, ["Auto (nuevo)"]);
  await sql("delete from dashboards where name = 'Auto (nuevo)' and area_id = $1", [area]);

  // archivado: no vuelve con la automática, aunque se le haya cambiado el nombre (lo reconoce su bloque)
  await sql("update dashboards set visible = false, name = 'Mi auto', version = version + 1 where id = $1", [tableros[0]]);
  const n = (await sql("select count(*)::int as n from dashboards where area_id = $1", [area]))[0].n;
  assert.deepEqual((await correr(ana, "actualizar_auto", { motivo, automatico: true })).anadidos, []);
  assert.equal((await sql("select count(*)::int as n from dashboards where area_id = $1", [area]))[0].n, n);

  // quien solo lee o escribe datos no puede
  for (const actor of [lector, escritor]) await assert.rejects(correr(actor, "actualizar_auto", { motivo, automatico: true }), falla("sin_permiso"));
});
