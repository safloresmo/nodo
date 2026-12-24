import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createArea, createPool, hoyDe, undoBatch, updateCollection, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { avisosSalud } from "../src/avisos.ts";
import { sumarDias } from "../src/calculos.ts";
import { acciones } from "../src/index.ts";
import { numeroDeAtajo } from "../src/acciones.ts";

// Las reglas de la base (migración 0018) y las acciones de Salud, con base real y cifras inventadas. Las cifras esperadas
// se sacaron a mano (cada cuenta está en su comentario). Lo que la base impone se prueba también por la vía cruda de
// `records`, la que no pasa por ninguna acción: ahí está la prueba de que no depende del código.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let espacio = "";

const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const correr = (id: string, entrada: unknown, actor = ana) => runAction(pool, registro, actor, `salud.${id}`, entrada) as Promise<any>;
const MOTIVO = "preparo la prueba";

interface Area {
  area: string;
  cols: Record<string, string>;
  tableros: string[];
}
const nuevaArea = async (): Promise<Area & { crudo: (clave: string, data: object, huella?: string | null) => Promise<unknown>; crear: (clave: string, data: object) => Promise<any> }> => {
  const h = await correr("crear_salud", { espacio, motivo: MOTIVO });
  return {
    area: h.area,
    cols: h.colecciones,
    tableros: h.tableros,
    // por la vía cruda: sin acción ni validador, solo la base
    crudo: (clave, data, huella = null) => withActor(pool, ana, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, fingerprint, created_by) values ($1, $2, $3, $4, $5, app.user_id())", [espacio, h.area, h.colecciones[clave], JSON.stringify(data), huella])),
    crear: (clave, data) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: h.colecciones[clave], change: { kind: "create", data: data as Record<string, unknown> }, reason: MOTIVO })),
  };
};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("un área nueva trae trece colecciones del módulo y cinco tableros, todos válidos y calculables, también vacía", async () => {
  const a = await nuevaArea();
  assert.deepEqual(Object.keys(a.cols).sort(), ["agenda", "botiquin", "comidas", "ejercicios", "entrenos", "gastos_de_salud", "habitos", "medicinas", "metas", "metricas", "pesajes", "series", "tomas"]);
  assert.equal(a.tableros.length, 5);
  const nombres: string[] = [];
  for (const t of a.tableros) {
    const v = await correr("ver_tablero_salud", { tablero: t, hoy: "2026-12-15" });
    nombres.push(v.nombre);
    assert.doesNotThrow(() => validateDashboard(v.definicion), v.nombre);
    assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), [], v.nombre);
  }
  assert.deepEqual(nombres, ["Hoy", "Cuerpo", "Entrenamiento", "Alimentación", "Rutina"]);
  // las colecciones son del módulo: no se archivan ni cambian sus campos
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("update collections set archived = true where id = $1", [a.cols.pesajes])), /no se archiva/);
  const vacio = await correr("resumen_salud", { area: a.area, hoy: "2026-12-15" });
  assert.equal(vacio.peso.estado, "sin_datos");
  assert.equal(vacio.entrenamiento.racha, null);
  assert.deepEqual(vacio.alimentacion.hoy, null);
});

test("peso: 15 pesajes de 80.0 bajando 0.1 por día dan tendencia 79.29 y −0.35 kg por semana; los números salen de la acción y del tablero", async () => {
  const a = await nuevaArea();
  for (let i = 0; i < 15; i++) await correr("registrar_peso", { area: a.area, kilos: Math.round((80 - 0.1 * i) * 10) / 10, fecha: `2026-12-${String(i + 1).padStart(2, "0")}`, hora: "07:00", motivo: MOTIVO });
  const r = await correr("resumen_salud", { area: a.area, hoy: "2026-12-15", campos: ["peso"] });
  assert.equal(r.peso.estado, "ok");
  assert.equal(r.peso.tendencia_kg, 79.3);
  assert.equal(r.peso.cambio_semanal_kg, -0.35);
  assert.equal(r.peso.cambio_mensual_kg, null);
  assert.deepEqual(r.peso.ultimo, { fecha: "2026-12-15", kg: 78.6 });
  const hoy = a.tableros[0]!;
  const v = await correr("ver_tablero_salud", { tablero: hoy, hoy: "2026-12-15" });
  assert.equal(v.datos.peso.valor, 79.3);
  // la línea trae la tendencia y, detrás, los pesajes como referencia
  assert.equal(v.datos["peso-linea"].puntos.length, 15);
  assert.equal(v.datos["peso-linea"].referencia.puntos.length, 15);
  // una meta de 78 kg partiendo de 80
  await a.crear("metas", { tipo: "peso", valor: 78, inicio: 80, desde: "2026-12-01" });
  const m = (await correr("resumen_salud", { area: a.area, hoy: "2026-12-15", campos: ["metas"] })).metas[0];
  // (80 − 79.29) / (80 − 78) = 35.5 % → 35; faltan 1.29 → 1.3 kg; al ritmo de 0.35 por semana: 1.29 / 0.35 = 3.7 semanas = 26 días
  assert.deepEqual([m.avance, m.avanzado, m.total, m.fecha_estimada], [35, 0.7, 2, "2027-01-10"]);
});

