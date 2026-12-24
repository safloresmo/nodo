import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContextoSync } from "@nodo/plugin-sdk";
import { convertirDiaDeFatSecret, convertirEntreno, convertirGrupoDeWithings, convertirRelojDeWithings, traerDeHevy, traerRelojDeWithings } from "../src/index.ts";
import { PAGINAS_POR_CORRIDA } from "../src/hevy.ts";

// Lo que cada servicio trae a Salud, como funciones puras de su respuesta, con números inventados y hechos a mano.

test("Hevy: un entrenamiento son un entrenamiento, sus ejercicios y sus series con ids estables, y la fecha es la del día vivido", () => {
  const r = convertirEntreno({
    id: "abc", title: "Pierna", start_time: "2026-12-11T03:30:00Z", end_time: "2026-12-11T04:25:00Z",
    exercises: [{ title: "Sentadilla", exercise_template_id: "T1", sets: [{ type: "warmup", weight_kg: "60", reps: 10 }, { type: "failure", weight_kg: 100, reps: 5.4, rpe: 9.5 }, { type: "dropset", weight_kg: 80, reps: 8, rpe: 8.3 }, { weight_kg: 5000 }, {}] }],
  }, "America/Mexico_City")!;
  assert.deepEqual(r.map((x) => [x.coleccion, x.id]), [["entrenos", "abc"], ["ejercicios", "abc:0"], ["series", "abc:0:0"], ["series", "abc:0:1"], ["series", "abc:0:2"]]);
  // 03:30 UTC es el 10 de diciembre a las 21:30 en la Ciudad de México; duró 55 minutos
  assert.deepEqual(r[0]!.datos, { fecha: "2026-12-10", actividad: "Pierna", tipo: "Fuerza", minutos: 55, inicio: "2026-12-11T03:30:00Z", origen: "hevy" });
  assert.deepEqual(r[0]!.huellasAnteriores, ["hevy|abc"]);
  assert.deepEqual(r[1]!.refs, { entreno: { coleccion: "entrenos", id: "abc" } });
  assert.deepEqual(r[1]!.huellasAnteriores, ["hevy|abc|0"]);
  // los números como texto valen; las repeticiones se redondean; un RPE que no es de medio punto, y un peso imposible, quedan en null
  assert.deepEqual(r[2]!.datos, { orden: 1, tipo: "calentamiento", peso_kg: 60, repeticiones: 10, rpe: null, duracion_seg: null, distancia_m: null });
  assert.deepEqual([r[3]!.datos.tipo, r[3]!.datos.repeticiones, r[3]!.datos.rpe], ["fallo", 5, 9.5]);
  assert.deepEqual([r[4]!.datos.tipo, r[4]!.datos.rpe], ["descenso", null]);
  // el entrenamiento sabe qué le toca conservar: todo lo que no esté en la lista se archiva
  assert.deepEqual(r[0]!.quita, [{ coleccion: "ejercicios", prefijo: "abc:", menos: ["abc:0"] }, { coleccion: "series", prefijo: "abc:", menos: ["abc:0:0", "abc:0:1", "abc:0:2"] }]);
  assert.equal(convertirEntreno({ title: "sin id", start_time: "2026-12-11T03:30:00Z" }, "UTC"), null);
  assert.equal(convertirEntreno({ id: "x", start_time: "no es fecha" }, "UTC"), null);
  // sin pesas, pero con duración o distancia: cardio
  const c = convertirEntreno({ id: "c1", start_time: "2026-12-11T10:00:00Z", exercises: [{ title: "Cinta", sets: [{ duration_seconds: 1500, distance_meters: 3200 }] }] }, "UTC")!;
  assert.deepEqual([c[0]!.datos.tipo, c[0]!.datos.minutos, c[2]!.datos.duracion_seg, c[2]!.datos.distancia_m], ["Cardio", null, 1500, 3200]);
});

