import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { BrowserContextOptions, Page } from "playwright-core";
import { AHORA, ANCHO, TEMAS, VISTAS, captura, contextoYPagina, crearArea, idDelAuto, ponerFoto, revisarPantalla, sembrarCinco, sembrarTres } from "./auto-datos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: AHORA });
});
after(() => entorno?.parar());

type Estado = Awaited<ReturnType<import("playwright-core").BrowserContext["storageState"]>>;
const esquema = (tema: string): BrowserContextOptions["colorScheme"] => (tema === "oscuro" ? "dark" : "light");
const abrir = (sesion: Estado, opciones: BrowserContextOptions) => contextoYPagina((o) => entorno.contexto({ ...o, storageState: sesion }), opciones);

async function cuenta(sembrar: (page: Page, area: string) => Promise<void>) {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("ficha"));
  await page.waitForURL("**/");
  const area = await crearArea(page);
  await sembrar(page, area);
  const ids: Record<string, string> = {};
  for (const n of ["Norvia Alba", "Monteal Cumbre", "Lumea Brisa", "Cobre Roja", "Faro Blanca", "Rayo Negra"]) ids[n] = await idDelAuto(page, area, n).catch(() => "");
  const sesion = await contexto.storageState();
  await contexto.close();
  return { area, ids, sesion };
}

test("la ficha de un enchufable dice lo que cuesta, cuánto rinde, sus cargas, servicios y trámites, en las dos vistas y los dos temas", async () => {
  const { area, ids, sesion } = await cuenta(sembrarTres);
  for (const vista of [...VISTAS, { nombre: "1840", opciones: ANCHO }]) {
    for (const tema of TEMAS) {
      const { contexto, page, errores } = await abrir(sesion, { ...vista.opciones, colorScheme: esquema(tema) });
      await page.goto(`/a/${area}/auto/${ids["Monteal Cumbre"]}`);
      await page.getByRole("heading", { name: "Monteal Cumbre", level: 1 }).waitFor();
      for (const h of ["Lo que cuesta", "Cuánto rinde", "Últimas cargas", "Próximos servicios", "Trámites", "Otros gastos"]) await page.getByRole("heading", { name: h }).first().waitFor();
      const hoja = (t: string) => page.locator("section.hoja").filter({ has: page.getByRole("heading", { name: t }) });
      // enchufable: las dos columnas y el reparto de kilómetros, que solo sale con gasolina y batería
      const rinde = hoja("Cuánto rinde");
      await rinde.getByRole("heading", { name: "Con gasolina" }).waitFor();
      await rinde.getByRole("heading", { name: "Con batería" }).waitFor();
      await rinde.getByRole("img", { name: /km con gasolina y .* km con batería/ }).waitFor();
      assert.match((await hoja("Lo que cuesta").textContent())!, /por km/);
      assert.equal(await page.getByRole("img", { name: "Placa NDO-30-24" }).count(), 1);
      // «Ver todas» abre el resto de las cargas
      const cargas = hoja("Últimas cargas");
      assert.equal(await cargas.locator("li").count(), 4);
      await cargas.getByRole("button", { name: "Ver todas" }).click();
      assert.ok((await cargas.locator("li").count()) > 4);
      await cargas.getByRole("button", { name: "Ver menos" }).click();
      // trámites: lo que anotó la persona; ninguna regla oficial y nada que el servidor no tenga
      const texto = (await page.locator("main#contenido, #contenido").first().textContent())!;
      for (const no of ["Exenta", "Ver comprobante", "Avisarme", "Repetir cada noche"]) assert.equal(texto.includes(no), false, no);
      assert.match(texto, /Lo anotaste tú/);
      assert.match(texto, /En 2026 pagaste \$2,000/);
      assert.equal(await page.getByRole("button", { name: "Ya lo renové" }).count(), 2, "el seguro y la tenencia de 2027 están pendientes; la verificación no le toca");
      assert.deepEqual(await revisarPantalla(page, { telefono: vista.nombre === "390" }), []);
      assert.deepEqual(errores, []);
      await page.waitForTimeout(200);
      await captura(page, `auto-ficha-${vista.nombre}-${tema}`);
      await contexto.close();
    }
  }
});

