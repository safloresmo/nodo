import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
const hace = (dias: number) => new Date(Date.parse(`${hoy()}T00:00:00Z`) - dias * 86_400_000).toISOString().slice(0, 10);
const movil = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const aviso = (page: Page) => page.locator(".aviso.ver");

/** Los campos que abren el teclado y miden menos de 16 px, los controles de menos de 44 px y lo que se sale de la pantalla. */
const medidas = (page: Page, panel: string) =>
  page.evaluate((css) => {
    const visibles = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].filter((e) => e.getClientRects().length > 0 && e.closest("[inert]") === null);
    return {
      campos: visibles(`${css} input, ${css} select`).map((e) => ({ campo: e.getAttribute("aria-label") ?? e.id ?? e.tagName, px: parseFloat(getComputedStyle(e).fontSize) })).filter((e) => e.px < 16),
      controles: visibles(`${css} .boton, ${css} input, ${css} select, ${css} a`).map((e) => ({ control: (e.textContent ?? "").trim().slice(0, 30) || e.tagName, alto: Math.round(e.getBoundingClientRect().height) })).filter((e) => e.alto < 44),
      ancho: document.documentElement.scrollWidth,
      ventana: window.innerWidth,
      culpables: [...document.body.querySelectorAll<HTMLElement>(`${css}, ${css} *`)].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 4).map((e) => `${e.tagName.toLowerCase()}.${e.className}`),
    };
  }, panel);

