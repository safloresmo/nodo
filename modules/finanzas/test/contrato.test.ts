import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, hashFriendToken, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type Example, createRegistry, runAction } from "@nodo/plugin-sdk";
import { validateDashboard } from "@nodo/blocks";
import { avisosFinanzas } from "../src/avisos.ts";
import { acciones, modulo } from "../src/index.ts";

// Lo que toda acción de Finanzas cumple sin que nadie escriba su prueba: permiso, motivo, ensayo y marcas para agentes.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() };
let ids: Example;
let area = "";
let lector: Actor;
let tablero = "";
const cols: Record<string, string> = {};
const ejemplos: Record<string, object> = {};

// necesitan un gasto de otra área: su permiso y su ensayo se prueban en tests/conexiones.test.ts
const CON_OTRA_AREA = new Set(["finanzas.anotar_de_area", "finanzas.igualar_conexion", "finanzas.soltar_conexion", "finanzas.conectar_gastos", "finanzas.es_de"]);
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const crear = (coleccion: string, data: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: data as Record<string, unknown> }, reason: "preparo la prueba", unit: "centavos" }));
const cuenta = async (nombre: string, extra: object = {}) => (await crear(cols.cuentas!, { nombre, clase: "corriente", moneda: "MXN", ...extra })).recordId;
const estado = async () => withActor(pool, ana, async (tx) => ({ libro: (await tx.query("select count(*) as n from ledger where area_id = $1", [area])).rows[0].n, registros: (await tx.query("select count(*) as n, coalesce(sum(version), 0) as v from records where area_id = $1", [area])).rows[0] }));

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  const ws = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'caro', 'Caro')", [caro.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const hecha = await correr(ana, "finanzas.crear_finanzas", { espacio: ws, motivo: "preparo la prueba" });
  area = hecha.area;
  tablero = hecha.tablero;
  Object.assign(cols, hecha.colecciones);
  const nomina = await cuenta("Nómina");
  await cuenta("Efectivo");
  const azul = await cuenta("Azul", { clase: "credito", dia_corte: 5, dia_pago: 25 });
  await crear(cols.categorias!, { nombre: "Comida" });
  await crear(cols.metas!, { nombre: "Viaje", moneda: "MXN" });
  await cuenta("Fondo", { clase: "inversion" });
  await cuenta("Afore", { clase: "retiro", retiro_tipo: "afore" });
  await correr(ana, "finanzas.definir_condiciones", { area, cuenta: "Fondo", desde: "2020-01-01", tramos: [{ tasa: 13 }], retencion: 0.9, motivo: "preparo la prueba" });
  const sueldo = await crear(cols.ingresos_recurrentes!, { nombre: "Sueldo", monto: 2000000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: "2026-12-15", cuenta: nomina, estado: "activo" });
  await correr(ana, "finanzas.saldo_inicial", { area, cuenta: "Nómina", saldo: "5000.00", motivo: "preparo la prueba" });
  const t = await correr(ana, "finanzas.registrar_traspaso", { area, de: "Nómina", a: "Efectivo", monto: "10.00", motivo: "preparo la prueba" });
  const pago = await correr(ana, "finanzas.registrar_pago", { area, comercio: "Tienda", monto: "5.00", motivo: "preparo la prueba" });
  const rec = await crear(cols.recurrentes!, { nombre: "Luz", monto: 10000, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: "2026-12-15", cuenta: nomina });
  const cuota = await crear(cols.cuotas!, { cuenta: azul, fecha: "2098-04-25", monto: 30000, moneda: "MXN", concepto: "Estado de cuenta" });
  const mov = await crear(cols.movimientos!, { fecha: "2026-12-13", cuenta: nomina, importe: -100, moneda: "MXN", concepto: "Café", clase: "gasto" });
  const ledger = (await withActor(pool, ana, (tx) => tx.query("select id from ledger where target_id = $1", [mov.recordId]))).rows[0].id;
  ids = { espacio: ws, area, coleccion: cols.movimientos!, registro: mov.recordId, version: mov.record.version, renglon: ledger, lote: randomUUID(), tablero, invitacion: randomUUID() };
  // lo que cada ejemplo con ensayo necesita de verdad
  Object.assign(ejemplos, {
    "finanzas.deshacer_operacion": { movimiento: t.movimientos[0].movimiento, motivo: "ensayo" },
    "finanzas.acomodar_pago": { area, pago: pago.pago, version: pago.version, cuenta: "Nómina", motivo: "ensayo" },
    "finanzas.registrar_recurrente": { area, recurrente: rec.recordId, version: rec.record.version, motivo: "ensayo" },
    "finanzas.registrar_ingreso": { area, ingreso: sueldo.recordId, version: sueldo.record.version, motivo: "ensayo" },
    "finanzas.recategorizar": { area, movimientos: [{ registro: mov.recordId, version: mov.record.version }], categoria: "Comida", motivo: "ensayo" },
    "finanzas.saldo_inicial": { area, cuenta: "Azul", saldo: "-10.00", motivo: "ensayo" },
    "finanzas.ajustar_cuota": { area, cuota: cuota.recordId, version: cuota.record.version, monto: "310.00", motivo: "ensayo" },
  });
  // dos tandas para lo que necesita una: una que participas y una que organizas
  const tanda = (nombre: string, rol: string) => ({ area, nombre, rol, aportacion: "100.00", frecuencia: "semanal", primera_fecha: "2026-12-18", participantes: ["Ana", "Beto", "Caro"].map((n) => ({ nombre: n, tuyo: n === "Caro" })), motivo: "preparo la prueba" });
  await correr(ana, "finanzas.crear_tanda", tanda("Oficina", "participo"));
  await correr(ana, "finanzas.crear_tanda", tanda("Familia", "organizo"));
  Object.assign(ejemplos, {
    "finanzas.anotar_pago_de_tanda": { area, tanda: "Oficina", cuenta: "Nómina", motivo: "ensayo" },
    "finanzas.cobrar_tanda": { area, tanda: "Oficina", cuenta: "Nómina", motivo: "ensayo" },
    "finanzas.entregar_tanda": { area, tanda: "Familia", cuenta: "Nómina", monto: "100.00", motivo: "ensayo" },
    "finanzas.cambiar_orden_de_tanda": { area, tanda: "Familia", numero: 2, direccion: "bajar", motivo: "ensayo" },
    "finanzas.cambiar_tanda": { area, tanda: "Familia", organiza: "Ana", motivo: "ensayo" },
    "finanzas.quitar_tanda": { area, tanda: "Familia", motivo: "ensayo" },
  });
  // una cuenta entre amigos con una deuda, un pago, un enlace y un aviso, para lo que necesita ids de verdad
  await correr(ana, "finanzas.crear_cuenta_de_amigos", { area, nombre: "Playa", tu_nombre: "Ana", amigos: ["Bruno", "Celia"], motivo: "preparo la prueba" });
  const gastoDeAmigos = await correr(ana, "finanzas.anotar_gasto_de_amigos", { area, grupo: "Playa", concepto: "Súper", monto: "300.00", division: "igual", anotar: false, motivo: "preparo la prueba" });
  const pagoDeAmigos = await correr(ana, "finanzas.anotar_pago_de_amigos", { area, grupo: "Playa", de: "Celia", a: "yo", monto: "10.00", anotar: false, motivo: "preparo la prueba" });
  const enlaceDeAmigos = await correr(ana, "finanzas.compartir_cuenta_de_amigos", { area, grupo: "Playa", motivo: "preparo la prueba" });
  const admin = await base.admin();
  await admin.query("select app.friend_notice_add($1, 2, 1, 5000)", [hashFriendToken(enlaceDeAmigos.token)]);
  const aviso = (await admin.query("select id from friend_notices")).rows[0].id as string;
  await admin.end();
  Object.assign(ejemplos, {
    "finanzas.cambiar_cuenta_de_amigos": { area, grupo: "Playa", agregar: ["Dani"], motivo: "ensayo" },
    "finanzas.anotar_gasto_de_amigos": { area, grupo: "Playa", concepto: "Taxi", monto: "100.00", division: "igual", anotar: false, motivo: "ensayo" },
    "finanzas.cambiar_gasto_de_amigos": { area, grupo: "Playa", gasto: gastoDeAmigos.gasto, monto: "330.00", motivo: "ensayo" },
    "finanzas.quitar_gasto_de_amigos": { area, grupo: "Playa", gasto: gastoDeAmigos.gasto, motivo: "ensayo" },
    "finanzas.anotar_pago_de_amigos": { area, grupo: "Playa", de: "Bruno", a: "yo", monto: "10.00", anotar: false, motivo: "ensayo" },
    "finanzas.quitar_pago_de_amigos": { area, grupo: "Playa", pago: pagoDeAmigos.pago, motivo: "ensayo" },
    "finanzas.confirmar_aviso_de_amigos": { area, grupo: "Playa", aviso, anotar: false, motivo: "ensayo" },
    "finanzas.descartar_aviso_de_amigos": { area, grupo: "Playa", aviso, motivo: "ensayo" },
    "finanzas.compartir_cuenta_de_amigos": { area, grupo: "Playa", motivo: "ensayo" },
    "finanzas.cuadrar_cuenta_de_amigos": { area, grupo: "Playa", como: "sin_contar", motivo: "ensayo" },
    "finanzas.cambiar_enlace_de_amigos": { area, grupo: "Playa", apagar: true, motivo: "ensayo" },
    "finanzas.quitar_cuenta_de_amigos": { area, grupo: "Playa", motivo: "ensayo" },
  });
  const periodo = await correr(ana, "finanzas.anotar_periodo_de_semanas", { area, nombre: "Papelería", desde: "2020-01-06", hasta: "2020-12-27", motivo: "preparo la prueba" });
  Object.assign(ejemplos, {
    "finanzas.cambiar_periodo_de_semanas": { area, periodo: periodo.periodo, version: periodo.version, nombre: "Otra", motivo: "ensayo" },
    "finanzas.quitar_periodo_de_semanas": { area, periodo: periodo.periodo, version: periodo.version, motivo: "ensayo" },
  });
  lector = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'lector', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k, area, ws]);
    return { userId: ana.userId, keyId: k as string };
  });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("toda acción tiene descripción, permiso válido y un ejemplo que su entrada acepta", () => {
  for (const a of acciones) {
    assert.ok(a.descripcion.trim().length > 20, a.id);
    assert.ok(["leer", "datos", "definicion"].includes(a.permiso), a.id);
    assert.ok(a.entrada.safeParse(a.ejemplo(ids)).success, `el ejemplo de ${a.id} no pasa su entrada`);
    assert.ok(a.area || a.espacio, `${a.id} no declara sobre qué área se pide el permiso`);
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

test("las marcas para agentes: lo que administra o cuadra contra el banco no se ofrece; lo de dinero admite ensayo", () => {
  const sinAgentes = acciones.filter((a) => a.agentes === false).map((a) => a.id).sort();
  assert.deepEqual(sinAgentes, ["finanzas.actualizar_area", "finanzas.ajustar_saldo", "finanzas.cambiar_enlace_de_amigos", "finanzas.compartir_cuenta_de_amigos", "finanzas.crear_finanzas", "finanzas.historial_de_yo", "finanzas.preferir_conexion"]);
  for (const a of acciones.filter((x) => x.permiso === "datos")) {
    assert.equal(a.prueba, true, `${a.id} mueve datos y debe admitir «prueba»`);
    assert.ok("prueba" in (a.entrada as any).shape && "confirmacion" in (a.entrada as any).shape, `${a.id} no declara prueba y confirmacion`);
  }
  // lo que saca dinero de una cuenta o cambia lo que se debe pagar pide confirmación desde $5,000, y con una llave un cambio de condiciones de rendimiento siempre espera a una persona; corregir un texto o una fecha no mueve dinero y no la pide
  const piden = acciones.filter((a) => a.confirmar).map((a) => a.id).sort();
  assert.deepEqual(piden, ["finanzas.acomodar_pago", "finanzas.ajustar_cuota", "finanzas.anotar_gasto_de_amigos", "finanzas.anotar_pago_de_amigos", "finanzas.anotar_pago_de_tanda", "finanzas.aportar_a_retiro", "finanzas.cambiar_condiciones", "finanzas.cambiar_gasto_de_amigos", "finanzas.cobrar_tanda", "finanzas.confirmar_aviso_de_amigos", "finanzas.cuadrar_cuenta_de_amigos", "finanzas.definir_condiciones", "finanzas.entregar_tanda", "finanzas.fijar_retencion", "finanzas.fijar_semanas_requeridas", "finanzas.fijar_tope_de_retiro", "finanzas.fijar_uma", "finanzas.pagar_tarjeta", "finanzas.registrar_compra_a_meses", "finanzas.registrar_movimiento", "finanzas.registrar_recurrente", "finanzas.registrar_rendimiento", "finanzas.registrar_traspaso", "finanzas.saldo_inicial"]);
});

test("sin el permiso declarado, toda acción responde sin_permiso y no deja nada en el libro", async () => {
  const antes = await estado();
  for (const a of acciones.filter((x) => x.permiso !== "leer" && !CON_OTRA_AREA.has(x.id))) {
    await assert.rejects(correr(lector, a.id, ejemplos[a.id] ?? a.ejemplo(ids)), falla("sin_permiso"), a.id);
    // y una persona ajena a la que no se le dio el área tampoco entra
    await assert.rejects(correr(caro, a.id, ejemplos[a.id] ?? a.ejemplo(ids)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), a.id);
  }
  assert.deepEqual(await estado(), antes);
});

test("con «prueba»: true toda acción de datos corre y no deja ni un renglón ni un registro nuevo", async () => {
  const antes = await estado();
  // retirar de una meta vacía se rechaza, y eso mismo lo prueba el caso siguiente
  for (const a of acciones.filter((x) => x.prueba && x.id !== "finanzas.retirar_meta" && !CON_OTRA_AREA.has(x.id))) {
    const entrada = { ...((ejemplos[a.id] ?? a.ejemplo(ids)) as object), prueba: true };
    const r = await correr(ana, a.id, entrada);
    assert.equal(r.prueba, true, a.id);
  }
  assert.deepEqual(await estado(), antes);
});

test("el ensayo también comprueba las reglas de la base: un retiro de más de lo guardado se rechaza aunque no se guarde", async () => {
  await assert.rejects(correr(ana, "finanzas.retirar_meta", { area, meta: "Viaje", monto: "10.00", motivo: "ensayo", prueba: true }), falla("invalido"));
});

test("el tablero por defecto es válido y todos sus bloques se calculan", async () => {
  const def = (await withActor(pool, ana, (tx) => tx.query("select definition from dashboards where id = $1", [tablero]))).rows[0].definition;
  assert.doesNotThrow(() => validateDashboard(def));
  const v = await correr(ana, "finanzas.ver_tablero_finanzas", { tablero, hoy: "2026-12-13" });
  const malos = Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok");
  assert.deepEqual(malos, []);
  assert.equal(v.datos.desglose.cifras[2].valor, 499900);
  assert.deepEqual(v.datos.saldos.filas.map((f: any) => f.valores.nombre), ["Efectivo", "Nómina", "Fondo", "Afore", "Azul"]);
  // la relación se muestra como el nombre de la cuenta y no como su id
  assert.ok(v.datos.movimientos.filas.every((f: any) => ["Nómina", "Efectivo"].includes(f.valores.cuenta)));
});

test("una colección o un campo del módulo no se archiva ni se cambia, aunque el que escribe sea el dueño", async () => {
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("update collections set archived = true where id = $1", [cols.movimientos])), /no se archiva/);
});

test("elegir un plan: ninguno viene activado; elegir, cambiar con la versión y dejarlo; los porcentajes a tu medida se validan; clasificar cambia las barras", async () => {
  const leer = async () => (await correr(ana, "finanzas.resumen", { area, campos: ["plan"], hoy: "2026-12-20" })).plan;
  const ninguno = await leer();
  assert.deepEqual([ninguno.disponible, ninguno.elegido, ninguno.lectura], [true, null, null]);
  // sin versión no se pisa lo que ya hay; con una mala, conflicto
  const uno = await correr(ana, "finanzas.elegir_plan", { area, plan: "50_30_20", motivo: "elijo" });
  await assert.rejects(correr(ana, "finanzas.elegir_plan", { area, plan: "80_20", motivo: "sin versión" }), falla("conflicto"));
  await assert.rejects(correr(ana, "finanzas.elegir_plan", { area, plan: "80_20", version: uno.version + 5, motivo: "versión mala" }), falla("conflicto"));
  // validación
  const v = uno.version;
  await assert.rejects(correr(ana, "finanzas.elegir_plan", { area, plan: "a_tu_medida", porcentajes: [50, 30, 30], version: v, motivo: "no suma" }), falla("invalido"));
  await assert.rejects(correr(ana, "finanzas.elegir_plan", { area, plan: "a_tu_medida", version: v, motivo: "faltan" }), falla("invalido"));
  await assert.rejects(correr(ana, "finanzas.elegir_plan", { area, plan: "50_30_20", porcentajes: [50, 30, 20], version: v, motivo: "sobran" }), falla("invalido"));
  await assert.rejects(correr(ana, "finanzas.elegir_plan", { area, plan: "paga_primero", apartar: { porcentaje: 10, monto: "100" }, version: v, motivo: "los dos" }), falla("invalido"));
  await assert.rejects(correr(ana, "finanzas.elegir_plan", { area, plan: "paga_primero", apartar: { porcentaje: 0 }, version: v, motivo: "cero" }), falla("invalido"));
  const medida = await correr(ana, "finanzas.elegir_plan", { area, plan: "a_tu_medida", porcentajes: [60, 25, 15], version: v, motivo: "cambio" });
  let hoy = await leer();
  assert.deepEqual([hoy.elegido.gasto, hoy.elegido.porcentajes, hoy.lectura.renglones.map((r: any) => r.porcentaje)], ["a_tu_medida", [60, 25, 15], [60, 25, 15]]);
  const comida = hoy.lectura.categorias.find((c: any) => c.nombre === "Comida");
  assert.equal(comida.clase, null);
  // el gasto de la categoría pasa a «gustos» al clasificarla; dos veces seguidas, con la versión nueva
  await correr(ana, "finanzas.registrar_movimiento", { area, cuenta: "Nómina", clase: "gasto", monto: "40.00", concepto: "Tacos", categoria: "Comida", fecha: "2026-12-14", motivo: "preparo la prueba" });
  assert.equal((await leer()).lectura.por_clasificar.llevas, "41.00"); // los 40.00 de Comida y 1.00 de un café sin categoría
  // lo mismo que hace «nucleo.cambiar_registro»: un cambio con la versión leída
  const cambiar = (version: number, patch: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: cols.categorias!, recordId: comida.categoria, change: { kind: "update", patch: patch as Record<string, unknown>, version }, reason: "clasificada desde la prueba", unit: "pesos" }));
  const c1 = await cambiar(comida.version, { necesidad: false, grupo: "Gustos" });
  hoy = await leer();
  assert.deepEqual([hoy.lectura.renglones[1].llevas, hoy.lectura.por_clasificar.llevas], ["40.00", "1.00"]);
  await cambiar(c1.record.version, { necesidad: true, grupo: "Necesidades" });
  hoy = await leer();
  assert.deepEqual([hoy.lectura.renglones[0].llevas, hoy.lectura.renglones[1].llevas], ["40.00", "0.00"]);
  // págate primero y dejarlo: no borra movimientos ni categorías
  const pp = await correr(ana, "finanzas.elegir_plan", { area, plan: "paga_primero", apartar: { monto: "500" }, version: medida.version, motivo: "otro" });
  assert.equal((await leer()).lectura.tipo, "paga_primero");
  const sinTocar = async () => { const r = await correr(ana, "finanzas.resumen", { area, campos: ["cuentas", "categorias_disponibles"] }); return [r.cuentas.map((c: any) => c.saldo), r.categorias_disponibles.length]; };
  const antes = await sinTocar();
  await correr(ana, "finanzas.elegir_plan", { area, plan: "ninguno", version: pp.version, motivo: "ya no" });
  assert.equal((await leer()).elegido, null);
  assert.deepEqual(await sinTocar(), antes);
});