test("Hevy: la carga inicial pide de a 6 páginas y recuerda por dónde sigue; con la carga hecha pide solo los cambios", async () => {
  const pedidas: string[] = [];
  const hacer = (posicion: unknown): ContextoSync => ({
    ajustes: {}, posicion, ahora: new Date("2026-12-14T12:00:00Z"), zona: "UTC",
    llamar: async (op, entrada) => {
      pedidas.push(`${op}:${entrada?.page}`);
      return op === "listar_entrenos" ? { page_count: 9, workouts: [] } : { page_count: 1, events: [{ type: "deleted", id: "w7" }, { type: "updated", workout: { id: "w8", start_time: "2026-12-13T10:00:00Z" } }] };
    },
  });
  const uno = await traerDeHevy(hacer(null));
  assert.equal(pedidas.length, PAGINAS_POR_CORRIDA);
  assert.deepEqual(uno.posicion, { desde: null, pagina: 7, inicio: "2026-12-14T12:00:00Z" });
  pedidas.length = 0;
  const dos = await traerDeHevy(hacer(uno.posicion));
  assert.deepEqual(pedidas, ["listar_entrenos:7", "listar_entrenos:8", "listar_entrenos:9"]);
  // acabó: desde ahora se piden solo los cambios, desde que empezó la carga
  assert.deepEqual(dos.posicion, { desde: "2026-12-14T12:00:00Z", pagina: 1 });
  pedidas.length = 0;
  const tres = await traerDeHevy(hacer(dos.posicion));
  assert.deepEqual(pedidas, ["cambios_desde:1"]);
  assert.deepEqual(tres.registros.map((r) => [r.id, r.archivado ?? false]), [["w7", true], ["w8", false]]);
});

test("Withings: cada medida de la báscula es un pesaje con su instante, su origen y su huella; la medida ajena no se trae", () => {
  // value × 10^unit: 75500 × 10^-3 = 75.5 kg; 205 × 10^-1 = 20.5 %; 155 × 10^-1 = 15.5 kg de grasa; 340 × 10^-1 = 34 de músculo
  const g = { grpid: 12345, date: Date.UTC(2026, 10, 3, 13, 15) / 1000, timezone: "America/Mexico_City", measures: [{ type: 1, value: 75500, unit: -3 }, { type: 6, value: 205, unit: -1 }, { type: 8, value: 155, unit: -1 }, { type: 76, value: 340, unit: -1 }, { type: 88, value: 30, unit: -1 }] };
  const r = convertirGrupoDeWithings(g, "UTC")!;
  assert.deepEqual([r.id, r.coleccion, r.huellasAnteriores], ["12345", "pesajes", ["withings|12345"]]);
  assert.deepEqual(r.datos, { fecha: "2026-11-03", medido_en: "2026-11-03T13:15:00Z", kilos: 75.5, grasa: 20.5, grasa_kg: 15.5, musculo: 34, agua: null, hueso: 3, origen: "withings" });
  assert.equal(convertirGrupoDeWithings({ ...g, attrib: 1 }, "UTC"), null);
  assert.equal(convertirGrupoDeWithings({ ...g, measures: [{ type: 6, value: 205, unit: -1 }] }, "UTC"), null);
  // una composición que pesa más que el cuerpo se trae sin ella, no rompe la corrida; un huso que no existe usa el de la persona
  const raro = convertirGrupoDeWithings({ ...g, timezone: "Marte/Olimpo", measures: [{ type: 1, value: 80000, unit: -3 }, { type: 8, value: 900, unit: -1 }, { type: 76, value: 500, unit: -1 }] }, "America/Mexico_City")!;
  assert.deepEqual([raro.datos.grasa_kg, raro.datos.musculo, raro.datos.kilos, raro.datos.fecha], [null, null, 80, "2026-11-03"]);
});

test("FatSecret: el día del diario es el total del día en «comidas»; el día en curso es parcial; macros que no cuadran se traen sin macros", () => {
  // FatSecret cuenta los días desde 1970-01-01: el 14 de diciembre de 2026 es el día 20 801
  const dia = (n: number, extra: object = {}) => convertirDiaDeFatSecret({ date_int: String(n), calories: "2100", protein: "120", carbohydrate: "240", fat: "70", ...extra }, "2026-12-14");
  const r = dia(20801)!;
  assert.deepEqual([r.id, r.huellasAnteriores, r.coleccion], ["2026-12-14", ["fatsecret|2026-12-14"], "comidas"]);
  assert.deepEqual(r.datos, { fecha: "2026-12-14", momento: "Día", calorias: 2100, proteina: 120, carbohidratos: 240, grasa: 70, parcial: true, origen: "fatsecret" });
  assert.equal(dia(20800)!.datos.parcial, false);
  // 4×120 + 4×240 + 9×70 = 2070; 8000 kcal está fuera de lo que explican los macros
  assert.deepEqual([dia(20800, { calories: "8000" })!.datos.calorias, dia(20800, { calories: "8000" })!.datos.proteina], [8000, null]);
  assert.equal(dia(0), null);
});

