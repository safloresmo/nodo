import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("en el móvil: la barra inferior navega, las hojas van en una columna y la ficha sube como hoja inferior", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("mona"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion(page, "nucleo.crear_area", { espacio, nombre: "Casa", motivo: "prueba" });
  const { coleccion } = await accion(page, "nucleo.crear_coleccion", { area, clave: "super", nombre: "súper", campos: { cosa: { tipo: "texto", requerido: true, etiqueta: "Cosa" } }, motivo: "prueba" });
  await accion(page, "nucleo.crear_registro", { coleccion, datos: { cosa: "leche" }, motivo: "prueba" });
  await accion(page, "nucleo.crear_tablero", {
    area,
    nombre: "Casa",
    definicion: {
      bloques: [
        { id: "cuantas", tipo: "cifra", ancho: 4, opciones: { titulo: "Cuántas", coleccion, operacion: "cuenta" } },
        { id: "lista", tipo: "lista", ancho: 8, opciones: { titulo: "Súper", coleccion, campos: ["cosa"] } },
      ],
    },
    motivo: "prueba",
  });
  await page.reload();

  // la barra inferior: Áreas abre la lista, Yo y Inicio cambian de página
  const abajo = page.getByRole("navigation", { name: "Principal" });
  await abajo.waitFor();
  await abajo.getByRole("button", { name: "Áreas" }).click();
  await page.getByRole("dialog", { name: "Áreas" }).getByRole("link", { name: /Casa/ }).click();
  await page.waitForURL(`**/a/${area}`);
  await abajo.getByRole("link", { name: "Yo" }).click();
  await page.waitForURL("**/yo");
  await abajo.getByRole("link", { name: "Inicio" }).click();
  await page.waitForURL((u) => u.pathname === "/");
  await page.goto(`/a/${area}`);

  // una sola columna: todas las hojas empiezan en el mismo borde y ocupan el ancho
  await page.locator(".rejilla-area > section").nth(1).waitFor();
  const hojas = await page.locator(".rejilla-area > section").evaluateAll((hs) => hs.map((h) => h.getBoundingClientRect()).map((r) => ({ x: Math.round(r.left), ancho: Math.round(r.width), y: Math.round(r.top) })));
  assert.equal(hojas.length, 2);
  assert.equal(new Set(hojas.map((h) => h.x)).size, 1);
  assert.equal(new Set(hojas.map((h) => h.ancho)).size, 1);
  assert.ok(hojas[1]!.y > hojas[0]!.y);
  assert.ok(hojas[0]!.ancho > 390 * 0.8);

  // la ficha de un registro es una hoja inferior: pegada abajo y de lado a lado
  await page.getByRole("region", { name: "Súper" }).getByRole("button", { name: "leche" }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByLabel("Cosa").waitFor();
  await page.waitForFunction(() => getComputedStyle(document.querySelector("dialog[open]")!).opacity === "1");
  const caja = await ficha.evaluate((d) => {
    const r = d.getBoundingClientRect();
    return { izquierda: Math.round(r.left), ancho: Math.round(r.width), abajo: Math.round(r.bottom), alto: innerHeight };
  });
  assert.deepEqual(caja, { izquierda: 0, ancho: 390, abajo: caja.alto, alto: caja.alto });
  await contexto.close();
});

const tema = (page: import("playwright-core").Page) => page.evaluate(() => document.documentElement.dataset.tema);

test("el botón cambia a oscuro, se recuerda al recargar y se anima con transición", async () => {
  const contexto = await entorno.contexto({ colorScheme: "light", reducedMotion: "no-preference" });
  const page = await contexto.newPage();
  await page.goto("/entrar");
  await page.getByRole("button", { name: "Cambiar tema" }).waitFor();
  assert.equal(await tema(page), "claro");
  // la transición arranca en el mismo cuadro del clic: la clase está puesta y el tema cambia un instante después
  const justoDespues = await page.getByRole("button", { name: "Cambiar tema" }).evaluate((b) => {
    (b as HTMLButtonElement).click();
    return document.documentElement.classList.contains("cambia-tema");
  });
  assert.equal(justoDespues, true);
  await page.waitForFunction(() => document.documentElement.dataset.tema === "oscuro");
  await page.reload();
  await page.getByRole("button", { name: "Cambiar tema" }).waitFor();
  assert.equal(await tema(page), "oscuro");
  await page.getByRole("button", { name: "Cambiar tema" }).click();
  await page.waitForFunction(() => document.documentElement.dataset.tema === "claro");
  await contexto.close();
});

test("con «reducir movimiento» el cambio de tema es inmediato", async () => {
  const contexto = await entorno.contexto({ colorScheme: "light", reducedMotion: "reduce" });
  const page = await contexto.newPage();
  await page.goto("/entrar");
  await page.getByRole("button", { name: "Cambiar tema" }).waitFor();
  const [despues, conTransicion] = await page.getByRole("button", { name: "Cambiar tema" }).evaluate((b) => {
    (b as HTMLButtonElement).click();
    return [document.documentElement.dataset.tema, document.documentElement.classList.contains("cambia-tema")];
  });
  assert.equal(despues, "oscuro");
  assert.equal(conTransicion, false);
  await page.reload();
  assert.equal(await tema(page), "oscuro");
  await contexto.close();
});
