import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { undoBatch, withActor } from "@nodo/db";
import { runAction } from "@nodo/plugin-sdk";
import { tableroDeNomina } from "../src/tableros.ts";
import { type Mundo, cuentaDeFinanzas, falla, movimientoDeFinanzas, preparar, registro } from "./ayuda.ts";

// El fondo de ahorro de nómina con Postgres real y cifras inventadas, con fechas fijas: nada depende del reloj (las lecturas llevan
// «ahora»). El recibo manda lo del trabajador; lo de la empresa sale del recibo o se estima con la configuración que regía.

let m: Mundo;
const MOTIVO = "prueba";
const AHORA = "2026-12-12T18:00:00Z";
const DESPUES = "2026-12-20T18:00:00Z";
const leer = (e: object = {}) => m.correr(m.ana, "fondo_de_ahorro", e);
const nada = () => m.sql("select (select count(*)::int from records where area_id = $1) as r, (select count(*)::int from ledger where area_id = $1) as l", [m.area]).then((x) => x[0]);

/** Un recibo semanal con sueldo, ISR y, si se pide, el descuento del fondo (y lo que pone la empresa si el recibo lo trae). */
const recibo = (desde: string, hasta: string, pago: string, ahorro: string | null, extra: Record<string, unknown> = {}) => ({
  periodo_desde: desde,
  periodo_hasta: hasta,
  fecha_pago: pago,
  percepciones: [{ tipo: "001", concepto: "Sueldo", gravado: "2000.00", exento: "0.00" }, ...((extra.empresa as object[] | undefined) ?? [])],
  deducciones: [{ tipo: "002", concepto: "ISR", importe: "100.00" }, ...(ahorro ? [{ tipo: "004", concepto: "Fondo de ahorro 10%", importe: ahorro, grupo: "ahorro" }] : [])],
  motivo: MOTIVO,
});

before(async () => {
  m = await preparar();
  await m.correr(m.ana, "definir_empleo", { nombre: "Restaurante", moneda: "MXN", periodo_pago: "Semanal", ingreso: "2026-11-01", motivo: MOTIVO });
});
after(() => m?.cerrar());

test("sin fondo ni recibos con ahorro dice cómo empezar y no pone ceros", async () => {
  const r = await leer({ ahora: AHORA });
  assert.equal(r.empleos.length, 0);
  const uno = await leer({ ahora: AHORA, empleo: "Restaurante" });
  assert.equal(uno.empleos[0].saldo, null);
  assert.equal(uno.empleos[0].configuracion.vigente, null);
  assert.match(uno.empleos[0].avisos.join(" "), /definir_fondo_de_ahorro/);
});

test("definir el fondo: el 10 % que la empresa iguala, con entrega en diciembre; la primera configuración rige de siempre y se puede ensayar", async () => {
  const antes = await nada();
  const ensayo = await m.correr(m.ana, "definir_fondo_de_ahorro", { porcentaje_trabajador: 10, empresa_iguala: true, base: "sueldo", entrega_mes: 12, entrega_dia: 15, motivo: MOTIVO, prueba: true });
  assert.equal(ensayo.prueba, true);
  assert.deepEqual(await nada(), antes);
  const hecho = await m.correr(m.ana, "definir_fondo_de_ahorro", { porcentaje_trabajador: 10, empresa_iguala: true, base: "sueldo", entrega_mes: 12, entrega_dia: 15, motivo: MOTIVO });
  assert.deepEqual([hecho.creada, hecho.cerro, hecho.configuracion.desde, hecho.configuracion.empresa, hecho.configuracion.porcentaje_trabajador], [true, null, "2000-01-01", "iguala lo tuyo", 10]);
  // nada que definir, un porcentaje fuera de rango o una empresa que iguala y pone otro porcentaje no se aceptan
  await assert.rejects(m.correr(m.ana, "definir_fondo_de_ahorro", { motivo: MOTIVO }), falla("invalido", /nada que definir/));
  await assert.rejects(m.correr(m.ana, "definir_fondo_de_ahorro", { porcentaje_trabajador: 101, motivo: MOTIVO }));
  await assert.rejects(m.correr(m.ana, "definir_fondo_de_ahorro", { empresa_iguala: true, porcentaje_empresa: 5, motivo: MOTIVO }), falla("invalido", /iguala lo tuyo o pone/));
  // la misma fecha de inicio corrige la configuración en vez de crear otra
  const corregida = await m.correr(m.ana, "definir_fondo_de_ahorro", { desde: "2000-01-01", entrega_dia: 20, motivo: MOTIVO });
  assert.deepEqual([corregida.creada, corregida.fondo === hecho.fondo, corregida.configuracion.entrega_dia, corregida.configuracion.entrega_mes, corregida.configuracion.empresa_iguala], [false, true, 20, 12, true]);
  await m.correr(m.ana, "definir_fondo_de_ahorro", { desde: "2000-01-01", entrega_dia: 15, motivo: MOTIVO });
});