test("los cinco motores se ven bien: gasolina, diésel, híbrido, enchufable y eléctrico, con sus siluetas", async () => {
  const { area, ids, sesion } = await cuenta(sembrarCinco);
  const esperado: Record<string, { rinde: RegExp[]; no: string[] }> = {
    "Rayo Negra": { rinde: [/Con gasolina/], no: ["Con batería"] },
    "Cobre Roja": { rinde: [/Con diésel/], no: ["Con batería", "Con gasolina"] },
    "Faro Blanca": { rinde: [/Con gasolina/], no: ["Con batería"] },
    "Monteal Cumbre": { rinde: [/Con gasolina/, /Con batería/], no: [] },
    "Lumea Brisa": { rinde: [/Con batería/], no: ["Con gasolina"] },
  };
  for (const tema of TEMAS) {
    for (const vista of VISTAS) {
      const { contexto, page, errores } = await abrir(sesion, { ...vista.opciones, colorScheme: esquema(tema) });
      await page.goto(`/a/${area}`);
      await page.getByRole("heading", { name: "Diciembre en tus autos" }).waitFor();
      assert.equal(await page.locator("article.auto-tarjeta").count(), 5);
      assert.deepEqual(await revisarPantalla(page, { telefono: vista.nombre === "390" }), []);
      await page.waitForTimeout(200);
      await captura(page, `auto-motores-${vista.nombre}-${tema}`);
      if (tema === "claro") {
        for (const [nombre, d] of Object.entries(esperado)) {
          await page.goto(`/a/${area}/auto/${ids[nombre]}`);
          await page.getByRole("heading", { name: nombre, level: 1 }).waitFor();
          const rinde = (await page.locator("section.hoja").filter({ has: page.getByRole("heading", { name: "Cuánto rinde" }) }).textContent())!;
          for (const r of d.rinde) assert.match(rinde, r, nombre);
          for (const n of d.no) assert.equal(rinde.includes(n), false, `${nombre}: no debe decir «${n}»`);
          assert.equal(await page.getByRole("img", { name: /km con gasolina y/ }).count(), nombre === "Monteal Cumbre" ? 1 : 0, `${nombre}: el reparto solo en el enchufable`);
          assert.deepEqual(await revisarPantalla(page, { telefono: vista.nombre === "390" }), [], nombre);
          await page.waitForTimeout(150);
          await captura(page, `auto-ficha-${nombre.split(" ")[0]!.toLowerCase()}-${vista.nombre}-${tema}`);
        }
      }
      assert.deepEqual(errores, []);
      await contexto.close();
    }
  }
});