test("el nombre de la meta de peso sale con un decimal aunque el punto de partida lo traiga con tres", async () => {
  const a = await nuevaArea();
  await a.crear("metas", { tipo: "peso", valor: 90, inicio: 110.301, desde: "2026-12-01" });
  const m = (await correr("resumen_salud", { area: a.area, hoy: "2026-12-15", campos: ["metas"] })).metas[0];
  assert.equal(m.nombre, "Bajar de 110.3 a 90 kg");
});

test("con dos pesajes no hay tendencia, y lo dice", async () => {
  const a = await nuevaArea();
  await correr("registrar_peso", { area: a.area, kilos: 80, fecha: "2026-12-01", hora: "07:00", motivo: MOTIVO });
  const r = await correr("registrar_peso", { area: a.area, kilos: 79, fecha: "2026-12-02", hora: "07:00", motivo: MOTIVO });
  assert.deepEqual([r.tendencia.estado, r.tendencia.tendencia_kg, r.tendencia.cambio_semanal_kg], ["pocos_datos", null, null]);
  assert.match(r.tendencia.nota, /3 pesajes/);
  const v = await correr("ver_tablero_salud", { tablero: (await withActor(pool, ana, (tx) => tx.query("select id from dashboards where area_id = $1 and name = 'Hoy'", [a.area]))).rows[0].id, hoy: "2026-12-02" });
  assert.equal(v.datos.peso.valor, null);
});

test("un pesaje por instante y origen; lo que viene de un servicio lleva huella; la composición cabe en el cuerpo", async () => {
  const a = await nuevaArea();
  const base = { area: a.area, kilos: 80, fecha: "2026-12-10", motivo: MOTIVO };
  const uno = await correr("registrar_peso", { ...base, hora: "07:30" });
  assert.equal(uno.repetido, false);
  // el mismo instante y origen: la base lo rechaza
  await assert.rejects(correr("registrar_peso", { ...base, kilos: 81, hora: "07:30" }), falla("invalido", /ya hay un pesaje de ese instante/));
  // otra hora, o el mismo instante de otro origen (con huella), sí
  await correr("registrar_peso", { ...base, kilos: 81.2, hora: "21:00" });
  const w = await correr("registrar_peso", { ...base, hora: "07:30", origen: "withings", huella: "withings|9001" });
  assert.equal(w.medido_en, uno.medido_en);
  // la misma huella otra vez: repetido, no un duplicado
  assert.equal((await correr("registrar_peso", { ...base, hora: "07:30", origen: "withings", huella: "withings|9001" })).repetido, true);
  // un servicio sin huella: se rechaza, por la acción y por la vía cruda
  await assert.rejects(correr("registrar_peso", { ...base, hora: "08:00", origen: "hevy" }), falla("invalido", /lleva «huella»/));
  await assert.rejects(a.crudo("pesajes", { fecha: "2026-12-11", kilos: 80, origen: "withings" }), falla("invalido", /lleva huella/));
  // sin hora, un día anterior queda sin instante: uno solo por origen ese día
  await correr("registrar_peso", { ...base, fecha: "2026-12-09" });
  await assert.rejects(correr("registrar_peso", { ...base, fecha: "2026-12-09", kilos: 79 }), falla("invalido", /anota la hora/));
  // rangos y coherencia, por la vía cruda: 500 kg, composición que pesa más que el cuerpo, grasa en kg y en % que no coinciden, fecha futura, instante en otra fecha
  const mal = async (datos: object, re: RegExp) => assert.rejects(a.crudo("pesajes", { fecha: "2026-12-12", kilos: 80, ...datos }), falla("invalido", re));
  await mal({ kilos: 500 }, /entre 20 y 400/);
  await mal({ grasa_kg: 50, musculo: 40 }, /suman más que el peso/);
  await mal({ agua: 90 }, /agua corporal/);
  await mal({ grasa: 20, grasa_kg: 5 }, /no coinciden/);
  await mal({ fecha: "2099-01-01" }, /futura/);
  await mal({ medido_en: "2026-12-20T10:00:00Z" }, /no cae en la fecha/);
  await mal({ medido_en: "mañana" }, /en UTC/);
  await mal({ origen: "bascula" }, /origen/);
  // y con todo en orden, la composición se guarda
  await a.crudo("pesajes", { fecha: "2026-12-12", kilos: 80, grasa: 20, grasa_kg: 16, musculo: 36, hueso: 3, agua: 45 });
});

