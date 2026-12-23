import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { createArea, withActor } from "@nodo/db";
import type { Actor } from "@nodo/db";
import type { Example } from "@nodo/plugin-sdk";
import { runAction } from "@nodo/plugin-sdk";
import { acciones, modulo } from "../src/index.ts";
import { type Mundo, cuentaDeFinanzas, d, falla, ingresoDeFinanzas, preparar, registro } from "./ayuda.ts";
import { xmlDeEjemplo } from "./recibo-ejemplo.ts";

// Lo que toda acción de Trabajo cumple sin que nadie escriba su prueba: permiso, motivo, ensayo y marcas para agentes.

let m: Mundo;
let lector: Actor;
let ids: Example;
const ejemplos: Record<string, object> = {};

const estado = async () => ({ libro: (await m.sql("select count(*) as n from ledger where area_id = $1", [m.area]))[0].n, registros: (await m.sql("select count(*) as n, coalesce(sum(version), 0) as v from records where area_id = $1", [m.area]))[0] });

before(async () => {
  m = await preparar();
  await m.confirmada(m.ana, "definir_empleo", { nombre: "Restaurante", moneda: "MXN", periodo_pago: "Semanal", ingreso: "2024-12-01", motivo: "preparo la prueba" });
  const tarifa = await m.confirmada(m.ana, "definir_tarifa", { por_hora: "100.00", desde: "2026-01-01", motivo: "preparo la prueba" });
  const turno = await m.correr(m.ana, "registrar_turno", { fecha: d(-7), entrada: "08:00", salida: "16:00", motivo: "preparo la prueba" });
  // un turno abierto: lo que fichar_salida necesita para ensayarse
  await m.correr(m.ana, "fichar_entrada", { instante: new Date(Date.now() - 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z"), motivo: "preparo la prueba" });
  await m.correr(m.ana, "anadir_tarea", { tarea: "Revisar el informe", motivo: "preparo la prueba" });
  const cobro = await m.correr(m.ana, "registrar_cobro", { monto: "100.00", motivo: "preparo la prueba" });
  const recibo = await m.correr(m.ana, "registrar_recibo", { periodo_desde: d(-14), periodo_hasta: d(-8), fecha_pago: d(-5), percepciones: [{ tipo: "001", gravado: "1000.00" }], deducciones: [{ tipo: "002", importe: "100.00" }], motivo: "preparo la prueba" });
  // un ingreso de Finanzas de mentira (lo que ligar_recibo lee): el módulo de Finanzas no está en este registro
  const movimiento = await ingresoDeFinanzas(m, 90000);
  const fondo = await cuentaDeFinanzas(m);
  const ledger = (await withActor(m.pool, m.ana, (tx) => tx.query("select id from ledger where target_id = $1", [turno.turno]))).rows[0].id;
  const generica = await withActor(m.pool, m.ana, async (tx) => (await createArea(tx, { workspaceId: m.espacio, name: "Trabajo viejo", module: "trabajo", reason: "preparo la prueba" })).id);
  ids = { espacio: m.espacio, area: m.area, coleccion: m.cols.turnos!, registro: turno.turno, version: turno.version, renglon: ledger, lote: tarifa.lote, tablero: m.tableros[0]!, invitacion: "00000000-0000-7000-8000-000000000009" };
  // lo que cada ejemplo con ensayo necesita de verdad
  Object.assign(ejemplos, {
    "trabajo.registrar_turno": { area: m.area, fecha: d(-40), entrada: "08:00", salida: "12:00", motivo: "ensayo" },
    "trabajo.corregir_turno": { area: m.area, turno: turno.turno, nota: "ensayo", motivo: "ensayo" },
    "trabajo.ingreso_para_finanzas": { area: m.area, pago: cobro.pago },
    "trabajo.traer_a_trabajo": { area: m.area, origen: generica, motivo: "ensayo" },
    "trabajo.definir_tarifa": { area: m.area, por_hora: "130.00", desde: d(30), motivo: "ensayo" },
    "trabajo.registrar_recibo": { area: m.area, periodo_desde: d(-7), periodo_hasta: d(-1), fecha_pago: d(2), percepciones: [{ tipo: "001", gravado: "1000.00" }], deducciones: [{ tipo: "002", importe: "100.00" }], motivo: "ensayo" },
    // una semana lejana: con la fija del ejemplo, algún día coincide con la del recibo de arriba, que es relativa a hoy
    "trabajo.importar_recibo_xml": { area: m.area, xml: xmlDeEjemplo({ reemplazar: [['FechaInicialPago="2026-12-07"', 'FechaInicialPago="2025-12-08"'], ['FechaFinalPago="2026-12-13"', 'FechaFinalPago="2025-12-14"']] }), motivo: "ensayo" },
    "trabajo.corregir_recibo": { area: m.area, recibo: recibo.recibo, nota: "ensayo", motivo: "ensayo" },
    "trabajo.ligar_fondo": { area: m.area, finanzas: fondo.area, cuenta: "Fondo de ahorro", motivo: "ensayo" },
    "trabajo.ligar_recibo": { area: m.area, recibo: recibo.recibo, finanzas: movimiento.area, movimiento: movimiento.id, motivo: "ensayo" },
  });
  const llave = await withActor(m.pool, m.ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'lector', 'llave', $2, 'nodo_xxxxx') returning id", [m.ana.userId, crypto.randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k, m.area, m.espacio]);
    return k as string;
  });
  lector = { userId: m.ana.userId, keyId: llave };
});
after(() => m?.cerrar());

const entradaDe = (a: (typeof acciones)[number]) => (ejemplos[a.id] ?? a.ejemplo(ids)) as object;

test("toda acción tiene descripción, permiso válido y un ejemplo que su entrada acepta", () => {
  for (const a of acciones) {
    assert.ok(a.descripcion.trim().length > 20, a.id);
    assert.ok(["leer", "datos", "definicion"].includes(a.permiso), a.id);
    assert.ok(a.entrada.safeParse(a.ejemplo(ids)).success, `el ejemplo de ${a.id} no pasa su entrada`);
    assert.ok(a.area || a.espacio, `${a.id} no declara sobre qué área se pide el permiso`);
    assert.match(a.id, /^trabajo\./);
  }
  assert.deepEqual(modulo.acciones, acciones);
});

test("toda acción que escribe exige motivo", () => {
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    const { motivo, ...sin } = a.ejemplo(ids) as { motivo?: string };
    assert.ok(motivo, `el ejemplo de ${a.id} no lleva motivo`);
    assert.equal(a.entrada.safeParse(sin).success, false, `${a.id} escribe sin motivo`);
    assert.equal(a.entrada.safeParse({ ...sin, motivo: "  " }).success, false, `${a.id} acepta un motivo en blanco`);
  }
});