test("una foto propia se ve en la tarjeta y en la ficha, sin cortar el auto y con el texto legible encima", async () => {
  const { area, ids, sesion } = await cuenta(sembrarTres);
  const { contexto: c0, page: p0 } = await abrir(sesion, { viewport: { width: 800, height: 600 } });
  await p0.goto("/");
  await ponerFoto(p0, ids["Monteal Cumbre"]!);
  await c0.close();
  for (const vista of VISTAS) {
    for (const tema of TEMAS) {
      const { contexto, page, errores } = await abrir(sesion, { ...vista.opciones, colorScheme: esquema(tema) });
      await page.goto(`/a/${area}`);
      const img = page.locator("article.auto-tarjeta img[alt='Foto de Monteal Cumbre']");
      await img.waitFor();
      await page.waitForFunction(() => (document.querySelector<HTMLImageElement>("article.auto-tarjeta img")?.naturalWidth ?? 0) > 0);
      // la forma de la escena con foto es la de las demás: ninguna tarjeta de la fila queda más alta
      const altos = await page.locator("article.auto-tarjeta").evaluateAll((l) => l.map((c) => Math.round(c.getBoundingClientRect().height)));
      if (vista.nombre !== "390") assert.equal(new Set(altos).size, 1, `alturas ${altos}`);
      assert.equal(await page.locator("article.auto-tarjeta .emblema").count(), 3, "el emblema sigue encima de la foto");
      assert.deepEqual(await revisarPantalla(page, { telefono: vista.nombre === "390" }), []);
      await captura(page, `auto-foto-portada-${vista.nombre}-${tema}`);
      await page.goto(`/a/${area}/auto/${ids["Monteal Cumbre"]}`);
      await page.locator(".auto-hero img[alt='Foto de Monteal Cumbre']").waitFor();
      assert.equal(await page.locator(".auto-hero svg.auto-dibujo").count(), 0);
      assert.deepEqual(await revisarPantalla(page, { telefono: vista.nombre === "390" }), []);
      await page.waitForTimeout(250);
      await captura(page, `auto-foto-ficha-${vista.nombre}-${tema}`);
      assert.deepEqual(errores, []);
      await contexto.close();
    }
  }
});

test("con «ocultar datos» la placa se tapa en la ficha y la foto se desenfoca", async () => {
  const { area, ids, sesion } = await cuenta(sembrarTres);
  const { contexto, page } = await abrir(sesion, VISTAS[1].opciones);
  await page.goto("/");
  await ponerFoto(page, ids["Norvia Alba"]!);
  await page.goto(`/a/${area}/auto/${ids["Norvia Alba"]}`);
  await page.getByRole("img", { name: "Placa NDO-20-21" }).waitFor();
  await page.getByRole("button", { name: "Ocultar datos sensibles" }).click();
  await page.getByRole("img", { name: "Placa, oculta" }).waitFor();
  assert.equal((await page.content()).includes("NDO·20·21") || (await page.content()).includes("NDO-20-21"), false);
  assert.equal(await page.locator(".auto-hero img").evaluate((e) => getComputedStyle(e).filter), "blur(18px)");
  await contexto.close();
});

