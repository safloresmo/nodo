import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { applyChange, withActor } from "@nodo/db";
import { runAction } from "@nodo/plugin-sdk";
import { type Mundo, falla, preparar, registro } from "./ayuda.ts";

// Lo que la base impone por cualquier vía de escritura (migración 0021), con SQL directo: ni la acción ni la web pueden saltarlo.
// Y las dos partes del módulo, que se activan por separado.

let m: Mundo;
let empleo = "";
const MOTIVO = "prueba";

const crudo = (clave: string, data: object) => m.sql("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [m.espacio, m.area, m.cols[clave], JSON.stringify(data), m.ana.userId]);
const turno = (extra: object = {}) => ({ empleo, fecha: "2025-01-06", entrada: "2025-01-06T14:00:00Z", salida: "2025-01-06T22:00:00Z", descanso_min: 0, estado: "Trabajado", moneda: "MXN", ...extra });

before(async () => {
  m = await preparar(["turnos"]);
  empleo = (await m.correr(m.ana, "definir_empleo", { nombre: "Planta", moneda: "MXN", periodo_pago: "Catorcenal", ancla_pago: "2025-01-03", motivo: MOTIVO })).empleo;
});
after(() => m?.cerrar());

test("un turno: la salida es posterior a la entrada, dura a lo más 24 horas y el descanso no lo cubre", async () => {
  await assert.rejects(crudo("turnos", turno({ salida: "2025-01-06T14:00:00Z" })), /posterior/);
  await assert.rejects(crudo("turnos", turno({ salida: "2025-01-06T10:00:00Z" })), /posterior/);
  await assert.rejects(crudo("turnos", turno({ salida: "2025-01-07T14:30:00Z" })), /24 horas/);
  await assert.rejects(crudo("turnos", turno({ descanso_min: 480 })), /descanso/);
  await assert.rejects(crudo("turnos", turno({ entrada: "ayer a las ocho" })), /UTC/);
  await assert.rejects(crudo("turnos", turno({ fecha: "2025-02-20" })), /no cae en la fecha/);
  await assert.rejects(crudo("turnos", turno({ estado: "Hecho" })), /estado/);
  await assert.rejects(crudo("turnos", turno({ fecha: "2999-01-06", entrada: "2999-01-06T14:00:00Z", salida: "2999-01-06T22:00:00Z" })), /futuro/);
  // uno programado del futuro sí
  assert.equal((await crudo("turnos", turno({ fecha: "2999-01-06", entrada: "2999-01-06T14:00:00Z", salida: "2999-01-06T22:00:00Z", estado: "Programado" }))).length, 1);
});

test("dinero: centavos enteros y en la moneda del empleo, también en un turno, una tarifa y un pago", async () => {
  await assert.rejects(crudo("turnos", turno({ propinas: 12.5 })), /centavos/);
  await assert.rejects(crudo("turnos", turno({ propinas: -5 })), /centavos/);
  await assert.rejects(crudo("turnos", turno({ bono: "50" })), /centavos/);
  await assert.rejects(crudo("turnos", turno({ moneda: "USD" })), /moneda/);
  await assert.rejects(crudo("tarifas", { empleo, desde: "2025-01-01", por_hora: 0, moneda: "MXN" }), /centavos/);
  await assert.rejects(crudo("tarifas", { empleo, desde: "2025-01-01", por_hora: 100.5, moneda: "MXN" }), /centavos/);
  await assert.rejects(crudo("tarifas", { empleo, desde: "2025-01-01", por_hora: 10000, moneda: "USD" }), /moneda/);
  await assert.rejects(crudo("pagos", { empleo, fecha: "2025-01-10", monto: 0, moneda: "MXN" }), /centavos/);
  await assert.rejects(crudo("pagos", { empleo, fecha: "2025-01-10", monto: 1000, descuentos: 1.5, moneda: "MXN" }), /centavos/);
  await assert.rejects(crudo("pagos", { empleo, fecha: "2025-01-10", monto: 1000, moneda: "MXN", periodo_desde: "2025-01-10", periodo_hasta: "2025-01-01" }), /antes de empezar/);
  await assert.rejects(crudo("pagos", { empleo, fecha: "2999-01-10", monto: 1000, moneda: "MXN" }), /futuro/);
  // la moneda de un empleo no cambia con registros que la usan
  await crudo("turnos", turno());
  await assert.rejects(m.correr(m.ana, "definir_empleo", { empleo: "Planta", moneda: "USD", motivo: MOTIVO }), falla("invalido", /su moneda no cambia/));
});

test("un turno no se encima con otro del mismo empleo; uno cancelado no cuenta, y no hay dos abiertos", async () => {
  await assert.rejects(crudo("turnos", turno({ entrada: "2025-01-06T20:00:00Z", salida: "2025-01-07T02:00:00Z" })), /se encima/);
  // pegado, sí: lo que termina cuando otro empieza no se encima
  const pegado = await crudo("turnos", turno({ fecha: "2025-01-06", entrada: "2025-01-06T22:00:00Z", salida: "2025-01-07T04:00:00Z" }));
  assert.equal(pegado.length, 1);
  // otro empleo, mismas horas: bien
  const otro = (await m.correr(m.ana, "definir_empleo", { nombre: "Segundo", moneda: "MXN", motivo: MOTIVO })).empleo;
  assert.equal((await crudo("turnos", turno({ empleo: otro }))).length, 1);
  // cancelado: no choca, y volverlo a poner sí lo revisa
  const cancelado = (await crudo("turnos", turno({ estado: "Cancelado", entrada: "2025-01-06T15:00:00Z", salida: "2025-01-06T16:00:00Z" })))[0].id;
  await assert.rejects(m.sql("update records set data = jsonb_set(data, '{estado}', '\"Trabajado\"') where id = $1", [cancelado]), /se encima/);
  // dos abiertos del mismo empleo
  await crudo("turnos", turno({ fecha: "2025-02-03", entrada: "2025-02-03T14:00:00Z", salida: null }));
  await assert.rejects(crudo("turnos", turno({ fecha: "2025-02-10", entrada: "2025-02-10T14:00:00Z", salida: null })), /turno abierto/);
  // uno abierto solo puede ser trabajado
  await assert.rejects(crudo("turnos", turno({ fecha: "2025-03-03", entrada: "2025-03-03T14:00:00Z", salida: null, estado: "Programado" })), /abierto/);
});

test("una tarifa vigente por fecha: dos del mismo empleo no se encimen, pero un empleo distinto sí tiene la suya", async () => {
  await crudo("tarifas", { empleo, desde: "2025-01-01", hasta: "2025-06-30", por_hora: 10000, moneda: "MXN" });
  await assert.rejects(crudo("tarifas", { empleo, desde: "2025-06-30", por_hora: 11000, moneda: "MXN" }), /otra tarifa vigente/);
  await assert.rejects(crudo("tarifas", { empleo, desde: "2024-12-01", hasta: "2025-01-01", por_hora: 11000, moneda: "MXN" }), /otra tarifa vigente/);
  await assert.rejects(crudo("tarifas", { empleo, desde: "2025-08-01", hasta: "2025-07-01", por_hora: 11000, moneda: "MXN" }), /antes de empezar/);
  assert.equal((await crudo("tarifas", { empleo, desde: "2025-07-01", por_hora: 11000, moneda: "MXN" })).length, 1);
  // la última queda abierta: otra que cubra su rango sin fin no cabe
  await assert.rejects(crudo("tarifas", { empleo, desde: "2030-01-01", por_hora: 12000, moneda: "MXN" }), /otra tarifa vigente/);
});

test("las reglas de horas extra: tramos que no se pisan, multiplicador mayor que uno y recargos completos", async () => {
  const doble = { empleo, nombre: "Doble", tipo: "Horas extra de la semana", desde_horas: 48, hasta_horas: 57, multiplicador: 2 };
  await crudo("reglas", doble);
  await assert.rejects(crudo("reglas", { ...doble, nombre: "Pisa", desde_horas: 50, hasta_horas: null }), /ya hay un tramo/);
  // pegado y de otro tipo o con otras fechas sí
  await crudo("reglas", { ...doble, nombre: "Triple", desde_horas: 57, hasta_horas: null, multiplicador: 3 });
  await crudo("reglas", { ...doble, nombre: "Del día", tipo: "Horas extra del día", desde_horas: 8, hasta_horas: 12 });
  await crudo("reglas", { ...doble, nombre: "Otro año", vigente_desde: "2030-01-01" , desde_horas: 40, hasta_horas: 48 });
  await assert.rejects(crudo("reglas", { ...doble, nombre: "Uno", desde_horas: 1, hasta_horas: 2, multiplicador: 1 }), /más de una vez/);
  await assert.rejects(crudo("reglas", { ...doble, nombre: "Sin inicio", desde_horas: null, hasta_horas: 5 }), /empiezan/);
  await assert.rejects(crudo("reglas", { ...doble, nombre: "Al revés", desde_horas: 10, hasta_horas: 9, multiplicador: 2 }), /termina después/);
  await assert.rejects(crudo("reglas", { empleo, nombre: "x", tipo: "Quincena doble", recargo: 10 }), /no existe/);
  await assert.rejects(crudo("reglas", { empleo, nombre: "Recargo vacío", tipo: "Recargo por día festivo" }), /por ciento/);
  await assert.rejects(crudo("reglas", { empleo, nombre: "Noche", tipo: "Recargo nocturno", recargo: 25, desde_hora: "22:00", hasta_hora: "22:00" }), /nocturno/);
  await assert.rejects(crudo("reglas", { empleo, nombre: "Domingo", tipo: "Recargo por día de la semana", recargo: 25, dias: ["domingo", "caturdia"] }), /qué días/);
  await crudo("reglas", { empleo, nombre: "Domingo", tipo: "Recargo por día de la semana", recargo: 25, dias: ["domingo", "sábado"] });
});

test("horarios, ausencias, festivos y empleos: lo que no cuadra no entra", async () => {
  await assert.rejects(crudo("horarios", { empleo, nombre: "x", dias: ["lunes"], entrada: "8:00", salida: "16:00" }), /HH:MM/);
  await assert.rejects(crudo("horarios", { empleo, nombre: "x", dias: ["lunes"], entrada: "08:00", salida: "08:00" }), /la misma/);
  await assert.rejects(crudo("horarios", { empleo, nombre: "x", dias: [], entrada: "08:00", salida: "16:00" }), /qué días/);
  await assert.rejects(crudo("ausencias", { tipo: "Vacaciones", desde: "2025-05-10", hasta: "2025-05-09" }), /mismo día en que empieza o después/);
  await assert.rejects(crudo("ausencias", { tipo: "Vacaciones", desde: "2025-05-10", hasta: "2025-05-12", dias: 9 }), /no caben/);
  await crudo("festivos", { fecha: "2025-12-25", nombre: "Navidad" });
  await assert.rejects(crudo("festivos", { fecha: "2025-12-25", nombre: "Otra vez" }), /ya hay un día festivo/);
  await crudo("festivos", { empleo, fecha: "2025-12-25", nombre: "Navidad de la planta" });
  await assert.rejects(crudo("empleos", { nombre: "Raro", moneda: "EUR" }), /MXN o USD/);
  await assert.rejects(crudo("empleos", { nombre: "Raro", moneda: "MXN", periodo_pago: "Catorcenal" }), /catorcenal necesita/);
  await assert.rejects(crudo("empleos", { nombre: "Raro", moneda: "MXN", periodo_pago: "Cada luna" }), /periodo de pago/);
  await assert.rejects(crudo("empleos", { nombre: "Raro", moneda: "MXN", ingreso: "2025-05-01", hasta: "2025-04-01" }), /antes de entrar/);
});

test("un empleo no se archiva con turnos o tarifas vivos", async () => {
  const lista = await m.registrosDe("empleos");
  const e = lista.find((x) => x.id === empleo)!;
  await assert.rejects(withActor(m.pool, m.ana, (tx) => applyChange(tx, { collectionId: m.cols.empleos!, recordId: e.id, change: { kind: "archive", version: e.version }, reason: MOTIVO })), falla("invalido", /aún tiene/));
  // uno sin nada sí
  const sinNada = (await m.correr(m.ana, "definir_empleo", { nombre: "Efímero", moneda: "MXN", motivo: MOTIVO })).empleo;
  const reg = (await m.registrosDe("empleos")).find((x) => x.id === sinNada)!;
  await withActor(m.pool, m.ana, (tx) => applyChange(tx, { collectionId: m.cols.empleos!, recordId: sinNada, change: { kind: "archive", version: reg.version }, reason: MOTIVO }));
});

test("las dos partes se activan por separado: sin tareas, la acción lo dice; activar la parte es repetible y no toca lo que hay", async () => {
  assert.equal("tareas" in m.cols, false);
  await assert.rejects(m.correr(m.ana, "anadir_tarea", { tarea: "x", motivo: MOTIVO }), falla("invalido", /no tiene activada la parte de tareas/));
  assert.equal((await m.correr(m.ana, "resumen_trabajo", { campos: ["tareas"] })).tareas, null);
  const antes = (await m.sql("select count(*)::int as n from records where area_id = $1", [m.area]))[0].n;
  const a = await m.correr(m.ana, "activar_parte", { parte: "tareas", motivo: MOTIVO });
  assert.deepEqual([a.ya_activa, Object.keys(a.colecciones).sort(), a.tableros.length], [false, ["proyectos", "tareas"], 1]);
  assert.equal((await m.correr(m.ana, "activar_parte", { parte: "tareas", motivo: MOTIVO })).ya_activa, true);
  assert.equal((await m.sql("select count(*)::int as n from records where area_id = $1", [m.area]))[0].n, antes);
  assert.deepEqual((await m.sql("select name from dashboards where area_id = $1", [m.area])).map((t) => t.name).sort(), ["Calendario", "Horas y pago", "Hoy", "Tareas"]);
  assert.equal((await m.correr(m.ana, "resumen_trabajo", { campos: ["tareas"] })).tareas.abiertas, 0);
  assert.ok(await m.correr(m.ana, "anadir_tarea", { tarea: "Ya sí", motivo: MOTIVO }));
  // y un área solo de tareas: sin empleos, sin turnos, y lo suyo se calcula
  const solo = (await runAction(m.pool, registro, m.ana, "trabajo.crear_trabajo", { espacio: m.espacio, nombre: "Solo tareas", partes: ["tareas"], motivo: MOTIVO })) as any;
  assert.deepEqual(Object.keys(solo.colecciones).sort(), ["proyectos", "tareas"]);
  assert.equal(solo.tableros.length, 1);
  const r = (await runAction(m.pool, registro, m.ana, "trabajo.resumen_trabajo", { area: solo.area })) as any;
  assert.deepEqual([r.partes, r.empleos], [{ turnos: false, tareas: true, nomina: false }, []]);
  const v = (await runAction(m.pool, registro, m.ana, "trabajo.ver_tablero_trabajo", { tablero: solo.tableros[0] })) as any;
  assert.deepEqual(Object.entries(v.datos).filter(([, x]: any) => x.estado !== "ok"), []);
  await assert.rejects(runAction(m.pool, registro, m.ana, "trabajo.registrar_turno", { area: solo.area, entrada: "08:00", salida: "16:00", motivo: MOTIVO }), falla("no_existe"));
});
