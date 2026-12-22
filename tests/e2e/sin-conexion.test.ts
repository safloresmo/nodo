import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { BrowserContext, Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const MOVIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;

/** Una persona con Finanzas: Efectivo en 500.00 y una categoría. Devuelve lo que las pruebas consultan por la API. */
async function persona(page: Page, prefijo: string) {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Efectivo", clase: "efectivo", moneda: "MXN" }, motivo: "cuenta" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.categorias, datos: { nombre: "Comida", tipo: "gasto" }, motivo: "categoría" });
  await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: "Efectivo", saldo: "500.00", motivo: "arranque" });
  const saldo = async () => (await accion(page, "finanzas.resumen", { area: f.area, campos: ["cuentas"] })).cuentas.find((c: any) => c.nombre === "Efectivo").saldo as string;
  const tacos = async () => (await accion(page, "nucleo.leer_registros", { coleccion: f.colecciones.movimientos, limite: 100 })).registros.filter((r: any) => r.datos.concepto === "Tacos").length as number;
  return { saldo, tacos };
}

/** Espera a que el trabajador de servicio controle la página y a que haya guardado el cascarón. */
async function conTrabajador(page: Page) {
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.evaluate(async () => {
    for (let i = 0; i < 50 && !(await caches.keys()).some((k) => k.startsWith("nodo-cascaron-")); i++) await new Promise((r) => setTimeout(r, 100));
  });
}

/** Abre el formulario de gasto una vez con señal: deja guardadas las cuentas y categorías. */
async function abrirGasto(page: Page) {
  await page.getByRole("button", { name: "Captura rápida" }).click();
  await page.getByRole("button", { name: "Gasto", exact: true }).click();
  const ficha = page.getByRole("dialog", { name: "Gasto" });
  await ficha.getByLabel(/^Monto/).waitFor();
  return ficha;
}

async function capturarTacos(page: Page) {
  const ficha = await abrirGasto(page);
  await ficha.getByLabel(/^Monto/).fill("120.00");
  await ficha.getByLabel("¿En qué fue?").fill("Tacos");
  await ficha.getByLabel("Cuenta").selectOption({ label: "Efectivo" });
  await ficha.getByRole("button", { name: "Registrar" }).click();
}

const guardado = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<Record<string, number>>((ok, mal) => {
        const p = indexedDB.open("nodo-sin-conexion", 1);
        p.onerror = () => mal(p.error);
        p.onsuccess = () => {
          const db = p.result;
          const salida: Record<string, number> = {};
          const t = db.transaction([...db.objectStoreNames], "readonly");
          for (const n of db.objectStoreNames) t.objectStore(n).count().onsuccess = (e) => (salida[n] = (e.target as IDBRequest<number>).result);
          t.oncomplete = () => (db.close(), ok(salida));
        };
      }),
  );

async function esperarEnvio(page: Page) {
  await page.getByText(/Por enviar: \d/).waitFor({ state: "detached", timeout: 20_000 });
}

test("sin señal: abre con lo último visto, el gasto queda por enviar y al volver la señal llega una sola vez", async () => {
  const contexto = await entorno.contexto(MOVIL);
  const page = await contexto.newPage();
  const { saldo, tacos } = await persona(page, "sinred");
  await page.goto("/");
  await conTrabajador(page);
  await (await abrirGasto(page)).getByRole("button", { name: "Cancelar" }).click(); // con señal, para que queden guardadas las cuentas

  await contexto.setOffline(true);
  await page.reload();
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await page.getByText(/Sin conexión · datos de hace/).waitFor();

  await capturarTacos(page);
  await page.getByText("Sin conexión: el gasto se enviará cuando vuelva la señal").waitFor();
  await page.getByText("Por enviar: 1").waitFor();

  // recargar sin señal no pierde nada
  await page.reload();
  await page.getByText("Por enviar: 1").waitFor();
  await page.getByRole("button", { name: "Ver" }).click();
  const hoja = page.getByRole("dialog", { name: "Por enviar" });
  await hoja.getByText("Tacos").waitFor();
  await hoja.getByText("−$120.00").waitFor();
  await hoja.getByRole("button", { name: "Cerrar" }).click();

  await contexto.setOffline(false);
  await esperarEnvio(page);
  assert.equal(await tacos(), 1);
  assert.equal(await saldo(), "380.00");
  await contexto.close();
});

test("dos pestañas con la misma cola: llega un solo movimiento", async () => {
  const contexto = await entorno.contexto(MOVIL);
  const a = await contexto.newPage();
  const { saldo, tacos } = await persona(a, "dos");
  await a.goto("/");
  await conTrabajador(a);
  await (await abrirGasto(a)).getByRole("button", { name: "Cancelar" }).click();
  await contexto.setOffline(true);
  await a.reload();
  await capturarTacos(a);
  await a.getByText("Por enviar: 1").waitFor();

  const b = await contexto.newPage();
  await b.goto("/");
  await b.getByText("Por enviar: 1").waitFor();

  await contexto.setOffline(false);
  await Promise.all([esperarEnvio(a), esperarEnvio(b)]);
  assert.equal(await tacos(), 1);
  assert.equal(await saldo(), "380.00");
  await contexto.close();
});

