import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, applyChange, undoBatch, withActor } from "@nodo/db";
import { aprobarSolicitud, runAction, solicitudesPendientes } from "@nodo/plugin-sdk";
import { aInstante, sumarDias } from "../src/calculos.ts";
import { avisosTrabajo } from "../src/avisos.ts";
import { HOY, type Mundo, Z, d, falla, preparar, registro } from "./ayuda.ts";

// Trabajo con Postgres real y cifras hechas a mano: una semana de 60 horas con horas extra, cobros con confirmación, fichar
// con un toque (también dos toques a la vez), el próximo turno, avisos, tableros y la matriz de quién puede qué.

let m: Mundo;
let agente: Actor;
const AHORA = aInstante(d(2), "12:00", Z); // el miércoles de esta semana, a las 12:00 en México
const hace = (ms: number) => new Date(Date.now() - ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const en = (ms: number) => new Date(Date.now() + ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const MOTIVO = "prueba";

before(async () => {
  m = await preparar();
  agente = await withActor(m.pool, m.ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'agente', 'llave', $2, 'nodo_xxxxx') returning id", [m.ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [k, m.area, m.espacio]);
    return { userId: m.ana.userId, keyId: k as string };
  });
});
after(() => m?.cerrar());

test("el empleo y sus tarifas: una vigente por fecha, la nueva cierra la anterior y toda tarifa pide confirmación", async () => {
  const e = await m.correr(m.ana, "definir_empleo", { nombre: "Restaurante", moneda: "MXN", periodo_pago: "Semanal", dias_para_pago: 5, ingreso: "2024-12-01", motivo: MOTIVO });
  assert.equal(e.creado, true);
  await assert.rejects(m.correr(m.ana, "definir_tarifa", { por_hora: "100.00", desde: "2026-01-01", motivo: MOTIVO }), falla("invalido", /pide confirmación/));
  const t1 = await m.confirmada(m.ana, "definir_tarifa", { por_hora: "100.00", desde: "2026-01-01", motivo: MOTIVO });
  assert.deepEqual([t1.cerro, t1.por_hora], [null, "100.00"]);
  const t2 = await m.confirmada(m.ana, "definir_tarifa", { por_hora: "120.00", desde: d(0), motivo: MOTIVO });
  assert.equal(t2.cerro, t1.tarifa);
  const filas = await m.registrosDe("tarifas");
  assert.deepEqual(filas.map((f) => [f.data.desde, f.data.hasta, f.data.por_hora]), [["2026-01-01", d(-1), 10000], [d(0), null, 12000]]);
  // una tarifa que empieza antes de la vigente no se acomoda sola
  await assert.rejects(m.confirmada(m.ana, "definir_tarifa", { por_hora: "90.00", desde: d(-3), motivo: MOTIVO }), falla("invalido", /ya hay una tarifa que empieza/));
  // y por la vía genérica la base tampoco deja dos vigentes el mismo día
  const generica = withActor(m.pool, m.ana, (tx) => applyChange(tx, { collectionId: m.cols.tarifas!, change: { kind: "create", data: { empleo: e.empleo, desde: d(-2), hasta: d(3), por_hora: 5000, moneda: "MXN" } }, reason: MOTIVO, unit: "centavos" }));
  await assert.rejects(generica, falla("invalido", /otra tarifa vigente/));
});

test("las reglas de horas extra: tramos que no se pisan y recargos que dicen sus días", async () => {
  const doble = await m.correr(m.ana, "definir_regla_de_horas", { nombre: "Doble", tipo: "Horas extra de la semana", desde_horas: 48, hasta_horas: 57, multiplicador: 2, motivo: MOTIVO });
  assert.equal(doble.creada, true);
  await m.correr(m.ana, "definir_regla_de_horas", { nombre: "Triple", tipo: "Horas extra de la semana", desde_horas: 57, multiplicador: 3, motivo: MOTIVO });
  await assert.rejects(m.correr(m.ana, "definir_regla_de_horas", { nombre: "Cruza", tipo: "Horas extra de la semana", desde_horas: 50, hasta_horas: 60, multiplicador: 2.5, motivo: MOTIVO }), falla("invalido", /ya hay un tramo/));
  await assert.rejects(m.correr(m.ana, "definir_regla_de_horas", { nombre: "Uno", tipo: "Horas extra del día", desde_horas: 8, multiplicador: 1, motivo: MOTIVO }), falla("invalido", /más de una vez/));
  await assert.rejects(m.correr(m.ana, "definir_regla_de_horas", { nombre: "Domingo", tipo: "Recargo por día de la semana", recargo: 25, motivo: MOTIVO }), falla("invalido", /qué días/));
  // cambiar el tramo existente no choca consigo mismo
  const c = await m.correr(m.ana, "definir_regla_de_horas", { regla: doble.regla, hasta_horas: 56, motivo: MOTIVO });
  assert.equal(c.creada, false);
  await m.correr(m.ana, "definir_regla_de_horas", { regla: doble.regla, hasta_horas: 57, motivo: MOTIVO });
});