test("entrenamiento con ejercicios y series en un lote: volumen, marcas, series por grupo y racha, a mano", async () => {
  const a = await nuevaArea();
  // lunes 14 de diciembre: sentadilla con un calentamiento de 60×10 y 100×5; press de banca 2 series de 80×5
  const e = await correr("registrar_entreno", {
    area: a.area, fecha: "2026-12-14", actividad: "Pierna y pecho", tipo: "Fuerza", minutos: 60, esfuerzo: 7, motivo: MOTIVO,
    ejercicios: [
      { nombre: "Sentadilla", series: [{ tipo: "calentamiento", peso_kg: 60, repeticiones: 10 }, { peso_kg: 100, repeticiones: 5, rpe: 8.5 }] },
      { nombre: "Press de banca", series: [{ peso_kg: 80, repeticiones: 5 }, { peso_kg: 80, repeticiones: 5 }] },
    ],
  });
  // 100×5 + 80×5 + 80×5 = 1300 (el calentamiento no cuenta)
  assert.deepEqual([e.ejercicios, e.series, e.volumen_kg, e.repetido], [2, 4, 1300, false]);
  const r = (await correr("resumen_salud", { area: a.area, hoy: "2026-12-15", campos: ["entrenamiento"] })).entrenamiento;
  assert.deepEqual([r.esta_semana.sesiones, r.esta_semana.series, r.esta_semana.volumen, r.esta_semana.minutos, r.esta_semana.esfuerzo], [1, 3, 1300, 60, 7]);
  // 1RM de Epley: sentadilla 100×5 = 116.67; banca 80×5 = 93.33
  assert.deepEqual(r.records.map((x: any) => [x.ejercicio, x.rm.kg]).sort(), [["Press de banca", 93.33], ["Sentadilla", 116.67]]);
  assert.deepEqual(r.series_por_grupo, [{ grupo: "Pecho", series: 2 }, { grupo: "Piernas", series: 1 }]);
  assert.equal(r.racha.esta_semana, 1);
  assert.equal(r.dias_activos_7, 1);
  // la misma huella: no se duplica
  const h1 = await correr("registrar_entreno", { area: a.area, fecha: "2026-12-13", actividad: "Caminata", tipo: "Caminata", huella: "mi-entreno-1", motivo: MOTIVO });
  assert.equal((await correr("registrar_entreno", { area: a.area, fecha: "2026-12-13", actividad: "Caminata", tipo: "Caminata", huella: "mi-entreno-1", motivo: MOTIVO })).entreno, h1.entreno);
  // una serie sin nada medido la rechaza la base, y no queda ni el entrenamiento
  await assert.rejects(correr("registrar_entreno", { area: a.area, fecha: "2026-12-12", actividad: "Vacío", ejercicios: [{ nombre: "X", series: [{}] }], motivo: MOTIVO }), falla("invalido", /una serie necesita/));
  assert.equal((await withActor(pool, ana, (tx) => tx.query("select count(*)::int as n from records where collection_id = $1 and data->>'actividad' = 'Vacío'", [a.cols.entrenos]))).rows[0].n, 0);
  // el tablero de entrenamiento calcula sus bloques con estos datos
  const t = (await withActor(pool, ana, (tx) => tx.query("select id from dashboards where area_id = $1 and name = 'Entrenamiento'", [a.area]))).rows[0].id;
  const v = await correr("ver_tablero_salud", { tablero: t, hoy: "2026-12-15" });
  assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), []);
  assert.equal(v.datos["en-semana"].valor, 1);
  assert.equal(v.datos["en-records"].filas.length, 2);
});