test("en un teléfono, Proyectos con un toque: hacer la tarea que toca, pasar de etapa y anotar en la bitácora", async () => {
  const contexto = await entorno.contexto(movil);
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("proy"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area, colecciones } = await accion<{ area: string; colecciones: Record<string, string> }>(page, "proyectos.crear_proyectos", { espacio, nombre: "Proyectos", motivo: "mis proyectos" });
  await accion(page, "proyectos.nuevo_proyecto", { area, nombre: "App", etapa: "Construcción", motivo: "preparo la prueba" });
  await accion(page, "proyectos.anadir_tarea_proyecto", { area, proyecto: "App", tarea: "Conectar la búsqueda", vence: hace(2), motivo: "preparo la prueba" });
  await accion(page, "proyectos.anadir_tarea_proyecto", { area, proyecto: "App", tarea: "Probar con datos", vence: hace(-3), depende_de: "Conectar la búsqueda", motivo: "preparo la prueba" });

  await page.goto(`/a/${area}`);
  const panel = page.getByRole("region", { name: "Proyectos", exact: true });
  await panel.waitFor();
  // solo lo que nada detiene: la que depende de otra aún no aparece
  await panel.getByRole("button", { name: "Hecha: Conectar la búsqueda" }).waitFor();
  assert.equal(await panel.getByRole("button", { name: /^Hecha: Probar/ }).count(), 0);
  const m = await medidas(page, ".proy-rapido");
  assert.deepEqual([m.campos, m.controles], [[], []]);
  assert.ok(m.ancho <= m.ventana, `la página se sale de la pantalla: ${m.culpables.join(", ")}`);

  // un toque: hecha; el proyecto avanza y la que esperaba queda libre
  await panel.getByRole("button", { name: "Hecha: Conectar la búsqueda" }).click();
  await aviso(page).getByText(/«Conectar la búsqueda» hecha; el proyecto va en 50 %; ya puede seguir «Probar con datos»/).waitFor();
  await panel.getByRole("button", { name: "Hecha: Probar con datos" }).waitFor();

  // otro: de etapa, desde la ficha del proyecto (un toque en la etapa)
  await panel.getByRole("button", { name: /^App/ }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByRole("button", { name: "Pruebas", exact: true }).click();
  await aviso(page).getByText("«App» pasó a Pruebas").waitFor();
  await ficha.getByRole("button", { name: "Pruebas", exact: true, pressed: true }).waitFor();

  // y la bitácora, también desde la ficha
  await ficha.getByLabel("Qué hiciste").fill("Conecté la búsqueda");
  await ficha.getByRole("button", { name: "Anotar", exact: true }).click();
  await aviso(page).getByText("Anotado en la bitácora").waitFor();
  const notas = await accion<{ registros: { datos: { entrada: string; proyecto: string | null } }[] }>(page, "nucleo.leer_registros", { coleccion: colecciones.bitacora });
  assert.deepEqual(notas.registros.map((r) => r.datos.entrada), ["Conecté la búsqueda"]);
  assert.ok(notas.registros[0]!.datos.proyecto);

  // el tablero principal sigue entero, con su avance real y sin bloques que fallen
  const tablero = (await accion<{ tableros: { tablero: string }[] }>(page, "nucleo.listar_tableros", { area })).tableros[0]!.tablero;
  const v = await accion<{ datos: Record<string, { estado: string }> }>(page, "proyectos.ver_tablero_proyectos", { tablero });
  assert.deepEqual(Object.entries(v.datos).filter(([, d]) => d.estado !== "ok"), []);
});

test("en un teléfono, Por comprar: añadir, anotar el precio, el enlace como texto y «Lo compré» con el gasto que se ofrece a Finanzas", async () => {
  const contexto = await entorno.contexto(movil);
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("des"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion<{ area: string }>(page, "deseados.crear_deseados", { espacio, nombre: "Por comprar", motivo: "mi lista" });
  await accion(page, "deseados.desear", { area, cosa: "Audífonos", tienda: "Tienda A", enlace: "https://tienda.example/audifonos", prioridad: "Alta", motivo: "preparo la prueba" });
  await accion(page, "deseados.anotar_precio", { area, deseado: "Audífonos", precio: "3100.00", fecha: hace(10), motivo: "preparo la prueba" });
  await accion(page, "deseados.anotar_precio", { area, deseado: "Audífonos", precio: "2899.00", fecha: hace(5), motivo: "preparo la prueba" });
  await accion(page, "deseados.desear", { area, cosa: "Laptop", precio: "9000.00", motivo: "preparo la prueba" });
  // Finanzas, con una cuenta que alcanza para las dos compras
  const f = await accion(page, "finanzas.crear_finanzas", { espacio, motivo: "mis cuentas" });
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre: "Nómina", clase: "corriente", moneda: "MXN" }, motivo: "cuenta" });
  await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: "Nómina", saldo: "20000.00", motivo: "arranque" });
  const saldo = async () => (await accion(page, "finanzas.resumen", { area: f.area, campos: ["cuentas"] })).cuentas.find((c: any) => c.nombre === "Nómina").saldo;

  await page.goto(`/a/${area}`);
  const panel = page.getByRole("region", { name: "Lo de hoy en Por comprar" });
  await panel.waitFor();
  // el enlace de la tienda es un dato ajeno: se muestra con su dominio y se abre aparte, sin dar pistas del origen
  const enlace = panel.getByRole("link", { name: "Ver en la tienda" });
  assert.equal(await enlace.getAttribute("href"), "https://tienda.example/audifonos");
  assert.deepEqual([await enlace.getAttribute("rel"), await enlace.getAttribute("target")], ["noopener noreferrer", "_blank"]);
  const m = await medidas(page, ".des-rapido");
  assert.deepEqual([m.campos, m.controles], [[], []]);
  assert.ok(m.ancho <= m.ventana, `la página se sale de la pantalla: ${m.culpables.join(", ")}`);

  // añadir con un toque
  await panel.getByLabel("Enlace o nombre").fill("Mochila");
  await panel.getByText("Más datos").click();
  await panel.getByLabel("Precio", { exact: true }).fill("1299.00");
  await panel.getByRole("button", { name: "Añadir", exact: true }).click();
  await aviso(page).getByText("«Mochila» añadido").waitFor();
  await panel.getByRole("button", { name: "Lo compré: Mochila" }).waitFor();

  // anotar el precio de hoy: bajó contra el último que se vio en esa tienda
  await panel.getByRole("button", { name: "Anotar precio: Audífonos" }).click();
  await panel.getByLabel("Precio hoy").fill("2799.00");
  await panel.getByRole("button", { name: "Anotar", exact: true }).click();
  await aviso(page).getByText("Anotado; bajó 3.4 %, el más bajo que has visto").waitFor();
  await panel.getByText("Bajó 3.4 % desde la última vez").waitFor();

  // «Lo compré»: cuánto fue y, si se enciende, el gasto también en Finanzas
  await panel.getByRole("button", { name: "Lo compré: Audífonos" }).click();
  const compra = page.getByRole("dialog", { name: "Lo compré" });
  const casilla = compra.getByRole("checkbox", { name: /También en Finanzas/ });
  await casilla.waitFor();
  assert.equal(await compra.getByLabel(/Cuánto pagaste/).inputValue(), "2799.00");
  assert.equal(await casilla.isChecked(), false, "la primera vez la enciende la persona");
  await casilla.check();
  // la casilla se toca en todo su renglón
  assert.ok((await compra.locator(".cx-casilla").first().boundingBox())!.height >= 44);
  assert.deepEqual((await medidas(page, ".des-compra")).controles.filter((x) => x.control !== "INPUT"), []);
  await compra.getByRole("button", { name: "Lo compré" }).click();
  await aviso(page).getByText("«Audífonos» comprado. También en Finanzas, con Nómina").waitFor();
  assert.equal(await saldo(), "17201.00");

  // una compra de 5,000 pesos o más pide su confirmación, la de Finanzas; mientras, no queda comprada
  await panel.getByRole("button", { name: "Lo compré: Laptop" }).click();
  await compra.getByText("Nómina").first().waitFor();
  assert.equal(await casilla.isChecked(), true, "la segunda ya viene encendida");
  await compra.getByRole("button", { name: "Lo compré" }).click();
  const confirma = page.getByRole("dialog", { name: "Confirma el gasto" });
  await confirma.getByText("Son $9,000.00 en Finanzas. ¿Lo anoto?").waitFor();
  assert.equal(await saldo(), "17201.00");
  await confirma.getByRole("button", { name: "Sí, anotar" }).click();
  await aviso(page).getByText(/«Laptop» comprado/).waitFor();
  assert.equal(await saldo(), "8201.00");

  // el tablero principal sigue entero
  const tablero = (await accion<{ tableros: { tablero: string }[] }>(page, "nucleo.listar_tableros", { area })).tableros[0]!.tablero;
  const v = await accion<{ datos: Record<string, { estado: string }> }>(page, "deseados.ver_tablero_deseados", { tablero });
  assert.deepEqual(Object.entries(v.datos).filter(([, d]) => d.estado !== "ok"), []);
});

