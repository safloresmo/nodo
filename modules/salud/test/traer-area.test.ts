import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createArea, createCollection, createPool, undoBatch, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// Venir desde lo importado: un área genérica con la forma que deja la importación de «yo» (las
// mismas claves de colección y de campo, la huella `yo|registros|<id>` o la del servicio, la unidad en la etiqueta) con
// datos inventados, convertida en el área de Salud. Cada rareza de abajo tiene su registro: un peso fuera de rango, dos
// pesajes del mismo instante, calorías que no cuadran con los macros, una sesión de Hevy repetida en otra colección.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let espacio = "";
let origen = "";
let destino = "";

const correr = (id: string, entrada: unknown) => runAction(pool, registro, ana, `salud.${id}`, entrada) as Promise<any>;
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const T = { tipo: "texto" } as const;
const N = { tipo: "numero" } as const;
const E = { tipo: "entero" } as const;
const F = { tipo: "fecha" } as const;
const B = { tipo: "booleano" } as const;

const colecciones: Record<string, Record<string, object>> = {
  pesajes: { fecha: F, peso: N, grasa: N, grasa_kg: N, musculo: N, fuente: T, medido_en: T, tz: T, nota: T },
  hevy_entrenos: { fecha: F, titulo: T, minutos: E, inicio: T },
  hevy_ejercicios: { fecha: F, ejercicio: T, entreno: T, series: E, repeticiones: E, mejor_peso: N, mejor_reps: E, volumen: N, ejercicio_id: T, peso_corporal: B },
  entrenamientos: { fecha: F, tipo: T, minutos: E, kcal: N, km: N, fuente: T, titulo: T, inicio: T, hevy_id: T },
  comidas: { fecha: F, momento: T, calorias: N, proteina: N, carbohidratos: N, grasa: N, fuente: T, parcial: B },
  metricas_diarias: { fecha: F, pasos: N, sueno: N, frecuencia_reposo: N, hrv: N, fuente: T, peso: N },
  habitos: { dia: F, agua: B, sueno: B, meditar: B },
  agenda: { fecha: F, que: T, tipo: T, hecho: B },
  objetivos_diarios: { desde: F, calorias: N, proteina: N },
  metas: { tipo: T, valor: N, inicio: N, fecha_inicio: F, base: T, periodo: T },
  bitacora_diaria: { fecha: F, energia: E },
  notas: { texto: T, clase: T },
};
const filas: [string, Record<string, unknown>, string | null][] = [
  ["pesajes", { fecha: "2026-11-02", peso: 75.5, grasa: 20.5, grasa_kg: 15.5, musculo: 34, fuente: "Withings", medido_en: "07:15", tz: "America/Mexico_City" }, "withings|g1"],
  ["pesajes", { fecha: "2026-11-03", peso: 80 }, "yo|registros|p2"],
  ["pesajes", { fecha: "2026-11-03", peso: 79.8 }, "yo|registros|p3"],
  ["pesajes", { fecha: "2026-11-04", peso: 500 }, "yo|registros|p4"],
  ["pesajes", { fecha: "2026-11-05", nota: "sin peso" }, "yo|registros|p5"],
  ["hevy_entrenos", { fecha: "2026-11-05", titulo: "Pierna", minutos: 55, inicio: "2026-11-06T01:00:00Z" }, "hevy|w1"],
  ["hevy_entrenos", { fecha: "2026-11-07", titulo: "Espalda", minutos: 40, inicio: "2026-11-07T17:00:00Z" }, "hevy|w2"],
  ["hevy_ejercicios", { fecha: "2026-11-05", ejercicio: "Sentadilla", entreno: "Pierna", series: 4, repeticiones: 20, mejor_peso: 100, mejor_reps: 5, volumen: 1900, ejercicio_id: "T1" }, "hevy|w1|0"],
  ["hevy_ejercicios", { fecha: "2026-11-05", ejercicio: "Prensa", entreno: "Pierna", series: 3, repeticiones: 30, mejor_peso: 150, mejor_reps: 10, volumen: 4300, ejercicio_id: "T2" }, "hevy|w1|2"],
  ["hevy_ejercicios", { fecha: "2026-11-07", ejercicio: "Dominadas", entreno: "Espalda", series: 3, repeticiones: 21, mejor_peso: 0, mejor_reps: 8, peso_corporal: true }, "hevy|w2|0"],
  ["hevy_ejercicios", { fecha: "2026-11-09", ejercicio: "Huérfano", entreno: "Nada", series: 1 }, "hevy|w9|0"],
  ["entrenamientos", { fecha: "2026-11-05", tipo: "Fuerza", minutos: 55, fuente: "Hevy", titulo: "Pierna", hevy_id: "w1" }, "hevy|w1|sesion"],
  ["entrenamientos", { fecha: "2026-11-05", tipo: "Cinta", minutos: 25, km: 3.2, fuente: "Hevy", titulo: "Pierna", hevy_id: "w1" }, "hevy|w1|cinta|3"],
  ["entrenamientos", { fecha: "2026-11-07", tipo: "Fuerza", minutos: 38, fuente: "Apple Watch" }, "yo|registros|e3"],
  ["entrenamientos", { fecha: "2026-11-08", tipo: "Caminata", minutos: 40, km: 3, kcal: 150, fuente: "Apple Watch", inicio: "2026-11-08T14:00:00-06:00" }, "apple-health|2026-11-08|caminata"],
  ["comidas", { fecha: "2026-11-05", calorias: 2100, proteina: 120, carbohidratos: 240, grasa: 70, fuente: "FatSecret", parcial: false }, "fatsecret|2026-11-05"],
  ["comidas", { fecha: "2026-11-06", momento: "Desayuno", calorias: 400, proteina: 20, carbohidratos: 50, grasa: 10 }, "yo|registros|c2"],
  ["comidas", { fecha: "2026-11-06", momento: "Cena", calorias: 100, proteina: 20, carbohidratos: 50, grasa: 10 }, "yo|registros|c3"],
  ["metricas_diarias", { fecha: "2026-11-05", pasos: 8000, sueno: 420, frecuencia_reposo: 60, hrv: 50, peso: 80 }, "apple-health|2026-11-05"],
  ["metricas_diarias", { fecha: "2026-11-06", pasos: 9000, sueno: 9999 }, "apple-health|2026-11-06"],
  ["habitos", { dia: "2026-11-05", agua: true, sueno: true, meditar: true }, null],
  ["agenda", { fecha: "2026-11-20", que: "Dentista", tipo: "Cita médica", hecho: false }, null],
  ["objetivos_diarios", { desde: "2026-11-01", calorias: 2000, proteina: 120 }, null],
  ["metas", { valor: 75, inicio: 82, fecha_inicio: "2026-11-01", base: "regla" }, null],
  ["metas", { tipo: "fuerza", periodo: "semana", valor: 3 }, null],
  ["metas", { tipo: "sueno", periodo: "dia", valor: 7 }, null],
  ["bitacora_diaria", { fecha: "2026-11-05", energia: 4 }, null],
  ["bitacora_diaria", { fecha: "2026-11-06", energia: 3 }, null],
  ["notas", { texto: "una nota", clase: "observacion" }, null],
];