test("plan 5.9: una semana de 60 horas a 100.00 con tramos al doble y al triple da 9 dobles, 3 triples y 2,700.00 en el último turno", async () => {
  const respuestas = [];
  for (const dia of [-7, -6, -5, -4, -3]) respuestas.push(await m.correr(m.ana, "registrar_turno", { fecha: d(dia), entrada: "08:00", salida: "20:00", motivo: MOTIVO }));
  assert.deepEqual(respuestas.map((r) => r.horas), [12, 12, 12, 12, 12]);
  assert.deepEqual(respuestas.map((r) => r.ganado), ["1200.00", "1200.00", "1200.00", "1200.00", "2700.00"]);
  const r = await m.correr(m.ana, "resumen_trabajo", { ahora: AHORA });
  const e = r.empleos[0];
  const semana = e.periodos.find((p: any) => p.desde === d(-7));
  assert.deepEqual([semana.horas, semana.ganado, semana.cobrado, semana.falta, semana.estado], [60, "7500.00", "0.00", "7500.00", "Por cobrar"]);
  assert.deepEqual([r.totales.te_deben, e.promedio_hora_real, r.estimado], ["7500.00", "125.00", true]);
});

test("un turno que la base o la acción rechazan dice por qué y no deja nada", async () => {
  const antes = (await m.registrosDe("turnos")).length;
  await assert.rejects(m.correr(m.ana, "registrar_turno", { fecha: d(-7), entrada: "10:00", salida: "12:00", motivo: MOTIVO }), falla("invalido", /se encima/));
  await assert.rejects(m.correr(m.ana, "registrar_turno", { entrada: "2025-03-03T15:00:00Z", salida: "2025-03-03T14:00:00Z", motivo: MOTIVO }), falla("invalido", /posterior/));
  await assert.rejects(m.correr(m.ana, "registrar_turno", { entrada: "2025-03-03T08:00:00Z", salida: "2025-03-04T10:00:00Z", motivo: MOTIVO }), falla("invalido", /24 horas/));
  await assert.rejects(m.correr(m.ana, "registrar_turno", { fecha: d(-40), entrada: "08:00", salida: "09:00", descanso_min: 60, motivo: MOTIVO }), falla("invalido", /descanso/));
  await assert.rejects(m.correr(m.ana, "registrar_turno", { fecha: d(40), entrada: "08:00", salida: "16:00", motivo: MOTIVO }), falla("invalido", /futuro/));
  await assert.rejects(m.correr(m.ana, "registrar_turno", { fecha: d(-40), entrada: "08:00", salida: "12:00", propinas: "doce", motivo: MOTIVO }), falla("invalido", /propinas/));
  assert.equal((await m.registrosDe("turnos")).length, antes);
  // lo que cruza la medianoche: de 22:00 a 06:00 es del día en que empieza
  const noche = await m.correr(m.ana, "registrar_turno", { fecha: d(-20), entrada: "22:00", salida: "06:00", propinas: "80.00", motivo: MOTIVO });
  assert.equal(noche.horas, 8);
  assert.equal(noche.salida, aInstante(sumarDias(d(-20), 1), "06:00", Z));
  assert.equal(Number(noche.total) - Number(noche.ganado), 80);
});

