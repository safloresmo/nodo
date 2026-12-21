import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import vm from "node:vm";

// Corre public/sw.js tal cual, con un navegador de mentira: sin red y sin navegador real se comprueba
// qué guarda, qué deja pasar, cómo cambia de versión y qué hace con un aviso.

const ORIGEN = "https://nodo.test";
const CODIGO = readFileSync(join(import.meta.dirname, "..", "public", "sw.js"), "utf8");
const ARCHIVOS = ["/assets/index-aaa.js", "/assets/index-aaa.css", "/assets/onest-latin-aaa.woff2", "/icono-192.png", "/manifest.webmanifest"];

class Peticion {
  url: string;
  constructor(url: string) {
    this.url = new URL(url, ORIGEN).href;
  }
}
const ruta = (r: string | { url: string }) => new URL(typeof r === "string" ? r : r.url, ORIGEN).pathname;

function crear(o: { version?: string; cachesPrevias?: string[]; falla?: string; sinRed?: boolean } = {}) {
  const tiendas = new Map<string, Map<string, unknown>>((o.cachesPrevias ?? []).map((n) => [n, new Map([["/", "viejo"]])]));
  const llamadasARed: string[] = [];
  const caches = {
    keys: async () => [...tiendas.keys()],
    delete: async (n: string) => tiendas.delete(n),
    open: async (n: string) => {
      const t = tiendas.get(n) ?? tiendas.set(n, new Map()).get(n)!;
      return {
        addAll: async (reqs: Peticion[]) => {
          if (reqs.some((r) => ruta(r) === o.falla)) throw new Error("no se pudo bajar");
          for (const r of reqs) t.set(ruta(r), `cascaron:${ruta(r)}`);
        },
        match: async (r: string | Peticion) => t.get(ruta(r)),
        put: async (r: Peticion, v: unknown) => void t.set(ruta(r), v),
      };
    },
  };
  const oyentes = new Map<string, (e: any) => void>();
  const notificaciones: { titulo: string; opciones: any; cerrada?: boolean }[] = [];
  const guardados: [string, any][] = [];
  const ventanas: { url: string; enfocada: boolean; mensajes: unknown[]; focus: () => Promise<void>; postMessage: (m: unknown) => void }[] = [];
  const abiertas: string[] = [];
  let omitida = 0;
  let reclamado = 0;
  const yo: any = {
    location: { origin: ORIGEN },
    addEventListener: (t: string, f: (e: any) => void) => void oyentes.set(t, f),
    skipWaiting: () => void omitida++,
    clients: { claim: async () => void reclamado++, matchAll: async () => ventanas, openWindow: async (u: string) => void abiertas.push(u) },
    registration: {
      showNotification: async (titulo: string, opciones: any) => void notificaciones.push({ titulo, opciones }),
      getNotifications: async () => notificaciones.map((n) => ({ close: () => (n.cerrada = true) })),
    },
  };
  const indexedDB = {
    open: () => {
      const p: any = {
        result: { objectStoreNames: { contains: () => true }, createObjectStore() {}, close() {}, transaction: () => {
          const t: any = { objectStore: () => ({ put: (v: any, k: string) => void guardados.push([k, v]) }) };
          setTimeout(() => t.oncomplete?.(), 0);
          return t;
        } },
      };
      setTimeout(() => p.onsuccess?.(), 0);
      return p;
    },
  };
  const fetch = async (r: Peticion) => {
    llamadasARed.push(ruta(r));
    if (o.sinRed) throw new TypeError("sin red");
    return { ok: true, clone() { return this; }, de: "red" };
  };
  const codigo = CODIGO.replace('"__VERSION__"', JSON.stringify(o.version ?? "v1")).replace('"__ARCHIVOS__"', JSON.stringify(ARCHIVOS));
  vm.runInNewContext(codigo, { self: yo, caches, fetch, Request: Peticion, URL, indexedDB, setTimeout, Date, Promise });

  /** Dispara un evento y devuelve lo que pidió esperar o responder. */
  const disparar = async (tipo: string, base: object) => {
    const esperas: Promise<unknown>[] = [];
    let respuesta: Promise<unknown> | undefined;
    oyentes.get(tipo)!({ ...base, waitUntil: (p: Promise<unknown>) => void esperas.push(p), respondWith: (p: Promise<unknown>) => void (respuesta = p) });
    await Promise.all(esperas);
    return { respuesta: await respuesta, hayRespuesta: respuesta !== undefined };
  };
  const pedir = (url: string, extra: object = {}) => disparar("fetch", { request: { method: "GET", url: ORIGEN + url, mode: "no-cors", ...extra } });
  return { tiendas, llamadasARed, notificaciones, guardados, ventanas, abiertas, disparar, pedir, estado: () => ({ omitida, reclamado }) };
}