test("el entrenamiento se mantiene entero: un ejercicio por lugar, y no se archiva con hijos vivos; archivar_entreno se deshace de un golpe", async () => {
  const a = await nuevaArea();
  const e = await correr("registrar_entreno", { area: a.area, fecha: "2026-12-10", actividad: "Espalda", ejercicios: [{ nombre: "Remo", series: [{ peso_kg: 60, repeticiones: 8 }, { peso_kg: 60, repeticiones: 8 }] }], motivo: MOTIVO });
  const ej = (await withActor(pool, ana, (tx) => tx.query("select id from records where collection_id = $1", [a.cols.ejercicios]))).rows[0].id;
  // dos ejercicios en el mismo lugar, dos series en el mismo lugar: la base no lo deja
  await assert.rejects(a.crudo("ejercicios", { entreno: e.entreno, orden: 1, nombre: "Otro" }), falla("invalido", /ya tiene un ejercicio en ese lugar/));
  await assert.rejects(a.crudo("series", { ejercicio: ej, orden: 1, peso_kg: 10, repeticiones: 1 }), falla("invalido", /ya tiene una serie en ese lugar/));
  // una serie apunta a un ejercicio de verdad, de su área
  await assert.rejects(a.crudo("series", { ejercicio: randomUUID(), orden: 5, peso_kg: 10, repeticiones: 1 }), falla("invalido", /no existe/));
  // archivar solo el entrenamiento deja ejercicios vivos: se rechaza al confirmar
  await assert.rejects(withActor(pool, ana, (tx) => applyChange(tx, { collectionId: a.cols.entrenos!, recordId: e.entreno, change: { kind: "archive", version: 1 }, reason: MOTIVO })), falla("invalido", /ejercicios vivos/));
  // por la acción, todo en un lote
  const r = await correr("archivar_entreno", { area: a.area, entreno: e.entreno, version: 1, motivo: "se capturó mal" });
  assert.deepEqual([r.ejercicios, r.series], [1, 2]);
  assert.equal((await correr("resumen_salud", { area: a.area, hoy: "2026-12-15", campos: ["entrenamiento"] })).entrenamiento.esta_semana.sesiones, 0);
  await withActor(pool, ana, (tx) => undoBatch(tx, r.lote, "era bueno"));
  assert.equal((await withActor(pool, ana, (tx) => tx.query("select count(*)::int as n from records where area_id = $1 and not archived", [a.area]))).rows[0].n, 4);
});

test("comidas: lo que queda del objetivo, y la base rechaza calorías que no cuadran con los macros", async () => {
  const a = await nuevaArea();
  await a.crear("metas", { tipo: "calorias", valor: 2000, desde: "2026-11-01" });
  await a.crear("metas", { tipo: "proteina", valor: 120 });
  const r = await correr("registrar_comidas", { area: a.area, fecha: "2026-12-14", motivo: MOTIVO, comidas: [{ momento: "Desayuno", calorias: 400, proteina: 20, carbohidratos: 50, grasa: 10 }, { momento: "Comida", calorias: 700, proteina: 40, carbohidratos: 80, grasa: 20 }] });
  // 400 + 700 = 1100 de 2000: quedan 900; proteína 60 de 120
  assert.deepEqual([r.dia.consumido.calorias, r.dia.consumido.proteina, r.dia.objetivo.calorias, r.dia.restante_calorias], [1100, 60, 2000, 900]);
  // 4×20 + 4×50 + 9×10 = 370 kcal: 100 queda muy por debajo y 1600 (kJ) muy por encima
  await assert.rejects(correr("registrar_comidas", { area: a.area, fecha: "2026-12-14", motivo: MOTIVO, comidas: [{ momento: "Cena", calorias: 100, proteina: 20, carbohidratos: 50, grasa: 10 }] }), falla("invalido", /no cuadran con los macros/));
  await assert.rejects(correr("registrar_comidas", { area: a.area, fecha: "2026-12-14", motivo: MOTIVO, comidas: [{ momento: "Cena", calorias: 1600, proteina: 20, carbohidratos: 50, grasa: 10 }] }), falla("invalido", /no cuadran con los macros/));
  // solo calorías, sin macros, sí; el total de un servicio es uno por día y origen
  await correr("registrar_comidas", { area: a.area, fecha: "2026-12-13", motivo: MOTIVO, comidas: [{ momento: "Día", calorias: 2100, origen: "fatsecret", huella: "fatsecret|2026-12-13" }] });
  await assert.rejects(a.crudo("comidas", { fecha: "2026-12-13", momento: "Día", calorias: 1800, origen: "fatsecret" }, "otra-huella"), falla("invalido", /ya hay un total del día/));
  const al = (await correr("resumen_salud", { area: a.area, hoy: "2026-12-14", campos: ["alimentacion"] })).alimentacion;
  assert.equal(al.hoy.restante_calorias, 900);
  assert.equal(al.promedio_7, null);
});

