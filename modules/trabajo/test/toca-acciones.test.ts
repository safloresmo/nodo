import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { runAction } from "@nodo/plugin-sdk";
import { type Mundo, falla, preparar, registro } from "./ayuda.ts";

// «Lo que te toca» con Postgres real: los datos por año con su aprobación, el reparto de utilidades, la lectura y que otra
// persona no vea nada. Cifras inventadas y redondas.

let m: Mundo;
before(async () => {
  m = await preparar(["turnos", "nomina"]);
  await m.correr(m.ana, "definir_empleo", { nombre: "Oficina", moneda: "MXN", periodo_pago: "Quincenal", ingreso: "2022-01-01", sueldo_periodo: "22500.00", motivo: "preparo la prueba" });
});
after(() => m?.cerrar());

const leer = (extra: object = {}, quien = m.ana) => m.correr(quien, "lo_que_te_toca", { hoy: "2026-12-22", salida: { motivo: "despido", ultimo_dia: "2026-12-31" }, ...extra });
const renglon = (r: any, clave: string) => r.si_te_vas.calculo.renglones.find((x: any) => x.clave === clave);

test("sin salario mínimo del año, la prima de antigüedad dice que falta un dato", async () => {
  const r = await leer();
  assert.equal(renglon(r, "prima_antiguedad").estado, "falta_dato");
  assert.equal(r.si_te_vas.parametros.falta_salario_minimo, 2026);
  // sin recibo de aguinaldo, todo el aguinaldo proporcional entra; la prima de antigüedad no
  assert.equal(r.si_te_vas.calculo.total, "224897.26");
  assert.equal(r.si_te_vas.calculo.exento, null);
});

test("el salario mínimo y la UMA se cargan como datos con fuente, no se pisan y se deshacen", async () => {
  const hecho = await m.confirmada(m.ana, "fijar_parametros_laborales", { ejercicio: 2026, salario_minimo: "315.04", uma: "117.31", fundamento: "decreto de ejemplo", fuente: "fuente de ejemplo", comprobado_el: "2026-12-20", motivo: "carga de prueba" });
  assert.equal(hecho.creados.length, 2);
  await assert.rejects(() => m.confirmada(m.ana, "fijar_parametros_laborales", { ejercicio: 2026, uma: "120.00", motivo: "otra vez" }), falla("invalido", /no se pisan/));
  const r = await leer();
  assert.equal(r.si_te_vas.parametros.salario_minimo.fuente, "fuente de ejemplo");
  assert.equal(renglon(r, "prima_antiguedad").monto, "37804.80");
  assert.equal(r.si_te_vas.calculo.total, "262702.06");
  assert.equal(r.si_te_vas.calculo.exento.monto, "52789.50");
});

