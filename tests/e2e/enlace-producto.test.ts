import assert from "node:assert/strict";
import { type Server } from "node:https";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { configurarConexiones } from "@nodo/nucleo";
import type { Page } from "playwright-core";
import { CERTIFICADO_TLS, LLAVE_TLS } from "../../apps/worker/test/tls-falso.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Pegar el enlace de un producto y que Nodo proponga su título, su foto, su precio y su tienda: se rellena el formulario de
// Por comprar (y la ficha de cualquier registro trae su foto) sin pisar lo escrito ni guardar nada. La tienda es un servidor de
// mentira en este equipo, con https de verdad (certificado de prueba, que solo este proceso acepta); los nombres falsos se resuelven hacia él.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

let entorno: Entorno;
let tienda: Server;
let puerto = 0;
const movil = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const FOTO = "https://cdn.ejemplo.com/zapatos.png";
const pagina = (cuerpo: string) => `<!doctype html><html><head><meta charset="utf-8">${cuerpo}</head><body>hola</body></html>`;
const PAGINAS: Record<string, { estado: number; html: string }> = {
  "/zapatos": { estado: 200, html: pagina(`<meta property="og:title" content="Zapatos rojos"><meta property="og:image" content="${FOTO}"><meta property="og:site_name" content="Tienda Ejemplo"><meta property="product:price:amount" content="1499.00"><meta property="product:price:currency" content="MXN">`) },
  "/lampara": { estado: 200, html: pagina(`<title>Lámpara de mesa</title><meta property="og:image" content="https://cdn.ejemplo.com/lampara.png">`) },
  "/en-euros": { estado: 200, html: pagina(`<meta property="og:title" content="Silla"><meta property="product:price:amount" content="89.90"><meta property="product:price:currency" content="EUR">`) },
  "/gz/account-verification": { estado: 200, html: `<!doctype html><html data-assets-prefix="https://http2.mlstatic.com/frontend-assets/suspicious-traffic-frontend/"><head><title>Mercado Libre</title></head><body>hola</body></html>` },
  "/prohibida": { estado: 403, html: "no" },
};
const url = (ruta: string) => `https://tienda.ejemplo.com:${puerto}${ruta}`;
const aviso = (page: Page) => page.locator(".aviso.ver");

before(async () => {
  entorno = await levantar();
  tienda = createServer({ key: LLAVE_TLS, cert: CERTIFICADO_TLS }, (req, res) => {
    const p = PAGINAS[req.url ?? ""] ?? { estado: 404, html: "no hay" };
    res.writeHead(p.estado, { "content-type": "text/html; charset=utf-8" });
    res.end(p.html);
  });
  await new Promise<void>((r) => tienda.listen(0, "127.0.0.1", r));
  puerto = (tienda.address() as AddressInfo).port;
  // este proceso también es el servidor: se le dice dónde vive la tienda de mentira
  configurarConexiones({ red: { puertos: [puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async (h) => (h === "tienda.ejemplo.com" ? [{ address: "127.0.0.1", family: 4 }] : []), tiempoMs: 3000 } });
});
after(async () => {
  configurarConexiones({ red: {} });
  tienda?.closeAllConnections();
  tienda?.close();
  await entorno?.parar();
});

const medidas = (page: Page, panel: string) =>
  page.evaluate((css) => {
    const visibles = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].filter((e) => e.getClientRects().length > 0 && e.closest("[inert]") === null);
    return {
      campos: visibles(`${css} input, ${css} select`).map((e) => ({ campo: e.id || e.tagName, px: parseFloat(getComputedStyle(e).fontSize) })).filter((e) => e.px < 16),
      controles: visibles(`${css} .boton, ${css} input, ${css} select`).map((e) => ({ control: (e.textContent ?? "").trim().slice(0, 30) || e.tagName, alto: Math.round(e.getBoundingClientRect().height) })).filter((e) => e.alto < 44),
      ancho: document.documentElement.scrollWidth,
      ventana: window.innerWidth,
    };
  }, panel);