test("hábitos: un renglón por día, un hábito nuevo es una casilla nueva, y la racha cuenta hasta hoy", async () => {
  const a = await nuevaArea();
  for (const d of ["2026-12-11", "2026-12-12", "2026-12-13"]) await correr("marcar_habitos", { area: a.area, dia: d, habitos: { agua: true, "Dormí bien": d !== "2026-12-12" }, motivo: MOTIVO });
  const otra = await correr("marcar_habitos", { area: a.area, dia: "2026-12-13", habitos: { movimiento: true }, motivo: MOTIVO });
  assert.equal(otra.creado, false);
  await assert.rejects(correr("marcar_habitos", { area: a.area, dia: "2026-12-13", habitos: { meditar: true }, motivo: MOTIVO }), falla("no_existe", /no hay un hábito/));
  // dos renglones del mismo día, por la vía cruda
  await assert.rejects(a.crudo("habitos", { dia: "2026-12-13", agua: true }), falla("invalido", /ya hay un renglón de hábitos/));
  // quien administra añade una casilla (un campo) y ya es un hábito
  const col = (await withActor(pool, ana, (tx) => tx.query("select id, version, schema from collections where id = $1", [a.cols.habitos]))).rows[0];
  await withActor(pool, ana, (tx) => updateCollection(tx, { collectionId: col.id, version: col.version, reason: MOTIVO, schema: { campos: { ...col.schema.campos, meditar: { tipo: "booleano", etiqueta: "Medité" } }, orden: [...col.schema.orden, "meditar"] } }));
  const m = await correr("marcar_habitos", { area: a.area, dia: "2026-12-14", habitos: { Medité: true, agua: true }, motivo: MOTIVO });
  assert.equal(m.rachas.find((x: any) => x.habito === "Tomé agua").racha, 4);
  // hoy 14: agua lleva 4 días (11 a 14); «Dormí bien» falló el 12
  const h = (await correr("resumen_salud", { area: a.area, hoy: "2026-12-14", campos: ["habitos"] })).habitos;
  const por = Object.fromEntries(h.map((x: any) => [x.clave, x]));
  assert.deepEqual([por.agua.racha, por.agua.hechos_7, por.sueno.racha, por.sueno.hechos_7, por.meditar.racha], [4, 4, 1, 2, 1]);
});

test("marcar hábitos con huella: un reintento sin conexión no duplica ni escribe de nuevo", async () => {
  const a = await nuevaArea();
  const entrada = { area: a.area, dia: "2026-12-13", habitos: { agua: true }, huella: "cola|abc", motivo: MOTIVO };
  const uno = await correr("marcar_habitos", entrada);
  const dos = await correr("marcar_habitos", entrada);
  assert.deepEqual([uno.creado, dos.creado, dos.registro === uno.registro, dos.version], [true, false, true, uno.version]);
});