const conteo = (area: string) => withActor(pool, ana, async (tx) => ({ vivos: (await tx.query("select count(*)::int as n from records where area_id = $1 and not archived", [area])).rows[0].n, libro: (await tx.query("select count(*)::int as n from ledger where area_id = $1", [area])).rows[0].n }));

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
  destino = (await correr("crear_salud", { espacio, nombre: "Salud nueva", motivo: "preparo la prueba" })).area;
  await withActor(pool, ana, async (tx) => {
    // el área que dejó la importación: módulo «salud» por su nombre, colecciones genéricas (sin dueño de módulo)
    origen = (await createArea(tx, { workspaceId: espacio, name: "Salud", module: "salud", reason: "importación" })).id;
    const ids: Record<string, string> = {};
    for (const [clave, campos] of Object.entries(colecciones)) if (clave !== "notas") ids[clave] = (await createCollection(tx, { areaId: origen, key: clave, name: clave, schema: { campos, orden: Object.keys(campos) } as never, reason: "importación" })).id;
    const notas = (await tx.query("select id from collections where area_id = $1 and key = 'notas'", [origen])).rows[0]?.id;
    for (const [clave, data, huella] of filas) {
      await applyChange(tx, { collectionId: clave === "notas" ? notas : ids[clave]!, change: { kind: "create", data: data as never }, reason: "importación", fingerprint: huella ?? undefined, unit: "centavos" });
    }
  });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("la prueba cuenta lo que traería y no escribe nada", async () => {
  const antes = await conteo(destino);
  const r = await correr("traer_de_area", { area: destino, origen, motivo: "ensayo", prueba: true });
  assert.equal(r.prueba, true);
  assert.ok(r.traidos.pesajes.nuevos > 0);
  assert.deepEqual(await conteo(destino), antes);
});

