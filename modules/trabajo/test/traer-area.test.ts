import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { applyChange, createArea, createCollection, undoBatch, withActor } from "@nodo/db";
import { runAction } from "@nodo/plugin-sdk";
import { type Mundo, falla, preparar, registro } from "./ayuda.ts";

// Convertir un área genérica en la de Trabajo: la que dejó la importación de la aplicación anterior (mismas claves de
// colección y de campo: turnos como patrones de horario, bitácora de horas, ausencias, días inhábiles, pendientes y lo que
// no tiene equivalente) con datos inventados. Cada rareza tiene su registro: un patrón sin hora, un día de más de 24 horas,
// dos días con la misma entrada, uno del futuro, un festivo repetido. No toca el origen, se repite y se deshace.

let m: Mundo;
let origen = "";
const MOTIVO = "prueba";
const T = { tipo: "texto" } as const;
const N = { tipo: "numero" } as const;
const E = { tipo: "entero" } as const;
const F = { tipo: "fecha" } as const;
const B = { tipo: "booleano" } as const;

const colecciones: Record<string, Record<string, object>> = {
  pendientes: { tarea: T, estado: T, prioridad: T, limite: F, proyecto: T, notas: T },
  bitacora: { fecha: F, resumen: T, horas: N, horas_extra: N, comida: N, notas: T },
  turnos: { nombre: T, dias: T, entrada: T, salida: T, horas: N, comida: T, descanso: T, desde: F, hasta: F, notas: T },
  contactos: { nombre: T, tipo: T },
  ausencias: { tipo: T, desde: F, hasta: F, dias: E, goce: B, estado: T, notas: T },
  dias_inhabiles: { fecha: F, nombre: T, tipo: T, duracion: T, pago: T, notas: T },
  capacitacion: { nombre: T, estado: T, vence: F },
  datos: { dato: T, fecha: F, grupo: T, valor: T },
  notas: { texto: T, clase: T },
};
const filas: [string, Record<string, unknown>, string][] = [
  ["turnos", { nombre: "Nocturno", dias: "lunes a sábado", entrada: "23:00", salida: "06:00", horas: 7, comida: "01:00", descanso: "domingo", desde: "2026-11-02" }, "yo|registros|t1"],
  ["turnos", { nombre: "Roto", dias: "lunes", entrada: "", salida: "06:00" }, "yo|registros|t2"],
  ["bitacora", { fecha: "2026-11-03", resumen: "Turno normal", horas: 7, horas_extra: 1.5, comida: 30 }, "yo|registros|b1"],
  ["bitacora", { fecha: "2026-11-04", horas: 8, comida: 30 }, "yo|registros|b2"],
  ["bitacora", { fecha: "2026-11-04", horas: 8, comida: 30 }, "yo|registros|b3"],
  ["bitacora", { fecha: "2026-11-05", resumen: "sin horas" }, "yo|registros|b4"],
  ["bitacora", { fecha: "2026-11-06", horas: 30 }, "yo|registros|b5"],
  ["bitacora", { fecha: "2999-01-01", horas: 8 }, "yo|registros|b6"],
  ["bitacora", { fecha: "2026-11-08", horas: 6 }, "yo|registros|b7"],
  ["ausencias", { tipo: "Vacaciones", desde: "2026-12-21", hasta: "2026-12-23", dias: 3, goce: true, estado: "Aprobada" }, "yo|registros|a1"],
  ["ausencias", { tipo: "Defunción de familiar", desde: "2026-11-10", hasta: "2026-11-10", estado: "Tomada" }, "yo|registros|a2"],
  ["ausencias", { tipo: "Permiso", hasta: "2026-11-12" }, "yo|registros|a3"],
  ["dias_inhabiles", { fecha: "2026-12-25", nombre: "Navidad", tipo: "Obligatorio por ley", duracion: "Día completo" }, "yo|registros|d1"],
  ["dias_inhabiles", { fecha: "2026-12-24", nombre: "Nochebuena", tipo: "De la empresa", duracion: "Medio día" }, "yo|registros|d2"],
  ["dias_inhabiles", { fecha: "2026-12-31", nombre: "Paro", tipo: "Paro de planta" }, "yo|registros|d3"],
  ["dias_inhabiles", { fecha: "2026-12-25", nombre: "Navidad repetida", tipo: "De la empresa" }, "yo|registros|d4"],
  ["pendientes", { tarea: "Revisar el contrato", estado: "Por hacer", prioridad: "Alta", limite: "2026-12-20", proyecto: "Local nuevo" }, "yo|registros|p1"],
  ["pendientes", { tarea: "Pedir credencial", estado: "Hecho" }, "yo|registros|p2"],
  ["pendientes", { estado: "Por hacer" }, "yo|registros|p3"],
  ["contactos", { nombre: "Persona Uno", tipo: "Jefe" }, "yo|registros|c1"],
  ["contactos", { nombre: "Persona Dos", tipo: "Compañero" }, "yo|registros|c2"],
  ["capacitacion", { nombre: "Seguridad en el trabajo", estado: "Listo", vence: "2027-12-02" }, "yo|registros|k1"],
  ["datos", { dato: "Fecha de ingreso", fecha: "2024-12-01", grupo: "Empleo" }, "yo|registros|x1"],
  ["notas", { texto: "una nota", clase: "observacion" }, "yo|registros|n1"],
];

