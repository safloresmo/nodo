import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, delMenu, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { fotoDePrueba } from "./fotos-de-prueba.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await entorno.base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};

/** Lo que haría un agente con las acciones de siempre: una colección con una foto y un enlace, tres registros y un tablero con una galería. */
async function armarCompras(page: Page) {
  const espacio = await espacioPersonal(page);
  const { area } = await accion<{ area: string }>(page, "nucleo.crear_area", { espacio, nombre: "Compras con fotos", motivo: "lista de compras" });
  const { coleccion } = await accion<{ coleccion: string }>(page, "nucleo.crear_coleccion", {
    area,
    clave: "compras",
    nombre: "Compras",
    campos: {
      cosa: { tipo: "texto", etiqueta: "Qué quiero", requerido: true },
      foto: { tipo: "imagen", etiqueta: "Foto" },
      precio: { tipo: "dinero", etiqueta: "Precio", moneda: "MXN" },
      estado: { tipo: "texto", etiqueta: "Estado", opciones: ["Deseado", "Apartado", "Comprado"] },
      enlace: { tipo: "enlace", etiqueta: "Dónde comprarlo" },
    },
    motivo: "lista de compras",
  });
  const { registros } = await accion<{ registros: { registro: string }[] }>(page, "nucleo.crear_registros", {
    coleccion,
    registros: [
      { datos: { cosa: "Zapatos rojos", foto: "https://cdn.ejemplo.com/zapatos.png", precio: "1499.00", estado: "Deseado", enlace: "https://tienda.ejemplo.com/zapatos" } },
      { datos: { cosa: "Lámpara de mesa", foto: "https://cdn.ejemplo.com/lampara.png", precio: "620.00", estado: "Deseado", enlace: "https://www.otra-tienda.ejemplo.com/lampara" } },
      { datos: { cosa: "Mochila de viaje", foto: "https://cdn.ejemplo.com/mochila.png", precio: "1299.00", estado: "Deseado" } },
    ],
    motivo: "lista de compras",
    unidad: "pesos",
  });
  const { tablero } = await accion<{ tablero: string }>(page, "nucleo.crear_tablero", {
    area,
    nombre: "Compras con fotos",
    definicion: { bloques: [{ id: "por-comprar", tipo: "galeria", ancho: 12, opciones: { titulo: "Por comprar", coleccion: "compras", campo_imagen: "foto", campo_titulo: "cosa", campos: ["precio", "estado"], campo_enlace: "enlace", limite: 12 } }] },
    motivo: "lista de compras",
  });
  return { area, coleccion, tablero, registros: registros.map((r) => r.registro) };
}