test("Por comprar: pegar un enlace y tocar Añadir llena nombre, precio, tienda y foto; si la tienda no deja leer, pide el nombre; prioridad, foto y tienda a un toque", async () => {
  const contexto = await entorno.contexto(movil);
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("enlace"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion<{ area: string }>(page, "deseados.crear_deseados", { espacio, nombre: "Por comprar", motivo: "mi lista" });
  type D = { cosa: string; precio: string | null; tienda: string | null; enlace: string | null; prioridad: string | null; con_foto: boolean };
  const deseos = async () => (await accion<{ deseados: D[] }>(page, "deseados.resumen_deseados", { area, campos: ["deseados"] })).deseados;
  await page.goto(`/a/${area}`);
  const panel = page.getByRole("region", { name: "Lo de hoy en Por comprar" });
  await panel.waitFor();
  const campo = panel.getByLabel(/^(Enlace o nombre|Cómo se llama)/);
  const anadir = panel.getByRole("button", { name: "Añadir", exact: true });

  // 1. dos toques: pegar el enlace y Añadir; el nombre, el precio, la tienda y la foto salen de la página
  await campo.fill(url("/zapatos"));
  await anadir.click();
  await aviso(page).getByText("«Zapatos rojos» añadido").waitFor();
  assert.deepEqual((await deseos()).map((d) => [d.cosa, d.precio, d.tienda, d.enlace, d.con_foto]), [["Zapatos rojos", "1499.00", "Tienda Ejemplo", url("/zapatos"), true]]);
  assert.equal(await campo.inputValue(), "", "el formulario queda limpio");
  const m = await medidas(page, ".des-rapido");
  assert.deepEqual([m.campos, m.controles], [[], []]);
  assert.ok(m.ancho <= m.ventana, `la página se sale de la pantalla: ${m.ancho} > ${m.ventana}`);

  // 2. la tienda pone una verificación: no se inventa un nombre, se pide, y el enlace espera
  await campo.fill(url("/gz/account-verification"));
  await anadir.click();
  await panel.getByText(/no dejó leer la página\. Escribe el nombre y toca Añadir\./).waitFor();
  assert.equal((await deseos()).length, 1);
  await panel.getByLabel("Cómo se llama").fill("Silla");
  await anadir.click();
  await aviso(page).getByText("«Silla» añadido; falta su foto").waitFor();
  const silla = (await deseos()).find((d) => d.cosa === "Silla")!;
  assert.deepEqual([silla.enlace, silla.con_foto], [url("/gz/account-verification"), false]);

  // 3. un precio en otra moneda no se inventa; un sitio que responde 403 también deja escribir el nombre
  await campo.fill(url("/en-euros"));
  await anadir.click();
  await aviso(page).getByText("«Silla» ya estaba en la lista").waitFor();
  await campo.fill(url("/prohibida"));
  await anadir.click();
  await panel.getByText(/respondió 403/).waitFor();
  await panel.getByLabel("Cómo se llama").fill("Mesa");
  await anadir.click();
  await aviso(page).getByText("«Mesa» añadido").waitFor();

  // 4. lo mal escrito se corrige sin salir de la pantalla
  await campo.fill("https://127.0.0.1/");
  await anadir.click();
  await panel.locator(".des-nota-enlace.des-error").getByText(/sitios públicos/).waitFor();
  assert.equal(await campo.inputValue(), "https://127.0.0.1/");
  await campo.fill("");

  // 5. la prioridad, a un toque; la lista se agrupa por ella
  await panel.getByLabel("Prioridad de Silla").selectOption("Alta");
  await aviso(page).getByText("«Silla»: prioridad alta").waitFor();
  await panel.getByRole("heading", { name: /^Alta/ }).waitFor();
  assert.equal(await panel.getByLabel("Prioridad de Silla").inputValue(), "Alta");
  assert.equal((await deseos()).find((d) => d.cosa === "Silla")!.prioridad, "Alta");
  // lo más prioritario va primero
  assert.equal(await panel.locator(".des-nombre").first().innerText(), "Silla");

  // 6. sin foto, la ficha la pide a la persona: pegar la dirección de la imagen
  await panel.getByRole("button", { name: "Poner foto: Silla" }).click();
  await panel.getByLabel("O la dirección de una foto").fill("https://cdn.ejemplo.com/silla.png");
  await panel.getByRole("button", { name: "Guardar foto" }).click();
  await aviso(page).getByText("Foto guardada; se está descargando").waitFor();
  assert.equal((await deseos()).find((d) => d.cosa === "Silla")!.con_foto, true);

  // 7. la tienda: su enlace se abre aparte
  const ver = panel.getByRole("link", { name: "Ver en la tienda" }).first();
  assert.deepEqual([await ver.getAttribute("rel"), await ver.getAttribute("target")], ["noopener noreferrer", "_blank"]);
  const m2 = await medidas(page, ".des-rapido");
  assert.deepEqual([m2.campos, m2.controles], [[], []]);
  await contexto.close();
});

test("la ficha de cualquier registro trae la foto del enlace al campo vacío, y solo si hay enlace", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("ficha"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion<{ area: string }>(page, "nucleo.crear_area", { espacio, nombre: "Compras", motivo: "prueba" });
  const { coleccion } = await accion<{ coleccion: string }>(page, "nucleo.crear_coleccion", {
    area,
    clave: "compras",
    nombre: "Compras",
    campos: { cosa: { tipo: "texto", etiqueta: "Qué quiero", requerido: true }, foto: { tipo: "imagen", etiqueta: "Foto" }, enlace: { tipo: "enlace", etiqueta: "Dónde comprarlo" } },
    motivo: "prueba",
  });
  const { registros } = await accion<{ registros: { registro: string }[] }>(page, "nucleo.crear_registros", { coleccion, registros: [{ datos: { cosa: "Zapatos", enlace: url("/zapatos") } }, { datos: { cosa: "Sin enlace" } }], motivo: "prueba" });
  const { tablero } = await accion<{ tablero: string }>(page, "nucleo.crear_tablero", { area, nombre: "Lista", definicion: { bloques: [{ id: "lista", tipo: "lista", ancho: 12, opciones: { titulo: "Cosas", coleccion: "compras", campos: ["cosa"] } }] }, motivo: "prueba" });
  await page.goto(`/a/${area}/${tablero}`);
  await page.getByRole("button", { name: "Zapatos" }).first().click();
  const ficha = page.getByRole("dialog");
  const boton = ficha.getByRole("button", { name: "Traer la foto del enlace" });
  await boton.click();
  await ficha.getByText("Foto traída. Revisa la dirección y guarda: Nodo la descarga al guardar.").waitFor();
  assert.equal(await ficha.getByLabel(/^Foto/).inputValue(), FOTO);
  assert.equal(await boton.count(), 0, "con la foto puesta ya no hace falta la ayuda");
  await ficha.getByRole("button", { name: "Guardar" }).click();
  await aviso(page).getByText("Registro cambiado").waitFor();
  const r = await accion<{ registros: { registro: string; datos: Record<string, unknown> }[] }>(page, "nucleo.leer_registros", { coleccion });
  assert.equal(r.registros.find((x) => x.registro === registros[0]!.registro)?.datos.foto, FOTO);

  // sin enlace escrito, el botón está pero no se puede usar; con un registro que ya tiene foto no aparece
  await page.getByRole("button", { name: "Sin enlace" }).first().click();
  const otra = page.getByRole("dialog");
  assert.equal(await otra.getByRole("button", { name: "Traer la foto del enlace" }).isDisabled(), true);
  await otra.getByLabel(/^Dónde comprarlo/).fill(url("/prohibida"));
  await otra.getByRole("button", { name: "Traer la foto del enlace" }).click();
  await otra.getByText(/respondió 403/).waitFor();
  assert.equal(await otra.getByLabel(/^Foto/).inputValue(), "");
  await contexto.close();
});