const conteo = (area: string) => withActor(m.pool, m.ana, async (tx) => ({ vivos: (await tx.query("select count(*)::int as n from records where area_id = $1 and not archived", [area])).rows[0].n, libro: (await tx.query("select count(*)::int as n from ledger where area_id = $1", [area])).rows[0].n }));
const nuevos = (r: any) => Object.fromEntries(Object.entries<any>(r.traidos).map(([k, v]) => [k, v.nuevos]));

before(async () => {
  m = await preparar();
  await withActor(m.pool, m.ana, async (tx) => {
    // el área que dejó la importación: módulo «trabajo» por su nombre, colecciones genéricas (sin dueño de módulo)
    origen = (await createArea(tx, { workspaceId: m.espacio, name: "Trabajo", module: "trabajo", reason: "importación" })).id;
    const ids: Record<string, string> = {};
    for (const [clave, campos] of Object.entries(colecciones)) if (clave !== "notas") ids[clave] = (await createCollection(tx, { areaId: origen, key: clave, name: clave, schema: { campos, orden: Object.keys(campos) } as never, reason: "importación" })).id;
    const notas = (await tx.query("select id from collections where area_id = $1 and key = 'notas'", [origen])).rows[0]?.id;
    for (const [clave, data, huella] of filas) await applyChange(tx, { collectionId: clave === "notas" ? notas : ids[clave]!, change: { kind: "create", data: data as never }, reason: "importación", fingerprint: huella, unit: "centavos" });
  });
});
after(() => m?.cerrar());

test("la prueba cuenta lo que traería y no escribe nada", async () => {
  const antes = await conteo(m.area);
  const r = await m.correr(m.ana, "traer_a_trabajo", { origen, motivo: MOTIVO, prueba: true });
  assert.equal(r.prueba, true);
  assert.ok(r.traidos.turnos.nuevos > 0);
  assert.deepEqual(await conteo(m.area), antes);
});

