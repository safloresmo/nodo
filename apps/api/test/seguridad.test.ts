import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import { createApp } from "../src/app.ts";
import { serveWeb } from "../src/web.ts";

const ORIGEN = "http://localhost:3000";
const GUION = "document.documentElement.dataset.tema = 'claro';";
const INDICE = `<!doctype html><title>nodo</title><script>${GUION}</script><div id=root></div>`;

let dir: string;
let app: Hono;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), "nodo-seg-"));
  await writeFile(join(dir, "index.html"), INDICE);
  const pool = { query: async () => ({ rows: [] }) } as never;
  // el servidor de verdad lee el cuerpo: sin leerlo, el tope no se ejercita
  const auth = { api: { getSession: async () => null }, handler: async (req: Request) => (await req.arrayBuffer(), new Response("auth")) } as never;
  app = createApp({ pool, auth, registry: createRegistry(acciones), origin: ORIGEN });
  serveWeb(app, dir);
});
after(() => rm(dir, { recursive: true, force: true }));

test("la página lleva política de contenido con el hash del guion y sin unsafe-inline para guiones", async () => {
  const res = await app.request(`${ORIGEN}/`);
  const csp = res.headers.get("content-security-policy") ?? "";
  const hash = createHash("sha256").update(GUION).digest("base64");
  const guiones = csp.split(";").find((d) => d.trim().startsWith("script-src")) ?? "";
  assert.match(guiones, new RegExp(`'self'.*'sha256-${hash.replace(/[+/=]/g, "\\$&")}'`));
  assert.doesNotMatch(guiones, /unsafe-inline/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /default-src 'self'/);
});

test("la página y la API llevan las demás cabeceras de seguridad", async () => {
  for (const ruta of ["/", "/estado", "/api/v1/nada"]) {
    const h = (await app.request(ORIGEN + ruta)).headers;
    assert.match(h.get("strict-transport-security") ?? "", /max-age=31536000/, ruta);
    assert.equal(h.get("x-content-type-options"), "nosniff", ruta);
    assert.equal(h.get("referrer-policy"), "same-origin", ruta);
    assert.equal(h.get("x-frame-options"), "DENY", ruta);
    assert.match(h.get("permissions-policy") ?? "", /camera=\(\)/, ruta);
    assert.match(h.get("content-security-policy") ?? "", /default-src 'self'/, ruta);
    if (ruta !== "/") assert.doesNotMatch(h.get("content-security-policy") ?? "", /sha256/, `${ruta} no es la página`);
  }
});

/** Un cuerpo en trozos de 16 KB, sin content-length; cuenta los trozos que el servidor llegó a pedir. */
function cuerpoEnTrozos(trozos: number) {
  let pedidos = 0;
  const trozo = new Uint8Array(16 * 1024).fill(97);
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (pedidos++ >= trozos) return c.close();
      c.enqueue(trozo);
    },
  });
  return { body, pedidos: () => pedidos };
}

test("un cuerpo grande se corta con 413 sin leerlo entero", async () => {
  const casos: [string, number][] = [
    ["/api/auth/sign-in/email", 64 * 1024],
    ["/api/v1/acciones/nucleo.listar_areas", 1024 * 1024],
    ["/mcp", 1024 * 1024],
  ];
  for (const [ruta, tope] of casos) {
    const total = 4096; // 64 MB si se leyera todo
    const { body, pedidos } = cuerpoEnTrozos(total);
    const res = await app.request(ORIGEN + ruta, {
      method: "POST",
      headers: { origin: ORIGEN, "content-type": "application/json", authorization: "Bearer nodo_x" },
      body,
      // @ts-expect-error requerido por Node para cuerpos en flujo
      duplex: "half",
    });
    assert.equal(res.status, 413, ruta);
    assert.equal((await res.json()).error, "invalido", ruta);
    assert.ok(pedidos() <= tope / (16 * 1024) + 4, `${ruta}: se pidieron ${pedidos()} de ${total} trozos`);
  }
});

test("un cuerpo que declara su tamaño se rechaza sin leer nada", async () => {
  const res = await app.request(`${ORIGEN}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { origin: ORIGEN, "content-type": "application/json", "content-length": String(10 * 1024 * 1024) },
    body: "{}",
  });
  assert.equal(res.status, 413);
});

test("un cuerpo normal sigue pasando", async () => {
  const res = await app.request(`${ORIGEN}/api/auth/sign-in/email`, { method: "POST", headers: { origin: ORIGEN, "content-type": "application/json" }, body: "{}" });
  assert.equal(res.status, 200);
});
