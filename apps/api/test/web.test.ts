import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import { createApp } from "../src/app.ts";
import { serveWeb } from "../src/web.ts";

const ORIGEN = "http://localhost:3000";
const INDICE = "<!doctype html><title>nodo</title><div id=root></div>";

let dir: string;
let app: Hono;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "nodo-web-"));
  await mkdir(join(dir, "assets"));
  await writeFile(join(dir, "index.html"), INDICE);
  await writeFile(join(dir, "assets", "app-abc123.js"), "console.log(1)");
  // sin base de datos: basta con lo que las rutas tocan antes de responder
  const pool = { query: async () => ({ rows: [] }) } as never;
  const auth = { api: { getSession: async () => null }, handler: async () => new Response("auth") } as never;
  app = createApp({ pool, auth, registry: createRegistry(acciones), origin: ORIGEN });
  assert.equal(serveWeb(app, dir), true);
});

after(() => rm(dir, { recursive: true, force: true }));

const pedir = (ruta: string, init?: RequestInit) => app.request(ORIGEN + ruta, init);

test("la raíz y cualquier ruta de la web devuelven index.html sin caché", async () => {
  for (const ruta of ["/", "/espacios/abc", "/a/uno/dos"]) {
    const res = await pedir(ruta);
    assert.equal(res.status, 200, ruta);
    assert.equal(await res.text(), INDICE, ruta);
    assert.equal(res.headers.get("cache-control"), "no-cache", ruta);
  }
});

test("un archivo de assets se sirve con caché larga e inmutable", async () => {
  const res = await pedir("/assets/app-abc123.js");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /javascript/);
  assert.equal(res.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(await res.text(), "console.log(1)");
});

test("un asset que no existe es 404, no la página", async () => {
  const res = await pedir("/assets/no-esta.js");
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, "no_existe");
});

test("un archivo suelto que no existe es 404, no la página", async () => {
  for (const ruta of ["/favicon-viejo.ico", "/apple-touch-icon-120x120.png"]) {
    const res = await pedir(ruta);
    assert.equal(res.status, 404, ruta);
  }
});

test("la API y /estado responden como antes", async () => {
  const estado = await pedir("/estado");
  assert.equal(estado.status, 200);
  assert.deepEqual(await estado.json(), { ok: true });

  const sinSesion = await pedir("/api/v1/acciones/nucleo.listar_areas", { method: "POST", headers: { origin: ORIGEN, "content-type": "application/json" }, body: "{}" });
  assert.equal(sinSesion.status, 401);
  assert.equal((await sinSesion.json()).error, "sin_sesion");

  const otra = await pedir("/api/v1/nada");
  assert.equal(otra.status, 404);
  assert.equal((await otra.json()).error, "no_existe");
});

test("sin carpeta compilada no monta nada", () => {
  assert.equal(serveWeb(createApp({ pool: {} as never, auth: {} as never, registry: createRegistry(acciones), origin: ORIGEN }), join(dir, "no-existe")), false);
});

test("una ruta bajo /mcp/ no devuelve la página de la web: es un 404 de la API", async () => {
  const res = await pedir("/mcp/cualquier-cosa");
  assert.equal(res.status, 404);
  assert.match(res.headers.get("content-type") ?? "", /application\/json/);
});
