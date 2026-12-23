import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones as accionesImpuestos } from "@nodo/impuestos";
import { acciones as accionesTrabajo } from "@nodo/trabajo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";

// Impuestos lee de Finanzas y de Trabajo (con el permiso de quien mira) y nunca escribe allá. Datos INVENTADOS, ejercicio y fechas
// fijos (nada depende de la fecha de hoy) y cuentas hechas a mano en pesos.

const registro = createRegistry([...accionesFinanzas, ...accionesTrabajo, ...accionesImpuestos]);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let espacio = "";
let fin = { area: "", cols: {} as Record<string, string> };
let trab = { area: "", cols: {} as Record<string, string> };
let imp = { area: "", cols: {} as Record<string, string>, tableros: [] as string[] };

const EJ = 2025;
const HOY = "2026-03-01";
const motivo = "preparo la prueba";
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const imps = (id: string, entrada: object = {}) => correr(ana, `impuestos.${id}`, { area: imp.area, ...entrada });
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const crearFin = (clave: string, datos: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: fin.cols[clave]!, change: { kind: "create", data: datos as Record<string, unknown> }, reason: motivo, unit: "centavos" }));
const libro = async (area: string) => Number((await sql("select count(*) as n from ledger where area_id = $1", [area]))[0].n);
const pesos = (n: number) => n * 100;