test("medidas del reloj: un renglón por día y origen, y repetir el día lo corrige", async () => {
  const a = await nuevaArea();
  const uno = await correr("registrar_metricas", { area: a.area, fecha: "2026-12-10", pasos: 4000, parcial: true, origen: "apple_salud", motivo: MOTIVO });
  const dos = await correr("registrar_metricas", { area: a.area, fecha: "2026-12-10", pasos: 9000, sueno_min: 420, parcial: false, origen: "apple_salud", motivo: MOTIVO });
  assert.deepEqual([uno.actualizado, dos.actualizado, dos.registro === uno.registro, dos.version], [false, true, true, 2]);
  await assert.rejects(a.crudo("metricas", { fecha: "2026-12-10", pasos: 1, origen: "apple_salud" }, "otra"), falla("invalido", /ya hay medidas de ese día/));
  await assert.rejects(a.crudo("metricas", { fecha: "2026-12-11", pasos: 1, origen: "apple_salud" }), falla("invalido", /lleva huella/));
});

test("atajo de Apple Salud: números en texto, ceros y vacíos fuera, horas a minutos y fuera de rango descartado", async () => {
  assert.deepEqual(["8,123", "8123", "7.5", "7,5", "1,234.5", "", " ", "0", "abc", 0, 12, null, undefined].map(numeroDeAtajo), [8123, 8123, 7.5, 7.5, 1234.5, undefined, undefined, undefined, undefined, undefined, 12, undefined, undefined]);
  const a = await nuevaArea();
  const r = await correr("desde_apple_salud", { area: a.area, fecha: "2026-12-20", pasos: "8,123", sueno_horas: "7,5", pulso_reposo: "", hrv: "0", energia_activa: "99999", vo2max: "abc", motivo: MOTIVO });
  assert.equal(r.frase, "Guardé 8,123 pasos y 7 h 30 min de sueño del 20 dic");
  const fila = (await withActor(pool, ana, (tx) => tx.query("select data from records where collection_id = $1 and not archived", [a.cols.metricas]))).rows[0].data;
  assert.deepEqual([fila.pasos, fila.sueno_min, fila.origen, fila.pulso_reposo ?? null, fila.hrv ?? null, fila.energia_activa ?? null], [8123, 450, "apple_salud", null, null, null]);
  // repetir el día lo corrige, no lo duplica
  const otra = await correr("desde_apple_salud", { area: a.area, fecha: "2026-12-20", pasos: 9000, motivo: MOTIVO });
  assert.deepEqual([otra.actualizado, otra.registro === r.registro], [true, true]);
  await assert.rejects(correr("desde_apple_salud", { area: a.area, fecha: "2026-12-20", pasos: "", sueno_horas: "0", motivo: MOTIVO }), falla("invalido", /ninguna medida/));
});

test("atajo de Apple Salud: sin fecha es ayer y sin área usa la única de Salud (con dos, lo pide)", async () => {
  const ayer = sumarDias(await withActor(pool, ana, (tx) => hoyDe(tx)), -1);
  const yo: Actor = { userId: randomUUID() };
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'bea', 'Bea')", [yo.userId]));
  const ws = (await withActor(pool, yo, (tx) => tx.query("select id from workspaces limit 1"))).rows[0].id as string;
  await assert.rejects(correr("desde_apple_salud", { pasos: 100, motivo: MOTIVO }, yo), falla("no_existe", /no hay un área de Salud/));
  const h = await correr("crear_salud", { espacio: ws, motivo: MOTIVO }, yo);
  const r = await correr("desde_apple_salud", { pasos: 5000, motivo: MOTIVO }, yo);
  assert.equal(r.fecha, ayer);
  assert.equal(r.registro.length > 0, true);
  await correr("crear_salud", { espacio: ws, nombre: "Otra", motivo: MOTIVO }, yo);
  await assert.rejects(correr("desde_apple_salud", { pasos: 5000, motivo: MOTIVO }, yo), falla("invalido", /más de un área/));
  assert.equal((await correr("desde_apple_salud", { area: h.area, pasos: 5001, motivo: MOTIVO }, yo)).actualizado, true);
});

