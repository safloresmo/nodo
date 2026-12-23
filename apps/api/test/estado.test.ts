import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import { createApp } from "../src/app.ts";
import { horasDesdeLaCopiaRemota } from "../src/latido.ts";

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

test("la copia fuera del servidor también vigila: sana hasta 13 horas; sin ella configurada no se exige", async () => {
  const con = (respaldo: number | null, remoto: number | null) => createApp({ pool, auth, registry, origin: ORIGEN, respaldo: async () => respaldo, respaldoRemoto: async () => remoto });
  assert.deepEqual(await (await con(2, 5).request(`${ORIGEN}/estado`)).json(), { ok: true, respaldo_horas: 2, respaldo_remoto_horas: 5 });
  assert.deepEqual(await (await con(2, 14).request(`${ORIGEN}/estado`)).json(), { ok: false, respaldo_horas: 2, respaldo_remoto_horas: 14 }, "el respaldo local al día no tapa que la copia de fuera no sube");
  assert.deepEqual(await (await con(2, null).request(`${ORIGEN}/estado`)).json(), { ok: true, respaldo_horas: 2 });
});

test("la copia remota se exige desde el primer respaldo con la configuración puesta, no desde que se publica", async () => {
  const carpeta = await mkdtemp(join(tmpdir(), "nodo-latido-"));
  const [latido, desde] = [join(carpeta, "respaldo-remoto"), join(carpeta, "respaldo-remoto-desde")];
  const ahora = Date.now();
  const hace = (horas: number) => String(Math.round(ahora / 1000 - horas * 3600));
  try {
    assert.equal(await horasDesdeLaCopiaRemota(latido, desde, ahora), null, "recién publicado: ni latido ni marca, no falla");
    await writeFile(latido, hace(30));
    assert.equal(await horasDesdeLaCopiaRemota(latido, desde, ahora), null, "un latido suelto, sin marca, no exige nada");
    await rm(latido);
    await writeFile(desde, hace(2));
    assert.ok(Math.abs((await horasDesdeLaCopiaRemota(latido, desde, ahora))! - 2) < 0.01, "primer respaldo con configuración y sin subida buena: cuenta desde la marca");
    await writeFile(desde, hace(20));
    assert.ok((await horasDesdeLaCopiaRemota(latido, desde, ahora))! > 13, "si pasó un respaldo y nunca subió, falla");
    await writeFile(latido, hace(3));
    assert.ok(Math.abs((await horasDesdeLaCopiaRemota(latido, desde, ahora))! - 3) < 0.01, "con latido remoto cuenta desde él");
  } finally {
    await rm(carpeta, { recursive: true, force: true });
  }
});