test("tres recibos semanales: el saldo es lo que dicen los recibos y la empresa iguala (estimado, y dicho)", async () => {
  for (const [a, b, p] of [["2026-11-16", "2026-11-22", "2026-11-27"], ["2026-11-23", "2026-11-29", "2026-12-04"], ["2026-11-30", "2026-12-06", "2026-12-11"]] as const) await m.correr(m.ana, "registrar_recibo", recibo(a, b, p, "200.00"));
  const r = await leer({ ahora: AHORA, empleo: "Restaurante" });
  const e = r.empleos[0];
  assert.deepEqual(e.saldo, { trabajador: "600.00", empresa_real: "0.00", empresa_estimada: "600.00", empresa: "600.00", total: "1200.00", recibos: 3, desde: "2026-11-27", estimado: true });
  assert.deepEqual(e.por_anio, [{ anio: 2026, trabajador: "600.00", empresa_real: "0.00", empresa_estimada: "600.00", empresa: "600.00", total: "1200.00" }]);
  assert.equal(e.aportaciones.length, 3);
  assert.ok(e.aportaciones.every((a: any) => a.empresa_estimada === true && a.trabajador === "200.00" && a.empresa === "200.00"));
  assert.deepEqual(e.proxima_entrega, { fecha: "2026-12-15", mes: 12, dia: 15, en_dias: 3 });
  assert.equal(r.estimado, true);
  assert.match(e.avisos.join(" "), /ligado a una cuenta de Finanzas/);
  // lo mismo, sin nombrar el empleo (el único con fondo)
  assert.equal((await leer({ ahora: AHORA })).empleos.length, 1);
});

test("el recibo manda: corregir un recibo corrige el fondo (no hay copia), y el porcentaje no decide lo del trabajador", async () => {
  const lista = (await m.sql("select r.id, r.data ->> 'fecha_pago' as pago from records r join collections c on c.id = r.collection_id where c.key = 'recibos' and r.area_id = $1 order by 2", [m.area]));
  const primero = lista[0]!.id;
  const antes = await m.correr(m.ana, "corregir_recibo", { recibo: primero, deducciones: [{ tipo: "002", concepto: "ISR", importe: "100.00" }, { tipo: "004", concepto: "Fondo de ahorro", importe: "250.00", grupo: "ahorro" }], motivo: MOTIVO });
  assert.equal((await leer({ ahora: AHORA })).empleos[0].saldo.trabajador, "650.00");
  await withActor(m.pool, m.ana, (tx) => undoBatch(tx, antes.lote, MOTIVO));
  assert.equal((await leer({ ahora: AHORA })).empleos[0].saldo.trabajador, "600.00");
  // un recibo anulado deja de contar
  const extra = await m.correr(m.ana, "registrar_recibo", recibo("2026-12-07", "2026-12-13", "2026-12-18", "200.00"));
  assert.equal((await leer({ ahora: "2026-12-19T18:00:00Z" })).empleos[0].saldo.total, "1600.00");
  await m.correr(m.ana, "corregir_recibo", { recibo: extra.recibo, anular: true, motivo: MOTIVO });
  assert.equal((await leer({ ahora: "2026-12-19T18:00:00Z" })).empleos[0].saldo.total, "1200.00");
});