test("convierte cada colección con su huella de origen y cuenta, con la regla, lo que la base rechazó", async () => {
  const r = await correr("traer_de_area", { area: destino, origen, motivo: "traigo mi historial" });
  assert.equal(r.lotes.length, 1);
  // pesajes: Withings con su hora, uno manual; el segundo manual del mismo día sin hora, el de 500 kg y el sin peso, no
  // entrenos: Hevy w1, Hevy w2, la cinta de w1 (cardio) y la caminata; no la sesión de Hevy repetida ni la de fuerza del reloj el día de Hevy
  assert.deepEqual(r.traidos, {
    pesajes: { nuevos: 2, repetidos: 0 },
    entrenos: { nuevos: 4, repetidos: 0 },
    ejercicios: { nuevos: 3, repetidos: 0 },
    comidas: { nuevos: 2, repetidos: 0 },
    metricas: { nuevos: 2, repetidos: 0 },
    habitos: { nuevos: 1, repetidos: 0 },
    agenda: { nuevos: 1, repetidos: 0 },
    metas: { nuevos: 4, repetidos: 0 },
  });
  const por = (clave: string) => Object.fromEntries(r.omitidos.filter((o: any) => o.coleccion === clave).map((o: any) => [o.motivo.replace(/#/g, "N"), o.n]));
  assert.equal(Object.values(por("pesajes")).reduce((a: number, b: any) => a + b, 0), 3);
  assert.ok(Object.keys(por("pesajes")).some((m) => /ya hay un pesaje de ese instante/.test(m)));
  assert.ok(Object.keys(por("pesajes")).some((m) => /sin fecha o sin peso/.test(m)));
  assert.deepEqual(por("entrenamientos"), { "la sesión de Hevy ya viene como entrenamiento": 1, "un entrenamiento de fuerza de reloj el mismo día que uno de Hevy": 1 });
  assert.deepEqual(por("hevy_ejercicios"), { "su entrenamiento no se trajo": 1 });
  assert.ok(Object.keys(por("comidas")).some((m) => /no cuadran con los macros/.test(m)));
  assert.deepEqual(por("bitacora_diaria"), { "sin equivalente en el módulo de Salud": 2 });
  assert.deepEqual(por("metas"), { "una meta de proceso sin equivalente en Salud": 1 });
  assert.deepEqual(r.avisos.sort(), ["el hábito «meditar» no tiene casilla en «habitos» del área de Salud: añade el campo y vuelve a traer", "las notas del área de origen no se traen: cópialas a mano las que quieras"]);

  // las huellas de origen se conservan: las de un servicio, tal cual; las de «yo», las mismas
  const huellas = (await withActor(pool, ana, (tx) => tx.query("select c.key, r.fingerprint, r.data from records r join collections c on c.id = r.collection_id where r.area_id = $1 and r.fingerprint is not null order by c.key, r.fingerprint", [destino]))).rows;
  const de = (k: string) => huellas.filter((h) => h.key === k).map((h) => h.fingerprint);
  assert.deepEqual(de("pesajes"), ["withings|g1", "yo|registros|p2"]);
  assert.deepEqual(de("ejercicios"), ["hevy|w1|0", "hevy|w1|2", "hevy|w2|0"]);
  assert.deepEqual(de("entrenos"), ["apple-health|2026-11-08|caminata", "hevy|w1", "hevy|w1|cinta|3", "hevy|w2"]);
  assert.deepEqual(de("comidas"), ["fatsecret|2026-11-05", "yo|registros|c2"]);
  assert.deepEqual(de("metricas"), ["apple-health|2026-11-05", "apple-health|2026-11-06"]);
  // la hora local de Withings pasa a instante UTC (07:15 en la Ciudad de México, sin horario de verano, son las 13:15Z) y su origen se reconoce
  const w = huellas.find((h) => h.fingerprint === "withings|g1")!.data;
  assert.deepEqual([w.medido_en, w.origen, w.kilos], ["2026-11-02T13:15:00Z", "withings", 75.5]);
  // el total de FatSecret es el total del día, y un sueño imposible llega sin valor, no se pierde el día
  assert.equal(huellas.find((h) => h.fingerprint === "fatsecret|2026-11-05")!.data.momento, "Día");
  const m = huellas.find((h) => h.fingerprint === "apple-health|2026-11-06")!.data;
  assert.deepEqual([m.pasos, m.sueno_min ?? null, m.origen], [9000, null, "apple_salud"]);
  // el origen no se tocó
  assert.equal((await conteo(origen)).vivos, filas.length);
});

test("lo traído se calcula: el volumen sale de los totales del historial, las marcas de la mejor serie y las metas de su valor", async () => {
  const r = (await correr("resumen_salud", { area: destino, hoy: "2026-11-09" }));
  // semana del 2 al 8 de noviembre... el lunes 2 es la semana del 2/11: entrenos del 5 (Hevy y cinta), del 7 (Hevy) y del 8 (caminata)
  const semana = r.entrenamiento.semanas.at(-1);
  assert.equal(semana.semana, "2026-11-09");
  const anterior = r.entrenamiento.semanas.at(-2);
  // 1900 + 4300 de la pierna y nada de las dominadas (peso corporal, sin volumen); series: 4 + 3 + 3
  assert.deepEqual([anterior.sesiones, anterior.volumen, anterior.series], [4, 6200, 10]);
  assert.deepEqual(r.entrenamiento.records.map((x: any) => [x.ejercicio, x.mejor_peso.kg, x.rm?.kg]).sort(), [["Prensa", 150, 200], ["Sentadilla", 100, 116.67]]);
  // metas: peso de 82 a 75 (la regla de «yo» queda anotada), fuerza 3 por semana, calorías 2000 desde el 1 de nov
  const metas = (await withActor(pool, ana, (tx) => tx.query("select data from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.key = 'metas' order by r.data->>'tipo'", [destino]))).rows.map((x) => x.data);
  assert.deepEqual(metas.map((x) => [x.tipo, x.valor]), [["calorias", 2000], ["fuerza_semana", 3], ["peso", 75], ["proteina", 120]]);
  assert.equal(r.alimentacion.hoy, null);
  // los tableros del área nueva se calculan con lo traído
  const tableros = (await withActor(pool, ana, (tx) => tx.query("select id from dashboards where area_id = $1", [destino]))).rows;
  for (const t of tableros) {
    const v = await correr("ver_tablero_salud", { tablero: t.id, hoy: "2026-11-09" });
    assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), []);
  }
});

test("repetirla no duplica nada; deshacer el lote lo archiva todo y volver a traer lo vuelve a escribir", async () => {
  const antes = await conteo(destino);
  const otra = await correr("traer_de_area", { area: destino, origen, motivo: "otra vez" });
  assert.equal(Object.values(otra.traidos).reduce((a: number, t: any) => a + t.nuevos, 0), 0);
  assert.equal(otra.traidos.pesajes.repetidos, 2);
  const despues = await conteo(destino);
  assert.equal(despues.vivos, antes.vivos);
  // el lote de la primera corrida es el único que escribió: deshacerlo archiva lo traído
  const primero = (await withActor(pool, ana, (tx) => tx.query("select batch, count(*)::int as n from ledger where area_id = $1 and batch is not null group by batch", [destino]))).rows;
  assert.equal(primero.length, 1);
  await withActor(pool, ana, (tx) => undoBatch(tx, primero[0].batch, "me equivoqué de área"));
  assert.equal((await conteo(destino)).vivos, 0);
  const de_nuevo = await correr("traer_de_area", { area: destino, origen, motivo: "ahora sí" });
  assert.equal(de_nuevo.traidos.pesajes.nuevos, 2);
  assert.equal((await conteo(destino)).vivos, antes.vivos);
});

test("no convierte un área hacia sí misma, ni de otra área de Salud, ni la que no se ve", async () => {
  await assert.rejects(correr("traer_de_area", { area: destino, origen: destino, motivo: "x" }), falla("invalido"));
  const otra = (await correr("crear_salud", { espacio, nombre: "Otra", motivo: "x" })).area;
  await assert.rejects(correr("traer_de_area", { area: destino, origen: otra, motivo: "x" }), falla("invalido"));
  await assert.rejects(correr("traer_de_area", { area: destino, origen: randomUUID(), motivo: "x" }), falla("no_existe"));
});