test("instalar guarda el cascarón de esta versión y no toma el control sin que se acepte", async () => {
  const sw = crear({ version: "v2" });
  await sw.disparar("install", {});
  const guardado = sw.tiendas.get("nodo-cascaron-v2")!;
  assert.deepEqual([...guardado.keys()].sort(), ["/", ...ARCHIVOS].sort());
  assert.equal(sw.estado().omitida, 0, "una versión nueva espera: no se activa sola");
});

test("si un archivo falla, la versión nueva no se instala y la anterior sigue completa", async () => {
  const sw = crear({ version: "v2", cachesPrevias: ["nodo-cascaron-v1"], falla: "/assets/index-aaa.css" });
  await assert.rejects(sw.disparar("install", {}));
  assert.ok(sw.tiendas.get("nodo-cascaron-v1")!.has("/"));
});

test("al activarse borra las versiones anteriores del cascarón, nada más, y reclama las pestañas", async () => {
  const sw = crear({ version: "v3", cachesPrevias: ["nodo-cascaron-v1", "nodo-cascaron-v2", "otra-cosa"] });
  await sw.disparar("install", {});
  await sw.disparar("activate", {});
  assert.deepEqual([...sw.tiendas.keys()].sort(), ["nodo-cascaron-v3", "otra-cosa"]);
  assert.equal(sw.estado().reclamado, 1);
});

test("la página decide cuándo se activa: «activar» toma el control; «version» la dice", async () => {
  const sw = crear({ version: "v9" });
  await sw.disparar("message", { data: { tipo: "activar" }, ports: [] });
  assert.equal(sw.estado().omitida, 1);
  const dicha: unknown[] = [];
  await sw.disparar("message", { data: { tipo: "version" }, ports: [{ postMessage: (v: unknown) => dicha.push(v) }] });
  assert.deepEqual(dicha, ["v9"]);
});

test("sin señal, cualquier pantalla de la aplicación abre con el cascarón guardado y sin tocar la red", async () => {
  const sw = crear({ sinRed: true });
  await sw.disparar("install", {});
  for (const url of ["/", "/a/abc/finanzas", "/yo", "/entrar?volver=%2F", "/compartir?texto=Tacos"]) {
    const r = await sw.pedir(url, { mode: "navigate" });
    assert.equal(r.respuesta, "cascaron:/", url);
  }
  assert.deepEqual(sw.llamadasARed, []);
});

test("los guiones, estilos, letra e iconos salen de la caché; lo demás no se toca", async () => {
  const sw = crear({ sinRed: true });
  await sw.disparar("install", {});
  assert.equal((await sw.pedir("/assets/index-aaa.js")).respuesta, "cascaron:/assets/index-aaa.js");
  assert.equal((await sw.pedir("/icono-192.png")).respuesta, "cascaron:/icono-192.png");
  assert.equal((await sw.pedir("/otra-imagen.png")).hayRespuesta, false);
});

test("la API, la autenticación, MCP, los widgets, OAuth y el trabajador mismo nunca pasan por el trabajador", async () => {
  const sw = crear();
  await sw.disparar("install", {});
  for (const url of ["/api/v1/acciones/nucleo.quien_soy", "/api/auth/get-session", "/api/auth/oauth2/authorize?x=1", "/api/docs", "/mcp", "/mcp/sse", "/w/token", "/e/token", "/estado", "/.well-known/oauth-authorization-server", "/sw.js"]) {
    for (const mode of ["navigate", "cors"]) assert.equal((await sw.pedir(url, { mode })).hayRespuesta, false, `${url} (${mode})`);
  }
  assert.equal((await sw.pedir("/api/v1/acciones/x", { method: "POST" })).hayRespuesta, false);
  assert.equal((await sw.disparar("fetch", { request: { method: "GET", url: "https://otro.test/assets/index-aaa.js", mode: "no-cors" } })).hayRespuesta, false);
});