test("convierte cada colección con su huella de origen y cuenta, con la regla, lo que la base rechazó", async () => {
  const antesOrigen = await conteo(origen);
  const r = await m.correr(m.ana, "traer_a_trabajo", { origen, motivo: "traigo mi historial" });
  assert.equal(r.lotes.length, 1);
  assert.deepEqual(nuevos(r), { empleos: 1, horarios: 1, turnos: 3, ausencias: 2, festivos: 3, proyectos: 1, tareas: 2 });
  const omitido = (coleccion: string, re: RegExp) => r.omitidos.find((o: any) => o.coleccion === coleccion && re.test(o.motivo));
  assert.ok(omitido("turnos", /sin entrada o salida/));
  assert.ok(omitido("bitacora", /^sin horas$/));
  assert.ok(omitido("bitacora", /más de 24 horas/));
  assert.ok(omitido("bitacora", /se encima/), "dos días con la misma entrada");
  assert.ok(omitido("bitacora", /futuro/), "un día del futuro no es trabajado");
  assert.ok(omitido("ausencias", /sin fecha/));
  assert.ok(omitido("dias_inhabiles", /festivo/), "el festivo repetido");
  assert.ok(omitido("pendientes", /sin nombre/));
  assert.equal(omitido("contactos", /sin equivalente/).n, 2);
  assert.equal(omitido("capacitacion", /sin equivalente/).n, 1);
  assert.ok(r.avisos.some((a: string) => /hora estimada/.test(a)));
  assert.ok(r.avisos.some((a: string) => /sin tarifa|no tiene tarifa/.test(a)));
  assert.ok(r.avisos.some((a: string) => /notas/.test(a)));

  // el empleo nace con el nombre del área y su fecha de ingreso; el patrón es un horario de noche
  const [empleo] = await m.registrosDe("empleos");
  assert.deepEqual([empleo.data.nombre, empleo.data.moneda, empleo.data.ingreso], ["Trabajo", "MXN", "2024-12-01"]);
  const [horario] = await m.registrosDe("horarios");
  assert.deepEqual([horario.data.dias, horario.data.entrada, horario.data.salida, horario.data.desde], [["lunes", "martes", "miércoles", "jueves", "viernes", "sábado"], "23:00", "06:00", "2026-11-02"]);
  // 7 h + 1.5 h extra + 30 min de comida = 9 h en el lugar desde las 23:00 (05:00 UTC): hora estimada, del horario de ese día
  const turnos = await m.registrosDe("turnos");
  const b1 = turnos.find((t) => t.data.fecha === "2026-11-03");
  assert.deepEqual([b1.data.entrada, b1.data.salida, b1.data.descanso_min, b1.data.hora_estimada, b1.data.origen, b1.data.estado], ["2026-11-04T05:00:00Z", "2026-11-04T14:00:00Z", 30, true, "importado", "Trabajado"]);
  assert.equal(b1.data.nota, "Turno normal");
  // el domingo no está en el horario: sin entrada conocida, las 08:00 de México
  assert.equal(turnos.find((t) => t.data.fecha === "2026-11-08").data.entrada, "2026-11-08T14:00:00Z");
  // los nombres de «yo» se traducen: un permiso por defunción es un permiso, el paro de planta es de la empresa, y medio día es medio día
  const aus = await m.registrosDe("ausencias");
  assert.deepEqual(aus.map((a) => [a.data.tipo, a.data.estado]).sort(), [["Permiso", "Tomada"], ["Vacaciones", "Aprobada"]]);
  const fest = await m.registrosDe("festivos");
  assert.deepEqual(fest.map((f) => [f.data.fecha, f.data.tipo, f.data.medio_dia]).sort(), [["2026-12-24", "De la empresa", true], ["2026-12-25", "Obligatorio por ley", false], ["2026-12-31", "De la empresa", false]]);
  // los pendientes pasan a tareas, el pendiente «Hecho» a «Hecha» y el proyecto de texto a un proyecto de verdad
  const tareas = await m.registrosDe("tareas");
  assert.deepEqual(tareas.map((t) => [t.data.tarea, t.data.estado, t.data.prioridad, t.data.vence]).sort(), [["Pedir credencial", "Hecha", null, null], ["Revisar el contrato", "Por hacer", "Alta", "2026-12-20"]]);
  assert.equal((await m.registrosDe("proyectos"))[0].data.nombre, "Local nuevo");
  assert.equal(tareas.find((t) => t.data.tarea === "Revisar el contrato").data.proyecto, (await m.registrosDe("proyectos"))[0].id);
  // los días libres y vacaciones traídos salen en el calendario con su tipo, y el tablero no tiene tarjeta de próximos días de descanso
  const tablero = (await m.sql("select id, definition::text as texto from dashboards where area_id = $1 and name = 'Calendario'", [m.area]))[0];
  assert.doesNotMatch(tablero.texto, /[Pp]róximos (días|festivos)|días de descanso/);
  const pide = async (desde: string, hasta: string) => ((await runAction(m.pool, registro, m.ana, "trabajo.ver_tablero_trabajo", { tablero: tablero.id, ahora: "2026-12-15T18:00:00Z", calendario: { bloque: "calendario", desde, hasta } })) as any).datos.calendario;
  // los días del horario sin fichar salen solos «según tu horario»: aquí solo importan los traídos
  const sinSupuestos = (e: any) => !/según tu horario/.test(e.titulo);
  const diciembre = await pide("2026-11-30", "2027-01-03");
  assert.deepEqual(diciembre.eventos.filter(sinSupuestos).map((e: any) => [e.fecha, e.hasta, e.categoria]), [["2026-12-21", "2026-12-23", "Vacaciones"], ["2026-12-24", undefined, "Descanso o festivo"], ["2026-12-25", undefined, "Descanso o festivo"], ["2026-12-31", undefined, "Descanso o festivo"]]);
  assert.deepEqual(diciembre.categorias.filter((c: any) => c.nombre !== "Por horas"), [{ nombre: "Vacaciones", clase: 4 }, { nombre: "Descanso o festivo", clase: 5 }]);
  assert.match(diciembre.eventos.filter(sinSupuestos)[1].titulo, /Nochebuena \(medio día\)/);
  const noviembre = await pide("2026-11-01", "2026-11-30");
  assert.deepEqual(noviembre.eventos.filter(sinSupuestos).map((e: any) => [e.fecha, e.categoria]), [["2026-11-03", "Día completo"], ["2026-11-04", "Día completo"], ["2026-11-08", "Por horas"], ["2026-11-10", "Permiso o incapacidad"]]);
  // cada registro conserva su huella de origen y el origen no cambió
  const huellas = await m.sql("select fingerprint from records where collection_id = $1 and not archived order by fingerprint", [m.cols.turnos]);
  assert.deepEqual(huellas.map((h) => h.fingerprint), ["trabajo|yo|registros|b1", "trabajo|yo|registros|b2", "trabajo|yo|registros|b7"]);
  assert.deepEqual(await conteo(origen), antesOrigen);
  // lo traído se calcula: el resumen y los tableros funcionan con ello
  const res = await m.correr(m.ana, "resumen_trabajo", { campos: ["totales", "empleos"] });
  assert.equal(res.empleos.length, 1);
  for (const t of m.tableros) assert.deepEqual(Object.entries(((await runAction(m.pool, registro, m.ana, "trabajo.ver_tablero_trabajo", { tablero: t })) as any).datos).filter(([, x]: any) => x.estado !== "ok"), []);
});