test("agenda: marcar hecho agenda la siguiente toma cuando se repite, en un lote", async () => {
  const a = await nuevaArea();
  const fila = await a.crear("agenda", { fecha: "2999-01-01", que: "Vitamina D", tipo: "Medicamento", hora: "08:00", hecho: false, cada_dias: 30 });
  const r = await correr("marcar_agenda", { area: a.area, registro: fila.recordId, version: 1, motivo: MOTIVO });
  // desde la fecha prevista (aún no llega): 1 de enero + 30 días = 31 de enero
  assert.equal(r.siguiente_fecha, "2999-01-31");
  assert.equal((await withActor(pool, ana, (tx) => tx.query("select count(*)::int as n from records where collection_id = $1 and not archived", [a.cols.agenda]))).rows[0].n, 2);
  await assert.rejects(correr("marcar_agenda", { area: a.area, registro: fila.recordId, version: 2, motivo: MOTIVO }), falla("invalido", /ya estaba/));
  await assert.rejects(a.crudo("agenda", { fecha: "2026-12-14", que: "Y", hora: "25:00" }), falla("invalido", /HH:MM/));
});

test("metas: cada tipo con su unidad y su rango, y una por tipo y fecha de inicio", async () => {
  const a = await nuevaArea();
  const mal = (data: object, re: RegExp) => assert.rejects(a.crear("metas", data), falla("invalido", re));
  await mal({ tipo: "peso", valor: 500 }, /entre 20 y 400/);
  await mal({ tipo: "calorias", valor: 100 }, /entre 500 y 10000/);
  await mal({ tipo: "fuerza_semana", valor: 9 }, /entre 1 y 7/);
  await mal({ tipo: "sueno_horas", valor: 2 }, /entre 3 y 14/);
  await mal({ tipo: "peso", valor: 70, desde: "2026-12-10", hasta: "2026-12-01" }, /terminar antes de empezar/);
  await mal({ tipo: "peso", valor: 70, inicio: 12 }, /entre 20 y 400/);
  await a.crear("metas", { tipo: "peso", valor: 70, desde: "2026-12-01" });
  await mal({ tipo: "peso", valor: 72, desde: "2026-12-01" }, /ya hay una meta de peso que empieza ese día/);
  await a.crear("metas", { tipo: "peso", valor: 72, desde: "2027-01-01" });
});

test("avisos de la mañana: la cita de hoy y de mañana, lo atrasado, y una racha de hábito a punto de romperse; sin cifras en el texto", async () => {
  const a = await nuevaArea();
  const hoy = "2026-12-14";
  await a.crear("agenda", { fecha: hoy, que: "Consulta", tipo: "Cita médica", hora: "09:00", hecho: false });
  await a.crear("agenda", { fecha: "2026-12-15", que: "Análisis", tipo: "Estudio", hecho: false });
  await a.crear("agenda", { fecha: "2026-12-12", que: "Vacuna", tipo: "Vacuna", hecho: false });
  await a.crear("agenda", { fecha: "2026-12-14", que: "Ya hecha", hecho: true });
  await a.crear("agenda", { fecha: "2026-12-30", que: "Lejana", hecho: false });
  for (const d of ["2026-12-11", "2026-12-12", "2026-12-13"]) await correr("marcar_habitos", { area: a.area, dia: d, habitos: { agua: true }, motivo: MOTIVO });
  const pend = await withActor(pool, ana, (tx) => avisosSalud.hoy({ tx, userId: ana.userId, area: a.area, hoy }));
  assert.deepEqual(pend.filter((p) => p.tipo === "cita").map((p) => p.texto).sort(), ["Análisis", "Consulta a las 09:00", "Vacuna"]);
  const racha = pend.find((p) => p.tipo === "racha")!;
  assert.deepEqual([racha.texto, racha.monto, racha.fecha], ["Tu racha de «Tomé agua» está por romperse", "3 días", hoy]);
  assert.ok(pend.every((p) => /^salud:/.test(p.clave)));
  // marcarlo hoy la salva
  await correr("marcar_habitos", { area: a.area, dia: hoy, habitos: { agua: true }, motivo: MOTIVO });
  assert.equal((await withActor(pool, ana, (tx) => avisosSalud.hoy({ tx, userId: ana.userId, area: a.area, hoy }))).filter((p) => p.tipo === "racha").length, 0);
  assert.deepEqual(avisosSalud.tipos.map((t) => t.id), ["cita", "racha", "toma", "surtir", "caduca_botiquin", "nota_del_dia", "conexion"]);
});