test("cerrar sesión borra lo guardado en el teléfono; otra persona no encuentra nada de la anterior", async () => {
  const contexto: BrowserContext = await entorno.contexto(MOVIL);
  const page = await contexto.newPage();
  await persona(page, "sale");
  await page.goto("/");
  await conTrabajador(page);
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await page.waitForFunction(async () => (await new Promise<number>((ok) => { const p = indexedDB.open("nodo-sin-conexion", 1); p.onsuccess = () => { const t = p.result.transaction("lecturas").objectStore("lecturas").count(); t.onsuccess = () => ok(t.result); }; })) > 0);

  await page.getByRole("link", { name: "Yo" }).click();
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await page.waitForURL("**/entrar");
  assert.deepEqual(await guardado(page), { lecturas: 0, cola: 0, meta: 0, avisos: 0 });
  // lo del cascarón es público (es la misma aplicación para todos): nada de la API
  const claves: string[] = await page.evaluate(async () => {
    const salida: string[] = [];
    for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) salida.push(new URL(r.url).pathname);
    return salida;
  });
  assert.ok(claves.length > 0 && claves.every((c) => !c.startsWith("/api/")), claves.join(", "));

  // otra persona entra en el mismo teléfono: sin señal solo ve lo suyo
  const otra = usuarioNuevo("otra");
  await registrarse(page, otra);
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const filas: { persona: string }[] = await page.evaluate(
    () => new Promise((ok) => { const p = indexedDB.open("nodo-sin-conexion", 1); p.onsuccess = () => { const t = p.result.transaction("lecturas").objectStore("lecturas").getAll(); t.onsuccess = () => ok(t.result); }; }),
  );
  assert.equal(new Set(filas.map((f) => f.persona)).size, filas.length ? 1 : 0);
  await contexto.close();
});

test("el trabajador de servicio se sirve sin caché larga y dice su versión", async () => {
  const contexto = await entorno.contexto();
  const res = await contexto.request.get("/sw.js");
  assert.equal(res.status(), 200);
  assert.match(res.headers()["content-type"] ?? "", /javascript/);
  assert.match(res.headers()["cache-control"] ?? "", /no-cache/);
  const codigo = await res.text();
  assert.doesNotMatch(codigo, /__VERSION__|__ARCHIVOS__/, "el compilado reemplaza la versión y la lista de archivos");
  assert.match(codigo, /const ARCHIVOS = \[.*"\/assets\/index-[^"]+\.js"/);
  await contexto.close();
});

test("«Avisos» en el iPhone sin instalar explica cómo instalarla; compartir y atajos abren la captura", async () => {
  process.env.VAPID_PUBLICA = "BAAAA";
  const contexto = await entorno.contexto({ ...MOVIL, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1" });
  const page = await contexto.newPage();
  await persona(page, "avisos");
  await page.goto("/yo");
  await page.getByRole("heading", { name: "Avisos" }).waitFor();
  await page.getByText(/En el iPhone los avisos solo funcionan con Nodo instalada/).waitFor();
  assert.equal(await page.getByRole("button", { name: "Activar avisos en este dispositivo" }).count(), 0);

  await page.goto("/compartir?texto=Tacos&url=https%3A%2F%2Fejemplo.test%2Fr");
  await page.getByRole("heading", { name: "Compartido" }).waitFor();
  await page.getByRole("button", { name: "Elegir dónde guardarlo" }).click();
  await page.getByRole("button", { name: "Gasto", exact: true }).click();
  assert.equal(await page.getByRole("dialog", { name: "Gasto" }).getByLabel("¿En qué fue?").inputValue(), "Tacos");

  await page.goto("/?capturar=gasto");
  await page.getByRole("dialog", { name: "Gasto" }).waitFor();
  assert.equal(new URL(page.url()).search, "", "el atajo se quita de la dirección");
  await contexto.close();
  delete process.env.VAPID_PUBLICA;
});

test("una versión nueva espera: la franja la anuncia y «Actualizar» la aplica sin recargar antes", async () => {
  const contexto = await entorno.contexto(MOVIL);
  const page = await contexto.newPage();
  await persona(page, "version");
  // sin recargar: también la pestaña de la primera visita, que cargó antes de tener trabajador, debe poder actualizarse
  await conTrabajador(page);
  const version = () =>
    page.evaluate(
      () =>
        new Promise<string>((ok) => {
          const canal = new MessageChannel();
          canal.port1.onmessage = (e) => ok(e.data);
          navigator.serviceWorker.controller!.postMessage({ tipo: "version" }, [canal.port2]);
        }),
    );
  const primera = await version();

  // otra compilación: el servidor pasa a servir un trabajador con otra versión (se restaura al terminar)
  const archivo = join(import.meta.dirname, "..", "..", "apps", "web", "dist", "sw.js");
  const original = await readFile(archivo, "utf8");
  const novedades = join(archivo, "..", "novedades.json");
  const lista = await readFile(novedades, "utf8");
  try {
    await writeFile(novedades, JSON.stringify([{ fecha: "2099-01-02", puntos: ["Algo recién publicado"] }, ...JSON.parse(lista)]));
    await writeFile(archivo, original.replace(`"${primera}"`, '"version-nueva"'));
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r!.update()));
    await page.getByText("Hay una versión nueva.").waitFor();
    assert.equal(await version(), primera, "la versión nueva espera: la vieja sigue al mando");
    // lo que se lee antes de actualizar es lo de la versión nueva, y lo más reciente va arriba
    await page.getByRole("button", { name: "Qué hay de nuevo" }).click();
    const ficha = page.getByRole("dialog", { name: "Qué hay de nuevo" });
    await ficha.getByText("Algo recién publicado").waitFor();
    assert.match((await ficha.getByRole("heading", { level: 3 }).first().textContent()) ?? "", /2099/);
    assert.equal(await ficha.getByRole("heading", { level: 3 }).count(), 1, "solo sale lo que no se había visto");
    await ficha.getByRole("button", { name: "Cerrar" }).last().click();

    await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "Actualizar" }).click()]);
    await conTrabajador(page);
    assert.equal(await version(), "version-nueva");
  } finally {
    await writeFile(archivo, original);
    await writeFile(novedades, lista);
  }
  await contexto.close();
});
