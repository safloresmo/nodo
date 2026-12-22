import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, delMenu, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());

/** Los campos que abren el teclado y miden menos de 16 px: iOS amplía la página al enfocarlos. */
const camposChicos = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("input, select, textarea")]
      .filter((e) => !["checkbox", "radio", "hidden", "button", "submit", "file", "range", "color"].includes((e as HTMLInputElement).type) && e.getClientRects().length > 0)
      .map((e) => ({ campo: e.getAttribute("aria-label") ?? e.id ?? e.tagName, px: parseFloat(getComputedStyle(e).fontSize) }))
      .filter((e) => e.px < 16),
  );

/** Lo que se sale por la derecha de la ventana, para que el fallo diga qué fue. */
const desbordes = (page: Page) =>
  page.evaluate(() => ({
    ancho: document.documentElement.scrollWidth,
    ventana: window.innerWidth,
    culpables: [...document.body.querySelectorAll<HTMLElement>("*")]
      .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && getComputedStyle(e).position !== "fixed" && !e.closest("[style*='overflow']"))
      .slice(0, 4)
      .map((e) => `${e.tagName.toLowerCase()}.${e.className}`),
  }));

test("en un teléfono: sin zoom por campos chicos, sin desplazamiento lateral y con lo de una aplicación", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();

  // la cabecera y el manifiesto
  await page.goto("/entrar");
  const meta = await page.evaluate(() => ({
    capaz: document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.getAttribute("content"),
    barra: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.getAttribute("content"),
    tema: document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
    vista: document.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? "",
    icono: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href"),
  }));
  assert.equal(meta.capaz, "yes");
  assert.ok(meta.barra);
  assert.ok(meta.icono);
  assert.match(meta.vista, /viewport-fit=cover/);
  assert.doesNotMatch(meta.vista, /user-scalable|maximum-scale/);
  const manifiesto = await (await page.request.get("/manifest.webmanifest")).json();
  assert.equal(manifiesto.display, "standalone");
  assert.ok(manifiesto.id && manifiesto.start_url && manifiesto.orientation);
  // el color de la barra sigue al tema, también al cambiarlo a mano
  await page.getByRole("button", { name: "Cambiar tema" }).click();
  await page.waitForFunction(() => document.documentElement.dataset.tema === "oscuro");
  const oscuro = await page.evaluate(() => document.querySelector('meta[name="theme-color"]')!.getAttribute("content"));
  assert.notEqual(oscuro, meta.tema);
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor), await page.evaluate(() => getComputedStyle(document.body).backgroundColor));

  // datos para cada tipo de bloque
  await registrarse(page, usuarioNuevo("app"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion(page, "nucleo.crear_area", { espacio, nombre: "Casa", motivo: "prueba" });
  const { coleccion } = await accion(page, "nucleo.crear_coleccion", {
    area,
    clave: "gastos",
    nombre: "gastos",
    campos: {
      cosa: { tipo: "texto", requerido: true, etiqueta: "Cosa" },
      hecho: { tipo: "booleano", etiqueta: "Hecho" },
      fecha: { tipo: "fecha", etiqueta: "Fecha" },
      monto: { tipo: "dinero", etiqueta: "Monto" },
      kilos: { tipo: "numero", etiqueta: "Kilos" },
    },
    motivo: "prueba",
  });
  for (const [cosa, monto] of [["leche", 4500], ["pan", 3200]] as const) {
    await accion(page, "nucleo.crear_registro", { coleccion, datos: { cosa, hecho: false, fecha: hoy, monto, kilos: 70 }, unidad: "centavos", motivo: "prueba" });
  }
  const bloque = (id: string, tipo: string, ancho: number, opciones: object) => ({ id, tipo, ancho, opciones: tipo === "tira" ? opciones : { coleccion, ...opciones } });
  const { tablero } = await accion(page, "nucleo.crear_tablero", {
    area,
    nombre: "Todo",
    definicion: {
      bloques: [
        bloque("cifra", "cifra", 4, { titulo: "Gastado", operacion: "suma", campo: "monto" }),
        bloque("tira", "tira", 8, { cifras: [{ titulo: "Gastado", coleccion, operacion: "suma", campo: "monto" }, { titulo: "Cuántos", coleccion, operacion: "cuenta" }] }),
        bloque("lista", "lista", 6, { titulo: "Lista", campos: ["cosa", "hecho", "monto"] }),
        bloque("fichas", "fichas", 6, { campo_titulo: "cosa", campos: ["monto"] }),
        bloque("linea", "linea", 6, { titulo: "Peso", campo_fecha: "fecha", campo_valor: "kilos", operacion: "ultimo", agrupar: "semana" }),
        bloque("barras", "barras", 6, { titulo: "Por cosa", agrupar_por: { campo: "cosa" }, operacion: "suma", campo_valor: "monto" }),
        bloque("progreso", "progreso", 6, { titulo: "Ahorro", operacion: "suma", campo: "monto", meta: 50000 }),
        bloque("mes", "calendario", 12, { campo_fecha: "fecha", campo_titulo: "cosa", vista: "mes" }),
        bloque("semana", "calendario", 12, { campo_fecha: "fecha", campo_titulo: "cosa", vista: "semana" }),
      ],
    },
    motivo: "prueba",
  });

  const rutas = ["/", `/a/${area}`, `/a/${area}/${tablero}`, `/a/${area}/colecciones`, "/espacios", `/espacios/${espacio}`, "/yo"];
  for (const ancho of [320, 360, 390, 430]) {
    await page.setViewportSize({ width: ancho, height: 800 });
    for (const ruta of rutas) {
      await page.goto(ruta);
      await page.getByRole("navigation", { name: "Principal" }).waitFor();
      await page.waitForLoadState("networkidle");
      const d = await desbordes(page);
      assert.ok(d.ancho <= d.ventana, `${ruta} a ${ancho} px: scrollWidth ${d.ancho}, culpables ${d.culpables.join(", ")}`);
      assert.deepEqual(await camposChicos(page), [], `${ruta} a ${ancho} px: campos con letra menor de 16 px`);
    }
  }

  // diálogos y editores a 320 px: ficha de registro, paleta, captura, editor de colección y de tablero
  await page.setViewportSize({ width: 320, height: 640 });
  const revisar = async (donde: string) => {
    const d = await desbordes(page);
    assert.ok(d.ancho <= d.ventana, `${donde}: scrollWidth ${d.ancho} > ${d.ventana}, ${d.culpables.join(", ")}`);
    assert.deepEqual(await camposChicos(page), [], `${donde}: campos con letra menor de 16 px`);
  };
  await page.goto(`/a/${area}/${tablero}`);
  await page.getByRole("region", { name: "Lista" }).getByRole("button", { name: /leche/ }).first().click();
  await page.getByRole("dialog").getByLabel("Cosa").waitFor();
  await revisar("ficha de registro");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Buscar" }).first().click();
  await page.getByRole("dialog", { name: "Buscar o hacer algo" }).getByRole("combobox").waitFor();
  await revisar("paleta");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Captura rápida" }).click();
  await page.getByRole("dialog").waitFor();
  await revisar("captura rápida");
  await page.keyboard.press("Escape");
  await delMenu(page, "Editar tablero");
  await page.getByRole("toolbar", { name: "Edición del tablero" }).waitFor();
  await revisar("editor de tablero");
  await page.getByRole("button", { name: "Añadir bloque" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Cifra/ }).click();
  await page.getByRole("dialog").getByLabel("Título (opcional)").waitFor();
  await revisar("formulario de bloque");
  await page.keyboard.press("Escape");
  await page.goto(`/a/${area}/colecciones`);
  await page.getByRole("button", { name: "Abrir la colección gastos" }).click();
  await page.getByLabel("Nombre de la colección").waitFor();
  await revisar("editor de colección");
  await page.goto("/entrar");
  await revisar("entrar");
  await contexto.close();

  const sinSesion = await entorno.contexto({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
  const publica = await sinSesion.newPage();
  for (const ruta of ["/entrar", "/registro"]) {
    await publica.goto(ruta);
    await publica.getByRole("button", { name: "Cambiar tema" }).waitFor();
    const d = await desbordes(publica);
    assert.ok(d.ancho <= d.ventana, `${ruta}: scrollWidth ${d.ancho}, ${d.culpables.join(", ")}`);
    assert.deepEqual(await camposChicos(publica), [], `${ruta}: campos con letra menor de 16 px`);
  }
  await sinSesion.close();
});

test("con el teclado abierto, el título, el campo enfocado y el botón de crear quedan en lo visible", async () => {
  for (const [ancho, alto] of [[390, 500], [320, 450]] as [number, number][]) {
    const contexto = await entorno.contexto({ viewport: { width: ancho, height: 844 }, isMobile: true, hasTouch: true });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo("tecla"));
    await page.waitForURL("**/");
    await page.getByRole("button", { name: /^Casa/ }).click();
    const d = page.getByRole("dialog");
    await d.getByLabel("Nombre").waitFor();
    await page.waitForFunction(() => getComputedStyle(document.querySelector("dialog[open]")!).opacity === "1");
    // el teclado de iOS no cambia la ventana: se imita con la altura visible que mide la página
    await page.evaluate((a) => {
      document.documentElement.style.setProperty("--vv-alto", `${a}px`);
      document.documentElement.setAttribute("data-teclado", "");
    }, alto);
    const cajas = await page.evaluate(() => {
      const caja = (e: Element | null) => e?.getBoundingClientRect();
      const dlg = document.querySelector("dialog[open]")!;
      return { titulo: caja(dlg.querySelector(".ficha-titulo"))!.top, campo: caja(document.activeElement)!, boton: caja(dlg.querySelector("button[type=submit]"))!, enfocado: document.activeElement?.tagName, alto: innerHeight };
    });
    assert.equal(cajas.enfocado, "INPUT");
    assert.ok(cajas.titulo >= 0, `título a ${cajas.titulo}`);
    assert.ok(cajas.campo.top >= 0 && cajas.campo.bottom <= alto, `campo ${cajas.campo.top}-${cajas.campo.bottom} en ${alto}`);
    assert.ok(cajas.boton.top >= 0 && cajas.boton.bottom <= alto, `botón ${cajas.boton.top}-${cajas.boton.bottom} en ${alto}`);

    // la hoja es una columna: el pie va pegado al fondo (arriba del teclado), opaco, y el cuerpo es lo que se desplaza
    const hoja = await page.evaluate(() => {
      const dlg = document.querySelector<HTMLElement>("dialog[open]")!;
      const pie = dlg.querySelector<HTMLElement>(".acciones")!;
      const d = dlg.getBoundingClientRect();
      const antes = dlg.scrollTop;
      dlg.scrollTop = dlg.scrollHeight;
      const p = pie.getBoundingClientRect();
      const ultimo = [...dlg.querySelectorAll("form > *:not(.acciones)")].pop()!.getBoundingClientRect();
      return { d: { arriba: d.top, abajo: d.bottom }, pie: { arriba: p.top, abajo: p.bottom }, ultimoAbajo: ultimo.bottom, desplaza: dlg.scrollHeight > dlg.clientHeight && dlg.scrollTop > antes, fondo: getComputedStyle(pie).backgroundColor, hoja: getComputedStyle(dlg).backgroundColor, velo: getComputedStyle(dlg, "::backdrop").backgroundColor, mesa: getComputedStyle(document.body).backgroundColor };
    });
    assert.ok(Math.abs(hoja.d.abajo - alto) <= 1 && hoja.d.arriba <= 1, `la hoja ocupa ${hoja.d.arriba}-${hoja.d.abajo} y se esperaba 0-${alto}`);
    assert.ok(Math.abs(hoja.pie.abajo - alto) <= 1, `el pie termina en ${hoja.pie.abajo}, no en ${alto}`);
    assert.equal(hoja.fondo, hoja.hoja);
    assert.equal(hoja.velo, hoja.mesa);
    assert.equal(hoja.desplaza, true, "el cuerpo no se desplaza");
    assert.ok(hoja.ultimoAbajo <= hoja.pie.arriba + 1, `lo último queda bajo el pie: ${hoja.ultimoAbajo} > ${hoja.pie.arriba}`);
    await contexto.close();
  }
});

test("ampliada la página no se toma por teclado, y instalada no se amplía", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await contexto.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  const page = await contexto.newPage();
  await page.goto("/entrar");
  await page.getByRole("button", { name: "Cambiar tema" }).waitFor();
  const estado = (alto: number, scale: number) =>
    page.evaluate(
      ([h, s]) => {
        const v = window.visualViewport!;
        Object.defineProperty(v, "height", { value: h, configurable: true });
        Object.defineProperty(v, "scale", { value: s, configurable: true });
        v.dispatchEvent(new Event("resize"));
        const r = document.documentElement;
        return { teclado: r.hasAttribute("data-teclado"), vars: ["--teclado", "--vv-alto", "--vv-top"].map((n) => r.style.getPropertyValue(n)) };
      },
      [alto, scale] as const,
    );
  // pellizco: la ventana visual mide la mitad y nada cambia
  assert.deepEqual(await estado(422, 2), { teclado: false, vars: ["", "", ""] });
  // teclado de verdad: se mide; al cerrarse, se limpia
  assert.equal((await estado(500, 1)).teclado, true);
  assert.deepEqual(await estado(844, 1), { teclado: false, vars: ["", "", ""] });
  // modo aplicación: sin pellizco ni doble toque
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).touchAction), "manipulation");
  const reglas = await page.evaluate(() =>
    [...document.styleSheets].flatMap((h) => [...h.cssRules]).filter((r) => r instanceof CSSMediaRule && r.conditionText.includes("standalone")).map((r) => r.cssText),
  );
  assert.ok(reglas.some((r) => /touch-action: pan-x pan-y/.test(r)));
  assert.equal(await page.evaluate(() => { const e = new Event("gesturestart", { cancelable: true }); document.dispatchEvent(e); return e.defaultPrevented; }), true);
  await contexto.close();
});

test("el menú «Área» abierto, en un área sin tableros, cabe en la pantalla a 320, 360, 390 y 430 px", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("menu"));
  await page.waitForURL("**/");
  const { area } = await accion(page, "nucleo.crear_area", { espacio: await espacioPersonal(page), nombre: "Finanzas", modulo: "finanzas", motivo: "prueba" });
  for (const ancho of [320, 360, 390, 430]) {
    await page.setViewportSize({ width: ancho, height: 800 });
    await page.goto(`/a/${area}`);
    await page.locator(".menu-area > summary").waitFor();
    await page.locator(".menu-area > summary").click();
    const lista = page.locator(".menu-area-lista");
    await lista.waitFor();
    await page.waitForTimeout(250);
    const caja = await lista.boundingBox();
    const d = await desbordes(page);
    assert.ok(d.ancho <= d.ventana, `a ${ancho} px: scrollWidth ${d.ancho}, ${d.culpables.join(", ")}`);
    assert.ok(caja!.x >= 0 && caja!.x + caja!.width <= ancho, `a ${ancho} px el menú ocupa ${caja!.x}-${caja!.x + caja!.width}`);
  }
  await contexto.close();
});
