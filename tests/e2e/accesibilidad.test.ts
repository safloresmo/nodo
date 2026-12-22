import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

/** Lo que una persona con lector de pantalla o teclado necesita de cualquier pantalla. */
async function revisar(page: Page, donde: string): Promise<string[]> {
  // a mitad de una entrada animada el texto aún es casi transparente: se mide con todo asentado
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  return page.evaluate((donde) => {
    const faltas: string[] = [];
    const visible = (e: Element) => {
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && !e.closest("[inert], [hidden]");
    };
    const texto = (e: Element): string => {
      const por = e.getAttribute("aria-labelledby");
      if (por) return por.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
      const aria = e.getAttribute("aria-label");
      if (aria) return aria.trim();
      if (e instanceof HTMLInputElement || e instanceof HTMLSelectElement || e instanceof HTMLTextAreaElement) {
        if (e.labels?.length) return [...e.labels].map((l) => l.textContent).join(" ").trim();
        return e.getAttribute("title") ?? "";
      }
      // un bloque de texto que se puede enfocar necesita nombre propio: su contenido es el dato, no su etiqueta
      if (e.tagName === "PRE") return "";
      return (e.textContent ?? "").trim() || e.getAttribute("title") || "";
    };
    // lo que está debajo de un diálogo modal abierto no cuenta: está inerte
    const modal = document.querySelector("dialog[open]");
    for (const e of document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], pre[tabindex]")) {
      if (!visible(e) || (modal && !modal.contains(e))) continue;
      if (!texto(e)) faltas.push(`${donde}: sin nombre ${e.outerHTML.slice(0, 90)}`);
    }
    // contraste real de cada texto visible contra lo que tiene detrás (el tema y el acento ya aplicados)
    const lienzo = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgba = (c: string): number[] => {
      lienzo.clearRect(0, 0, 1, 1);
      lienzo.fillStyle = "#000";
      lienzo.fillStyle = c;
      lienzo.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = lienzo.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255];
    };
    const sobre = (f: number[], d: number[]) => [0, 1, 2].map((i) => f[i]! * f[3]! + d[i]! * (1 - f[3]!)).concat(1);
    const lum = ([r, g, b]: number[]) => [r!, g!, b!].map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i]!, 0);
    const fondoDe = (e: Element): number[] => {
      const capas: number[][] = [];
      for (let x: Element | null = e; x; x = x.parentElement) capas.push(rgba(getComputedStyle(x).backgroundColor));
      return capas.reverse().reduce((abajo, capa) => sobre(capa, abajo), rgba(getComputedStyle(document.documentElement).backgroundColor).slice(0, 3).concat(1));
    };
    for (const e of document.querySelectorAll("body *")) {
      if (!visible(e) || (modal && !modal.contains(e) && !e.closest("dialog"))) continue;
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
      if (e.closest("svg, .oculto-a-la-vista, [disabled], [aria-disabled=true], .aviso:not(.ver), .saltar")) continue;
      const cs = getComputedStyle(e);
      let opacidad = 1;
      for (let x: Element | null = e; x; x = x.parentElement) opacidad *= Number(getComputedStyle(x).opacity);
      const fondo = fondoDe(e);
      const t = rgba(cs.color);
      const texto = sobre([t[0]!, t[1]!, t[2]!, t[3]! * opacidad], fondo);
      const [a, b] = [lum(texto), lum(fondo)].sort((p, q) => q - p);
      const razon = (a! + 0.05) / (b! + 0.05);
      const grande = Number.parseFloat(cs.fontSize) >= 24 || (Number.parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700);
      if (razon < (grande ? 3 : 4.5)) faltas.push(`${donde}: contraste ${razon.toFixed(2)} en «${(e.textContent ?? "").trim().slice(0, 30)}» (${e.tagName.toLowerCase()}.${e.className})`);
    }
    const ids = new Map<string, number>();
    for (const e of document.querySelectorAll("[id]")) ids.set(e.id, (ids.get(e.id) ?? 0) + 1);
    for (const [id, n] of ids) if (n > 1) faltas.push(`${donde}: id repetido «${id}»`);
    if (!modal) {
      if (document.querySelectorAll("main").length !== 1) faltas.push(`${donde}: debe haber un solo main`);
      if (document.querySelectorAll("h1").length !== 1) faltas.push(`${donde}: debe haber un solo h1 (hay ${document.querySelectorAll("h1").length})`);
    }
    if (document.documentElement.scrollWidth > innerWidth) faltas.push(`${donde}: desborda ${document.documentElement.scrollWidth} > ${innerWidth}`);
    for (const d of document.querySelectorAll("dialog[open]")) if (!texto(d)) faltas.push(`${donde}: diálogo sin título`);
    return faltas;
  }, donde);
}