test("un cobro: pide confirmación desde 5,000.00, se acomoda en el periodo más viejo que se debe y trae lo necesario para Finanzas", async () => {
  await assert.rejects(m.correr(m.ana, "registrar_cobro", { monto: "5000.00", descuentos: "300.00", motivo: MOTIVO }), falla("invalido", /pide confirmación/));
  const c = await m.confirmada(m.ana, "registrar_cobro", { monto: "5000.00", descuentos: "300.00", huella: "nomina-1", nota: "Semana 50", motivo: MOTIVO });
  // sin decir el periodo, se acomoda en el más viejo que aún se debía: la semana del turno de noche (800.00), no la de 60 horas
  assert.deepEqual([c.periodo_desde, c.periodo_hasta], [d(-21), d(-15)]);
  // 7,500.00 de la semana de 60 horas y 800.00 de la noche: 8,300.00 ganados contra 5,300.00 cobrados en bruto
  assert.deepEqual([c.cuenta.ganado, c.cuenta.cobrado, c.cuenta.te_deben, c.cuenta.adelanto], ["8300.00", "5300.00", "3000.00", "0.00"]);
  assert.deepEqual([c.para_finanzas.accion, c.para_finanzas.entrada.clase, c.para_finanzas.entrada.monto, c.para_finanzas.entrada.huella], ["finanzas.registrar_movimiento", "ingreso", "5000.00", `trabajo|pago|${c.pago}`]);
  // repetir con la misma huella no duplica
  const otra = await m.confirmada(m.ana, "registrar_cobro", { monto: "5000.00", descuentos: "300.00", huella: "nomina-1", nota: "Semana 50", motivo: MOTIVO });
  assert.equal(otra.repetido, true);
  assert.equal((await m.registrosDe("pagos")).length, 1);
  // el enlace con Finanzas es solo la receta: Trabajo no escribe en Finanzas
  const receta = await m.correr(m.ana, "ingreso_para_finanzas", { pago: c.pago });
  assert.deepEqual([receta.accion, receta.entrada.monto, receta.faltan], ["finanzas.registrar_movimiento", "5000.00", ["area", "cuenta", "motivo"]]);
  assert.match(receta.entrada.concepto, /Restaurante/);
  const r = await m.correr(m.ana, "resumen_trabajo", { ahora: AHORA });
  assert.equal(r.totales.te_deben, "3000.00");
  const semana = r.empleos[0].periodos.find((p: any) => p.desde === d(-7));
  assert.deepEqual([semana.ganado, semana.cobrado, semana.falta], ["7500.00", "0.00", "7500.00"], "el cobro quedó en el periodo viejo");
});

test("un agente con «datos» no escribe un cobro hasta que una persona lo aprueba, ni por la vía genérica", async () => {
  const entrada = { area: m.area, monto: "6000.00", motivo: MOTIVO };
  await assert.rejects(runAction(m.pool, registro, agente, "trabajo.registrar_cobro", entrada), (e: any) => falla("invalido", /aprueb/)(e) && typeof e.detail.solicitud === "string");
  const [pendiente] = await withActor(m.pool, m.ana, solicitudesPendientes);
  assert.ok(pendiente);
  assert.ok(await withActor(m.pool, m.ana, (tx) => aprobarSolicitud(tx, pendiente!.solicitud)));
  const ok = (await runAction(m.pool, registro, agente, "trabajo.registrar_cobro", entrada)) as any;
  // 8,300.00 ganados y 11,300.00 cobrados: un adelanto de 3,000.00
  assert.deepEqual([ok.cuenta.te_deben, ok.cuenta.adelanto], ["0.00", "3000.00"]);
  const empleo = (await m.registrosDe("empleos"))[0].id;
  await assert.rejects(withActor(m.pool, agente, (tx) => applyChange(tx, { collectionId: m.cols.pagos!, change: { kind: "create", data: { empleo, fecha: HOY, monto: 100, moneda: "MXN" } }, reason: MOTIVO, unit: "centavos" })), falla("sin_permiso"));
  const libro = await m.sql("select key_id from ledger where target_id = $1", [ok.pago]);
  assert.equal(libro[0].key_id, agente.keyId, "queda a nombre de la persona y de la llave");
});