test("nunca guarda respuestas de la API: tras usarlas, la caché solo tiene el cascarón", async () => {
  const sw = crear();
  await sw.disparar("install", {});
  await sw.pedir("/api/v1/acciones/nucleo.quien_soy");
  await sw.pedir("/assets/nuevo-bbb.js"); // un guion con huella que no estaba en la lista sí se guarda
  const claves = [...sw.tiendas.get("nodo-cascaron-v1")!.keys()];
  assert.ok(claves.includes("/assets/nuevo-bbb.js"));
  assert.ok(!claves.some((c) => c.startsWith("/api")));
});

test("un aviso se muestra con título, cuerpo y tag, y las cifras del detalle no van en la pantalla bloqueada", async () => {
  const sw = crear();
  await sw.disparar("push", { data: { json: () => ({ titulo: "Mañana vencen 2 pagos", cuerpo: "Luz, Renta", detalle: "Luz $540.00, Renta $9,000.00", ruta: "/", tag: "resumen:2026-12-15" }) } });
  const [n] = sw.notificaciones;
  assert.equal(n!.titulo, "Mañana vencen 2 pagos");
  assert.equal(n!.opciones.body, "Luz, Renta");
  assert.equal(n!.opciones.tag, "resumen:2026-12-15");
  assert.ok(!JSON.stringify([n!.titulo, n!.opciones.body]).includes("$"));
});

test("el aviso lleva consigo a qué persona le llegó, para que la página no lo enseñe a otra", async () => {
  const sw = crear();
  await sw.disparar("push", { data: { json: () => ({ titulo: "Hoy vence 1 cita", cuerpo: "Abre Nodo para ver el detalle", detalle: "Dentista a las 10:00", persona: "ana-id", ruta: "/", tag: "r" }) } });
  assert.equal(sw.notificaciones[0]!.opciones.data.persona, "ana-id");
  assert.ok(!JSON.stringify([sw.notificaciones[0]!.titulo, sw.notificaciones[0]!.opciones.body]).includes("Dentista"));
});

test("un aviso sin título, con carga rota o sin carga no se muestra", async () => {
  const sw = crear();
  await sw.disparar("push", { data: { json: () => ({ cuerpo: "algo" }) } });
  await sw.disparar("push", { data: { json: () => { throw new SyntaxError("no es JSON"); } } });
  await sw.disparar("push", { data: null });
  assert.deepEqual(sw.notificaciones, []);
});

test("tocar un aviso con la aplicación abierta la enfoca; cerrada, abre la ruta; el detalle queda para mostrarse", async () => {
  const sw = crear();
  const cerrada = { close: () => {} };
  sw.ventanas.push({ url: `${ORIGEN}/yo`, enfocada: false, mensajes: [], focus: async function () { this.enfocada = true; }, postMessage: function (m: unknown) { this.mensajes.push(m); } });
  await sw.disparar("notificationclick", { notification: { ...cerrada, data: { ruta: "/", detalle: "Luz $540.00", persona: "ana", tag: "t" } } });
  assert.equal(sw.ventanas[0]!.enfocada, true);
  // los objetos nacen en otro contexto de vm: se comparan por su JSON
  assert.equal(JSON.stringify(sw.ventanas[0]!.mensajes), JSON.stringify([{ tipo: "aviso", ruta: "/" }]));
  assert.equal(sw.guardados[0]![0], "ultimo");
  assert.equal(sw.guardados[0]![1].detalle, "Luz $540.00");
  assert.equal(sw.guardados[0]![1].persona, "ana", "el detalle se guarda con la persona a quien llegó el aviso");

  sw.ventanas.length = 0;
  await sw.disparar("notificationclick", { notification: { ...cerrada, data: { ruta: "//malo.test/x", detalle: "", tag: "t" } } });
  assert.deepEqual(sw.abiertas, ["/"], "una ruta que sale del sitio se cambia por el inicio");
  assert.equal(sw.guardados.length, 1, "sin detalle no se guarda nada");
});

test("al cerrar sesión se cierran los avisos que quedaron en pantalla", async () => {
  const sw = crear();
  await sw.disparar("push", { data: { json: () => ({ titulo: "Hola", tag: "a" }) } });
  await sw.disparar("message", { data: { tipo: "salir" }, ports: [] });
  assert.equal(sw.notificaciones[0]!.cerrada, true);
});