/** Recorre con Tab y exige que el foco siempre se vea (en el elemento o en el contenedor que lo enmarca) y, en un diálogo, que no salga de él. */
async function recorrerConTeclado(page: Page, donde: string, pasos: number, dentroDe?: string): Promise<string[]> {
  const faltas: string[] = [];
  for (let i = 0; i < pasos; i++) {
    await page.keyboard.press("Tab");
    const r = await page.evaluate((dentroDe) => {
      const e = document.activeElement as HTMLElement | null;
      if (!e || e === document.body) return { cuerpo: true, fuera: false, contorno: false, que: "" };
      let contorno = false;
      for (let x: HTMLElement | null = e, n = 0; x && n < 3 && !contorno; x = x.parentElement, n++) {
        const cs = getComputedStyle(x);
        contorno = cs.outlineStyle !== "none" && Number.parseFloat(cs.outlineWidth) > 0;
        if (!contorno && x.matches(":has(:focus-visible)") && cs.boxShadow !== "none") contorno = true;
      }
      return { cuerpo: false, fuera: !!dentroDe && !e.closest(dentroDe), contorno, que: e.outerHTML.slice(0, 80) };
    }, dentroDe);
    // al terminar la vuelta el foco pasa por la interfaz del navegador y activeElement es el cuerpo: es lo normal
    if (r.cuerpo) continue;
    if (r.fuera) faltas.push(`${donde}: el foco salió del diálogo: ${r.que}`);
    else if (!r.contorno) faltas.push(`${donde}: foco sin contorno visible: ${r.que}`);
  }
  return faltas;
}

test("las pantallas se pueden recorrer con teclado y lector, en escritorio y en teléfono", async () => {
  for (const tema of ["claro", "oscuro"] as const) {
    const contexto = await entorno.contexto({ colorScheme: tema === "oscuro" ? "dark" : "light" });
    const page = await contexto.newPage();
    await registrarse(page, usuarioNuevo("tere"));
    await page.waitForURL("**/");
    const espacio = await espacioPersonal(page);
    const { area } = await accion(page, "nucleo.crear_area", { espacio, nombre: "Casa", motivo: "prueba" });
    const { coleccion } = await accion(page, "nucleo.crear_coleccion", { area, clave: "super", nombre: "súper", campos: { cosa: { tipo: "texto", requerido: true, etiqueta: "Cosa" } }, motivo: "prueba" });
    await accion(page, "nucleo.crear_registro", { coleccion, datos: { cosa: "leche" }, motivo: "prueba" });
    await accion(page, "nucleo.crear_tablero", { area, nombre: "Casa", definicion: { bloques: [{ id: "super", tipo: "lista", opciones: { titulo: "Súper", coleccion, campos: ["cosa"], limite: 20 } }] }, motivo: "prueba" });

    const rutas: [string, string, string][] = [
      ["Inicio", "/", "Inicio"],
      ["Área", `/a/${area}`, "Casa"],
      ["Notas", `/a/${area}/notas`, "Notas"],
      ["Colecciones", `/a/${area}/colecciones`, "Colecciones"],
      ["Integraciones", "/integraciones", "Integraciones"],
      ["Mis llaves", "/integraciones/llaves", "Mis llaves"],
      ["Asistentes", "/integraciones/asistentes", "Asistentes"],
      ["Un asistente", "/integraciones/asistentes/grok", "Grok y Grok Bot"],
      ["Muse", "/integraciones/asistentes/muse", "Muse (Meta)"],
      ["API y servidor", "/integraciones/api", "API y servidor"],
      ["Espacios", "/espacios", "Espacios"],
      ["Yo", "/yo", "Yo"],
      ["Autorizar sin cliente", "/integraciones/autorizar", "Conectar un agente"],
    ];
    const faltas: string[] = [];
    for (const ancho of [1280, 375]) {
      await page.setViewportSize({ width: ancho, height: ancho === 375 ? 800 : 900 });
      for (const [nombre, ruta, titulo] of rutas) {
        await page.goto(ruta);
        await page.getByRole("heading", { level: 1, name: titulo, exact: true }).waitFor();
        await page.getByText(/^Cargando/).waitFor({ state: "hidden" }).catch(() => {});
        const donde = `${tema} ${ancho}px ${nombre}`;
        faltas.push(...(await revisar(page, donde)));
        assert.match(await page.title(), new RegExp(`^${titulo.replace(/[()]/g, "\\$&")} · nodo$`), `${donde}: título de la pestaña`);
        if (ancho === 1280) faltas.push(...(await recorrerConTeclado(page, donde, 12)));
      }
    }
    assert.deepEqual(faltas, []);
    await contexto.close();
  }
});