test("fichar con un toque: la entrada, la salida con descanso y propinas, y un segundo toque que no escribe", async () => {
  const e1 = await m.correr(m.ana, "fichar_entrada", { instante: hace(4 * 3_600_000), motivo: MOTIVO });
  assert.deepEqual([e1.ya_estaba, e1.desde_programado, e1.empleo], [false, false, "Restaurante"]);
  const e2 = await m.correr(m.ana, "fichar_entrada", { motivo: MOTIVO });
  assert.deepEqual([e2.ya_estaba, e2.turno], [true, e1.turno]);
  const en_curso = await m.correr(m.ana, "resumen_trabajo", { campos: ["en_curso"] });
  assert.equal(en_curso.en_curso.turno, e1.turno);
  const s1 = await m.correr(m.ana, "fichar_salida", { descanso_min: 30, propinas: "50.00", motivo: MOTIVO });
  // 4 horas menos 30 minutos de descanso son 3.5 horas; a 120.00 son unos 420.00 (± los segundos que tardó la prueba)
  assert.equal(s1.ya_estaba, false);
  assert.equal(s1.horas, 3.5);
  assert.ok(Math.abs(Number(s1.ganado) - 420) < 1, s1.ganado);
  assert.ok(Math.abs(Number(s1.total) - Number(s1.ganado) - 50) < 0.01);
  const antes = (await m.sql("select count(*) as n from ledger where target_id = $1", [e1.turno]))[0].n;
  const s2 = await m.correr(m.ana, "fichar_salida", { motivo: MOTIVO });
  assert.deepEqual([s2.ya_estaba, s2.turno], [true, e1.turno]);
  assert.equal((await m.sql("select count(*) as n from ledger where target_id = $1", [e1.turno]))[0].n, antes, "el segundo toque no escribe");
  assert.equal((await m.correr(m.ana, "resumen_trabajo", { campos: ["en_curso"] })).en_curso, null);
});

test("dos toques a la vez en la entrada abren un solo turno; una entrada olvidada se corrige con corregir_turno", async () => {
  await m.correr(m.ana, "definir_empleo", { nombre: "Bar", moneda: "MXN", periodo_pago: "Semanal", dias_para_pago: 0, motivo: MOTIVO });
  const [a, b] = await Promise.all([m.correr(m.ana, "fichar_entrada", { empleo: "Bar", motivo: MOTIVO }), m.correr(m.ana, "fichar_entrada", { empleo: "Bar", motivo: MOTIVO })]);
  assert.deepEqual([a.ya_estaba, b.ya_estaba].sort(), [false, true]);
  assert.equal(a.turno, b.turno);
  const abiertos = await m.sql("select id from records where collection_id = $1 and not archived and data ->> 'salida' is null and data ->> 'empleo' = (select id::text from records where collection_id = $2 and data ->> 'nombre' = 'Bar')", [m.cols.turnos, m.cols.empleos]);
  assert.equal(abiertos.length, 1);
  await m.correr(m.ana, "definir_empleo", { nombre: "Vacío", moneda: "MXN", motivo: MOTIVO });
  await assert.rejects(m.correr(m.ana, "fichar_salida", { empleo: "Vacío", motivo: MOTIVO }), falla("invalido", /no hay una entrada fichada/));
  // el turno abierto de Bar pasa a ser uno viejo y cerrado, y se abre uno de hace 30 horas, olvidado
  const viejo = await m.correr(m.ana, "corregir_turno", { turno: a.turno, entrada: hace(60 * 3_600_000), salida: hace(56 * 3_600_000), motivo: MOTIVO });
  assert.equal(viejo.horas, 4);
  const olvidado = await m.correr(m.ana, "fichar_entrada", { empleo: "Bar", instante: hace(25 * 3_600_000), motivo: MOTIVO });
  await assert.rejects(m.correr(m.ana, "fichar_entrada", { empleo: "Bar", motivo: MOTIVO }), falla("invalido", /sigue sin salida/));
  const cerrado = await m.correr(m.ana, "corregir_turno", { turno: olvidado.turno, salida: hace(21 * 3_600_000), motivo: MOTIVO });
  assert.equal(cerrado.horas, 4);
  // un turno programado cerca de la hora se convierte al fichar, en vez de abrir otro
  const prog = await m.correr(m.ana, "registrar_turno", { empleo: "Bar", entrada: en(3_600_000), salida: en(5 * 3_600_000), estado: "Programado", motivo: MOTIVO });
  const f = await m.correr(m.ana, "fichar_entrada", { empleo: "Bar", motivo: MOTIVO });
  assert.deepEqual([f.desde_programado, f.turno], [true, prog.turno]);
  await m.correr(m.ana, "fichar_salida", { empleo: "Bar", instante: en(120_000), motivo: MOTIVO });
  // con «version» un cambio ajeno da conflicto; cancelar saca el turno de las cuentas
  await assert.rejects(m.correr(m.ana, "corregir_turno", { turno: prog.turno, nota: "x", version: 1, motivo: MOTIVO }), falla("conflicto"));
  const c = await m.correr(m.ana, "corregir_turno", { turno: prog.turno, estado: "Cancelado", motivo: MOTIVO });
  assert.equal(c.estado, "Cancelado");
});