test("quien solo puede leer no elige plan", async () => {
  await assert.rejects(correr(lector, "finanzas.elegir_plan", { area, plan: "50_30_20", motivo: "intento" }), falla("sin_permiso"));
});

test("meses anteriores del plan: se lee con permiso de lectura y en pesos; sin plan por porcentajes no aplica", async () => {
  const sin = await correr(lector, "finanzas.plan_meses_anteriores", { area, hoy: "2026-12-20" });
  assert.deepEqual([sin.aplica, sin.meses], [false, []]);
  const v = (await correr(ana, "finanzas.resumen", { area, campos: ["plan"], hoy: "2026-12-20" })).plan.version;
  const e = await correr(ana, "finanzas.elegir_plan", { area, plan: "50_30_20", ...(v ? { version: v } : {}), motivo: "elijo" });
  await correr(ana, "finanzas.registrar_movimiento", { area, cuenta: "Nómina", clase: "ingreso", monto: "1000.00", concepto: "Sueldo", fecha: "2026-11-10", motivo: "preparo la prueba" });
  const r = await correr(lector, "finanzas.plan_meses_anteriores", { area, hoy: "2026-12-20" });
  assert.equal(r.aplica, true);
  const nov = r.meses.find((m: any) => m.mes === "2026-11");
  assert.deepEqual([nov.base, nov.renglones.map((x: any) => x.meta)], ["1000.00", ["500.00", "300.00", "200.00"]]);
  await correr(ana, "finanzas.elegir_plan", { area, plan: "ninguno", version: e.version, motivo: "ya no" });
  assert.equal((await correr(ana, "finanzas.plan_meses_anteriores", { area })).aplica, false);
});