test("la lista de compras con fotos: cada tarjeta dice en qué va su foto, las fotos salen del propio servidor y nada se pide a otro sitio", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await contexto.newPage();
  const pedidas: string[] = [];
  page.on("request", (r) => pedidas.push(r.url()));
  await registrarse(page, usuarioNuevo("fotos"));
  await page.waitForURL("**/");
  const { area, tablero, registros } = await armarCompras(page);

  // al guardar, la base anotó las tres fotos como pendientes
  assert.deepEqual((await sql("select estado, count(*)::int as n from imagenes_de_registro group by estado")), [{ estado: "pendiente", n: 3 }]);
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'imagen'"))[0].n, 3);

  // una lista, otra con fallo y otra todavía en camino; las bajó el trabajo, que aquí se simula con SQL (las pruebas de la cola bajan de verdad)
  const png = fotoDePrueba([196, 61, 52], [244, 150, 90]);
  const huella = (await sql("select encode(sha256($1::bytea), 'hex') as h", [png]))[0].h;
  await sql("insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values ($1, 'image/png', 320, 240, $2, $3)", [huella, png.length, png]);
  await sql("update imagenes_de_registro set estado = 'lista', huella = $2 where registro_id = $1", [registros[0], huella]);
  await sql("update imagenes_de_registro set estado = 'fallo', motivo = 'El sitio de la imagen respondió 404: ya no está.' where registro_id = $1", [registros[1]]);

  await page.goto(`/a/${area}/${tablero}`);
  const galeria = page.getByRole("region", { name: "Por comprar" });
  const tarjetas = galeria.locator("li.galeria-tarjeta");
  await tarjetas.nth(2).waitFor();
  assert.equal(await tarjetas.count(), 3);
  // los más nuevos primero: la mochila, la lámpara y los zapatos
  assert.deepEqual(await tarjetas.locator(".galeria-titulo").allInnerTexts(), ["Mochila de viaje", "Lámpara de mesa", "Zapatos rojos"]);

  // la lista: su foto, con el texto alternativo
  const zapatos = tarjetas.nth(2);
  const img = zapatos.getByRole("img", { name: "Zapatos rojos" });
  await img.waitFor();
  await page.waitForFunction((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth === 320, await img.elementHandle());
  assert.match((await img.getAttribute("src")) ?? "", /^\/api\/imagen\/[0-9a-f-]{36}\/foto\?v=\d+/);
  assert.equal(await img.getAttribute("loading"), "lazy");
  // la tarjeta lleva su precio, su estado y el sitio al que lleva el enlace
  assert.match(await zapatos.innerText(), /\$1,499\.00/);
  assert.match(await zapatos.innerText(), /Deseado/);
  const enlace = zapatos.getByRole("link", { name: /tienda\.ejemplo\.com/ });
  assert.equal(await enlace.getAttribute("href"), "https://tienda.ejemplo.com/zapatos");
  assert.equal(await enlace.getAttribute("rel"), "noopener noreferrer");
  assert.equal(await enlace.getAttribute("target"), "_blank");
  assert.equal(await tarjetas.nth(1).getByRole("link").innerText(), "otra-tienda.ejemplo.com");

  // la que falló: el motivo, sin un icono roto, y un botón para reintentar
  const lampara = tarjetas.nth(1);
  await lampara.getByText("El sitio de la imagen respondió 404: ya no está.").waitFor();
  assert.equal(await lampara.locator("img").count(), 0);
  // la que viene en camino
  await tarjetas.nth(0).getByText("Descargando la foto…").waitFor();
  assert.equal(await tarjetas.nth(0).getByRole("button", { name: "Reintentar" }).count(), 0, "mientras se descarga no hay nada que reintentar");
  await lampara.getByRole("button", { name: "Reintentar" }).click();
  await lampara.getByText("Descargando la foto…").waitFor();
  assert.equal((await sql("select estado from imagenes_de_registro where registro_id = $1", [registros[1]]))[0].estado, "pendiente");
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'imagen' and key = $1 and state = 'pending'", [`imagen:${registros[1]}`]))[0].n, 1);

  // nada de la página va a otro sitio: ni las fotos ni sus direcciones de origen
  const origen = new URL(page.url()).origin;
  assert.deepEqual(pedidas.filter((u) => !u.startsWith(origen) && !u.startsWith("data:")), []);
  assert.ok(!pedidas.some((u) => /ejemplo\.com/.test(u)));
  // y la política de contenido sigue cerrada
  const csp = (await page.request.get("/")).headers()["content-security-policy"] ?? "";
  assert.match(csp, /img-src 'self' data:(;|$)/);
  assert.doesNotMatch(csp, /https?:/);

  // lo que sirve el servidor: tipo fijo, sin husmear, en línea y privado
  const r = await page.request.get(`/api/imagen/${registros[0]}/foto`);
  assert.deepEqual([r.status(), r.headers()["content-type"], r.headers()["x-content-type-options"]], [200, "image/png", "nosniff"]);
  assert.match(r.headers()["content-disposition"] ?? "", /^inline;/);
  assert.match(r.headers()["cache-control"] ?? "", /^private/);
  // otra cuenta no la ve, ni conociendo el registro
  const otra = await entorno.contexto();
  const pagina = await otra.newPage();
  await registrarse(pagina, usuarioNuevo("ajena"));
  await pagina.waitForURL("**/");
  const ajena = await pagina.request.get(`/api/imagen/${registros[0]}/foto`);
  assert.equal(ajena.status(), 404);
  assert.equal((await pagina.request.get(`/api/imagen/${randomUUID()}/foto`)).status(), 404);
  const origen2 = new URL(page.url()).origin;
  assert.equal((await pagina.request.post(`/api/imagen/${registros[0]}/foto/reintentar`, { headers: { origin: origen2 } })).status(), 404);
  assert.equal((await pagina.request.post(`/api/imagen/${registros[0]}/foto/reintentar`, { headers: { origin: "https://malo.ejemplo.com" } })).status(), 403, "otra página no pide en nombre de la persona");
  await otra.close();

  // con el teclado: el título de la tarjeta se alcanza y abre el registro, que enseña su foto y deja cambiarla
  await zapatos.getByRole("button", { name: "Zapatos rojos" }).focus();
  assert.equal(await page.evaluate(() => document.activeElement?.className), "abrir-fila galeria-titulo");
  await page.keyboard.press("Enter");
  const ficha = page.getByRole("dialog");
  await ficha.getByRole("img", { name: "Foto" }).waitFor();
  assert.equal(await ficha.getByLabel(/^Foto/).inputValue(), "https://cdn.ejemplo.com/zapatos.png");
  assert.equal(await ficha.getByLabel(/^Foto/).getAttribute("type"), "url");
  await ficha.getByRole("button", { name: "Cancelar" }).click();
  await contexto.close();
});