test("un área genérica que lleva el módulo «salud» por su nombre no avisa nada ni rompe la lectura", async () => {
  const generica = await withActor(pool, ana, async (tx) => (await createArea(tx, { workspaceId: espacio, name: "Salud importada", module: "salud", reason: MOTIVO })).id);
  assert.deepEqual(await withActor(pool, ana, (tx) => avisosSalud.hoy({ tx, userId: ana.userId, area: generica, hoy: "2026-12-14" })), []);
  await assert.rejects(correr("resumen_salud", { area: generica }), falla("invalido", /no es de Salud/));
});

test("el domingo, una racha semanal de fuerza que aún se puede salvar avisa", async () => {
  const a = await nuevaArea();
  // semanas del 30 de nov y del 7 de dic con 2 días de fuerza cada una; la del 14 aún en cero
  for (const d of ["2026-11-30", "2026-12-02", "2026-12-07", "2026-12-09"]) await correr("registrar_entreno", { area: a.area, fecha: d, actividad: "Fuerza", tipo: "Fuerza", motivo: MOTIVO });
  const pend = await withActor(pool, ana, (tx) => avisosSalud.hoy({ tx, userId: ana.userId, area: a.area, hoy: "2026-12-20" }));
  const semana = pend.find((p) => p.clave.startsWith("salud:racha:fuerza"))!;
  assert.deepEqual([semana.monto, semana.fecha], ["2 días", "2026-12-20"]);
  // un martes no avisa
  assert.equal((await withActor(pool, ana, (tx) => avisosSalud.hoy({ tx, userId: ana.userId, area: a.area, hoy: "2026-12-15" }))).filter((p) => p.clave.startsWith("salud:racha:fuerza")).length, 0);
});

test("«validar_salud» avisa de lo raro sin cambiar nada", async () => {
  const a = await nuevaArea();
  await correr("registrar_peso", { area: a.area, kilos: 80, fecha: "2026-12-01", hora: "07:00", motivo: MOTIVO });
  await correr("registrar_peso", { area: a.area, kilos: 86, fecha: "2026-12-02", hora: "07:00", motivo: MOTIVO });
  await correr("registrar_metricas", { area: a.area, fecha: "2026-12-03", sueno_min: 90, motivo: MOTIVO });
  const antes = (await withActor(pool, ana, (tx) => tx.query("select count(*)::int as n from ledger where area_id = $1", [a.area]))).rows[0].n;
  const v = await correr("validar_salud", { area: a.area, hoy: "2026-12-14" });
  assert.deepEqual(v.errores, []);
  assert.ok(v.avisos.some((x: any) => /86/.test(x.mensaje) && /se aleja 6 kg/.test(x.mensaje)));
  assert.ok(v.avisos.some((x: any) => /sueño del 2026-12-03/.test(x.mensaje)));
  assert.equal((await withActor(pool, ana, (tx) => tx.query("select count(*)::int as n from ledger where area_id = $1", [a.area]))).rows[0].n, antes);
});

test("«resumen_para_cita» usa 90 días por omisión, solo admite 30, 90 o 180 y no se lee desde una cuenta ajena", async () => {
  const a = await nuevaArea();
  assert.deepEqual((await correr("resumen_para_cita", { area: a.area, hoy: "2026-12-15" })).peso, null);
  await correr("registrar_peso", { area: a.area, kilos: 81, fecha: "2026-09-10", hora: "07:00", motivo: MOTIVO });
  await correr("registrar_peso", { area: a.area, kilos: 80, fecha: "2026-09-30", hora: "07:00", motivo: MOTIVO });
  const r = await correr("resumen_para_cita", { area: a.area, hoy: "2026-12-15" });
  assert.equal(r.dias, 90);
  assert.deepEqual([r.peso.registros, r.peso.primero.kg], [1, 80]);
  assert.equal((await correr("resumen_para_cita", { area: a.area, hoy: "2026-12-15", dias: 180 })).peso.registros, 2);
  await assert.rejects(correr("resumen_para_cita", { area: a.area, dias: 45 }));
  const beto: Actor = { userId: randomUUID() };
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]));
  await assert.rejects(correr("resumen_para_cita", { area: a.area }, beto), (e: any) => e.code === "sin_permiso" || e.code === "no_existe");
});
