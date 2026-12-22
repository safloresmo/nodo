import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { acciones as accionesCasa } from "@nodo/casa";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones } from "@nodo/nucleo";
import { acciones as accionesProyectos } from "@nodo/proyectos";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones as accionesSalud } from "@nodo/salud";
import { acciones as accionesTrabajo } from "@nodo/trabajo";
import { candidatas, fijosDe } from "../modules/nucleo/src/dia.ts";

// «Tu día» con Postgres real: lo que se puede elegir, el máximo de cinco, lo hecho (a mano, por el área o solo), el cierre, pasar a
// otro día sin tocar la tarea, y el reloj en la zona de la persona (México, seis horas detrás de UTC). Cifras inventadas.

const registro = createRegistry([...acciones, ...accionesFinanzas, ...accionesCasa, ...accionesSalud, ...accionesTrabajo, ...accionesProyectos]);
const HOY = "2026-12-15";
let reloj = new Date("2026-12-15T16:00:00Z"); // 10:00 en México
const d = (n: number, desde = HOY) => new Date(Date.parse(`${desde}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let espacio = "";
const areas: Record<string, string> = {};

const arranque = new Date();
// el libro anota la hora real de la base; la prueba lo lleva al reloj que fijó, para que «hoy» sea hoy también ahí
const correr = async (actor: Actor, id: string, entrada: unknown = {}) => {
  const salida = await (runAction(pool, registro, actor, id, entrada, reloj) as Promise<any>);
  await sql("update ledger set at = $1 where at >= $2", [reloj, arranque]);
  return salida;
};
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const crear = (coleccion: string, datos: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: datos as Record<string, unknown> }, reason: "preparo la prueba", unit: "centavos" }));
const dia = (cierre = false) => correr(ana, "nucleo.leer_dia", cierre ? { cierre: true } : {});
const porTexto = (r: { candidatas: any[] }, texto: string): any => r.candidatas.find((c) => c.texto === texto);
const vence = async (tarea: string) => (await sql("select data->>'vence' as v from records where data->>'tarea' = $1", [tarea]))[0].v;

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 8);
  await withActor(pool, null, async (tx) => {
    espacio = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
  });
  const f = await correr(ana, "finanzas.crear_finanzas", { espacio, nombre: "Finanzas", motivo: "preparo la prueba" });
  areas.finanzas = f.area;
  const cuenta = (await crear(f.colecciones.cuentas, { nombre: "Nómina", clase: "corriente", moneda: "MXN" })).recordId;
  await correr(ana, "finanzas.saldo_inicial", { area: f.area, cuenta: "Nómina", saldo: "12000.00", fecha: "2026-11-01", motivo: "saldo" });
  await crear(f.colecciones.recurrentes, { nombre: "Luz", monto: 54000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: HOY, cuenta, estado: "activo" });
  await crear(f.colecciones.recurrentes, { nombre: "Agua", monto: 15000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: d(1), cuenta, estado: "activo" });

  const t = await correr(ana, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", motivo: "preparo la prueba" });
  await correr(ana, "trabajo.definir_empleo", { area: t.area, nombre: "Restaurante", motivo: "empleo" });
  await correr(ana, "trabajo.registrar_turno", { area: t.area, fecha: HOY, entrada: "14:00", salida: "21:30", estado: "Programado", motivo: "turno de hoy" });

  const s = await correr(ana, "salud.crear_salud", { espacio, nombre: "Salud", motivo: "preparo la prueba" });
  areas.salud = s.area;
  for (const n of [-1, -2, -3]) await correr(ana, "salud.registrar_peso", { area: s.area, kilos: 80, fecha: d(n), motivo: "peso" });
  await crear(s.colecciones.agenda, { fecha: HOY, que: "Dentista", tipo: "Cita médica", hora: "09:00", hecho: false });
  await crear(s.colecciones.agenda, { fecha: HOY, que: "Pedir estudios", tipo: "Cita médica", hecho: false });

  const c = await correr(ana, "casa.crear_casa", { espacio, nombre: "Casa", motivo: "preparo la prueba" });
  areas.casa = c.area;
  await sql("with m as (insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true) on conflict do nothing) insert into area_grants (area_id, workspace_id, user_id, level) values ($3, $1, $2, 'write')", [espacio, beto.userId, c.area]);
  await correr(ana, "casa.definir_quehacer", { area: c.area, tarea: "Sacar la basura", cada_dias: 2, responsable: ana.userId, proxima: HOY, motivo: "quehacer" });

  const p = await correr(ana, "proyectos.crear_proyectos", { espacio, nombre: "Proyectos", motivo: "preparo la prueba" });
  areas.proyectos = p.area;
  await correr(ana, "proyectos.nuevo_proyecto", { area: p.area, nombre: "Huerto", motivo: "proyecto" });
  for (const [tarea, dias] of [["Firmar el contrato", -2], ["Comprar macetas", 0], ["Medir la repisa", 1], ["Podar el limón", 3]] as const)
    await correr(ana, "proyectos.anadir_tarea_proyecto", { area: p.area, proyecto: "Huerto", tarea, vence: d(dias), motivo: "tarea" });
  // lo preparado es de días atrás: solo lo que pasa durante las pruebas es «de hoy»
  await sql("update ledger set at = $1::timestamptz - interval '3 days'", [reloj]);
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("lo que se puede elegir: lo de hoy y lo atrasado, lo de mañana que ya adelantan Proyectos y la casa; el turno y las citas con hora son parte del día", async () => {
  const r = await dia();
  assert.equal(r.fecha, HOY);
  assert.equal(r.hora, "10:00");
  assert.equal(r.plan, null);
  const textos = r.candidatas.map((c: any) => c.texto).sort();
  for (const esperado of ["Comprar macetas (Huerto)", "Firmar el contrato (Huerto)", "Luz", "Medir la repisa (Huerto)", "Pedir estudios", "Sacar la basura"]) assert.ok(textos.includes(esperado), esperado);
  for (const fuera of ["Agua", "Podar el limón (Huerto)", "Dentista a las 09:00", "Restaurante, 14:00–21:30"]) assert.ok(!textos.includes(fuera), `${fuera} no se elige`);
  assert.ok(r.candidatas.every((c: any) => c.urgencia !== "info"), "lo informativo no es una cosa por hacer");
  assert.deepEqual(r.fijos.map((x: any) => [x.hora, x.texto]), [["09:00", "Dentista a las 09:00"], ["14:00", "Restaurante, 14:00–21:30"]]);

  // dinero: ni botón de registrar ni acción; lo del área sí trae la suya y cómo deshacerla
  assert.equal(porTexto(r, "Luz").accion, undefined);
  assert.equal(porTexto(r, "Luz").monto, "$540.00");
  assert.equal(porTexto(r, "Firmar el contrato (Huerto)").accion.nombre, "proyectos.hacer_tarea");
  assert.equal(porTexto(r, "Sacar la basura").accion.nombre, "casa.hacer_quehacer");
  assert.equal(porTexto(r, "Pedir estudios").accion, undefined, "marcar una cita pide su versión: abre su pantalla");
});

test("quien solo lee un área no recibe botón de hacer", async () => {
  await sql("with m as (insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true) on conflict do nothing) insert into area_grants (area_id, workspace_id, user_id, level) values ($3, $1, $2, 'read') on conflict do nothing", [espacio, beto.userId, areas.proyectos]);
  const r = await correr(beto, "nucleo.leer_dia");
  assert.ok(r.candidatas.length > 0);
  assert.ok(r.candidatas.every((c: any) => c.accion === undefined));
  // y no ve lo de Ana más que lo que su acceso le deja
  assert.ok(!r.candidatas.some((c: any) => c.texto === "Luz"));
});

test("las reglas de elegir también valen sin base de datos", () => {
  const r = (tipo: string, fecha: string, extra: object = {}) => ({ clave: `${tipo}:${fecha}:${JSON.stringify(extra)}`, area: "a", nombre: "A", modulo: "m", tipo, texto: tipo, fecha, urgencia: "hoy", ir: "/", escribe: true, ...extra }) as any;
  const lista = [r("x", HOY), r("x", d(-1), { urgencia: "ahora" }), r("proyecto_tarea", d(1), { urgencia: "pronto" }), r("otro", d(1), { urgencia: "pronto" }), r("cita", HOY, { hora: "10:00" }), r("trabajo_turno", HOY, { hora: "14:00" }), r("trabajo_pago", HOY), r("racha", HOY), r("y", HOY, { urgencia: "info" })];
  assert.deepEqual(candidatas([...lista, { ...lista[0] }], HOY).map((c) => c.tipo), ["x", "x", "proyecto_tarea"], "sin repetir la misma clave");
  assert.deepEqual(fijosDe(lista, HOY).map((f) => f.hora), ["10:00", "14:00"]);
});

test("planear: hasta cinco, escrito a mano o de lo de hoy; la versión evita pisar otro dispositivo", async () => {
  const r = await dia();
  const luz = porTexto(r, "Luz");
  const firmar = porTexto(r, "Firmar el contrato (Huerto)");
  await assert.rejects(correr(ana, "nucleo.planear_dia", { cosas: [1, 2, 3, 4, 5, 6].map((n) => ({ texto: `Cosa ${n}` })), version: 0 }), /cosas/);
  await assert.rejects(correr(ana, "nucleo.planear_dia", { cosas: [{ clave: "trabajo:turno:inventada" }], version: 0 }), /ya no aparece/);
  await assert.rejects(correr(ana, "nucleo.planear_dia", { cosas: [{ clave: luz.clave }, { clave: luz.clave }], version: 0 }), /repetida/);

  const hecho = await correr(ana, "nucleo.planear_dia", { cosas: [{ clave: luz.clave }, { clave: firmar.clave }, { texto: "Llamar a mamá" }, { clave: porTexto(r, "Sacar la basura").clave }, { clave: porTexto(r, "Comprar macetas (Huerto)").clave }], version: 0 });
  assert.equal(hecho.version, 1);
  await assert.rejects(correr(ana, "nucleo.planear_dia", { cosas: [{ texto: "Otra cosa" }], version: 0 }), (e: any) => e.code === "conflicto");

  const p = (await dia()).plan;
  assert.deepEqual(p.cosas.map((c: any) => c.texto), ["Luz", "Firmar el contrato (Huerto)", "Llamar a mamá", "Sacar la basura", "Comprar macetas (Huerto)"]);
  assert.equal(p.cosas[0].area_nombre, "Finanzas");
  assert.ok(p.planeado);
  assert.equal(p.cosas.every((c: any) => !c.hecho), true);

  // reordenar y quitar conserva lo escrito a mano con su id
  const manual = p.cosas[2].id;
  await correr(ana, "nucleo.planear_dia", { cosas: [{ id: manual }, { clave: luz.clave }], version: 1 });
  assert.deepEqual((await dia()).plan.cosas.map((c: any) => c.texto), ["Llamar a mamá", "Luz"]);
  await correr(ana, "nucleo.planear_dia", { cosas: [{ clave: luz.clave }, { clave: firmar.clave }, { id: manual }, { clave: porTexto(r, "Sacar la basura").clave }], version: 2 });
});

test("hecho: lo escrito a mano se marca aquí; lo de un área, con la acción del área y su deshacer; lo que el área ya hizo aparece hecho; un pago no", async () => {
  let r = await dia();
  const v = () => r.plan.version;
  const manual = r.plan.cosas.find((c: any) => c.texto === "Llamar a mamá");
  assert.equal(manual.accion, undefined);
  await correr(ana, "nucleo.marcar_cosa_del_dia", { cosa: manual.id, hecho: true, version: v() });
  r = await dia();
  assert.equal(r.plan.cosas.find((c: any) => c.texto === "Llamar a mamá").hecho, true);
  assert.ok(r.plan.cosas.find((c: any) => c.texto === "Llamar a mamá").hecho_at);
  await assert.rejects(correr(ana, "nucleo.marcar_cosa_del_dia", { cosa: manual.id, hecho: false, version: 1 }), (e: any) => e.code === "conflicto");

  // Proyectos: se usa su acción; sin pasar por «marcar», la cosa aparece hecha porque salió de lo de hoy y el libro la tiene
  const firmar = r.plan.cosas.find((c: any) => c.texto === "Firmar el contrato (Huerto)");
  assert.equal(firmar.hecho, false);
  assert.equal(firmar.accion.nombre, "proyectos.hacer_tarea");
  const lote = (await correr(ana, firmar.accion.nombre, firmar.accion.entrada)).lote;
  r = await dia();
  assert.equal(r.plan.cosas.find((c: any) => c.texto === "Firmar el contrato (Huerto)").hecho, true);
  // y se deshace
  await correr(ana, firmar.accion.deshacer.nombre, { ...firmar.accion.deshacer.entrada, lote });
  r = await dia();
  assert.equal(r.plan.cosas.find((c: any) => c.texto === "Firmar el contrato (Huerto)").hecho, false, "deshecho: vuelve a pendiente");
  await correr(ana, firmar.accion.nombre, firmar.accion.entrada);

  // un cargo fijo que no se registró no aparece hecho solo porque se mire: el pago se atiende en su pantalla
  const luz = r.plan.cosas.find((c: any) => c.texto === "Luz");
  assert.equal(luz.hecho, false);
  assert.equal(luz.accion, undefined);
  assert.equal(luz.ir, `/a/${areas.finanzas}/vence`);
});

test("lo que desaparece de «Hoy» sin que la persona lo haga no cuenta como hecho: fecha cambiada o área archivada", async () => {
  let r = await dia();
  const original = r.plan.cosas.map((c: any) => (c.clave ? { clave: c.clave } : { id: c.id }));
  const medir = porTexto(r, "Medir la repisa (Huerto)");
  await correr(ana, "nucleo.planear_dia", { cosas: [...original, { clave: medir.clave }], version: r.plan.version });
  // mover su fecha la saca de lo de hoy, pero nadie la hizo
  await correr(ana, "proyectos.cambiar_tarea", { area: areas.proyectos, tarea: "Medir la repisa", vence: d(9), motivo: "se movió" });
  r = await dia();
  const movida = r.plan.cosas.find((c: any) => c.texto === "Medir la repisa (Huerto)");
  assert.equal(movida.hecho, false);
  await correr(ana, "proyectos.cambiar_tarea", { area: areas.proyectos, tarea: "Medir la repisa", vence: d(1), motivo: "otra vez" });
  await correr(ana, "nucleo.planear_dia", { cosas: original, version: (await dia()).plan.version });

  await sql("update areas set archived = true where id = $1", [areas.casa]);
  r = await dia();
  const basura = r.plan.cosas.find((c: any) => c.texto === "Sacar la basura");
  assert.ok(basura, "la cosa sigue en el plan con su texto");
  assert.equal(basura.hecho, false, "perder el área no la da por hecha");
  assert.equal(basura.accion, undefined);
  await sql("update areas set archived = false where id = $1", [areas.casa]);
});

test("lo que se hace en su pantalla aparece hecho solo: pagar un cargo, pesarse; y mover fechas o prioridad no cuenta", async () => {
  let r = await dia();
  const luz = porTexto(r, "Luz");
  const peso = porTexto(r, "Te falta pesarte hoy");
  const prioridad = porTexto(r, "Medir la repisa (Huerto)");
  assert.ok(peso && luz, "pesarse y pagar son cosas por hacer");
  assert.equal(r.candidatas.some((c: any) => /racha/i.test(c.texto)), false, "sin rachas");
  assert.equal(r.plan.cosas.find((c: any) => c.texto === "Luz").hecho, false);

  // la luz se paga en su pantalla, con la acción que trae «Hoy»
  const accionDeLuz = (await correr(ana, "nucleo.hoy")).renglones.find((x: any) => x.texto === "Luz").accion;
  await correr(ana, accionDeLuz.nombre, accionDeLuz.entrada);
  r = await dia();
  assert.equal(r.plan.cosas.find((c: any) => c.texto === "Luz").hecho, true, "pagar la luz la da por hecha");
  const cierre = await dia(true);
  assert.equal(cierre.hechos.grupos.some((g: any) => g.area === "Finanzas"), false, "su movimiento no cuenta como otra cosa");

  // mover fecha y prioridad a la vez no es hacerla
  await correr(ana, "nucleo.planear_dia", { cosas: [...r.plan.cosas.map((c: any) => (c.clave ? { clave: c.clave } : { id: c.id }))].concat([{ clave: prioridad.clave }]), version: r.plan.version });
  await correr(ana, "proyectos.cambiar_tarea", { area: areas.proyectos, tarea: "Medir la repisa", vence: d(9), prioridad: "Alta", motivo: "se movió" });
  r = await dia();
  assert.equal(r.plan.cosas.find((c: any) => c.texto === "Medir la repisa (Huerto)").hecho, false, "fecha y prioridad: no es hacerla");
  await correr(ana, "proyectos.cambiar_tarea", { area: areas.proyectos, tarea: "Medir la repisa", vence: d(1), motivo: "otra vez" });

  // pesarse: su clave es del área, no de un registro
  await correr(ana, "nucleo.planear_dia", { cosas: [...r.plan.cosas.filter((c: any) => c.texto !== "Medir la repisa (Huerto)").map((c: any) => (c.clave ? { clave: c.clave } : { id: c.id })), { clave: peso.clave }].slice(0, 5), version: (await dia()).plan.version });
  r = await dia();
  assert.equal(r.plan.cosas.find((c: any) => c.texto === "Te falta pesarte hoy").hecho, false);
  await correr(ana, "salud.registrar_peso", { area: areas.salud, kilos: 79.5, fecha: HOY, motivo: "peso de hoy" });
  r = await dia();
  assert.equal(r.plan.cosas.find((c: any) => c.texto === "Te falta pesarte hoy").hecho, true, "pesarse la da por hecha");
  // y vuelve a quedar el plan como estaba para lo que sigue
  const resto = r.plan.cosas.filter((c: any) => c.texto !== "Te falta pesarte hoy");
  await correr(ana, "nucleo.planear_dia", { cosas: resto.map((c: any) => (c.clave ? { clave: c.clave } : { id: c.id })), version: r.plan.version });
});

test("el cierre cuenta lo hecho de verdad: el plan por un lado y, aparte, lo que el libro propio de hoy dice, sin lo de otra persona", async () => {
  // Ana anota un gasto en Finanzas; Beto, en la Casa compartida
  await correr(ana, "finanzas.registrar_movimiento", { area: areas.finanzas, cuenta: "Nómina", concepto: "Café", monto: "45.00", fecha: HOY, motivo: "prueba" });
  await correr(beto, "casa.registrar_gasto", { area: areas.casa, concepto: "Súper", monto: "600.00", fecha: HOY, motivo: "prueba" });
  const r = await dia(true);
  assert.ok(r.hechos.otras >= 1);
  const areasDeLoHecho = r.hechos.grupos.map((g: any) => g.area);
  assert.ok(areasDeLoHecho.includes("Finanzas"), "lo de Ana");
  assert.ok(!areasDeLoHecho.includes("Casa"), "lo de Beto no se cuenta para Ana");
  assert.ok(!r.hechos.grupos.some((g: any) => g.area === "Proyectos"), "lo del plan (firmar el contrato) no se cuenta dos veces");
  assert.equal(r.hechos.otras, 2, "el café y el peso, que ya no está en el plan; lo de Beto no, ni el pago de la luz, que sí lo está");
  assert.ok(JSON.stringify(r.hechos).indexOf("45") === -1 && JSON.stringify(r.hechos).indexOf("600") === -1, "sin montos");
});

test("cerrar: lo hecho se guarda; lo pendiente pasa a mañana, a otro día o se quita; la tarea no cambia de fecha", async () => {
  // el plan de hoy: luz (pagada), firmar y llamar (hechas), la basura y las macetas (pendientes)
  const previo = await dia();
  const macetas = porTexto(previo, "Comprar macetas (Huerto)");
  await correr(ana, "nucleo.planear_dia", { cosas: [...previo.plan.cosas.map((c: any) => (c.clave ? { clave: c.clave } : { id: c.id })), { clave: macetas.clave }], version: previo.plan.version });
  const antes = await dia(true);
  const v = antes.plan.version;
  const basura = antes.plan.cosas.find((c: any) => c.texto === "Sacar la basura");
  const venceAntes = await vence("Comprar macetas");
  await assert.rejects(correr(ana, "nucleo.cerrar_dia", { version: v, decisiones: [{ cosa: basura.id, destino: "otro_dia", dia: HOY }] }), /de mañana en adelante/);
  await assert.rejects(correr(ana, "nucleo.cerrar_dia", { version: v - 1, decisiones: [] }), (e: any) => e.code === "conflicto");
  const cerrado = await correr(ana, "nucleo.cerrar_dia", { version: v, linea: "  El patio ya tiene lugar.  ", decisiones: [{ cosa: basura.id, destino: "otro_dia", dia: d(3) }] });
  assert.deepEqual([cerrado.hechas, cerrado.total], [3, 5], "luz, firmar y llamar se hicieron; basura y macetas quedaron");
  const hoy = (await dia()).plan;
  assert.ok(hoy.cerrado);
  assert.equal(hoy.linea, "El patio ya tiene lugar.");
  assert.deepEqual(hoy.cosas.map((c: any) => [c.texto, c.hecho, c.destino ?? null, c.pasa_a ?? null]), [
    ["Luz", true, null, null],
    ["Firmar el contrato (Huerto)", true, null, null],
    ["Llamar a mamá", true, null, null],
    ["Sacar la basura", false, "otro_dia", d(3)],
    ["Comprar macetas (Huerto)", false, "manana", d(1)],
  ]);
  assert.equal(await vence("Comprar macetas"), venceAntes, "pasar algo a mañana no mueve la fecha en su área");
  // ya cerrado: no se planea ni se marca ni se cierra otra vez
  await assert.rejects(correr(ana, "nucleo.planear_dia", { cosas: [], version: cerrado.version }), /cerrado/);
  await assert.rejects(correr(ana, "nucleo.cerrar_dia", { version: cerrado.version, decisiones: [] }), /cerrado/);

  // mañana ya trae lo que pasó, sin estar planeado; con el reloj ahí, esa es su lista
  const m = (await dia()).manana;
  assert.deepEqual(m.cosas.map((c: any) => c.texto), ["Comprar macetas (Huerto)"]);
  reloj = new Date("2026-12-16T16:00:00Z");
  const manana = await dia();
  assert.equal(manana.fecha, d(1));
  assert.deepEqual(manana.plan.cosas.map((c: any) => [c.texto, c.viene_de]), [["Comprar macetas (Huerto)", HOY]]);
  assert.equal(manana.plan.planeado, null, "pasar algo no planea el día");
  // el día anterior se ve, con su línea
  const ayer = await correr(ana, "nucleo.leer_dia", { dia: HOY });
  assert.equal(ayer.plan.linea, "El patio ya tiene lugar.");
  assert.deepEqual(manana.anteriores.map((a: any) => [a.dia, a.linea, a.hechas, a.total, a.cerrado]), [[HOY, "El patio ya tiene lugar.", 3, 5, true]]);
  reloj = new Date("2026-12-15T16:00:00Z");
});

test("un día que no cabe en el plan de otro: no se cierra a medias", async () => {
  // el 20 ya tiene cinco cosas; hoy (el 15) es otra persona de prueba con su propio día
  const eva: Actor = { userId: randomUUID() };
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'eva', 'Eva')", [eva.userId]));
  await correr(eva, "nucleo.planear_dia", { cosas: [{ texto: "Uno" }, { texto: "Dos" }], version: 0 });
  await sql("insert into day_plans (user_id, day, items) values ($1, $2, $3)", [eva.userId, d(5), JSON.stringify([1, 2, 3, 4, 5].map((n) => ({ id: `m-${n}`, texto: `Ya ${n}` })))]);
  const v = (await correr(eva, "nucleo.leer_dia")).plan;
  await assert.rejects(correr(eva, "nucleo.cerrar_dia", { version: v.version, decisiones: [{ cosa: v.cosas[0].id, destino: "otro_dia", dia: d(5) }] }), (e: any) => e.code === "limite");
  const intacto = (await correr(eva, "nucleo.leer_dia")).plan;
  assert.equal(intacto.cerrado, null, "el día sigue abierto");
  assert.equal(intacto.version, v.version);
  assert.equal((await sql("select jsonb_array_length(items) as n from day_plans where user_id = $1 and day = $2", [eva.userId, d(5)]))[0].n, 5);
  // «Ya no» lo quita del plan sin pasarlo a ningún día
  const ya = await correr(eva, "nucleo.cerrar_dia", { version: v.version, decisiones: [{ cosa: v.cosas[0].id, destino: "ya_no" }, { cosa: v.cosas[1].id, destino: "manana" }] });
  assert.deepEqual([ya.hechas, ya.total], [0, 1], "lo que ya no se hará no cuenta contra el día");
  assert.deepEqual((await sql("select items from day_plans where user_id = $1 and day = $2", [eva.userId, d(1)]))[0].items.map((c: any) => c.texto), ["Dos"]);
  // sin plan también se cierra, con su línea
  const sola: Actor = { userId: randomUUID() };
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'sola', 'Sola')", [sola.userId]));
  const c = await correr(sola, "nucleo.cerrar_dia", { version: 0, linea: "Un día tranquilo" });
  assert.deepEqual([c.hechas, c.total], [0, 0]);
});

test("el día es el de la zona de la persona: pasada la medianoche de México ya es otro, aunque en UTC sea el mismo", async () => {
  const zona = async (reloj0: string) => {
    reloj = new Date(reloj0);
    const { fecha, hora } = await correr(ana, "nucleo.estado_del_dia");
    return [fecha, hora];
  };
  assert.deepEqual(await zona("2026-12-16T05:30:00Z"), ["2026-12-15", "23:30"], "las 23:30 del 15 allá son las 05:30 del 16 en UTC");
  assert.deepEqual(await zona("2026-12-16T06:30:00Z"), ["2026-12-16", "00:30"]);
  await sql("update profiles set timezone = 'Asia/Tokyo' where user_id = $1", [ana.userId]);
  assert.deepEqual(await zona("2026-12-16T06:30:00Z"), ["2026-12-16", "15:30"]);
  await sql("update profiles set timezone = 'America/Mexico_City' where user_id = $1", [ana.userId]);
  reloj = new Date("2026-12-15T16:00:00Z");
});

test("una llave no entra a «Tu día»", async () => {
  await assert.rejects(correr({ userId: ana.userId, keyId: randomUUID() }, "nucleo.leer_dia"));
});
