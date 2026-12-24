import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";
import { anioCasa } from "../src/anio.ts";

// La energía de Casa de punta a punta: un pago de luz con su consumo, lo que dice el resumen y qué pasa en una casa anterior.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";
const m = { motivo: "prueba" };
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: object) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const q = async (sql: string, args: unknown[] = []) => (await withActor(pool, ana, (tx) => tx.query(sql, args))).rows;
const energia = async (a = area) => (await correr(ana, "casa.resumen_casa", { area: a, campos: ["energia"] })).energia;

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
  area = (await correr(ana, "casa.crear_casa", { espacio, ...m })).area;
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("sin pagos de luz, agua o gas la energía está vacía pero disponible", async () => {
  const e = await energia();
  assert.equal(e.disponible, true);
  assert.deepEqual(e.servicios, []);
  assert.equal(e.frase, null);
});

test("un pago con servicio guarda el consumo y el resumen compara con el año pasado", async () => {
  const luz = await correr(ana, "casa.registrar_vencimiento", { area, concepto: "Luz CFE", fecha: "2025-12-10", pago: true, cada_meses: 2, servicio: "Luz", ...m });
  await correr(ana, "casa.cumplir_vencimiento", { area, vencimiento: luz.vencimiento, fecha: "2025-12-12", monto: "400.00", consumo: 200, ...m });
  await correr(ana, "casa.cumplir_vencimiento", { area, vencimiento: luz.vencimiento, fecha: "2026-10-11", monto: "500.00", consumo: 250, ...m });
  await correr(ana, "casa.cumplir_vencimiento", { area, vencimiento: luz.vencimiento, fecha: "2026-12-10", monto: "460.00", consumo: 230, ...m });
  const pagos = await q("select data from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.key = 'pagos_hechos' order by r.data->>'fecha'", [area]);
  assert.deepEqual([pagos[2].data.servicio, pagos[2].data.consumo, pagos[2].data.unidad], ["Luz", 230, "kWh"]);
  const e = await energia();
  assert.equal(e.servicios.length, 1);
  const s = e.servicios[0];
  assert.equal(s.servicio, "Luz");
  assert.equal(s.periodos.length, 3);
  assert.equal(s.ultimo.costo, "460.00");
  assert.equal(s.ultimo.por_unidad, "2.00");
  assert.equal(s.contra_anterior.pct_costo, -8);
  assert.match(s.frase, /^En el último bimestre|^Este bimestre/);
  assert.equal(e.definidos[0].unidad, "kWh");
});

test("el consumo pide monto y servicio, y la unidad tiene que ser la del servicio", async () => {
  const agua = await correr(ana, "casa.registrar_vencimiento", { area, concepto: "Agua", fecha: "2026-12-30", pago: true, cada_meses: 2, ...m });
  await assert.rejects(correr(ana, "casa.cumplir_vencimiento", { area, vencimiento: agua.vencimiento, consumo: 12, ...m }), falla("invalido"));
  await assert.rejects(correr(ana, "casa.cumplir_vencimiento", { area, vencimiento: agua.vencimiento, monto: "100", consumo: 12, ...m }), falla("invalido"));
  await assert.rejects(correr(ana, "casa.registrar_vencimiento", { area, concepto: "Gas", fecha: "2026-12-30", pago: true, servicio: "Gas", unidad: "kWh", ...m }), falla("invalido"));
  await assert.rejects(correr(ana, "casa.registrar_vencimiento", { area, concepto: "Gas", fecha: "2026-12-30", servicio: "Gas", ...m }), falla("invalido"));
  // un pago que aún no tiene servicio lo gana al cumplirse
  await correr(ana, "casa.cumplir_vencimiento", { area, vencimiento: agua.vencimiento, fecha: "2026-12-01", monto: "180.50", consumo: 11.5, servicio: "Agua", ...m });
  const e = await energia();
  const a = e.servicios.find((x: any) => x.servicio === "Agua");
  assert.equal(a.unidad, "m³");
  assert.equal(a.ultimo.consumo, 11.5);
  assert.equal(a.ultimo.costo, "180.50");
  // y el siguiente ya lo trae de fábrica
  await correr(ana, "casa.cumplir_vencimiento", { area, vencimiento: agua.vencimiento, fecha: "2026-12-20", monto: "190.00", consumo: 12, ...m });
  assert.equal((await energia()).servicios.find((x: any) => x.servicio === "Agua").periodos.length, 2);
});

test("los demás pagos no cambian y «Tu año» cuenta lo pagado por servicio sin importes en la frase", async () => {
  const renta = await correr(ana, "casa.registrar_vencimiento", { area, concepto: "Renta", fecha: "2026-12-30", pago: true, cada_meses: 1, ...m });
  await correr(ana, "casa.cumplir_vencimiento", { area, vencimiento: renta.vencimiento, fecha: "2026-12-01", monto: "9000.00", ...m });
  const [p] = await q("select data from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.key = 'pagos_hechos' and r.data->>'concepto' = 'Renta'", [area]);
  assert.equal(p.data.servicio ?? null, null);
  const r = await withActor(pool, ana, (tx) => anioCasa({ tx, userId: ana.userId, area, anio: 2026 } as never));
  assert.equal(r.registros, 4);
  assert.match(r.lamina!.frase, /^Pagaste 2 recibos de luz y 2 de agua\.$/);
  assert.equal(r.lamina!.dinero, 50000 + 46000 + 18050 + 19000);
  assert.equal(r.lamina!.dibujo.tipo, "tiras");
  assert.doesNotMatch(r.lamina!.frase, /\$/);
});

test("una casa anterior a la energía lo dice y se pone al día solo sumando campos", async () => {
  const vieja = (await correr(ana, "casa.crear_casa", { espacio, nombre: "Casa vieja", ...m })).area;
  const admin = await base.admin();
  await admin.query("set session_replication_role = replica");
  await admin.query("update collections set schema = schema #- '{campos,servicio}' #- '{campos,unidad}' where area_id = $1 and key = 'vencimientos'", [vieja]);
  await admin.query("update collections set schema = schema #- '{campos,servicio}' #- '{campos,unidad}' #- '{campos,consumo}' where area_id = $1 and key = 'pagos_hechos'", [vieja]);
  await admin.query("set session_replication_role = origin");
  await admin.end();
  assert.equal((await energia(vieja)).disponible, false);
  await assert.rejects(correr(ana, "casa.registrar_vencimiento", { area: vieja, concepto: "Luz", fecha: "2026-12-30", pago: true, servicio: "Luz", ...m }), (e: any) => falla("invalido")(e) && /actualizar_casa/.test(e.message));
  const puesta = await correr(ana, "casa.actualizar_casa", { area: vieja, ...m });
  assert.deepEqual(puesta.campos_anadidos.vencimientos.sort(), ["servicio", "unidad"]);
  assert.deepEqual(puesta.campos_anadidos.pagos_hechos.sort(), ["consumo", "servicio", "unidad"]);
  assert.equal((await energia(vieja)).disponible, true);
  const otra = await correr(ana, "casa.actualizar_casa", { area: vieja, ...m });
  assert.deepEqual(otra.campos_anadidos, {});
});