test("el próximo turno: el del horario, saltando vacaciones aprobadas y festivos, y el programado cuando es antes (miércoles al mediodía)", async () => {
  // un empleo aparte, sin turnos fichados, para que lo de hoy no cuente como «ya hay un turno ese día»
  await m.correr(m.ana, "definir_empleo", { nombre: "Oficina", moneda: "MXN", ingreso: "2024-12-01", motivo: MOTIVO });
  await m.correr(m.ana, "definir_horario", { empleo: "Oficina", nombre: "Matutino", dias: ["lunes", "martes", "miércoles", "jueves", "viernes"], entrada: "08:00", salida: "16:00", motivo: MOTIVO });
  const pide = async () => (await m.correr(m.ana, "resumen_trabajo", { ahora: AHORA, campos: ["proximo"] })).proximo;
  let p = await pide();
  assert.deepEqual([p.origen, p.fecha, p.cuando, p.hora_entrada, p.hora_salida], ["horario", d(3), "mañana", "08:00", "16:00"]);
  const vacaciones = await m.correr(m.ana, "marcar_dias", { empleo: "Oficina", tipo: "Vacaciones", desde: d(3), hasta: d(9), estado: "Aprobada", motivo: MOTIVO });
  assert.deepEqual([vacaciones.marcas.map((x: any) => [x.desde, x.hasta, x.dias]), vacaciones.dias_marcados], [[[d(3), d(9), 7]], 7]);
  assert.equal((await pide()).fecha, d(10));
  await m.correr(m.ana, "registrar_festivo", { fecha: d(10), nombre: "Día de la empresa", motivo: MOTIVO });
  assert.equal((await pide()).fecha, d(11));
  const prog = await m.correr(m.ana, "registrar_turno", { empleo: "Oficina", fecha: d(11), entrada: "09:00", salida: "17:00", estado: "Programado", motivo: MOTIVO });
  p = await pide();
  assert.deepEqual([p.origen, p.turno, p.fecha, p.hora_entrada], ["programado", prog.turno, d(11), "09:00"]);
  // las vacaciones por ley: 7 días tomados; lo de la ley es estimado
  const v = (await m.correr(m.ana, "resumen_trabajo", { ahora: AHORA, campos: ["empleos"] })).empleos.find((x: any) => x.nombre === "Oficina").vacaciones;
  assert.deepEqual([v.tomados, v.estimado], [7, true]);
  await assert.rejects(m.correr(m.ana, "registrar_festivo", { fecha: d(10), nombre: "Repetido", motivo: MOTIVO }), falla("invalido", /festivo/));
});