test("cambiar a 13 % desde el 1 de enero: cierra la anterior, hereda lo demás y los recibos viejos siguen con la suya", async () => {
  const antes = await nada();
  await m.correr(m.ana, "definir_fondo_de_ahorro", { porcentaje_trabajador: 13, desde: "2027-01-01", motivo: MOTIVO, prueba: true });
  assert.deepEqual(await nada(), antes);
  const c = await m.correr(m.ana, "definir_fondo_de_ahorro", { porcentaje_trabajador: 13, desde: "2027-01-01", motivo: MOTIVO });
  assert.equal(c.creada, true);
  assert.ok(c.cerro);
  assert.deepEqual([c.configuracion.porcentaje_trabajador, c.configuracion.empresa, c.configuracion.entrega_mes, c.configuracion.entrega_dia, c.configuracion.base], [13, "iguala lo tuyo", 12, 15, "sueldo"]);
  const r = (await leer({ ahora: "2027-01-10T18:00:00Z", empleo: "Restaurante" })).empleos[0];
  assert.deepEqual(r.configuracion.historial.map((h: any) => [h.desde, h.hasta, h.porcentaje_trabajador]), [["2027-01-01", null, 13], ["2000-01-01", "2026-12-31", 10]]);
  assert.equal(r.configuracion.vigente.porcentaje_trabajador, 13);
  // una configuración entre dos ya hechas, o anterior a otra, no se acepta
  await assert.rejects(m.correr(m.ana, "definir_fondo_de_ahorro", { porcentaje_trabajador: 11, desde: "2026-06-01", motivo: MOTIVO }), falla("invalido", /ya hay una configuración que empieza/));
  // un recibo de enero con el 13 %: lo del trabajador es el del recibo y lo de la empresa, lo que el recibo trae, no una estimación
  await m.correr(m.ana, "registrar_recibo", recibo("2026-12-28", "2027-01-03", "2027-01-08", "260.00", { empresa: [{ tipo: "005", concepto: "Fondo de ahorro, empresa", gravado: "0.00", exento: "270.00", grupo: "ahorro" }] }));
  const s = (await leer({ ahora: "2027-01-10T18:00:00Z", empleo: "Restaurante" })).empleos[0];
  assert.deepEqual([s.saldo.trabajador, s.saldo.empresa_real, s.saldo.empresa_estimada, s.saldo.total], ["860.00", "270.00", "600.00", "1730.00"]);
  assert.deepEqual(s.por_anio.map((p: any) => [p.anio, p.total]), [[2027, "530.00"], [2026, "1200.00"]]);
});

test("el tope anual limita lo que se estima de la empresa, no lo del trabajador", async () => {
  await m.correr(m.ana, "definir_fondo_de_ahorro", { desde: "2027-01-01", tope_anual: "100.00", motivo: MOTIVO });
  await m.correr(m.ana, "registrar_recibo", recibo("2027-01-04", "2027-01-10", "2027-01-15", "260.00"));
  const s = (await leer({ ahora: "2027-01-20T18:00:00Z", empleo: "Restaurante", anio: 2027 })).empleos[0];
  assert.deepEqual(s.aportaciones.map((a: any) => [a.fecha, a.trabajador, a.empresa, a.empresa_estimada]), [["2027-01-08", "260.00", "270.00", false], ["2027-01-15", "260.00", "0.00", false]]);
  await m.correr(m.ana, "definir_fondo_de_ahorro", { desde: "2027-01-01", tope_anual: null, motivo: MOTIVO });
  const sin = (await leer({ ahora: "2027-01-20T18:00:00Z", empleo: "Restaurante", anio: 2027 })).empleos[0];
  assert.equal(sin.aportaciones[1].empresa, "260.00");
});

