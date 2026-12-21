import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, abrirMenuDelArea, accion, delMenu, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

/** Ana abre sesión y deja en su espacio personal un área Casa con una lista del súper. */
async function casaDeAna(page: Page, usuario: string) {
  await registrarse(page, usuario);
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion(page, "nucleo.crear_area", { espacio, nombre: "Casa", modulo: "casa", motivo: "prueba" });
  const { area: otra } = await accion(page, "nucleo.crear_area", { espacio, nombre: "Finanzas privadas", motivo: "prueba" });
  const { coleccion } = await accion(page, "nucleo.crear_coleccion", {
    area,
    clave: "super",
    nombre: "súper",
    campos: { cosa: { tipo: "texto", requerido: true, etiqueta: "Cosa" } },
    motivo: "prueba",
  });
  await accion(page, "nucleo.crear_registro", { coleccion, datos: { cosa: "leche" }, motivo: "prueba" });
  await accion(page, "nucleo.crear_tablero", { area, nombre: "Casa", definicion: { bloques: [{ id: "lista", tipo: "lista", ancho: 12, opciones: { titulo: "Súper", coleccion, campos: ["cosa"] } }] }, motivo: "prueba" });
  return { espacio, area, otra, coleccion };
}

const dialogo = (page: Page, nombre: string | RegExp) => page.getByRole("dialog", { name: nombre });

/** Por la interfaz: abre «Compartir» y manda la invitación por nombre de usuario. */
async function invitarPorUsuario(ana: Page, area: string, usuario: string, nivel: string) {
  await ana.goto(`/a/${area}`);
  await delMenu(ana, "Compartir");
  const d = dialogo(ana, /Compartir/);
  await d.getByLabel("Nombre de usuario").fill(usuario);
  await d.getByLabel("Qué puede hacer").selectOption(nivel);
  await d.getByRole("button", { name: "Invitar", exact: true }).click();
  await ana.locator(".aviso.ver").getByText(`Invitación enviada a @${usuario}`).waitFor();
  return d;
}