let cuenta = "";
let depositoDeRecibo = "";

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
  const f = await correr(ana, "finanzas.crear_finanzas", { espacio, nombre: "Finanzas", motivo });
  fin = { area: f.area, cols: f.colecciones };
  const t = await correr(ana, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", partes: ["turnos", "nomina"], motivo });
  trab = { area: t.area, cols: t.colecciones };
  const i = await correr(ana, "impuestos.crear_impuestos", { espacio, motivo });
  imp = { area: i.area, cols: i.colecciones, tableros: i.tableros };

  // Finanzas: una cuenta, ingresos con procedencia (uno con bruto y retención), uno fuera del ejercicio por un día, uno sin asignar
  cuenta = (await crearFin("cuentas", { nombre: "Cuenta Uno", clase: "corriente", moneda: "MXN" })).recordId;
  const ingreso = (fecha: string, importe: number, extra: object = {}) => crearFin("movimientos", { fecha, cuenta, importe: pesos(importe), moneda: "MXN", concepto: `Ingreso ${fecha}`, clase: "ingreso", ...extra });
  await ingreso("2025-03-05", 8000, { procedencia: "ganado", bruto: pesos(8500), retencion: pesos(500) });
  await ingreso("2025-04-05", 6000, { procedencia: "Ganado" });
  await ingreso("2025-12-31", 1000, { procedencia: "ganado" });
  await ingreso("2026-01-01", 9999, { procedencia: "ganado" });
  await ingreso("2025-05-05", 700, { procedencia: "regalo" });
  depositoDeRecibo = (await ingreso("2025-02-12", 20_000, { procedencia: "ganado" })).recordId;
  // retiro: lo deducible del ejercicio cuenta; lo no deducible y lo de otro ejercicio, no
  const afore = (await crearFin("cuentas", { nombre: "Afore Uno", clase: "retiro", moneda: "MXN", retiro_tipo: "afore" })).recordId;
  const aporta = (monto: number, extra: object) => crearFin("aportaciones_retiro", { cuenta: afore, fecha: "2025-06-01", monto: pesos(monto), moneda: "MXN", origen: "patronal", ejercicio: EJ, ...extra });
  await aporta(4000, { deducible: true });
  await aporta(900, { deducible: false });
  await aporta(800, { deducible: true, ejercicio: EJ - 1, fecha: "2024-06-01" });
  await crearFin("umas", { ejercicio: EJ, valor_anual: pesos(1000) });

  // Trabajo: un empleo con tres recibos (uno de otro ejercicio por un día) y el depósito del segundo ligado en Finanzas
  await correr(ana, "trabajo.definir_empleo", { area: trab.area, nombre: "Empleo Uno", moneda: "MXN", periodo_pago: "Mensual", motivo });
  const recibo = (pago: string, desde: string, hasta: string) =>
    correr(ana, "trabajo.registrar_recibo", { area: trab.area, empleo: "Empleo Uno", periodo_desde: desde, periodo_hasta: hasta, fecha_pago: pago, percepciones: [{ tipo: "001", concepto: "Sueldo", gravado: "10000.00" }, { tipo: "030", concepto: "Bono", gravado: "1000.00", exento: "500.00" }], deducciones: [{ tipo: "002", importe: "1200.00" }], motivo });
  await recibo("2025-01-10", "2025-01-01", "2025-01-10");
  const segundo = await recibo("2025-02-10", "2025-02-01", "2025-02-10");
  await recibo("2024-12-31", "2024-12-20", "2024-12-31");
  await recibo("2026-01-01", "2025-12-20", "2025-12-31");
  await correr(ana, "trabajo.ligar_recibo", { area: trab.area, recibo: segundo.recibo, finanzas: fin.area, movimiento: depositoDeRecibo, motivo });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

const CONFIG = async () => {
  await imps("definir_perfil", { desde_ejercicio: 2020, regimenes: ["Régimen Uno", "Régimen Dos"], presenta_anual: true, motivo });
  await imps("asignar_fuente", { tipo: "nomina", regimen: "Régimen Uno", motivo });
  await imps("asignar_fuente", { tipo: "procedencia", valor: "ganado", regimen: "Régimen Dos", motivo });
};

test("sin perfil ni reglas lee lo que hay (sin asignar) y dice qué falta; no escribe en Finanzas ni en Trabajo", async () => {
  const antes = [await libro(fin.area), await libro(trab.area)];
  const r = await imps("resumen_impuestos", { ejercicio: EJ, hoy: HOY });
  assert.equal(r.estimado.calculable, false);
  assert.deepEqual(r.ingresos.por_fuente, []);
  // todo lo de Finanzas del ejercicio sin dueño: ganado (8,500.00 + 6,000.00 + 1,000.00 + el depósito de 20,000.00 que no es otro) y regalo
  const sin = Object.fromEntries(r.ingresos.sin_asignar.map((s: any) => [s.valor, s]));
  assert.equal(sin.ganado.total, "35000.00");
  assert.equal(sin.ganado.n, 4);
  assert.equal(sin.regalo.total, "700.00");
  assert.equal(r.estimado.faltan.length >= 2, true);
  assert.deepEqual([await libro(fin.area), await libro(trab.area)], antes);
});

test("el estimado completo a mano: ingresos de Trabajo y de Finanzas, deducciones con tope, retenciones y pagos", async () => {
  await CONFIG();
  await imps("fijar_parametros", {
    ejercicio: EJ,
    tarifa: [{ limite_inferior: "0.01", cuota_fija: "0", porcentaje: 10 }, { limite_inferior: "20000.00", cuota_fija: "2000.00", porcentaje: 20 }],
    tope_global: { monto: "3000.00" },
    regimenes: [{ regimen: "Régimen Uno", metodo: "tarifa_anual" }, { regimen: "Régimen Dos", metodo: "tasa_fija", porcentaje: 2 }],
    fundamento: "ejemplo inventado",
    motivo,
  });
  await imps("definir_tipo_de_deduccion", { nombre: "Médicos", entra_al_tope: true, motivo });
  await imps("definir_tipo_de_deduccion", { nombre: "Retiro", entra_al_tope: false, desde_finanzas: "aportaciones_retiro", motivo });
  await imps("registrar_deduccion", { concepto: "Consulta", monto: "5000.00", fecha: "2025-07-01", tipo: "Médicos", comprobante: "https://ejemplo.invalid/c/1", motivo });
  await imps("registrar_pago_fiscal", { tipo: "pago_provisional", monto: "300.00", fecha: "2025-05-17", motivo });

  const antes = [await libro(fin.area), await libro(trab.area)];
  const e = await imps("estimado_anual", { ejercicio: EJ });
  assert.equal(e.calculable, true, JSON.stringify(e.faltan));
  const paso = (clave: string) => e.pasos.find((p: any) => p.clave === clave);
  // Trabajo: dos recibos del ejercicio, 2 × (10,000.00 + 1,000.00 gravados) = 22,000.00; 2 × 500.00 exentos; 2 × 1,200.00 de ISR
  const uno = e.regimenes.find((r: any) => r.nombre === "Régimen Uno");
  assert.deepEqual([uno.ingresos, uno.exento, uno.retenido], ["22000.00", "1000.00", "2400.00"]);
  // Finanzas: bruto 8,500.00 + 6,000.00 + 1,000.00 (el del 31 de diciembre cuenta; el del 1 de enero y el depósito del recibo, no); retuvo 500.00
  const dos = e.regimenes.find((r: any) => r.nombre === "Régimen Dos");
  assert.deepEqual([dos.ingresos, dos.retenido], ["15500.00", "500.00"]);
  // deducciones: 5,000.00 médicas topadas a 3,000.00 + 4,000.00 de retiro de Finanzas (no entra al tope)
  assert.equal(e.deducciones.tope_global, "3000.00");
  assert.equal(e.deducciones.aplicado, "7000.00");
  assert.equal(paso("base").monto, "15000.00");
  assert.equal(paso("impuesto_tarifa").monto, "1500.00");
  assert.equal(paso(`impuesto:${dos.regimen}`).monto, "310.00");
  assert.equal(paso("impuesto").monto, "1810.00");
  assert.equal(paso("retenido").monto, "-2900.00");
  assert.equal(paso("pagos").monto, "-300.00");
  assert.deepEqual(e.saldo, { impuesto: "1810.00", retenido: "2900.00", pagos: "300.00", neto: "-1390.00", sentido: "a_favor" });
  assert.match(e.aviso, /no es asesoría fiscal/);
  // el depósito del recibo ya cuenta como nómina: se avisa y no se suma otra vez
  assert.ok(e.avisos.some((a: string) => /ya cuentan? como recibos? de nómina/.test(a)));
  // la nómina de Trabajo dice lo mismo que lo que leyó Impuestos
  const n = await correr(ana, "trabajo.nomina", { area: trab.area, anio: EJ });
  const acum = n.empleos[0].por_anio.find((a: any) => a.anio === EJ);
  assert.deepEqual([acum.gravado, acum.exento, acum.isr_retenido], ["22000.00", "1000.00", "2400.00"]);
  // y leer no escribió nada allá
  assert.deepEqual([await libro(fin.area), await libro(trab.area)], antes);

  // «Declaración», paso 2: un renglón por concepto de los recibos, y el total cuadra con el estimado
  const d = await imps("declaracion", { ejercicio: EJ, hoy: HOY });
  assert.equal(d.estado, "con_resultado");
  const filas = d.ganaste.filas.map((f: any) => f.etiqueta);
  assert.deepEqual(filas.slice(0, 2), ["Sueldo", "Bono"]);
  // lo de Finanzas va a un régimen con tasa fija: no entra a la tarifa anual de esta pantalla, y se avisa
  assert.equal(filas.length, 2);
  assert.ok(d.avisos.some((a: string) => /no va en la tarifa anual/.test(a)));
  const sumaDe = (k: string) => d.ganaste.filas.reduce((n: number, f: any) => n + Number(f[k]), 0).toFixed(2);
  assert.deepEqual([sumaDe("recibiste"), sumaDe("no_paga"), sumaDe("si_paga")], [d.ganaste.total.recibiste, d.ganaste.total.no_paga, d.ganaste.total.si_paga]);
  assert.equal(d.ganaste.total.si_paga, "22000.00");
  assert.equal(d.ganaste.total.no_paga, "1000.00");
  assert.equal(d.ganaste.total.recibiste, "23000.00");
  assert.equal(d.sales.saldo, "1390.00");
});

test("los tableros pintan el estimado, las deducciones frente al tope y los documentos", async () => {
  const v = await correr(ana, "impuestos.ver_tablero_impuestos", { tablero: imp.tableros[0], ejercicio: EJ, hoy: HOY });
  assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), []);
  assert.equal(v.datos.saldo, undefined);
  const r = await imps("resumen_impuestos", { ejercicio: EJ, hoy: HOY, campos: ["estimado"] });
  assert.equal(r.estimado.saldo.neto, "-1390.00");
  assert.equal(r.estimado.saldo.sentido, "a_favor");
  assert.equal(v.datos.fuentes.filas.length, 2);
  assert.ok(v.datos.libres.filas.some((f: any) => f.valores.valor === "regalo"));
  const d = await correr(ana, "impuestos.ver_tablero_impuestos", { tablero: imp.tableros[1], ejercicio: EJ, hoy: HOY });
  assert.equal(d.datos.aplicadas.valor, 700_000);
  // solo los tipos con tope propio y el tope global: una barra sin tope no dice nada
  assert.ok(v.datos.tope.filas.length >= 1);
  assert.ok(v.datos.tope.filas.every((f: any) => !/sin tope/.test(String(f.valores?.concepto ?? f.etiqueta ?? ""))));
  // el ejercicio siguiente sigue con las últimas reglas y lo avisa
  const siguiente = await imps("resumen_impuestos", { ejercicio: EJ + 1, hoy: HOY, campos: ["estimado"] });
  assert.ok(siguiente.estimado.saldo);
  assert.ok(siguiente.estimado.avisos.some((x: string) => x.includes(`tarifa de ${EJ}`)));
  // un ejercicio anterior a las reglas vuelve a pedirlas, sin ceros
  const otro = await imps("resumen_impuestos", { ejercicio: EJ - 1, hoy: HOY, campos: ["estimado"] });
  assert.equal(otro.estimado.saldo, null);
  assert.ok(otro.estimado.faltan.length > 0);
});