test("ligar el fondo a una cuenta de Finanzas: de clase inversión, en la misma moneda, una sola vez, y se quita sin tocarla", async () => {
  const f = await cuentaDeFinanzas(m, "Fondo de ahorro");
  const corriente = await cuentaDeFinanzas(m, "Banco", "corriente", "MXN", f.area);
  const dolares = await cuentaDeFinanzas(m, "Fondo en dólares", "inversion", "USD", f.area);
  const antes = await nada();
  const ensayo = await m.correr(m.ana, "ligar_fondo", { finanzas: f.area, cuenta: "Fondo de ahorro", motivo: MOTIVO, prueba: true });
  assert.equal(ensayo.prueba, true);
  assert.deepEqual(await nada(), antes);
  await assert.rejects(m.correr(m.ana, "ligar_fondo", { finanzas: f.area, cuenta: "Banco", motivo: MOTIVO }), falla("invalido", /clase «corriente».*«inversion»/));
  await assert.rejects(m.correr(m.ana, "ligar_fondo", { finanzas: f.area, cuenta: dolares.cuenta, motivo: MOTIVO }), falla("invalido", /USD/));
  await assert.rejects(m.correr(m.ana, "ligar_fondo", { finanzas: f.area, cuenta: "No existe", motivo: MOTIVO }), falla("no_existe"));
  await assert.rejects(m.correr(m.ana, "ligar_fondo", { finanzas: f.area, motivo: MOTIVO }), falla("invalido", /cuenta/));
  void corriente;
  const ligada = await m.correr(m.ana, "ligar_fondo", { finanzas: f.area, cuenta: "fondo de AHORRO", motivo: MOTIVO });
  assert.deepEqual([ligada.cuenta, ligada.nombre, ligada.avisos], [f.cuenta, "Fondo de ahorro", []]);
  const r = (await leer({ ahora: "2027-01-20T18:00:00Z", empleo: "Restaurante" })).empleos[0];
  assert.deepEqual(r.finanzas, { cuenta: f.cuenta, nombre: "Fondo de ahorro", visible: true, en_patrimonio: true });
  assert.ok(!/ligado a una cuenta/.test(r.avisos.join(" ")));
  // otro empleo no puede usar la misma cuenta
  await m.correr(m.ana, "definir_empleo", { nombre: "Otro", moneda: "MXN", motivo: MOTIVO });
  await assert.rejects(m.correr(m.ana, "ligar_fondo", { empleo: "Otro", finanzas: f.area, cuenta: "Fondo de ahorro", motivo: MOTIVO }), falla("invalido", /ya es el fondo de «Restaurante»/));
  // el otro empleo ya no se usa: así «Restaurante» vuelve a ser el único vigente
  await m.correr(m.ana, "definir_empleo", { empleo: "Otro", hasta: "2026-01-01", motivo: MOTIVO });
  // quitar el enlace: no toca la cuenta
  const lote = (await m.correr(m.ana, "ligar_fondo", { finanzas: f.area, quitar: true, motivo: MOTIVO })).lote;
  assert.equal((await leer({ ahora: AHORA, empleo: "Restaurante" })).empleos[0].finanzas, null);
  assert.equal((await m.sql("select count(*)::int as n from records where id = $1 and not archived", [f.cuenta]))[0].n, 1);
  await assert.rejects(m.correr(m.ana, "ligar_fondo", { finanzas: f.area, quitar: true, motivo: MOTIVO }), falla("invalido", /ningún|ninguna/));
  void lote;
  await m.correr(m.ana, "ligar_fondo", { finanzas: f.area, cuenta: f.cuenta, motivo: MOTIVO });
  // un cambio de cuenta de otra área no pasa por esta vía
  await assert.rejects(m.correr(m.beto, "ligar_fondo", { finanzas: m.area, cuenta: "Fondo de ahorro", motivo: MOTIVO }), falla("no_existe"));
});

