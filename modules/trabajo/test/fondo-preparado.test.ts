import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { undoBatch, withActor } from "@nodo/db";
import { runAction } from "@nodo/plugin-sdk";
import { type Mundo, preparar, registro } from "./ayuda.ts";

// El fondo de ahorro preparado y apagado, y el camino de «ya firmé contrato»: con la configuración que ya tiene el dueño (10 %, la
// empresa iguala, de siempre) y sin recibos con ahorro, nada cuenta hasta que alguien dice desde cuándo le retienen.

let m: Mundo;
const MOTIVO = "prueba";
const AHORA = "2026-12-23T18:00:00Z";
const DENTRO = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
// el día en que empezaría «ya firmé»: siempre por delante del reloj real, que es el que decide si está por empezar
const FIRMA = DENTRO(15);
const ANTES_DE_LA_FIRMA = DENTRO(14);
const leer = (e: object = {}) => m.correr(m.ana, "fondo_de_ahorro", { ahora: AHORA, empleo: "Restaurante", ...e });
const tablero = async () => {
  const t = (await m.sql("select id from dashboards where area_id = $1 and name = 'Nómina'", [m.area]))[0].id;
  return (await runAction(m.pool, registro, m.ana, "trabajo.ver_tablero_trabajo", { tablero: t, ahora: AHORA })) as any;
};
const recibo = (pago: string, ahorro: string | null, concepto = "Fondo de ahorro 10%", grupo: string | null = "ahorro") => ({
  periodo_desde: "2026-12-14",
  periodo_hasta: "2026-12-20",
  fecha_pago: pago,
  percepciones: [{ tipo: "001", concepto: "Sueldo", gravado: "2000.00", exento: "0.00" }],
  deducciones: [{ tipo: "002", concepto: "ISR", importe: "100.00" }, ...(ahorro ? [{ tipo: "004", concepto, importe: ahorro, ...(grupo ? { grupo } : {}) }] : [])],
  motivo: MOTIVO,
});

before(async () => {
  m = await preparar();
  await m.correr(m.ana, "definir_empleo", { nombre: "Restaurante", moneda: "MXN", periodo_pago: "Semanal", ingreso: "2026-11-01", sueldo_periodo: "2000.00", motivo: MOTIVO });
  // lo que ya tiene el dueño: 10 %, la empresa iguala, entrega en diciembre, sin fecha (de siempre)
  await m.correr(m.ana, "definir_fondo_de_ahorro", { porcentaje_trabajador: 10, empresa_iguala: true, entrega_mes: 12, entrega_dia: 15, motivo: MOTIVO });
});
after(() => m?.cerrar());

test("con la configuración de siempre y sin recibos con ahorro está preparado: sin saldo, sin avisos de cuenta y fuera del tablero", async () => {
  const e = (await leer()).empleos[0];
  assert.deepEqual([e.estado, e.empieza, e.pregunta_si_empezo, e.saldo], ["preparado", null, false, null]);
  assert.equal(e.configuracion.vigente.desde, "2000-01-01");
  assert.match(e.avisos.join(" "), /PREPARADO, no activo/);
  assert.doesNotMatch(e.avisos.join(" "), /ligado a una cuenta/);
  const v = await tablero();
  assert.equal(v.datos["fondo-total"].valor, null);
  assert.equal(v.datos["fondo-entrega"].filas.length, 0);
});

test("corregir lo preparado sin «desde» lo deja preparado y en su lugar, sin abrir otra configuración desde hoy", async () => {
  const r = await m.correr(m.ana, "definir_fondo_de_ahorro", { porcentaje_trabajador: 12, motivo: MOTIVO });
  assert.deepEqual([r.creada, r.estado, r.configuracion.desde, r.configuracion.porcentaje_trabajador], [false, "preparado", "2000-01-01", 12]);
  assert.match(r.avisos.join(" "), /PREPARADO/);
  await m.correr(m.ana, "definir_fondo_de_ahorro", { porcentaje_trabajador: 10, motivo: MOTIVO });
  assert.equal((await leer()).empleos[0].configuracion.historial.length, 1);
});

test("un recibo con ahorro sin fecha de inicio pregunta si ya empezó, y una línea llamada ahorro fuera del grupo avisa que quizá es el fondo", async () => {
  const mal = await m.correr(m.ana, "registrar_recibo", recibo("2026-12-04", "200.00", "Fondo de ahorro", "otros"));
  assert.match(mal.avisos.join(" "), /parece el fondo de ahorro pero no está en el grupo/);
  assert.equal((await leer()).empleos[0].estado, "preparado");
  await m.correr(m.ana, "corregir_recibo", { recibo: mal.recibo, version: mal.version, deducciones: [{ tipo: "002", concepto: "ISR", importe: "100.00" }, { tipo: "004", concepto: "Fondo de ahorro", importe: "200.00", grupo: "ahorro" }], motivo: MOTIVO });
  const e = (await leer()).empleos[0];
  assert.deepEqual([e.estado, e.pregunta_si_empezo, e.saldo.recibos], ["en_marcha", true, 1]);
  assert.match(e.avisos.join(" "), /ya empezó tu fondo de ahorro/);
  const otro = await m.correr(m.ana, "registrar_recibo", { ...recibo("2026-12-11", "200.00"), periodo_desde: "2026-12-07", periodo_hasta: "2026-12-13" });
  assert.match(otro.avisos.join(" "), /¿ya empezó tu fondo de ahorro\?/);
  assert.match(otro.avisos.join(" "), /«desde»: «2026-12-11»/);
});