test("repetirla no duplica nada, y deshacerla archiva lo que trajo y deja volver a traerlo", async () => {
  const antes = await conteo(m.area);
  const otra = await m.correr(m.ana, "traer_a_trabajo", { origen, motivo: "otra vez" });
  assert.ok(Object.values<any>(otra.traidos).every((t) => t.nuevos === 0), JSON.stringify(otra.traidos));
  assert.equal(otra.traidos.turnos.repetidos, 3);
  assert.deepEqual((await conteo(m.area)).vivos, antes.vivos);
  assert.equal((await m.registrosDe("empleos")).length, 1, "el empleo no se duplica");

  // el lote de la primera corrida deshace todo lo que trajo
  const lote = (await m.sql("select distinct batch from ledger where area_id = $1 and batch is not null and action = 'create' and target_type = 'record' order by batch", [m.area])).map((l) => l.batch)[0];
  await withActor(m.pool, m.ana, (tx) => undoBatch(tx, lote, "deshago la importación"));
  const vivos = await m.sql("select c.key, count(*)::int as n from records r join collections c on c.id = r.collection_id where r.area_id = $1 and not r.archived and c.key not in ('notas', 'tipos_de_concepto') group by c.key", [m.area]);
  assert.deepEqual(vivos, []);
  const de_nuevo = await m.correr(m.ana, "traer_a_trabajo", { origen, motivo: "la traigo otra vez" });
  assert.deepEqual(nuevos(de_nuevo), { empleos: 1, horarios: 1, turnos: 3, ausencias: 2, festivos: 3, proyectos: 1, tareas: 2 });
});

test("no se trae un área a sí misma ni se convierte una que ya es de Trabajo; quien solo lee no trae", async () => {
  await assert.rejects(m.correr(m.ana, "traer_a_trabajo", { origen: m.area, motivo: MOTIVO }), falla("invalido", /misma área/));
  const otraDelModulo = (await runAction(m.pool, registro, m.ana, "trabajo.crear_trabajo", { espacio: m.espacio, nombre: "Otra", motivo: MOTIVO })) as any;
  await assert.rejects(m.correr(m.ana, "traer_a_trabajo", { origen: otraDelModulo.area, motivo: MOTIVO }), falla("invalido", /ya es un área de Trabajo/));
  await assert.rejects(m.correr(m.carla, "traer_a_trabajo", { origen, motivo: MOTIVO }), falla("sin_permiso"));
});