test("las fichas de Por comprar llenan la hoja ancha, con el nombre completo y sin «Sin registrar», y no se desbordan en el teléfono", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1840, height: 900 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("fic"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const espacio = await espacioPersonal(page);
  const { area, colecciones } = await accion<{ area: string; colecciones: Record<string, string> }>(page, "deseados.crear_deseados", { espacio, nombre: "Por comprar", motivo: "mi lista" });
  const largo = "Colchón Modelo Uno matrimonial con espuma";
  await accion(page, "deseados.desear", { area, cosa: largo, precio: "6000.00", tienda: "Tienda Oficial Colchones Ejemplo México", motivo: "preparo la prueba" });
  await accion(page, "deseados.desear", { area, cosa: "Teclado", tienda: "Tienda Ejemplo", motivo: "preparo la prueba" });
  await accion(page, "deseados.desear", { area, cosa: "Mochila", precio: "1299.00", motivo: "preparo la prueba" });
  await accion(page, "nucleo.crear_tablero", { area, nombre: "Quiero", definicion: { bloques: [{ id: "q", tipo: "fichas", ancho: 12, opciones: { titulo: "Lo que quiero", coleccion: colecciones.deseados, campo_titulo: "cosa", campos: ["precio", "normal", "tienda"], limite: 12 } }] }, motivo: "preparo la prueba" });
  await page.goto(`/a/${area}`);
  await page.getByRole("link", { name: "Quiero", exact: true }).click();
  const fichas = page.locator(".ficha-bloque");
  await fichas.first().waitFor();
  assert.equal(await fichas.count(), 3);
  const caja = await page.locator(".fichas-rejilla").evaluate((e) => {
    const r = e.getBoundingClientRect();
    const hijos = [...e.children].map((c) => c.getBoundingClientRect());
    return { sobra: Math.round(r.right - Math.max(...hijos.map((h) => h.right))), alinea: new Set(hijos.map((h) => Math.round(h.top))).size };
  });
  assert.ok(caja.sobra < 40, `las fichas dejan ${caja.sobra} px sin usar`);
  assert.equal(caja.alinea, 1, "las tres fichas van en una fila");
  const nombre = fichas.getByRole("button", { name: largo });
  assert.equal(await nombre.evaluate((e) => e.scrollHeight <= e.clientHeight + 1), true, "el nombre se corta");
  assert.equal(await page.getByText("Sin registrar").count(), 0);

  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "la página se desborda en el teléfono");
});