test("las marcas para agentes: lo que administra no se ofrece, lo cotidiano es de nivel «datos» y lo de dinero pide confirmación", () => {
  assert.deepEqual(acciones.filter((a) => a.agentes === false).map((a) => a.id).sort(), ["trabajo.activar_parte", "trabajo.actualizar_trabajo", "trabajo.crear_trabajo", "trabajo.traer_a_trabajo"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "definicion").map((a) => a.id).sort(), ["trabajo.activar_parte", "trabajo.actualizar_trabajo", "trabajo.crear_trabajo"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "leer").map((a) => a.id).sort(), ["trabajo.fondo_de_ahorro", "trabajo.ingreso_para_finanzas", "trabajo.lo_que_te_toca", "trabajo.nomina", "trabajo.resumen_trabajo", "trabajo.validar_trabajo", "trabajo.ver_tablero_trabajo"]);
  assert.deepEqual(
    acciones.filter((a) => a.permiso === "datos").map((a) => a.id).sort(),
    ["anadir_tarea", "corregir_recibo", "corregir_turno", "definir_empleo", "definir_fondo_de_ahorro", "definir_horario", "definir_proyecto", "definir_regla_de_horas", "definir_reparto_de_utilidades", "definir_tarifa", "fichar_entrada", "fichar_salida", "fijar_parametros_laborales", "importar_recibo_xml", "ligar_fondo", "ligar_recibo", "marcar_dias", "mover_tarea", "registrar_cobro", "registrar_entrega_de_fondo", "registrar_festivo", "registrar_recibo", "registrar_turno", "traer_a_trabajo"].map((x) => `trabajo.${x}`),
  );
  for (const a of acciones.filter((x) => x.permiso === "datos")) {
    assert.equal(a.prueba, true, `${a.id} escribe y debe admitir «prueba»`);
    assert.ok("prueba" in (a.entrada as any).shape, `${a.id} no declara prueba`);
  }
  // el dinero pide confirmación: el cobro y la tarifa siempre que pasan de su umbral, y las propinas y bonos de un turno también
  assert.deepEqual(acciones.filter((a) => a.confirmar).map((a) => a.id).sort(), ["trabajo.corregir_turno", "trabajo.definir_tarifa", "trabajo.fichar_salida", "trabajo.fijar_parametros_laborales", "trabajo.registrar_cobro", "trabajo.registrar_turno"]);
  for (const a of acciones.filter((x) => x.confirmar)) assert.ok("confirmacion" in (a.entrada as any).shape, a.id);
  assert.equal(acciones.find((a) => a.id === "trabajo.definir_tarifa")!.confirmar!.umbral, 1, "toda tarifa se confirma");
});