test("marcar días: un rango o fechas sueltas, sin pisar lo trabajado, con los programados a la vista, repetible y deshacible; el calendario los pinta por tipo", async () => {
  // fechas sueltas: las seguidas se juntan en una sola marca
  const sueltas = await m.correr(m.ana, "marcar_dias", { empleo: "Oficina", tipo: "Descanso", dias: [d(23), d(21), d(20), d(21)], motivo: MOTIVO });
  assert.deepEqual([sueltas.marcas.map((x: any) => [x.desde, x.hasta, x.dias]), sueltas.dias_marcados], [[[d(20), d(21), 2], [d(23), d(23), 1]], 3]);
  await assert.rejects(m.correr(m.ana, "marcar_dias", { tipo: "Vacaciones", motivo: MOTIVO }), falla("invalido", /un rango/));
  await assert.rejects(m.correr(m.ana, "marcar_dias", { tipo: "Vacaciones", desde: d(5), dias: [d(5)], motivo: MOTIVO }), falla("invalido", /una de las dos/));
  await assert.rejects(m.correr(m.ana, "marcar_dias", { tipo: "Vacaciones", desde: d(5), hasta: d(4), motivo: MOTIVO }), falla("invalido", /antes que/));
  // lo trabajado no se pisa: no escribe nada y dice qué días
  const antes = (await m.registrosDe("ausencias")).length;
  await assert.rejects(m.correr(m.ana, "marcar_dias", { empleo: "Restaurante", tipo: "Permiso", desde: d(-7), hasta: d(-6), motivo: MOTIVO }), (e: any) => falla("invalido", /no se pisan/)(e) && e.detail.fechas.join() === `${d(-7)},${d(-6)}`);
  assert.equal((await m.registrosDe("ausencias")).length, antes);
  const con = await m.correr(m.ana, "marcar_dias", { empleo: "Restaurante", tipo: "Permiso", desde: d(-7), hasta: d(-7), aunque_haya_trabajados: true, motivo: MOTIVO });
  assert.equal(con.con_turnos_trabajados.length, 1);
  assert.equal((await m.registrosDe("turnos")).find((t) => t.id === con.con_turnos_trabajados[0].turno).data.estado, "Trabajado", "el turno no se toca");
  // los programados se dicen y, si se pide, se cancelan
  const prog = (await m.registrosDe("turnos")).find((t) => t.data.estado === "Programado" && t.data.fecha === d(11));
  const dice = await m.correr(m.ana, "marcar_dias", { empleo: "Oficina", tipo: "Descanso", desde: d(11), motivo: MOTIVO });
  assert.deepEqual(dice.programados, [{ fecha: d(11), turno: prog.id, cancelado: false }]);
  const cancela = await m.correr(m.ana, "marcar_dias", { empleo: "Oficina", tipo: "Descanso", desde: d(12), hasta: d(12), cancelar_programados: true, motivo: MOTIVO });
  assert.deepEqual(cancela.programados, []);
  const cancelando = await m.correr(m.ana, "marcar_dias", { empleo: "Oficina", tipo: "Día libre", desde: d(11), cancelar_programados: true, motivo: MOTIVO });
  assert.deepEqual(cancelando.programados.map((x: any) => x.cancelado), [true]);
  assert.equal((await m.registrosDe("turnos")).find((t) => t.id === prog.id).data.estado, "Cancelado");
  // repetir lo mismo no duplica
  const otra = await m.correr(m.ana, "marcar_dias", { empleo: "Oficina", tipo: "Vacaciones", desde: d(3), hasta: d(9), motivo: MOTIVO });
  assert.deepEqual([otra.marcas[0].repetido, otra.dias_marcados], [true, 0]);
  // el calendario: cada día con su tipo y su color, con la leyenda; y otro rango se pide por separado
  const tablero = (await m.sql("select id from dashboards where area_id = $1 and name = 'Calendario'", [m.area]))[0].id;
  const pide = async (desde: string, hasta: string) => ((await runAction(m.pool, registro, m.ana, "trabajo.ver_tablero_trabajo", { tablero, ahora: AHORA, calendario: { bloque: "calendario", desde, hasta } })) as any).datos;
  const semana = await pide(d(-7), d(-1));
  assert.deepEqual(Object.keys(semana), ["calendario"], "solo ese bloque");
  const turnos = semana.calendario.eventos.filter((e: any) => e.categoria === "Día completo");
  assert.ok(turnos.length >= 5, "los turnos de 12 horas son días completos");
  assert.ok(semana.calendario.categorias.some((c: any) => c.nombre === "Permiso o incapacidad" && c.clase === 6));
  const mes = await pide(d(0), d(27));
  const vac = mes.calendario.eventos.find((e: any) => e.categoria === "Vacaciones");
  assert.deepEqual([vac.fecha, vac.hasta, vac.titulo.includes("Vacaciones")], [d(3), d(9), true]);
  assert.deepEqual(mes.calendario.categorias.map((c: any) => [c.nombre, c.clase]).filter(([n]: any) => n === "Vacaciones" || n === "Descanso o festivo"), [["Vacaciones", 4], ["Descanso o festivo", 5]]);
  await assert.rejects(runAction(m.pool, registro, m.ana, "trabajo.ver_tablero_trabajo", { tablero, calendario: { bloque: "calendario", desde: d(0), hasta: d(100) } }), (e: any) => e.code === "invalido");
  // un turno de medio día y uno por horas, con el tipo que dicen sus horas o el que se fija a mano
  const medio = await m.correr(m.ana, "registrar_turno", { empleo: "Oficina", fecha: d(-25), entrada: "08:00", salida: "12:00", motivo: MOTIVO });
  const horas = await m.correr(m.ana, "registrar_turno", { empleo: "Oficina", fecha: d(-24), entrada: "08:00", salida: "14:00", motivo: MOTIVO });
  const entero = await m.correr(m.ana, "registrar_turno", { empleo: "Oficina", fecha: d(-23), entrada: "08:00", salida: "15:30", motivo: MOTIVO });
  const fijado = await m.correr(m.ana, "registrar_turno", { empleo: "Oficina", fecha: d(-22), entrada: "08:00", salida: "15:00", tipo_dia: "Día completo", motivo: MOTIVO });
  const cal = await pide(d(-28), d(-21));
  const tipoDe = (turno: string) => cal.calendario.eventos.find((e: any) => e.registro === turno).categoria;
  assert.deepEqual([medio, horas, entero, fijado].map((t) => tipoDe(t.turno)), ["Medio día", "Por horas", "Día completo", "Día completo"]);
  assert.match(cal.calendario.eventos.find((e: any) => e.registro === entero.turno).titulo, /08:00–15:30 · 7 h 30 min/);
  // deshacer: el lote quita lo que marcó
  const lote = await m.correr(m.ana, "marcar_dias", { empleo: "Oficina", tipo: "Incapacidad", desde: d(30), hasta: d(32), motivo: MOTIVO });
  await withActor(m.pool, m.ana, (tx) => undoBatch(tx, lote.lote, "me equivoqué"));
  assert.equal((await m.registrosDe("ausencias")).filter((a) => a.data.tipo === "Incapacidad" && !a.archived).length, 0);
});