test("la entrega: dice lo que llevaba, la diferencia con lo estimado y la receta del ingreso; ligarla no duplica y el fondo queda en cero", async () => {
  const f = await cuentaDeFinanzas(m, "BBVA nómina", "corriente");
  const entrada = { fecha: "2026-12-15", monto: "1250.00", finanzas: f.area, cuenta: "BBVA nómina", motivo: MOTIVO };
  const antes = await nada();
  await m.correr(m.ana, "registrar_entrega_de_fondo", { ...entrada, prueba: true });
  assert.deepEqual(await nada(), antes);
  const e = await m.correr(m.ana, "registrar_entrega_de_fondo", entrada);
  assert.deepEqual([e.saldo_a_la_fecha, e.diferencia, e.estimado, e.pendiente_despues, e.ligada, e.repetido, e.ingreso_finanzas], ["1200.00", "50.00", true, "1050.00", false, false, null]);
  assert.deepEqual([e.para_finanzas.accion, e.para_finanzas.entrada.clase, e.para_finanzas.entrada.monto, e.para_finanzas.entrada.fecha, e.para_finanzas.entrada.cuenta, e.para_finanzas.entrada.huella.startsWith("trabajo|fondo|")], ["finanzas.registrar_movimiento", "ingreso", "1250.00", "2026-12-15", "BBVA nómina", true]);
  assert.match(e.avisos.join(" "), /estimado/);
  // una segunda vez sin el ingreso no escribe otra entrega ni cambia nada
  assert.equal((await m.correr(m.ana, "registrar_entrega_de_fondo", entrada)).repetido, true);
  assert.equal((await m.sql("select count(*)::int as n from records r join collections c on c.id = r.collection_id where c.key = 'entregas_de_fondo' and r.area_id = $1 and not r.archived", [m.area]))[0].n, 1);
  // con otro monto el mismo día es otra cosa: se pide deshacer
  await assert.rejects(m.correr(m.ana, "registrar_entrega_de_fondo", { ...entrada, monto: "1000.00" }), falla("invalido", /ya hay una entrega el 2026-12-15/));
  // Finanzas registra el ingreso con la huella de la receta y la entrega se liga a él
  const mov = await movimientoDeFinanzas(m, f, 125000, "2026-12-15", {}, e.para_finanzas.entrada.huella);
  const ligada = await m.correr(m.ana, "registrar_entrega_de_fondo", entrada);
  assert.deepEqual([ligada.ligada, ligada.ingreso_finanzas, ligada.repetido, ligada.para_finanzas, ligada.entrega === e.entrega], [true, mov, false, null, true]);
  assert.equal((await m.sql("select data ->> 'ingreso_finanzas' as i from records where id = $1", [e.entrega]))[0].i, mov);
  // el mismo ingreso no se une a dos entregas
  await assert.rejects(m.correr(m.ana, "registrar_entrega_de_fondo", { fecha: "2027-01-15", monto: "1250.00", finanzas: f.area, movimiento: mov, motivo: MOTIVO }), falla("invalido", /ya está ligado/));
  // el fondo queda en cero tras la entrega: lo que llegó después empieza de nuevo
  const r = (await leer({ ahora: DESPUES, empleo: "Restaurante", anio: 2026 })).empleos[0];
  assert.equal(r.saldo.total, "0.00");
  assert.deepEqual(r.entregas.map((x: any) => [x.fecha, x.monto, x.saldo, x.diferencia, x.estimado, x.ingreso_finanzas]), [["2026-12-15", "1250.00", "1200.00", "50.00", true, mov]]);
  const enero = (await leer({ ahora: "2027-01-20T18:00:00Z", empleo: "Restaurante" })).empleos[0];
  assert.equal(enero.saldo.total, "1050.00");
  assert.equal(enero.proxima_entrega.fecha, "2027-12-15");
});

test("una entrega se revierte por su lote y el fondo vuelve a llevar lo que llevaba", async () => {
  const f = await cuentaDeFinanzas(m, "Otra cuenta", "corriente");
  const e = await m.correr(m.ana, "registrar_entrega_de_fondo", { fecha: "2027-01-20", monto: "500.00", finanzas: f.area, motivo: MOTIVO });
  assert.equal((await leer({ ahora: "2027-01-21T18:00:00Z", empleo: "Restaurante" })).empleos[0].saldo.total, "0.00");
  await withActor(m.pool, m.ana, (tx) => undoBatch(tx, e.lote, MOTIVO));
  assert.equal((await leer({ ahora: "2027-01-21T18:00:00Z", empleo: "Restaurante" })).empleos[0].saldo.total, "1050.00");
});

test("una llave con nivel «datos» define y lee el fondo; la que solo lee no escribe", async () => {
  const llave = async (nivel: string) => withActor(m.pool, m.ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [m.ana.userId, nivel, crypto.randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, m.area, m.espacio, nivel]);
    return { userId: m.ana.userId, keyId: k as string };
  });
  const datos = await llave("write");
  const lector = await llave("read");
  const como = (a: typeof datos, id: string, e: object) => runAction(m.pool, registro, a, `trabajo.${id}`, { area: m.area, ...e }) as Promise<any>;
  assert.equal((await como(datos, "definir_fondo_de_ahorro", { desde: "2027-01-01", porcentaje_trabajador: 13, motivo: MOTIVO, prueba: true })).prueba, true);
  assert.ok((await como(lector, "fondo_de_ahorro", { ahora: DESPUES })).empleos.length >= 1);
  await assert.rejects(como(lector, "definir_fondo_de_ahorro", { porcentaje_trabajador: 12, motivo: MOTIVO }), falla("sin_permiso"));
  await assert.rejects(como(lector, "registrar_entrega_de_fondo", { fecha: "2027-02-01", monto: "1.00", motivo: MOTIVO }), falla("sin_permiso"));
});