test("el enlace de saltar lleva el foco al contenido", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("saul"));
  await page.waitForURL("**/");
  await page.getByRole("heading", { level: 1, name: "Inicio" }).waitFor();
  await page.keyboard.press("Tab");
  const saltar = page.getByRole("link", { name: "Saltar al contenido" });
  assert.equal(await saltar.evaluate((e) => e === document.activeElement), true);
  assert.ok((await saltar.boundingBox())!.y >= 0, "al recibir el foco se ve");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "contenido");
  await contexto.close();
});

test("los diálogos anuncian su título, atrapan el foco y se cierran con Esc devolviéndolo", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("dani"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  await accion(page, "nucleo.crear_area", { espacio, nombre: "Casa", motivo: "prueba" });
  const faltas: string[] = [];

  const casos: [string, string, string, () => Promise<void>][] = [
    ["Nueva área", "/", "Nueva área", async () => page.getByRole("button", { name: "Nueva área", exact: true }).click()],
    ["Nueva llave", "/integraciones", "Nueva llave", async () => page.getByRole("button", { name: "Crear llave" }).click()],
    ["Nuevo widget", "/integraciones/widgets", "Nuevo widget", async () => page.getByRole("button", { name: "Nuevo widget" }).click()],
  ];
  for (const [nombre, ruta, titulo, abrir] of casos) {
    await page.goto(ruta);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.getByText(/^Cargando/).waitFor({ state: "hidden" }).catch(() => {});
    await abrir();
    const dialogo = page.getByRole("dialog", { name: titulo, exact: true });
    await dialogo.waitFor();
    assert.equal(await dialogo.evaluate((d) => d.contains(document.activeElement)), true, `${nombre}: el foco empieza dentro`);
    faltas.push(...(await revisar(page, nombre)));
    faltas.push(...(await recorrerConTeclado(page, nombre, 14, "dialog[open]")));
    await page.keyboard.press("Escape");
    await dialogo.waitFor({ state: "hidden" });
    assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), "BODY", `${nombre}: el foco vuelve a quien abrió`);
  }
  assert.deepEqual(faltas, []);
  await contexto.close();
});

test("el Inventario de Casa: la casa dibujada, la ficha de una cosa y el alta se leen y se recorren, en claro y oscuro, en escritorio y teléfono", async () => {
  const faltas: string[] = [];
  for (const tema of ["claro", "oscuro"] as const) {
    for (const [pantalla, vista] of [["escritorio", { viewport: { width: 1280, height: 900 } }], ["teléfono", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]] as const) {
      const contexto = await entorno.contexto({ ...vista, colorScheme: tema === "oscuro" ? "dark" : "light" });
      const page = await contexto.newPage();
      await registrarse(page, usuarioNuevo("inva"));
      await page.waitForURL("**/");
      const { area } = await accion(page, "casa.crear_casa", { espacio: await espacioPersonal(page), nombre: "Casa", motivo: "prueba" });
      const refri = await accion(page, "casa.anadir_cosa", { area, nombre: "Refrigerador", cuarto: "Cocina", costo: "16000", compra_el: "2025-03-10", garantia_meses: 24, motivo: "prueba" });
      await accion(page, "casa.anadir_cosa", { area, nombre: "Sillón", cuarto: "Sala", motivo: "prueba" });
      const donde = `Inventario, ${pantalla}, ${tema}`;
      await page.goto(`/a/${area}/casa/inventario`);
      await page.getByRole("group", { name: "Los cuartos de tu casa" }).waitFor();
      faltas.push(...(await revisar(page, `${donde}, portada`)));
      faltas.push(...(await recorrerConTeclado(page, `${donde}, portada`, 12)));
      await page.goto(`/a/${area}/casa/inventario/${refri.cosa}`);
      await page.getByRole("heading", { name: "Refrigerador", level: 1 }).waitFor();
      faltas.push(...(await revisar(page, `${donde}, cosa`)));
      await page.getByRole("button", { name: "Cambiar datos" }).click();
      const dialogo = page.getByRole("dialog", { name: "Cambiar datos" });
      await dialogo.waitFor();
      faltas.push(...(await revisar(page, `${donde}, alta`)));
      faltas.push(...(await recorrerConTeclado(page, `${donde}, alta`, 14, "dialog[open]")));
      await contexto.close();
    }
  }
  assert.deepEqual(faltas, []);
});