test("«págate primero» avisa tras un cobro: «Cobraste $X: aparta $Y», como tipo que se puede apagar; sin plan, no avisa", async () => {
  const aviso = () => withActor(pool, ana, (tx) => avisosFinanzas.hoy({ tx, userId: ana.userId, area, hoy: "2026-12-20", completo: false, escribe: true }));
  assert.ok(avisosFinanzas.tipos.some((t) => t.id === "aparta"));
  assert.equal((await aviso()).some((p) => p.tipo === "aparta"), false);
  const plan = (await correr(ana, "finanzas.resumen", { area, campos: ["plan"], hoy: "2026-12-20" })).plan;
  await correr(ana, "finanzas.elegir_plan", { area, plan: "paga_primero", apartar: { porcentaje: 10 }, ...(plan.version ? { version: plan.version } : {}), motivo: "elijo" });
  await correr(ana, "finanzas.registrar_movimiento", { area, cuenta: "Nómina", clase: "ingreso", monto: "1000.00", concepto: "Sueldo", fecha: "2026-12-18", motivo: "cobro de la prueba" });
  const p = (await aviso()).find((x) => x.tipo === "aparta");
  assert.equal(p?.texto, "Cobraste $1,000.00: aparta $100.00");
  // la misma lectura que ve la tarjeta: de lo cobrado en el mes, 10 %
  const hoy = (await correr(ana, "finanzas.resumen", { area, campos: ["plan"], hoy: "2026-12-20" })).plan.lectura;
  assert.deepEqual([hoy.tipo, hoy.apartar, hoy.falta], ["paga_primero", "100.00", "100.00"]);
  const ya = (await correr(ana, "finanzas.resumen", { area, campos: ["plan"], hoy: "2026-12-20" })).plan;
  await correr(ana, "finanzas.elegir_plan", { area, plan: "ninguno", version: ya.version, motivo: "ya no" });
  assert.equal((await aviso()).some((x) => x.tipo === "aparta"), false);
});