test("el tablero «Nómina» dice lo que llevas, de quién es y cuándo se entrega; sin fondo, cómo empezar", async () => {
  const bloques = async (area: string, ahora: string) => {
    const t = (await m.sql("select id from dashboards where area_id = $1 and name = 'Nómina'", [area]))[0].id;
    return (await runAction(m.pool, registro, m.ana, "trabajo.ver_tablero_trabajo", { tablero: t, ahora })) as any;
  };
  const v = await bloques(m.area, "2026-12-12T18:00:00Z");
  assert.deepEqual(Object.entries(v.datos).filter(([, x]: any) => x.estado !== "ok"), []);
  // el tablero de ahora tiene las tres hojas del fondo
  assert.deepEqual(v.definicion.bloques.filter((b: any) => b.id.startsWith("fondo-")).map((b: any) => b.id), ["fondo-total", "fondo-partes", "fondo-entrega"]);
  // un área con nómina pero sin fondo: la cifra viene vacía y la frase dice cómo empezar
  const nueva = (await runAction(m.pool, registro, m.ana, "trabajo.crear_trabajo", { espacio: m.espacio, nombre: "Sin fondo", partes: ["turnos", "nomina"], motivo: MOTIVO })) as any;
  const vacia = await bloques(nueva.area, "2026-12-12T18:00:00Z");
  assert.equal(vacia.datos["fondo-total"].estado, "ok");
  assert.equal(vacia.datos["fondo-total"].valor, null);
  assert.match(JSON.stringify(vacia.definicion.bloques.find((b: any) => b.id === "fondo-total")), /pídele a tu agente que lo defina/);
});

test("un área anterior al fondo sigue con su nómina, pide ponerse al día y «actualizar_trabajo» le trae el fondo y su tablero sin pisar lo editado", async () => {
  const vieja = (await runAction(m.pool, registro, m.ana, "trabajo.crear_trabajo", { espacio: m.espacio, nombre: "Vieja", partes: ["turnos", "nomina"], motivo: MOTIVO })) as any;
  const admin = await m.base.admin();
  try {
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    await admin.query("delete from collections where area_id = $1 and key in ('fondos_de_ahorro', 'entregas_de_fondo')", [vieja.area]);
    await admin.query("update collections set schema = jsonb_set(schema, '{campos}', (schema -> 'campos') - 'fondo_cuenta') where area_id = $1 and key = 'empleos'", [vieja.area]);
    await admin.query("update dashboards set definition = $2 where area_id = $1 and name = 'Nómina'", [vieja.area, JSON.stringify(tableroDeNomina(false))]);
    await admin.query("commit");
  } finally {
    await admin.end();
  }
  const en = (id: string, e: object = {}) => runAction(m.pool, registro, m.ana, `trabajo.${id}`, { area: vieja.area, ...e }) as Promise<any>;
  await en("definir_empleo", { nombre: "Taller", moneda: "MXN", motivo: MOTIVO });
  assert.ok((await en("nomina")).empleos.length === 1);
  await assert.rejects(en("definir_fondo_de_ahorro", { porcentaje_trabajador: 10, motivo: MOTIVO }), falla("invalido", /anterior al fondo de ahorro/));
  const a = await en("actualizar_trabajo", { motivo: MOTIVO });
  assert.deepEqual([a.creadas.sort(), a.campos_anadidos, a.tableros_cambiados, a.tableros_editados], [["entregas_de_fondo", "fondos_de_ahorro"], { empleos: ["fondo_cuenta"] }, ["Nómina"], []]);
  assert.equal((await m.sql("select count(*)::int as n from dashboards where area_id = $1 and name like 'Nómina%'", [vieja.area]))[0].n, 1);
  assert.deepEqual(await en("actualizar_trabajo", { motivo: MOTIVO }), { creadas: [], campos_anadidos: {}, tableros_cambiados: [], tableros_editados: [] });
  assert.ok((await en("definir_fondo_de_ahorro", { porcentaje_trabajador: 10, motivo: MOTIVO })).creada);
  // un tablero de antes que alguien editó se deja como está
  await m.sql("update dashboards set definition = jsonb_set($2::jsonb, '{bloques}', ($2::jsonb -> 'bloques') - 8), version = version + 1 where area_id = $1 and name = 'Nómina'", [vieja.area, JSON.stringify(tableroDeNomina(false))]);
  assert.deepEqual((await en("actualizar_trabajo", { motivo: MOTIVO })).tableros_editados, ["Nómina"]);
});