test("quien solo puede leer ve la ficha completa y ningún botón que escriba", async () => {
  const ctxAna = await entorno.contexto();
  const ana = await ctxAna.newPage();
  await registrarse(ana, usuarioNuevo("ana"));
  await ana.waitForURL("**/");
  const espacio = await accion<{ espacio: string }>(ana, "nucleo.crear_espacio", { nombre: "Familia" }).then((r) => r.espacio);
  const { area } = await accion<{ area: string }>(ana, "auto.crear_auto", { espacio, nombre: "Autos de casa", motivo: "prueba" });
  await sembrarTres(ana, area);
  const id = await idDelAuto(ana, area, "Monteal Cumbre");
  await ana.goto(`/espacios/${espacio}`);
  const invitar = ana.locator("section.hoja").filter({ has: ana.getByRole("heading", { name: "Invitar", exact: true }) });
  await invitar.getByLabel("Autos de casa").selectOption("leer");
  await invitar.getByRole("button", { name: "Crear enlace de invitación" }).click();
  const url = await invitar.getByLabel("Enlace de invitación").inputValue();

  const ctxBeto = await entorno.contexto({ ...VISTAS[1].opciones });
  const beto = await ctxBeto.newPage();
  const errores: string[] = [];
  beto.on("response", (r) => r.status() >= 400 && /\/acciones\//.test(r.url()) && r.status() !== 401 && errores.push(`${r.status()} ${r.url()}`));
  await beto.goto(url);
  await beto.getByRole("link", { name: "Crear cuenta" }).click();
  const usuario = usuarioNuevo("beto");
  await beto.getByLabel("Nombre", { exact: true }).fill(usuario);
  await beto.getByLabel("Nombre de usuario").fill(usuario);
  await beto.getByLabel("Correo").fill(`${usuario}@ejemplo.test`);
  await beto.getByLabel("Contraseña").fill("una-clave-larga-de-prueba");
  await beto.getByRole("button", { name: "Crear cuenta" }).click();
  await beto.waitForURL(`**/a/${area}`);
  await beto.getByRole("heading", { name: "Diciembre en tus autos" }).waitFor();
  for (const n of ["Añadir auto", "Anotar una carga"]) assert.equal(await beto.getByRole("button", { name: n }).count(), 0, n);
  await captura(beto, "auto-portada-solo-lectura-1280-claro");
  await beto.goto(`/a/${area}/auto/${id}`);
  await beto.getByRole("heading", { name: "Monteal Cumbre", level: 1 }).waitFor();
  await beto.getByRole("heading", { name: "Cuánto rinde" }).waitFor();
  for (const n of ["Anotar una carga", "Aspecto y placa", "Editar auto", "Ya lo renové", "Ya lo hice", "Anotar un gasto", "Añadir", "Editar"]) assert.equal(await beto.getByRole("button", { name: n }).count(), 0, n);
  await captura(beto, "auto-ficha-solo-lectura-1280-claro");
  assert.deepEqual(errores, []);
  await ctxBeto.close();
  await ctxAna.close();
});

test("archivar un auto se puede deshacer", async () => {
  const { area, ids, sesion } = await cuenta(sembrarTres);
  const { contexto, page, errores } = await abrir(sesion, VISTAS[1].opciones);
  await page.goto(`/a/${area}/auto/${ids["Lumea Brisa"]}`);
  await page.getByRole("button", { name: "Editar auto" }).click();
  const hoja = page.getByRole("dialog", { name: "Editar auto" });
  await hoja.getByRole("button", { name: "Archivar este auto" }).click();
  await hoja.getByRole("button", { name: "Archivar", exact: true }).click();
  await page.waitForURL(`**/a/${area}`);
  await page.getByRole("heading", { name: "Diciembre en tus autos" }).waitFor();
  assert.equal(await page.locator("article.auto-tarjeta").count(), 2);
  await page.locator(".aviso.ver").getByRole("button", { name: "Deshacer" }).click();
  await page.waitForFunction(() => document.querySelectorAll("article.auto-tarjeta").length === 3);
  assert.deepEqual(errores, []);
  await contexto.close();
});

test("desde la ficha se añaden y se cierran servicios, trámites y gastos, y se edita el auto", async () => {
  const { area, ids, sesion } = await cuenta(sembrarTres);
  const { contexto, page, errores } = await abrir(sesion, { ...VISTAS[1].opciones });
  await page.goto(`/a/${area}/auto/${ids["Norvia Alba"]}`);
  await page.getByRole("heading", { name: "Norvia Alba", level: 1 }).waitFor();
  const hoja = (t: string) => page.locator("section.hoja").filter({ has: page.getByRole("heading", { name: t }) });

  // un servicio nuevo: por kilómetros y por meses, lo que ocurra primero
  await hoja("Próximos servicios").getByRole("button", { name: "Añadir" }).click();
  let d = page.getByRole("dialog", { name: "Añadir servicio" });
  await d.getByRole("button", { name: "Guardar" }).click();
  assert.equal(await d.getByLabel("Qué servicio").evaluate((e) => (e as HTMLInputElement).validity.valueMissing), true, "sin nombre no se guarda");
  await d.getByLabel("Qué servicio").fill("Cambio de aceite");
  await d.getByLabel("Cada cuántos km").fill("1,000");
  await d.getByLabel("Cada cuántos meses").fill("36");
  await d.getByLabel("La última vez", { exact: true }).fill("2026-06-01");
  await d.getByLabel("Con cuántos km").fill("30500");
  await d.getByRole("button", { name: "Guardar" }).click();
  await page.locator(".aviso.ver").getByText("Servicio añadido").waitFor();
  await hoja("Próximos servicios").getByText("Cambio de aceite").waitFor();
  assert.match((await hoja("Próximos servicios").textContent())!, /A los 31,500 km/);

  // «Ya lo hice» con costo: queda en los gastos del auto, una sola vez
  await hoja("Próximos servicios").getByRole("button", { name: "Ya hice: Cambio de aceite" }).click();
  d = page.getByRole("dialog", { name: "Ya lo hice" });
  await d.getByLabel("Kilómetros del tablero").fill("31050");
  await d.getByLabel("Lo que costó (opcional)").fill("1500");
  await d.getByRole("button", { name: "Ya lo hice" }).click();
  await page.locator(".aviso.ver").getByText(/«Cambio de aceite» hecho/).waitFor();
  await hoja("Otros gastos").getByText("$1,500").waitFor();
  assert.equal(await hoja("Otros gastos").getByText("Servicio", { exact: true }).count(), 1);
  assert.match((await hoja("Próximos servicios").textContent())!, /A los 32,050 km/);

  // dejar de avisar y volver a avisar
  await hoja("Próximos servicios").getByRole("button", { name: "Editar: Cambio de aceite" }).click();
  await page.getByRole("dialog", { name: "Editar servicio" }).getByRole("button", { name: "Dejar de avisar" }).click();
  await page.getByText(/Sin avisos \(1\)/).waitFor();

  // un trámite nuevo y su renovación, que pide la nueva fecha
  await page.getByRole("button", { name: "Añadir", exact: true }).nth(1).click();
  d = page.getByRole("dialog", { name: "Añadir trámite" });
  await d.getByLabel("Qué trámite").selectOption("Tenencia");
  await d.getByLabel("Vence el").fill("2027-03-31");
  await d.getByLabel("Cuesta").fill("2000");
  await d.getByRole("button", { name: "Guardar" }).click();
  await page.locator("article", { hasText: "Tenencia" }).getByText("31 de marzo de 2027").waitFor();
  await page.locator("article", { hasText: "Tenencia" }).getByRole("button", { name: "Ya lo renové" }).click();
  d = page.getByRole("dialog", { name: "Ya lo renové" });
  await d.getByRole("button", { name: "Ya lo renové" }).click();
  assert.match((await d.getByRole("alert").textContent())!, /cuándo vence el siguiente/);
  await d.getByLabel("¿Cuándo vence el siguiente?").fill("2028-03-31");
  await d.getByRole("button", { name: "Ya lo renové" }).click();
  await page.locator("article", { hasText: "Tenencia" }).getByText("31 de marzo de 2028").waitFor();
  assert.match((await page.locator("article", { hasText: "Tenencia" }).textContent())!, /En 2026 pagaste \$2,000/);

  // un gasto suelto
  await hoja("Otros gastos").getByRole("button", { name: "Anotar un gasto" }).click();
  d = page.getByRole("dialog", { name: "Anotar un gasto" });
  await d.getByLabel("Qué fue").selectOption("Lavado");
  await d.getByLabel("Cuánto costó").fill("120");
  await d.getByRole("button", { name: "Anotar gasto" }).click();
  await hoja("Otros gastos").getByText("Lavado").waitFor();

  // editar el auto: la versión sale en su ficha
  await page.getByRole("button", { name: "Editar auto" }).click();
  d = page.getByRole("dialog", { name: "Editar auto" });
  assert.equal(await d.getByLabel("Tanque (litros)").inputValue(), "50");
  assert.equal(await d.getByLabel("Batería (kWh)").count(), 0, "un auto de gasolina no tiene batería");
  await d.getByLabel("Versión").fill("Confort 2.0 Plus");
  await d.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Confort 2.0 Plus, 2021").waitFor();
  assert.deepEqual(errores, []);
  await contexto.close();
});