test("los avisos de la mañana: el turno de mañana y el pago atrasado, sin dinero en el texto", async () => {
  await m.correr(m.ana, "definir_empleo", { nombre: "Bodega", moneda: "MXN", periodo_pago: "Semanal", dias_para_pago: 0, motivo: MOTIVO });
  await m.confirmada(m.ana, "definir_tarifa", { empleo: "Bodega", por_hora: "50.00", desde: "2026-01-01", motivo: MOTIVO });
  await m.correr(m.ana, "registrar_turno", { empleo: "Bodega", fecha: d(-6), entrada: "08:00", salida: "16:00", motivo: MOTIVO });
  const manana = sumarDias(HOY, 1);
  await m.correr(m.ana, "registrar_turno", { empleo: "Bodega", fecha: manana, entrada: "08:00", salida: "16:00", estado: "Programado", motivo: MOTIVO });
  const pendientes = await withActor(m.pool, m.ana, (tx) => avisosTrabajo.hoy({ tx, userId: m.ana.userId, area: m.area, hoy: HOY }));
  const turno = pendientes.find((x) => x.tipo === "trabajo_turno" && x.texto.startsWith("Bodega"));
  assert.deepEqual([turno?.fecha, turno?.texto, turno?.monto], [manana, "Bodega, 08:00–16:00", undefined]);
  const pago = pendientes.find((x) => x.tipo === "trabajo_pago" && x.texto === "Pago de Bodega");
  assert.ok(pago, "el periodo de la semana pasada cerró y su pago ya se debía");
  // 8 horas a 50.00: 400.00 en el monto, que solo se muestra si la persona lo pidió, nunca en el texto
  assert.equal(pago!.monto, "$400.00");
  assert.ok(!/\d{2,}\.\d\d|\$/.test(pago!.texto));
  assert.deepEqual(avisosTrabajo.tipos.map((t) => t.id), ["trabajo_turno", "trabajo_pago"]);
});

test("validar_trabajo avisa de turnos sin tarifa y de cobros de más, y no cambia nada", async () => {
  await m.correr(m.ana, "registrar_turno", { empleo: "Restaurante", fecha: "2025-06-02", entrada: "08:00", salida: "16:00", motivo: MOTIVO });
  const antes = (await m.sql("select count(*) as n from ledger where area_id = $1", [m.area]))[0].n;
  const v = await m.correr(m.ana, "validar_trabajo");
  assert.deepEqual(v.errores, []);
  assert.ok(v.avisos.some((a: any) => /sin tarifa|no tienen tarifa vigente/.test(a.mensaje)));
  assert.ok(v.avisos.some((a: any) => /adelanto/.test(a.mensaje)));
  assert.equal((await m.sql("select count(*) as n from ledger where area_id = $1", [m.area]))[0].n, antes);
});

test("los cuatro tableros se calculan con datos de verdad", async () => {
  for (const t of m.tableros) {
    const v = await runAction(m.pool, registro, m.ana, "trabajo.ver_tablero_trabajo", { tablero: t, ahora: AHORA }) as any;
    assert.deepEqual(Object.entries(v.datos).filter(([, x]: any) => x.estado !== "ok"), [], v.nombre);
    if (v.nombre === "Hoy") {
      assert.equal(v.datos.proximo.tipo, "lista");
      assert.equal(typeof v.datos.horas.valor, "number");
    }
  }
});