test("dos personas que eligen plan a la vez por primera vez: queda un solo registro y la otra recibe un conflicto claro", async () => {
  const nueva = await correr(ana, "finanzas.crear_finanzas", { espacio: ids.espacio, nombre: "Carrera", motivo: "preparo la prueba" });
  const resultados = await Promise.allSettled([
    correr(ana, "finanzas.elegir_plan", { area: nueva.area, plan: "50_30_20", motivo: "una" }),
    correr(ana, "finanzas.elegir_plan", { area: nueva.area, plan: "70_20_10", motivo: "otra" }),
  ]);
  assert.equal(resultados.filter((r) => r.status === "fulfilled").length, 1);
  const perdida = resultados.find((r) => r.status === "rejected") as PromiseRejectedResult;
  assert.ok(falla("conflicto")(perdida.reason), "la segunda recibe un conflicto");
  assert.match((perdida.reason as Error).message, /otra persona lo eligió/);
  const n = (await withActor(pool, ana, (tx) => tx.query("select count(*) as n from records where collection_id = $1 and not archived", [nueva.colecciones.plan]))).rows[0].n;
  assert.equal(Number(n), 1);
});

test("base cero, sobres y estrategia de deudas: se eligen con validación, la estrategia va aparte del plan de gasto y cambiar de plan no la borra", async () => {
  const nueva = await correr(ana, "finanzas.crear_finanzas", { espacio: ids.espacio, nombre: "Dos", motivo: "preparo la prueba" });
  const a = nueva.area;
  const leer = async () => (await correr(ana, "finanzas.resumen", { area: a, campos: ["plan"], hoy: "2026-12-20" })).plan;
  // la estrategia puede ir primero: crea el registro sin plan de gasto
  const e1 = await correr(ana, "finanzas.elegir_estrategia_de_deudas", { area: a, estrategia: "avalancha", pago_extra: "500.00", motivo: "elijo" });
  let hoy = await leer();
  assert.deepEqual([hoy.elegido, hoy.estrategia.elegida, hoy.estrategia.pago_extra], [null, "avalancha", "500.00"]);
  await assert.rejects(correr(ana, "finanzas.elegir_estrategia_de_deudas", { area: a, estrategia: "bola_de_nieve", motivo: "sin versión" }), falla("conflicto"));
  await assert.rejects(correr(ana, "finanzas.elegir_estrategia_de_deudas", { area: a, estrategia: "ninguna", pago_extra: "10", version: e1.version, motivo: "extra sin estrategia" }), falla("invalido"));
  // base cero con ahorro previsto; sobres no lleva nada más
  await assert.rejects(correr(ana, "finanzas.elegir_plan", { area: a, plan: "sobres", ahorro_previsto: "100", version: e1.version, motivo: "no va" }), falla("invalido"));
  const bc = await correr(ana, "finanzas.elegir_plan", { area: a, plan: "base_cero", ahorro_previsto: "250.50", version: e1.version, motivo: "base cero" });
  hoy = await leer();
  assert.deepEqual([hoy.elegido.gasto, hoy.elegido.ahorro_previsto, hoy.lectura.tipo, hoy.lectura.por_asignar !== undefined], ["base_cero", "250.50", "base_cero", true]);
  assert.equal(hoy.estrategia.elegida, "avalancha", "cambiar el plan de gasto no toca la estrategia de deudas");
  const so = await correr(ana, "finanzas.elegir_plan", { area: a, plan: "sobres", version: bc.version, motivo: "sobres" });
  hoy = await leer();
  assert.deepEqual([hoy.lectura.tipo, hoy.estrategia.pago_extra], ["sobres", "500.00"]);
  await correr(ana, "finanzas.elegir_plan", { area: a, plan: "ninguno", version: so.version, motivo: "ya no" });
  hoy = await leer();
  assert.deepEqual([hoy.elegido, hoy.estrategia.elegida], [null, "avalancha"]);
  // dejar la estrategia
  await correr(ana, "finanzas.elegir_estrategia_de_deudas", { area: a, estrategia: "ninguna", version: hoy.version, motivo: "ya no" });
  assert.equal((await leer()).estrategia.elegida, null);
});