test("el cruce de año: un recibo pagado el 31 de diciembre es de ese ejercicio y el del 1 de enero es del siguiente", async () => {
  const antes = await imps("resumen_impuestos", { ejercicio: EJ - 1, campos: ["ingresos"] });
  assert.equal(antes.ingresos.por_fuente.find((f: any) => f.fuente === "Nómina de Empleo Uno" || f.de === "trabajo").gravado, "11000.00");
  const despues = await imps("resumen_impuestos", { ejercicio: EJ + 1, campos: ["ingresos"] });
  assert.equal(despues.ingresos.por_fuente.find((f: any) => f.de === "trabajo").gravado, "11000.00");
  // en Finanzas, el ingreso del 1 de enero de 2026 es de 2026
  assert.equal(despues.ingresos.por_fuente.find((f: any) => f.de === "finanzas").gravado, "9999.00");
});

test("con una llave que no ve Finanzas ni Trabajo no hay de dónde leer y se dice; con dos áreas de Finanzas hay que elegir", async () => {
  const llave: Actor = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'solo-impuestos', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k, imp.area, espacio]);
    return { userId: ana.userId, keyId: k as string };
  });
  const e = await correr(llave, "impuestos.estimado_anual", { area: imp.area, ejercicio: EJ });
  assert.equal(e.calculable, false);
  assert.ok(e.faltan.some((f: any) => /área de Finanzas/.test(f.que)));
  assert.ok(e.faltan.some((f: any) => /área de Trabajo/.test(f.que)));

  const segunda = await correr(ana, "finanzas.crear_finanzas", { espacio, nombre: "Finanzas otra", motivo });
  const ambigua = await imps("estimado_anual", { ejercicio: EJ });
  assert.equal(ambigua.calculable, false);
  assert.ok(ambigua.faltan.some((f: any) => /elegir de cuál área de Finanzas/.test(f.que)));
  await imps("definir_perfil", { desde_ejercicio: 2020, regimenes: ["Régimen Uno", "Régimen Dos"], area_finanzas: fin.area, motivo });
  assert.equal((await imps("estimado_anual", { ejercicio: EJ })).calculable, true);
  // un área de otro módulo no vale como área de Finanzas
  await assert.rejects(imps("definir_perfil", { desde_ejercicio: 2020, regimenes: ["Régimen Uno"], area_finanzas: trab.area, motivo }), falla("invalido", /Finanzas/));
  await sql("update areas set archived = true where id = $1", [segunda.area]);
});

test("validar avisa de lo que quedó sin asignar y de lo que falta de comprobar", async () => {
  const v = await imps("validar_impuestos", { ejercicio: EJ });
  assert.ok(v.avisos.some((a: any) => /procedencia «regalo»/.test(a.mensaje)));
  assert.deepEqual(v.errores, []);
});