test("la matriz: quien solo lee ve y no escribe; quien tiene datos registra pero no administra; la cuenta ajena no ve nada", async () => {
  assert.ok(await m.correr(m.carla, "resumen_trabajo"));
  await assert.rejects(m.correr(m.carla, "fichar_entrada", { empleo: "Restaurante", motivo: MOTIVO }), falla("sin_permiso"));
  const t = await m.correr(m.beto, "registrar_turno", { empleo: "Restaurante", fecha: d(-30), entrada: "08:00", salida: "12:00", motivo: MOTIVO });
  assert.equal(t.horas, 4);
  await assert.rejects(m.correr(m.beto, "activar_parte", { parte: "tareas", motivo: MOTIVO }), falla("sin_permiso"));
  await assert.rejects(m.correr(m.ajena, "resumen_trabajo"), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  for (const consulta of ["select id from areas", "select id from records", "select id from ledger"]) assert.deepEqual((await withActor(m.pool, m.ajena, (tx) => tx.query(consulta))).rows, [], consulta);
});

test("la parte de tareas: proyectos, tareas, estado con «ya estaba» y conflicto de versión", async () => {
  const p = await m.correr(m.ana, "definir_proyecto", { nombre: "Informe", cliente: "Dirección", entrega: d(20), motivo: MOTIVO });
  assert.equal(p.creado, true);
  const t = await m.correr(m.ana, "anadir_tarea", { tarea: "Juntar cifras", proyecto: "informe", prioridad: "Alta", vence: d(2), motivo: MOTIVO });
  assert.equal(t.proyecto, "Informe");
  const a = await m.correr(m.ana, "mover_tarea", { tarea: "Juntar cifras", estado: "En curso", motivo: MOTIVO });
  assert.deepEqual([a.ya_estaba, a.estado], [false, "En curso"]);
  assert.equal((await m.correr(m.ana, "mover_tarea", { tarea: "juntar cifras", estado: "En curso", motivo: MOTIVO })).ya_estaba, true);
  await assert.rejects(m.correr(m.ana, "mover_tarea", { tarea: "Juntar cifras", estado: "Hecha", version: 1, motivo: MOTIVO }), falla("conflicto"));
  assert.equal((await m.correr(m.ana, "resumen_trabajo", { campos: ["tareas"] })).tareas.abiertas, 1);
  await m.correr(m.ana, "mover_tarea", { tarea: "Juntar cifras", estado: "Hecha", motivo: MOTIVO });
  assert.equal((await m.correr(m.ana, "resumen_trabajo", { campos: ["tareas"] })).tareas.abiertas, 0);
});

test("lo que no se calcula para quien no lo ve: el resumen de una llave de solo lectura lleva los mismos números", async () => {
  const lector = await withActor(m.pool, m.ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'lector', 'llave', $2, 'nodo_xxxxx') returning id", [m.ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k, m.area, m.espacio]);
    return { userId: m.ana.userId, keyId: k as string };
  });
  const propio = await m.correr(m.ana, "resumen_trabajo", { ahora: AHORA, campos: ["totales"] });
  const ajeno = (await runAction(m.pool, registro, lector, "trabajo.resumen_trabajo", { area: m.area, ahora: AHORA, campos: ["totales"] })) as any;
  assert.deepEqual(ajeno.totales, propio.totales);
});

test("aguinaldo y vacaciones: los días y la prima propios se guardan y el resumen los usa; con valores fuera de rango no escribe", async () => {
  await m.correr(m.ana, "definir_empleo", { nombre: "Aguinaldo propio", moneda: "MXN", periodo_pago: "Semanal", ingreso: "2020-03-15", sueldo_periodo: "7000", aguinaldo_dias: 30, prima_vacacional: 50, motivo: MOTIVO });
  await assert.rejects(m.correr(m.ana, "definir_empleo", { empleo: "Aguinaldo propio", aguinaldo_dias: 121, motivo: MOTIVO }));
  await assert.rejects(m.correr(m.ana, "definir_empleo", { empleo: "Aguinaldo propio", prima_vacacional: 101, motivo: MOTIVO }));
  const r = await m.correr(m.ana, "resumen_trabajo", { ahora: aInstante("2026-12-22", "12:00", Z), campos: ["empleos"] });
  const a = r.empleos.find((e: any) => e.nombre === "Aguinaldo propio").aguinaldo_y_vacaciones;
  assert.deepEqual([a.sueldo_diario, a.aguinaldo.monto_al_cierre, a.prima.monto, a.prima.dias, a.estimado], ["1000.00", "30000.00", "11000.00", 22, true]);
});