test("recorrido con dos navegadores: Ana comparte Casa con Beto, él acepta y añade, ella le sube el nivel y se lo retira", async () => {
  const ctxAna = await entorno.contexto();
  const ctxBeto = await entorno.contexto();
  const [ana, beto] = [await ctxAna.newPage(), await ctxBeto.newPage()];
  const usuarioBeto = usuarioNuevo("beto");
  const { area, otra } = await casaDeAna(ana, usuarioNuevo("ana"));
  await registrarse(beto, usuarioBeto);
  await beto.waitForURL("**/");
  assert.equal(await beto.getByRole("link", { name: /invitaci/i }).count(), 0, "sin invitaciones no hay aviso");

  // invita a una cuenta que existe y a un nombre que no: el aviso es el mismo
  const d = await invitarPorUsuario(ana, area, usuarioBeto, "datos");
  const textoReal = await ana.locator(".aviso.ver").innerText();
  await d.getByLabel("Nombre de usuario").fill("nadie_por_aqui");
  await d.getByRole("button", { name: "Invitar", exact: true }).click();
  await ana.locator(".aviso.ver").getByText("Invitación enviada a @nadie_por_aqui").waitFor();
  assert.equal((await ana.locator(".aviso.ver").innerText()).replace("nadie_por_aqui", usuarioBeto), textoReal);
  await d.getByText("Pendientes").waitFor();
  assert.equal(await d.getByText(`@${usuarioBeto}`).count() >= 1, true);
  await d.getByRole("button", { name: "Cerrar" }).click();

  // Beto la ve con aviso en la navegación y no ve nada más mientras no acepte
  await beto.reload();
  const aviso = beto.getByRole("link", { name: /Tienes 1 invitación pendiente/ });
  await aviso.waitFor();
  assert.equal(await beto.getByRole("navigation", { name: "Áreas" }).getByRole("link", { name: "Casa" }).count(), 0);
  await aviso.click();
  await beto.waitForURL("**/invitaciones");
  await beto.getByRole("heading", { name: /te invita al área «Casa»/ }).waitFor();
  await beto.getByText(/leer y editar datos/).waitFor();
  await beto.getByRole("button", { name: "Aceptar" }).click();

  // acepta y cae en el área: añade a la lista, sin estructura ni administración
  await beto.waitForURL(`**/a/${area}`);
  const lista = beto.getByRole("region", { name: "Súper" });
  await lista.getByRole("button", { name: "leche" }).waitFor();
  await lista.getByRole("button", { name: "Añadir" }).click();
  await beto.getByRole("dialog").getByLabel("Cosa").fill("pan");
  await beto.getByRole("dialog").getByRole("button", { name: "Añadir" }).click();
  await lista.getByRole("button", { name: "pan" }).waitFor();
  await abrirMenuDelArea(beto);
  for (const nombre of ["Compartir", "Nuevo tablero", "Editar tablero", "Archivar"]) assert.equal(await beto.getByRole("button", { name: nombre, exact: true }).count(), 0, nombre);
  await beto.getByRole("button", { name: "Salir del área" }).waitFor();
  assert.equal(await beto.getByRole("link", { name: /invitaci/i }).count(), 0, "contestada, el aviso desaparece");
  const vistas = await accion<{ areas: { area: string }[] }>(beto, "nucleo.listar_areas", {});
  assert.deepEqual(vistas.areas.map((a) => a.area), [area], "ni la otra área de Ana ni su espacio");
  assert.ok(!vistas.areas.some((a) => a.area === otra));

  // Ana ve a Beto con su nivel y su nombre en lo que hizo; le baja y le sube el nivel
  await ana.goto(`/a/${area}`);
  await delMenu(ana, "Compartir");
  const dAna = dialogo(ana, /Compartir/);
  await dAna.getByText(`@${usuarioBeto}`).first().waitFor();
  await dAna.getByLabel(/Nivel de/).selectOption("leer");
  await ana.locator(".aviso.ver").getByText(/ahora puede: leer/).waitFor();
  await beto.reload();
  await beto.getByRole("region", { name: "Súper" }).getByRole("button", { name: "leche" }).waitFor();
  assert.equal(await beto.getByRole("region", { name: "Súper" }).getByRole("button", { name: "Añadir" }).count(), 0, "con solo leer no añade");
  await dAna.getByLabel(/Nivel de/).selectOption("definicion");
  await ana.locator(".aviso.ver").getByText(/ahora puede: todo/).waitFor();
  await beto.reload();
  await abrirMenuDelArea(beto);
  await beto.getByRole("button", { name: "Nuevo tablero" }).waitFor();

  // se lo retira: en la siguiente petición Casa ya no existe para él
  await dAna.getByRole("button", { name: "Retirar", exact: true }).click();
  await dialogo(ana, "Retirar el acceso").getByRole("button", { name: "Retirar", exact: true }).click();
  await ana.locator(".aviso.ver").getByText(/ya no ve esta área/).waitFor();
  await beto.reload();
  await beto.getByText(/no existe|No encontramos/i).first().waitFor();
  assert.equal(await beto.getByRole("navigation", { name: "Áreas" }).getByRole("link", { name: "Casa" }).count(), 0);
  assert.deepEqual((await accion<{ areas: unknown[] }>(beto, "nucleo.listar_areas", {})).areas, []);
  await Promise.all([ctxAna.close(), ctxBeto.close()]);
});

/** Los campos que abren el teclado y miden menos de 16 px: iOS amplía la página al enfocarlos. */
const camposChicos = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("input, select, textarea")]
      .filter((e) => !["checkbox", "radio", "hidden", "button", "submit", "file"].includes((e as HTMLInputElement).type) && e.getClientRects().length > 0)
      .map((e) => ({ campo: e.getAttribute("aria-label") ?? e.id ?? e.tagName, px: parseFloat(getComputedStyle(e).fontSize) }))
      .filter((e) => e.px < 16),
  );
const botonesChicos = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("dialog[open] .boton, dialog[open] select, dialog[open] input:not([type=checkbox]), .bandeja .boton, .aviso-invitaciones")]
      .filter((e) => e.getClientRects().length > 0 && e.closest("[inert]") === null)
      .map((e) => ({ boton: (e.textContent ?? e.tagName).trim().slice(0, 30), alto: Math.round(e.getBoundingClientRect().height) }))
      .filter((e) => e.alto < 44),
  );