test("sin el permiso declarado, toda acción responde sin_permiso y no deja nada en el libro", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    await assert.rejects(runAction(m.pool, registro, lector, a.id, entradaDe(a)), falla("sin_permiso"), a.id);
    // y una persona ajena a la que no se le dio el área tampoco entra
    await assert.rejects(runAction(m.pool, registro, m.ajena, a.id, entradaDe(a)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), a.id);
  }
  // quien solo lee no escribe ni con su propia sesión; quien tiene datos no administra el área
  await assert.rejects(m.correr(m.carla, "registrar_turno", entradaDe(acciones.find((a) => a.id === "trabajo.registrar_turno")!)), falla("sin_permiso"));
  await assert.rejects(m.correr(m.beto, "activar_parte", { parte: "tareas", motivo: "no" }), falla("sin_permiso"));
  assert.deepEqual(await estado(), antes);
});

test("con «prueba»: true toda acción de datos corre y no deja ni un renglón ni un registro nuevo", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.prueba)) {
    const r = await m.correr(m.ana, a.id.slice("trabajo.".length), { ...entradaDe(a), prueba: true, area: m.area });
    assert.equal(r.prueba, true, a.id);
  }
  assert.deepEqual(await estado(), antes);
});

test("los cinco tableros por defecto son válidos y todos sus bloques se calculan; el calendario es el protagonista y no hay tarjeta de próximos días de descanso", async () => {
  assert.equal(m.tableros.length, 5);
  const nombres = (await m.sql("select name, definition::text as texto from dashboards where area_id = $1", [m.area]));
  assert.deepEqual(nombres.map((t) => t.name).sort(), ["Calendario", "Horas y pago", "Hoy", "Nómina", "Tareas"]);
  for (const t of nombres) assert.doesNotMatch(t.texto, /[Pp]róximos (días|festivos)|días de descanso|proximas|festivos"/, t.name);
  const calendario = (await m.sql("select definition from dashboards where area_id = $1 and name = 'Calendario'", [m.area]))[0].definition.bloques;
  assert.deepEqual([calendario[0].id, calendario[0].tipo, calendario[0].ancho, calendario[0].opciones.color_por], ["calendario", "calendario", 12, "tipo"]);
  for (const t of m.tableros) {
    const def = (await m.sql("select definition from dashboards where id = $1", [t]))[0].definition;
    assert.doesNotThrow(() => validateDashboard(def));
    const v = await runAction(m.pool, registro, m.ana, "trabajo.ver_tablero_trabajo", { tablero: t }) as any;
    assert.deepEqual(Object.entries(v.datos).filter(([, x]: any) => x.estado !== "ok"), [], v.nombre);
  }
});

test("una colección del módulo no se archiva, aunque el que escribe sea el dueño", async () => {
  await assert.rejects(withActor(m.pool, m.ana, (tx) => tx.query("update collections set archived = true where id = $1", [m.cols.turnos])), /no se archiva/);
});

test("la guía del módulo existe y dice lo que hay que saber", async () => {
  const { guiaTrabajo, instruccionesTrabajo } = await import("../src/index.ts");
  assert.ok(guiaTrabajo.length > 1000 && instruccionesTrabajo.length > 50);
  for (const palabra of ["resumen_trabajo", "estimado", "EMPIEZA", "fichar_entrada", "para_finanzas", "aprueb", "registrar_recibo", "importar_recibo_xml", "ligar_recibo", "asesoría fiscal", "2,060.00", "definir_fondo_de_ahorro", "fondo_de_ahorro", "ligar_fondo", "registrar_entrega_de_fondo", "1,200.00", "lo_que_te_toca", "fijar_parametros_laborales", "definir_reparto_de_utilidades"]) assert.match(guiaTrabajo, new RegExp(palabra));
  // el área nueva tiene turnos, tareas y nómina
  assert.deepEqual(Object.keys(m.cols).sort(), ["ausencias", "conceptos", "empleos", "entregas_de_fondo", "festivos", "fondos_de_ahorro", "horarios", "pagos", "parametros_laborales", "proyectos", "recibos", "reglas", "reparto_utilidades", "tareas", "tarifas", "tipos_de_concepto", "turnos"]);
});
