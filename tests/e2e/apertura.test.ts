import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const TARDA = 2_500;
/** Cada respuesta de la API tarda `TARDA`. */
const conRedLenta = (page: Page) => page.route("**/api/v1/acciones/**", async (r) => (await new Promise((ok) => setTimeout(ok, TARDA)), r.continue().catch(() => {})));

async function conDinero(page: Page, prefijo: string) {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Efectivo", clase: "efectivo", moneda: "MXN" }, motivo: "cuenta" });
  await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: "Efectivo", saldo: "500.00", motivo: "arranque" });
  await page.reload();
  await page.getByText("$500.00").first().waitFor();
  await page.waitForTimeout(500);
  return f as { area: string };
}

test("con la red lenta abre al instante con lo último visto, lo dice, y después pone lo nuevo", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 } });
  const page = await contexto.newPage();
  const f = await conDinero(page, "apertura");
  // cambia en el servidor sin que esta pantalla se entere
  const otra = await contexto.newPage();
  await otra.goto("/privacidad");
  await accion(otra, "finanzas.registrar_movimiento", { area: f.area, cuenta: "Efectivo", clase: "gasto", monto: "120.00", concepto: "Tacos", fecha: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date()), motivo: "gasto" });
  await otra.close();

  await conRedLenta(page);
  const inicio = Date.now();
  await page.reload();
  await page.getByText("$500.00").first().waitFor();
  const tardo = Date.now() - inicio;
  console.log(`primer dato en ${tardo} ms con respuestas de ${TARDA} ms`);
  assert.ok(tardo < TARDA - 500, `el primer dato tardó ${tardo} ms`);
  await page.getByText(/^Actualizando · datos de/).waitFor();
  await page.getByText("$380.00").first().waitFor();
  assert.equal(await page.getByText("$500.00").count(), 0);
  await page.getByText(/^Actualizando · datos de/).waitFor({ state: "detached" });
  await contexto.close();
});

test("si la sesión ya no vale, lleva a entrar y la siguiente vez no enseña lo guardado", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await conDinero(page, "vencida");
  await contexto.clearCookies();
  await page.reload();
  await page.waitForURL(/\/entrar/);
  assert.equal(await page.getByRole("dialog").count(), 0);
  await conRedLenta(page);
  await page.goto("/");
  await page.waitForTimeout(1_200);
  assert.equal(await page.getByText("$500.00").count(), 0);
  await contexto.close();
});

test("si la sesión es de otra persona, no queda nada de la anterior", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await conDinero(page, "primera");
  const segundo = await entorno.contexto();
  const suya = await segundo.newPage();
  await registrarse(suya, usuarioNuevo("segunda"));
  await suya.getByRole("heading", { name: "Inicio" }).waitFor();
  await contexto.clearCookies();
  await contexto.addCookies(await segundo.cookies());
  await page.reload();
  await page.getByText("Empieza con un área").waitFor();
  assert.equal(await page.getByText("$500.00").count(), 0);
  const personas = await page.evaluate(() => new Promise<string[]>((ok) => {
    const p = indexedDB.open("nodo-sin-conexion", 1);
    p.onsuccess = () => (p.result.transaction("lecturas").objectStore("lecturas").getAll().onsuccess = (e) => ok([...new Set((e.target as IDBRequest<{ persona: string }[]>).result.map((x) => x.persona))]));
  }));
  assert.ok(personas.length <= 1, "solo quedan lecturas de quien tiene la sesión");
  await segundo.close();
  await contexto.close();
});