test("«ya firmé»: activarlo con «desde» cierra la configuración sin fecha, conserva lo demás y se puede deshacer; con una fecha futura queda por empezar", async () => {
  const mundo = await preparar();
  try {
    const c = (id: string, e: object = {}) => mundo.correr(mundo.ana, id, e);
    await c("definir_empleo", { nombre: "Restaurante", moneda: "MXN", periodo_pago: "Semanal", ingreso: "2026-11-01", sueldo_periodo: "2000.00", motivo: MOTIVO });
    await c("definir_fondo_de_ahorro", { porcentaje_trabajador: 10, empresa_iguala: true, entrega_mes: 12, entrega_dia: 15, motivo: MOTIVO });
    const ensayo = await c("definir_fondo_de_ahorro", { desde: FIRMA, prueba: true, porcentaje_trabajador: 10, motivo: MOTIVO });
    assert.equal(ensayo.estado, "por_empezar");
    const r = await c("definir_fondo_de_ahorro", { desde: FIRMA, porcentaje_trabajador: 10, motivo: MOTIVO });
    assert.deepEqual([r.creada, r.estado, r.empieza, r.configuracion.empresa], [true, "por_empezar", FIRMA, "iguala lo tuyo"]);
    assert.match(r.avisos.join(" "), new RegExp(`empieza el ${FIRMA}`));
    const e = (await c("fondo_de_ahorro", { ahora: AHORA, empleo: "Restaurante" })).empleos[0];
    assert.deepEqual([e.estado, e.empieza, e.saldo, e.configuracion.historial.map((h: any) => [h.desde, h.hasta])], ["por_empezar", FIRMA, null, [[FIRMA, null], ["2000-01-01", ANTES_DE_LA_FIRMA]]]);
    // deshacer devuelve lo preparado
    await withActor(mundo.pool, mundo.ana, (tx) => undoBatch(tx, r.lote, "deshacer"));
    assert.equal((await c("fondo_de_ahorro", { ahora: AHORA, empleo: "Restaurante" })).empleos[0].estado, "preparado");
    // una fecha que ya pasó: en marcha aunque aún no haya recibos, y se pausa con «hasta»
    await c("definir_fondo_de_ahorro", { desde: "2026-12-11", motivo: MOTIVO });
    assert.equal((await c("fondo_de_ahorro", { ahora: AHORA, empleo: "Restaurante" })).empleos[0].estado, "en_marcha");
    const pausa = await c("definir_fondo_de_ahorro", { hasta: "2026-12-18", motivo: MOTIVO });
    assert.deepEqual([pausa.creada, pausa.estado, pausa.configuracion.hasta], [false, "pausado", "2026-12-18"]);
    await assert.rejects(c("definir_fondo_de_ahorro", { hasta: "2026-12-01", motivo: MOTIVO }), /antes de que empiece/);
    const abre = await c("definir_fondo_de_ahorro", { hasta: null, motivo: MOTIVO });
    assert.equal(abre.estado, "en_marcha");
  } finally {
    await mundo.cerrar();
  }
});

test("antes de empezar, el contrato se atrasa, se adelanta o cambia el porcentaje: se corrige la misma configuración y no queda la fecha vieja", async () => {
  const mundo = await preparar();
  try {
    const c = (id: string, e: object = {}) => mundo.correr(mundo.ana, id, { motivo: MOTIVO, ...e });
    const historial = async () => (await mundo.correr(mundo.ana, "fondo_de_ahorro", { ahora: AHORA, empleo: "Restaurante" })).empleos[0].configuracion.historial.map((h: any) => [h.desde, h.hasta]);
    await c("definir_empleo", { nombre: "Restaurante", moneda: "MXN", periodo_pago: "Semanal", ingreso: "2026-11-01", sueldo_periodo: "2000.00" });
    await c("definir_fondo_de_ahorro", { porcentaje_trabajador: 10, empresa_iguala: true, entrega_mes: 12 });
    await c("definir_fondo_de_ahorro", { desde: DENTRO(30) });
    for (const n of [60, 10]) {
      const r = await c("definir_fondo_de_ahorro", { desde: DENTRO(n) });
      assert.deepEqual([r.creada, r.estado, r.empieza], [false, "por_empezar", DENTRO(n)]);
      assert.deepEqual(await historial(), [[DENTRO(n), null], ["2000-01-01", DENTRO(n - 1)]]);
    }
    const pct = await c("definir_fondo_de_ahorro", { porcentaje_trabajador: 12 });
    assert.deepEqual([pct.creada, pct.empieza, pct.configuracion.porcentaje_trabajador], [false, DENTRO(10), 12]);
  } finally {
    await mundo.cerrar();
  }
});

test("«no sé» y «nada» no son lo mismo: sin porcentaje de la empresa no se sabe, con 0 no pone nada", async () => {
  const r = await m.correr(m.ana, "definir_fondo_de_ahorro", { desde: "2026-12-18", empresa_iguala: false, motivo: MOTIVO });
  assert.equal(r.configuracion.empresa, "no se sabe si pone algo");
  const cero = await m.correr(m.ana, "definir_fondo_de_ahorro", { desde: "2026-12-18", porcentaje_empresa: 0, motivo: MOTIVO });
  assert.equal(cero.configuracion.empresa, "no pone nada");
});

test("la guía dice qué hacer cuando la persona cuenta que ya firmó o que ya le retienen", async () => {
  const { guiaTrabajo } = await import("../src/index.ts");
  for (const palabra of ["PREPARADO", "YA FIRMÓ", "fondo_de_ahorro", "definir_fondo_de_ahorro", "«desde»", "ingreso esperado de sueldo", "entrega anual", "«hasta»", "no es el ISR|Esto no es el ISR"]) assert.match(guiaTrabajo, new RegExp(palabra), palabra);
});
