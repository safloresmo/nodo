import assert from "node:assert/strict";
import { test } from "node:test";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import { createApp } from "../src/app.ts";

const ORIGEN = "http://localhost:3000";
const pool = { query: async () => ({ rows: [] }) } as never;
const auth = { api: { getSession: async () => null }, handler: async () => new Response("auth") } as never;
const registry = createRegistry(acciones);

test("/estado dice cuántos trabajos esperan y cuántos fallaron, y nada más", async () => {
  const app = createApp({ pool, auth, registry, origin: ORIGEN, trabajos: async () => ({ pendientes: 3, fallidos: 1 }) });
  const res = await app.request(`${ORIGEN}/estado`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, trabajos: { pendientes: 3, fallidos: 1 } });
});

test("si no se pueden contar los trabajos, el servicio sigue sano", async () => {
  const app = createApp({ pool, auth, registry, origin: ORIGEN, trabajos: async () => Promise.reject(new Error("sin tabla")) });
  assert.deepEqual(await (await app.request(`${ORIGEN}/estado`)).json(), { ok: true, trabajos: null });
});

test("con el latido del respaldo: sano hasta 13 horas, después «ok: false» para que la vigilancia avise", async () => {
  const con = (horas: number | null) => createApp({ pool, auth, registry, origin: ORIGEN, respaldo: async () => horas });
  assert.deepEqual(await (await con(5.04).request(`${ORIGEN}/estado`)).json(), { ok: true, respaldo_horas: 5 });
  assert.deepEqual(await (await con(14).request(`${ORIGEN}/estado`)).json(), { ok: false, respaldo_horas: 14 });
  assert.deepEqual(await (await con(null).request(`${ORIGEN}/estado`)).json(), { ok: true });
});