const desbordes = (page: Page) =>
  page.evaluate(() => ({
    ancho: document.documentElement.scrollWidth,
    ventana: window.innerWidth,
    culpables: [...document.body.querySelectorAll<HTMLElement>("*")]
      .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && getComputedStyle(e).position !== "fixed" && !e.closest("[style*='overflow']") && !e.closest(".aviso"))
      .slice(0, 4)
      .map((e) => `${e.tagName.toLowerCase()}.${e.className}`),
  }));
const sinProblemas = async (page: Page, donde: string) => {
  assert.deepEqual(await camposChicos(page), [], `${donde}: campos de menos de 16 px`);
  assert.deepEqual(await botonesChicos(page), [], `${donde}: controles de menos de 44 px`);
  const d = await desbordes(page);
  assert.ok(d.ancho <= d.ventana, `${donde}: más ancho que la pantalla (${d.ancho} > ${d.ventana}) por ${d.culpables.join(", ")}`);
  assert.deepEqual(d.culpables, [], `${donde}: se sale por la derecha`);
};

test("en un teléfono: compartir, la bandeja, el aviso y mover un área caben, con campos de 16 px y controles de 44 px", async () => {
  const movil = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
  const ctxAna = await entorno.contexto(movil);
  const ctxBeto = await entorno.contexto(movil);
  const [ana, beto] = [await ctxAna.newPage(), await ctxBeto.newPage()];
  const usuarioBeto = usuarioNuevo("beto");
  const { area } = await casaDeAna(ana, usuarioNuevo("ana"));
  await registrarse(beto, usuarioBeto);
  await beto.waitForURL("**/");
  // un espacio compartido de Ana, para tener adónde mover el área
  const { espacio: hogar } = await accion<{ espacio: string }>(ana, "nucleo.crear_espacio", { nombre: "Hogar" });

  // «Compartir» con el menú de Área abierto antes y el diálogo abierto después
  await ana.goto(`/a/${area}`);
  await delMenu(ana, "Compartir");
  await dialogo(ana, /Compartir/).getByLabel("Nombre de usuario").waitFor();
  await sinProblemas(ana, "Compartir");
  const d = dialogo(ana, /Compartir/);
  await d.getByLabel("Nombre de usuario").fill(usuarioBeto);
  await d.getByRole("button", { name: "Invitar", exact: true }).click();
  await ana.locator(".aviso.ver").getByText("Invitación enviada").waitFor();
  await d.getByText("Pendientes").waitFor();
  await d.getByRole("button", { name: "Crear enlace" }).click();
  await d.getByLabel("Enlace de invitación").waitFor();
  await sinProblemas(ana, "Compartir con pendientes y enlace");
  await d.getByRole("button", { name: "Cerrar" }).click();

  await abrirMenuDelArea(ana);
  await sinProblemas(ana, "menú de Área abierto");
  await ana.getByRole("button", { name: "Mover a otro espacio" }).click();
  const m = dialogo(ana, "Mover a otro espacio");
  await m.getByLabel("Espacio de destino").waitFor();
  await sinProblemas(ana, "Mover");
  await m.getByRole("button", { name: "Mover", exact: true }).click();
  await ana.locator(".aviso.ver").getByText("ahora está en «Hogar»").waitFor();
  const movida = (await accion<{ areas: { area: string; espacio_id: string }[] }>(ana, "nucleo.listar_areas", {})).areas.find((a) => a.area === area);
  assert.equal(movida?.espacio_id, hogar);

  // la invitación a la nueva Casa se canceló al mover; se vuelve a hacer para ver la bandeja en el teléfono
  await accion(ana, "nucleo.invitar_a_area", { usuario: usuarioBeto, area, nivel: "datos", motivo: "otra vez" });
  await beto.reload();
  await beto.getByRole("link", { name: /Tienes 1 invitación pendiente/ }).waitFor();
  await sinProblemas(beto, "aviso de invitación");
  await beto.goto("/invitaciones");
  await beto.getByRole("button", { name: "Aceptar" }).waitFor();
  await sinProblemas(beto, "bandeja");
  await beto.getByRole("button", { name: "Aceptar" }).click();
  await beto.waitForURL(`**/a/${area}`);
  await beto.getByRole("button", { name: "Salir del área" }).click();
  await sinProblemas(beto, "salir del área");
  await dialogo(beto, "Salir del área").getByRole("button", { name: "Cancelar" }).click();
  await Promise.all([ctxAna.close(), ctxBeto.close()]);
});
