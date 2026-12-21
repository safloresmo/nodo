import assert from "node:assert/strict";
import { type Server, createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { configurarConexiones } from "@nodo/nucleo";
import { CERTIFICADO_TLS, LLAVE_TLS } from "../../apps/worker/test/tls-falso.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Pegar el enlace de una receta en «Crear una receta»: se llena el mismo formulario (sin la foto de la página), la persona
// revisa y guarda con el botón de siempre, y una página sin receta lo dice y deja escribirla a mano. La página es un servidor
// de mentira con https de prueba; el nombre falso se resuelve hacia él.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

let entorno: Entorno;
let sitio: Server;
let puerto = 0;
const movil = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const receta = {
  "@context": "https://schema.org",
  "@type": "Recipe",
  name: "Arroz rojo de prueba",
  image: "https://cdn.ejemplo.com/arroz.jpg",
  recipeYield: "6 porciones",
  prepTime: "PT10M",
  cookTime: "PT25M",
  recipeIngredient: ["1 1/2 tazas de arroz", "½ cebolla", "2-3 dientes de ajo"],
  recipeInstructions: [{ "@type": "HowToStep", text: "Fríe el arroz." }, { "@type": "HowToStep", text: "Agrega el caldo y cuece 20 minutos." }],
};
const PAGINAS: Record<string, string> = {
  "/arroz": `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify(receta)}</script></head><body>hola</body></html>`,
  "/sin-receta": `<!doctype html><html><head><title>Una página cualquiera</title></head><body>hola</body></html>`,
};
const url = (ruta: string) => `https://cocina.ejemplo.com:${puerto}${ruta}`;

before(async () => {
  entorno = await levantar();
  sitio = createServer({ key: LLAVE_TLS, cert: CERTIFICADO_TLS }, (req, res) => {
    res.writeHead(PAGINAS[req.url ?? ""] ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    res.end(PAGINAS[req.url ?? ""] ?? "no hay");
  });
  await new Promise<void>((r) => sitio.listen(0, "127.0.0.1", r));
  puerto = (sitio.address() as AddressInfo).port;
  configurarConexiones({ red: { puertos: [puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async (h) => (h === "cocina.ejemplo.com" ? [{ address: "127.0.0.1", family: 4 }] : []), tiempoMs: 3000 } });
});
after(async () => {
  configurarConexiones({ red: {} });
  sitio?.closeAllConnections();
  sitio?.close();
  await entorno?.parar();
});

test("Recetario: pegar el enlace llena el formulario, no guarda nada solo, y una página sin receta deja escribirla a mano", async () => {
  const contexto = await entorno.contexto(movil);
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("enlacereceta"));
  await page.waitForURL("**/");
  const { area } = await accion<{ area: string }>(page, "recetario.agregar_recetario", { espacio: await espacioPersonal(page) });
  const mias = async () => (await accion<{ recetas: unknown[] }>(page, "recetario.buscar_recetas", { pestana: "mias" })).recetas.length;
  await page.goto(`${entorno.url}/a/${area}/recetario/crear`);

  // 1. una página sin receta lo dice y el formulario sigue en blanco
  const campo = page.getByLabel("Pega el enlace de una receta");
  await campo.fill(url("/sin-receta"));
  await page.getByRole("button", { name: "Leer receta" }).click();
  await page.getByText(/no trae una receta que se pueda leer/).waitFor();
  assert.equal(await page.getByLabel(/^Nombre/).inputValue(), "");

  // 2. una con receta llena el nombre, las porciones, el tiempo y la fuente; nada se publica
  await campo.fill(url("/arroz"));
  await page.getByRole("button", { name: "Leer receta" }).click();
  await page.getByText("Listo. Revisa los datos y guarda cuando estén bien.").waitFor();
  assert.equal(await page.getByLabel(/^Nombre/).inputValue(), "Arroz rojo de prueba");
  assert.equal(await page.getByLabel("Fuente").inputValue(), "cocina.ejemplo.com");
  assert.equal(await page.getByLabel("Enlace a la receta").inputValue(), url("/arroz"));
  assert.equal(await page.getByLabel("Dirección https").inputValue(), "", "la foto de la página no se copia");
  assert.equal(await mias(), 0, "leer no publica");

  // 3. los ingredientes: lo claro se entiende; el rango queda como texto
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByRole("button", { name: "Corregir o quitar: 1 1/2 tazas de arroz" }).waitFor();
  await page.getByRole("button", { name: "Corregir o quitar: 2-3 dientes de ajo" }).waitFor();
  await page.getByRole("button", { name: "Siguiente" }).click();
  await page.getByRole("button", { name: "Corregir o quitar: Fríe el arroz." }).waitFor();

  // 4. se guarda con el botón de siempre y la fuente queda en la receta
  await page.getByRole("button", { name: /^Publicar|^Guardar/ }).click();
  await page.waitForURL(/\/recetario\/receta\//);
  assert.equal(await mias(), 1);
  const ficha = (await accion<{ recetas: { id: string }[] }>(page, "recetario.buscar_recetas", { pestana: "mias" })).recetas[0]!;
  const r = await accion<{ fuente_nombre: string; fuente_url: string; porciones_originales: number; minutos_coccion: number; con_foto: boolean }>(page, "recetario.ver_receta", { receta: ficha.id });
  assert.deepEqual([r.fuente_nombre, r.fuente_url, r.porciones_originales, r.minutos_coccion, r.con_foto], ["cocina.ejemplo.com", url("/arroz"), 6, 25, false]);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "la página no cabe en el teléfono");
  await contexto.close();
});