test("Reloj de Withings: actividad y sueño se juntan por día; un cero o un dato fuera de rango es null; el día en curso es parcial", () => {
  const r = convertirRelojDeWithings(
    [{ date: "2026-12-13", steps: 8421.4, calories: 412.345 }, { date: "2026-12-14", steps: 0, calories: 0 }, { date: "2026-12-12", steps: 900000, calories: "x" }, { date: "mal", steps: 5 }],
    [{ date: "2026-12-13", data: { total_sleep_time: 27000 } }, { date: "2026-12-14", data: { total_sleep_time: 25200 } }, { date: "2026-12-11", data: { total_sleep_time: 0 } }],
    "2026-12-14",
  );
  assert.deepEqual(r.map((x) => [x.id, x.coleccion, x.igualA]), [["2026-12-13", "metricas", ["fecha", "origen"]], ["2026-12-14", "metricas", ["fecha", "origen"]]]);
  assert.deepEqual(r[0]!.datos, { fecha: "2026-12-13", pasos: 8421, sueno_min: 450, energia_activa: 412.35, parcial: false, origen: "withings" });
  // solo sueño: lo demás queda null, no 0; hoy es parcial
  assert.deepEqual(r[1]!.datos, { fecha: "2026-12-14", pasos: null, sueno_min: 420, energia_activa: null, parcial: true, origen: "withings" });
});

test("Reloj de Withings: la primera vez pide 90 días, después 7; un rechazo no trae nada ni mueve la posición, para no tumbar los pesajes", async () => {
  const llamadas: [string, any][] = [];
  const ctx = (posicion: unknown, status = 0): ContextoSync => ({
    ajustes: {} as any, posicion, ahora: new Date("2026-12-14T18:00:00Z"), zona: "America/Mexico_City",
    llamar: async (op, entrada) => {
      llamadas.push([op, entrada]);
      return { status, body: op === "actividad" ? { activities: [{ date: "2026-12-14", steps: 100, calories: 5 }] } : { series: [{ date: "2026-12-14", data: { total_sleep_time: 3600 } }] } };
    },
  });
  const primera = await traerRelojDeWithings(ctx(null));
  assert.deepEqual(llamadas.map((l) => [l[0], l[1].startdateymd, l[1].enddateymd]), [["actividad", "2026-09-16", "2026-12-14"], ["sueno", "2026-09-16", "2026-12-14"]]);
  assert.deepEqual([primera.registros.length, primera.posicion], [1, { hasta: "2026-12-14" }]);
  llamadas.length = 0;
  await traerRelojDeWithings(ctx({ hasta: "2026-12-13" }));
  assert.equal(llamadas[0]![1].startdateymd, "2026-12-08");
  assert.deepEqual(await traerRelojDeWithings(ctx({ hasta: "2026-12-13" }, 293)), { registros: [] });
});

test("Reloj de Withings: sigue more/offset hasta la última página y junta los días de todas", async () => {
  const llamadas: [string, any][] = [];
  const ctx: ContextoSync = {
    ajustes: {} as any, posicion: null, ahora: new Date("2026-12-14T18:00:00Z"), zona: "America/Mexico_City",
    llamar: async (op, entrada: any) => {
      llamadas.push([op, entrada]);
      if (op === "sueno") return { status: 0, body: { series: [] } };
      return entrada.offset === 7
        ? { status: 0, body: { activities: [{ date: "2026-12-13", steps: 200, calories: 5 }], more: false } }
        : { status: 0, body: { activities: [{ date: "2026-12-12", steps: 100, calories: 5 }], more: 1, offset: 7 } };
    },
  };
  const r = await traerRelojDeWithings(ctx);
  assert.deepEqual(r.registros.map((x) => x.id), ["2026-12-12", "2026-12-13"]);
  assert.deepEqual(llamadas.filter((l) => l[0] === "actividad").map((l) => l[1].offset), [undefined, 7]);
});
