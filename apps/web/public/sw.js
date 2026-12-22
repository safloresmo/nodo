/*
 * Trabajador de servicio de Nodo, escrito a mano. Hace tres cosas:
 *  1. guarda el cascarón de la aplicación (HTML, guion, estilos, letra, iconos) para que abra sin señal;
 *  2. espera a que la persona acepte una versión nueva, para no dejar la aplicación a medias;
 *  3. muestra los avisos push y abre la pantalla correcta al tocarlos.
 * Nunca guarda respuestas de la API: lo que se lee sin señal vive en IndexedDB, por persona (src/sinconexion).
 * vite.config.ts reemplaza las dos constantes de abajo al compilar.
 */
const VERSION = "__VERSION__";
const ARCHIVOS = "__ARCHIVOS__";

const PREFIJO = "nodo-cascaron-";
const NOMBRE = PREFIJO + VERSION;
const LISTA = Array.isArray(ARCHIVOS) ? ARCHIVOS : [];
// lo que nunca pasa por aquí: la API (también OAuth y los documentos), MCP, los widgets, el estado y los metadatos
const AJENAS = ["/api/", "/mcp", "/w/", "/e/", "/c/", "/estado", "/.well-known/", "/sw.js"];
const manejable = (ruta) => !AJENAS.some((p) => ruta === p.replace(/\/$/, "") || ruta.startsWith(p));

self.addEventListener("install", (e) => {
  // todo o nada: si falta un archivo, esta versión no se instala y sigue la anterior
  e.waitUntil(caches.open(NOMBRE).then((c) => c.addAll(["/", ...LISTA].map((u) => new Request(u, { cache: "reload" })))));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((ks) => Promise.all(ks.filter((k) => k.startsWith(PREFIJO) && k !== NOMBRE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET") return;
  const url = new URL(r.url);
  if (url.origin !== self.location.origin || !manejable(url.pathname)) return;
  // el HTML sale siempre de la misma versión que los guiones que pide: una versión nueva espera a «Actualizar»
  if (r.mode === "navigate") return e.respondWith(caches.open(NOMBRE).then((c) => c.match("/")).then((g) => g || fetch(r)));
  if (url.pathname.startsWith("/assets/") || LISTA.includes(url.pathname)) e.respondWith(delCascaron(r, url));
});

async function delCascaron(r, url) {
  const c = await caches.open(NOMBRE);
  const g = await c.match(r);
  if (g) return g;
  const res = await fetch(r);
  if (res.ok && url.pathname.startsWith("/assets/")) c.put(r, res.clone());
  return res;
}

self.addEventListener("message", (e) => {
  const m = e.data || {};
  if (m.tipo === "activar") self.skipWaiting();
  else if (m.tipo === "version" && e.ports[0]) e.ports[0].postMessage(VERSION);
  // al cerrar sesión: los avisos que quedaron en pantalla eran de esa persona
  else if (m.tipo === "salir") e.waitUntil(self.registration.getNotifications().then((ns) => ns.forEach((n) => n.close())));
});

// ---- avisos push ----
const rutaSegura = (r) => (typeof r === "string" && r.startsWith("/") && !r.startsWith("//") ? r : "/");

self.addEventListener("push", (e) => {
  let c = null;
  try {
    c = e.data && e.data.json();
  } catch {
    return;
  }
  // sin título no hay aviso. `detalle` lleva las cifras: no se muestra aquí, solo al abrir la aplicación, y solo a `persona`
  if (!c || typeof c.titulo !== "string" || !c.titulo) return;
  const tag = typeof c.tag === "string" ? c.tag : undefined;
  e.waitUntil(self.registration.showNotification(c.titulo, { body: typeof c.cuerpo === "string" ? c.cuerpo : "", tag, renotify: !!tag, icon: "/icono-192.png", data: { ruta: rutaSegura(c.ruta), detalle: typeof c.detalle === "string" ? c.detalle : "", persona: typeof c.persona === "string" ? c.persona : "", tag } }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const { detalle = "", tag = "", persona = "", ...resto } = e.notification.data || {};
  const ruta = rutaSegura(resto.ruta);
  e.waitUntil(
    (async () => {
      // la página lo lee al abrir: así el detalle llega también si la aplicación estaba cerrada
      if (detalle) await guardarAviso({ tag, detalle, ruta, persona, cuando: Date.now() });
      const ventanas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const abierta = ventanas.find((v) => new URL(v.url).origin === self.location.origin);
      if (abierta) {
        await abierta.focus();
        abierta.postMessage({ tipo: "aviso", ruta });
      } else await self.clients.openWindow(ruta);
    })(),
  );
});

/** Mismo almacén que src/sinconexion/almacen.ts (nombre, versión y tiendas iguales). */
function guardarAviso(valor) {
  return new Promise((ok) => {
    const p = indexedDB.open("nodo-sin-conexion", 1);
    p.onupgradeneeded = () => ["lecturas", "cola", "meta", "avisos"].forEach((n) => p.result.objectStoreNames.contains(n) || p.result.createObjectStore(n));
    p.onerror = () => ok();
    p.onsuccess = () => {
      const t = p.result.transaction("avisos", "readwrite");
      t.objectStore("avisos").put(valor, "ultimo");
      t.oncomplete = t.onerror = t.onabort = () => (p.result.close(), ok());
    };
  });
}
