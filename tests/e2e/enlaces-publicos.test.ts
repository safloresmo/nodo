import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("crear un enlace público, abrirlo sin sesión en otra ventana y revocarlo", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("ana"));
  await page.waitForURL("**/");
  const { espacios } = await accion<{ espacios: { espacio: string; tipo: string }[] }>(page, "nucleo.listar_espacios", {});
  const { area } = await accion(page, "nucleo.crear_area", { espacio: espacios.find((e) => e.tipo === "personal")!.espacio, nombre: "Casa", motivo: "prueba" });
  const { coleccion } = await accion(page, "nucleo.crear_coleccion", { area, clave: "super", nombre: "Súper", campos: { cosa: { tipo: "texto", requerido: true }, nota: { tipo: "texto" } }, motivo: "prueba" });
  for (const cosa of ["leche", "pan"]) await accion(page, "nucleo.crear_registro", { coleccion, datos: { cosa, nota: "no publicar" }, motivo: "prueba" });
  await accion(page, "nucleo.crear_tablero", {
    area,
    nombre: "Casa",
    definicion: { bloques: [{ id: "super", tipo: "lista", opciones: { titulo: "Súper", coleccion, campos: ["cosa"] } }, { id: "cuantos", tipo: "cifra", opciones: { titulo: "Cosas por comprar", coleccion, operacion: "cuenta" } }] },
    motivo: "prueba",
  });

  await page.goto("/integraciones/enlaces");
  await page.getByRole("heading", { name: "Enlaces públicos" }).waitFor();
  await page.getByText("Aún no tienes enlaces públicos").waitFor();
  await page.getByRole("button", { name: "Nuevo enlace público" }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByLabel("Área").selectOption({ index: 1 });
  await ficha.getByLabel(/Súper \(lista\)/).waitFor();
  // solo el bloque de la lista
  await ficha.getByLabel(/Cosas por comprar \(cifra\)/).uncheck();
  await ficha.getByLabel("Título de la página").fill("Lista del súper");
  await ficha.getByRole("button", { name: "Crear enlace" }).click();

  const enlace = await page.locator(".copiable", { hasText: "Enlace «Lista del súper»" }).locator("pre").innerText();
  assert.match(enlace, /\/e\/nodo_e_[A-Za-z0-9]{40}$/);
  await page.getByText("no se volverá a mostrar").first().waitFor();
  assert.ok((await page.locator("svg.qr").count()) === 1);
  await page.getByRole("button", { name: "Ya lo guardé" }).click();
  assert.equal(await page.locator(".copiable", { hasText: "Enlace «" }).count(), 0, "el enlace no se vuelve a mostrar");
  await page.getByText("Lista del súper").first().waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "sin scroll horizontal en Integraciones");

  // otra ventana, sin sesión ni cookies, en un teléfono
  const otra = await entorno.contexto({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  const publica = await otra.newPage();
  const respuesta = await publica.goto(enlace);
  assert.equal(respuesta!.headers()["referrer-policy"], "no-referrer");
  assert.match(respuesta!.headers()["x-robots-tag"] ?? "", /noindex/);
  await publica.getByRole("heading", { name: "Lista del súper" }).waitFor();
  await publica.getByRole("heading", { name: "Súper", exact: true }).waitFor();
  await publica.getByText("leche", { exact: true }).waitFor();
  await publica.getByText("pan", { exact: true }).waitFor();
  const texto = await publica.locator("body").innerText();
  assert.doesNotMatch(texto, /no publicar|Cosas por comprar|Casa/, "nada más que lo elegido");
  assert.equal((await otra.cookies()).length, 0, "sin cookies");
  assert.ok(await publica.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "sin scroll horizontal en la página pública");
  await publica.getByRole("link", { name: "Aviso de privacidad" }).waitFor();

  // revocar con confirmación: la otra ventana ya no ve nada
  await page.getByRole("button", { name: "Revocar «Lista del súper»" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revocar" }).click();
  await page.getByText("Enlace revocado").waitFor();
  await publica.reload();
  await publica.getByText("Este enlace no existe o ya no está disponible.").waitFor();
  assert.doesNotMatch(await publica.locator("body").innerText(), /leche/);
  await ctx.close();
  await otra.close();
});

test("el aviso de privacidad es público, dice que la instancia no configuró responsable y enlaza a exportar y borrar", async () => {
  const ctx = await entorno.contexto();
  const page = await ctx.newPage();
  await page.goto("/privacidad");
  await page.getByRole("heading", { name: "Aviso de privacidad" }).waitFor();
  await page.getByText(/aún no ha configurado quién responde/).waitFor();
  await page.getByText(/No es una revisión legal/).waitFor();
  await page.getByText("No muestra publicidad.").waitFor();
  await page.getByText("No vende ni cede tus datos.").waitFor();
  assert.equal(page.url().endsWith("/privacidad"), true, "sin sesión no redirige a entrar");
  await ctx.close();
});