test("una llave solo propone el cambio de las cifras del año", async () => {
  const llave = (await m.sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'agente', 'llave', $2, 'nodo_xxxxx') returning id", [m.ana.userId, crypto.randomUUID()]))[0].id;
  await m.sql("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [llave, m.area, m.espacio]);
  const agente = { userId: m.ana.userId, keyId: llave };
  await assert.rejects(() => m.correr(agente, "fijar_parametros_laborales", { ejercicio: 2027, salario_minimo: "348.12", motivo: "propuesta" }), falla("invalido"));
  assert.equal((await m.registrosDe("parametros_laborales")).filter((x) => x.data.ejercicio === 2027).length, 0);
});

test("el reparto de utilidades: sin datos de la empresa no hay número; con ellos, el de la maqueta", async () => {
  let r = await leer();
  assert.equal(r.ejercicio, 2026);
  assert.equal(r.utilidades.calculo.estado, "falta_empresa");
  assert.equal(r.utilidades.calculo.total, null);
  await m.correr(m.ana, "definir_reparto_de_utilidades", { ejercicio: 2026, a_repartir: "1600000", dias_todos: 16000, sueldos_todos: "20000000", mis_dias: 365, mi_sueldo: "540000", motivo: "datos del proyecto" });
  r = await leer();
  assert.equal(r.utilidades.calculo.total, "39850.00");
  assert.equal(r.utilidades.calculo.maximo, "135000.00");
  assert.equal(r.utilidades.calculo.fecha_limite, "2027-05-30");
  // corregir un dato no crea otro registro
  await m.correr(m.ana, "definir_reparto_de_utilidades", { ejercicio: 2026, patron: "persona", motivo: "es persona" });
  assert.equal((await m.registrosDe("reparto_utilidades")).length, 1);
  assert.equal((await leer()).utilidades.calculo.fecha_limite, "2027-06-29");
});

test("«Ya me pagaron» usa el recibo de siempre: se ve pagado y no se cuenta dos veces", async () => {
  const entrada = { periodo_desde: "2027-05-28", periodo_hasta: "2027-05-28", fecha_pago: "2027-05-28", tipo_nomina: "extraordinaria", percepciones: [{ tipo: "003", importe: "39850.00" }], huella: "utilidades|2026", motivo: "ya me pagaron" };
  const uno = await m.correr(m.ana, "registrar_recibo", entrada);
  const dos = await m.correr(m.ana, "registrar_recibo", entrada);
  assert.equal(dos.repetido, true);
  assert.equal(dos.recibo, uno.recibo);
  const r = await leer({ hoy: "2027-06-01", ejercicio: 2026 });
  assert.equal(r.utilidades.pagado.monto, "39850.00");
  assert.equal(r.utilidades.pagado.fecha, "2027-05-28");
  await m.correr(m.ana, "corregir_recibo", { recibo: uno.recibo, anular: true, motivo: "deshacer" });
  assert.equal((await leer({ hoy: "2027-06-01", ejercicio: 2026 })).utilidades.pagado, null);
});

test("otra persona no ve nada ni escribe", async () => {
  await assert.rejects(() => leer({}, m.ajena), (e: unknown) => e instanceof Error);
  await assert.rejects(() => m.correr(m.ajena, "definir_reparto_de_utilidades", { ejercicio: 2026, mi_dias: 1, motivo: "x" }), (e: unknown) => e instanceof Error);
  assert.equal((await m.sql("select count(*) as n from records where area_id = $1 and collection_id = any($2::uuid[])", [m.area, [m.cols.parametros_laborales, m.cols.reparto_utilidades]]))[0].n > 0, true);
  // quien solo lee (Carla) calcula, pero no guarda
  assert.ok((await leer({}, m.carla)).utilidades);
  await assert.rejects(() => m.correr(m.carla, "definir_reparto_de_utilidades", { ejercicio: 2026, mis_dias: 1, motivo: "x" }), falla("sin_permiso"));
});

test("un área anterior sin las colecciones nuevas sigue calculando y dice cómo ponerse al día", async () => {
  const admin = await m.base.admin();
  try {
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    await admin.query("delete from records where area_id = $1 and collection_id = any($2::uuid[])", [m.area, [m.cols.parametros_laborales, m.cols.reparto_utilidades]]);
    await admin.query("delete from collections where id = any($1::uuid[])", [[m.cols.parametros_laborales, m.cols.reparto_utilidades]]);
    await admin.query("commit");
  } finally {
    await admin.end();
  }
  const r = await leer();
  assert.equal(r.al_dia.parametros, false);
  assert.equal(renglon(r, "prima_antiguedad").estado, "falta_dato");
  await assert.rejects(() => m.confirmada(m.ana, "fijar_parametros_laborales", { ejercicio: 2030, uma: "100.00", motivo: "x" }), falla("invalido", /actualizar_trabajo/));
  // quien administra la pone al día y vuelve a poder cargar
  await runAction(m.pool, registro, m.ana, "trabajo.actualizar_trabajo", { area: m.area, motivo: "me pongo al día" });
  assert.equal((await leer()).al_dia.parametros, true);
});