test("la foto reserva su lugar antes de llegar: la tarjeta no salta cuando se carga; en el teléfono, dos columnas sin salirse", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("movil"));
  await page.waitForURL("**/");
  const { area, tablero, registros } = await armarCompras(page);
  const png = fotoDePrueba([46, 110, 140], [140, 200, 190]);
  const huella = (await sql("select encode(sha256($1::bytea), 'hex') as h", [png]))[0].h;
  await sql("insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values ($1, 'image/png', 320, 240, $2, $3) on conflict do nothing", [huella, png.length, png]);
  await sql("update imagenes_de_registro set estado = 'lista', huella = $1 where registro_id = any($2::uuid[])", [huella, registros]);

  // las fotos tardan: se mide la caja mientras no han llegado y otra vez cuando llegan
  await page.route(/\/api\/imagen\/[^/]+\/foto\?/, async (ruta) => {
    await new Promise((r) => setTimeout(r, 1500));
    await ruta.continue();
  });
  await page.goto(`/a/${area}/${tablero}`);
  const tarjetas = page.getByRole("region", { name: "Por comprar" }).locator("li.galeria-tarjeta");
  await tarjetas.nth(2).waitFor();
  const caja = () => tarjetas.nth(0).locator(".foto").evaluate((e) => ({ ancho: Math.round(e.getBoundingClientRect().width), alto: Math.round(e.getBoundingClientRect().height) }));
  const alturaDeLaPagina = () => page.evaluate(() => document.documentElement.scrollHeight);
  const antes = { caja: await caja(), pagina: await alturaDeLaPagina() };
  assert.ok(antes.caja.alto > 80, `la caja ya tiene su alto: ${JSON.stringify(antes.caja)}`);
  assert.ok(Math.abs(antes.caja.ancho / antes.caja.alto - 4 / 3) < 0.02);
  assert.equal(await tarjetas.nth(0).locator("img").evaluate((e) => (e as HTMLImageElement).complete), false);
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>(".galeria-tarjeta img")].every((i) => i.complete && i.naturalWidth > 0), undefined, { timeout: 10_000 });
  assert.deepEqual({ caja: await caja(), pagina: await alturaDeLaPagina() }, antes, "nada se movió al llegar las fotos");

  // dos columnas en el teléfono y nada fuera de la pantalla
  const lugares = await tarjetas.evaluateAll((els) => els.map((e) => ({ x: Math.round(e.getBoundingClientRect().left), y: Math.round(e.getBoundingClientRect().top) })));
  assert.equal(lugares[0]!.y, lugares[1]!.y, "las dos primeras van en la misma fila");
  assert.notEqual(lugares[0]!.x, lugares[1]!.x);
  const medidas = await page.evaluate(() => ({ ancho: document.documentElement.scrollWidth, ventana: window.innerWidth, chicos: [...document.querySelectorAll<HTMLElement>(".galeria-tarjeta .abrir-fila, .galeria-tarjeta a")].filter((e) => e.getBoundingClientRect().height < 24).length }));
  assert.ok(medidas.ancho <= medidas.ventana, `la página se sale de la pantalla: ${medidas.ancho} > ${medidas.ventana}`);
  await contexto.close();
});

test("el editor de tableros ofrece la galería, la guarda y pide la foto antes de dejar guardarla", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("edit"));
  await page.waitForURL("**/");
  const { area, tablero, registros } = await armarCompras(page);
  await sql("update imagenes_de_registro set estado = 'fallo', motivo = 'La imagen está dañada o incompleta.' where registro_id = any($1::uuid[])", [registros]);
  const vacio = await accion<{ tablero: string }>(page, "nucleo.crear_tablero", { area, nombre: "Otro", definicion: { bloques: [] }, motivo: "prueba" });
  await page.goto(`/a/${area}/${vacio.tablero}`);
  await delMenu(page, "Editar tablero");
  await page.getByRole("button", { name: /^(Añadir bloque|Añadir el primer bloque)$/ }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: /^Galería de fotos/ }).click();
  await dlg.getByLabel("Título (opcional)").fill("Mi galería");
  await dlg.getByRole("combobox", { name: /^Colección/ }).waitFor();
  await dlg.getByRole("button", { name: "Añadir", exact: true }).click();
  await dlg.getByText("Elige el campo de imagen").waitFor();
  await dlg.getByRole("combobox", { name: /^Campo de la foto/ }).selectOption({ label: "Foto" });
  await dlg.getByRole("combobox", { name: /^Campo del título/ }).selectOption({ label: "Qué quiero" });
  await dlg.getByRole("checkbox", { name: "Precio" }).check();
  await dlg.getByRole("combobox", { name: /^Enlace de la tarjeta/ }).selectOption({ label: "Dónde comprarlo" });
  await dlg.getByRole("button", { name: "Añadir", exact: true }).click();
  await page.locator(".aviso.ver").getByText("Se añadió «Mi galería».").waitFor();
  await page.getByRole("button", { name: "Listo" }).click();
  await page.reload();
  const galeria = page.getByRole("region", { name: "Mi galería" });
  await galeria.locator("li.galeria-tarjeta").nth(2).waitFor();
  // sin fotos listas, cada tarjeta dice por qué y se puede reintentar; el motivo llega tras preguntar el estado al servidor, así que se espera
  await galeria.getByText("La imagen está dañada o incompleta.").nth(2).waitFor();
  assert.equal(await galeria.getByText("La imagen está dañada o incompleta.").count(), 3);
  assert.equal(await galeria.getByRole("button", { name: "Reintentar" }).count(), 3);
  assert.equal(await page.locator("section.bloque [role=alert]").count(), 0);
  await contexto.close();
});
