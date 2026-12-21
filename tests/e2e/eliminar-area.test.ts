import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

/** Un área con una colección, tres registros y un tablero. */
async function crearArea(page: Page, espacio: string, nombre: string) {
  const { area } = await accion(page, "nucleo.crear_area", { espacio, nombre, modulo: "casa", motivo: "prueba" });
  const { coleccion } = await accion(page, "nucleo.crear_coleccion", { area, clave: "super", nombre: "Súper", campos: { cosa: { tipo: "texto", requerido: true, etiqueta: "Cosa" } }, motivo: "prueba" });
  for (const cosa of ["leche", "pan", "huevo"]) await accion(page, "nucleo.crear_registro", { coleccion, datos: { cosa }, motivo: "prueba" });
  await accion(page, "nucleo.crear_tablero", { area, nombre: "Hoy", definicion: { bloques: [{ id: "lista", tipo: "lista", ancho: 12, opciones: { titulo: "Súper", coleccion, campos: ["cosa"] } }] }, motivo: "prueba" });
  return area as string;
}
const nombresDeAreas = async (page: Page) => (await accion(page, "nucleo.listar_areas", {})).areas.map((a: { nombre: string }) => a.nombre).sort();
const hayAreas = async (id: string) => {
  const c = await entorno.base.admin();
  try {
    return Number((await c.query("select count(*) as n from areas where id = $1", [id])).rows[0].n);
  } finally {
    await c.end();
  }
};

test("archivar desde el área, restaurar desde Espacios y eliminar para siempre escribiendo el nombre", async () => {
  const ctx = await entorno.contexto();
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("ana"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const casa = await crearArea(page, espacio, "Casa");
  await crearArea(page, espacio, "Otra");

  // paso 1: archivar, sin borrar nada
  await page.goto(`/a/${casa}`);
  await page.locator("summary[aria-label='Más opciones del área']").click();
  await page.getByRole("button", { name: "Archivar", exact: true }).click();
  await page.getByRole("dialog", { name: "¿Archivar esta área?" }).getByText(/restaurarla o eliminarla desde Espacios/).waitFor();
  await page.getByRole("button", { name: "Archivar área" }).click();
  await page.locator(".aviso.ver").getByText(/Se archivó «Casa»/).waitFor();
  assert.deepEqual(await nombresDeAreas(page), ["Otra"]);

  // la lista de archivadas dice qué contiene, y restaurar la devuelve tal cual
  await page.goto("/espacios");
  const lista = page.getByRole("region", { name: "Áreas archivadas" });
  await lista.getByText("Casa", { exact: true }).waitFor();
  await lista.getByText(/1 colección, 3 registros y 1 tablero/).waitFor();
  await lista.getByRole("button", { name: "Restaurar Casa" }).click();
  await page.locator(".aviso.ver").getByText(/«Casa» volvió a tus áreas/).waitFor();
  assert.deepEqual(await nombresDeAreas(page), ["Casa", "Otra"]);
  // la lista se vuelve a pedir tras el aviso: se espera a que desaparezca antes de contar
  await page.getByRole("region", { name: "Áreas archivadas" }).waitFor({ state: "detached" });
  assert.equal(await page.getByRole("region", { name: "Áreas archivadas" }).count(), 0, "sin archivadas no hay sección");
  const leidos = await accion(page, "nucleo.listar_areas", {});
  const colecciones = leidos.areas.find((a: { nombre: string }) => a.nombre === "Casa").colecciones.find((c: { clave: string }) => c.clave === "super").coleccion;
  assert.equal((await accion(page, "nucleo.leer_registros", { coleccion: colecciones })).registros.length, 3);

  // paso 2: archivar otra vez y eliminar; el botón espera el nombre exacto
  await page.goto(`/a/${casa}`);
  await page.locator("summary[aria-label='Más opciones del área']").click();
  await page.getByRole("button", { name: "Archivar", exact: true }).click();
  await page.getByRole("button", { name: "Archivar área" }).click();
  await page.locator(".aviso.ver").getByText(/Se archivó «Casa»/).waitFor();
  await page.goto("/espacios");
  await page.getByRole("button", { name: "Eliminar definitivamente Casa" }).click();
  const d = page.getByRole("dialog", { name: "Eliminar «Casa» para siempre" });
  await d.getByText("No se puede deshacer.", { exact: false }).waitFor();
  await d.getByText(/1 colección, 3 registros y 1 tablero/).waitFor();
  const confirmar = d.getByRole("button", { name: "Eliminar definitivamente" });
  assert.equal(await confirmar.isDisabled(), true);
  const campo = d.getByLabel("Escribe «Casa» para confirmar");
  await campo.fill("casa");
  assert.equal(await confirmar.isDisabled(), true, "mayúsculas distintas: no coincide");
  await campo.fill("Cas");
  assert.equal(await confirmar.isDisabled(), true);
  await campo.fill("Casa");
  assert.equal(await confirmar.isDisabled(), false);
  const rojo = await confirmar.evaluate((el) => getComputedStyle(el).backgroundColor);
  assert.notEqual(rojo, "rgba(0, 0, 0, 0)");
  await confirmar.click();
  await page.locator(".aviso.ver").getByText("Se eliminó «Casa» para siempre.").waitFor();
  await page.getByRole("region", { name: "Áreas archivadas" }).waitFor({ state: "detached" });
  assert.equal(await page.getByRole("region", { name: "Áreas archivadas" }).count(), 0);

  assert.equal(await hayAreas(casa), 0, "el área ya no existe en la base");
  assert.deepEqual(await nombresDeAreas(page), ["Otra"]);
  const libro = (await accion(page, "nucleo.ver_libro", { limite: 20, detalle: true })).renglones;
  const constancia = libro.find((r: { accion: string }) => r.accion === "delete_area");
  assert.equal(constancia.objetivo, casa);
  assert.equal(constancia.antes.name, "Casa");
  assert.equal(constancia.antes.records, 3);
  await ctx.close();
});

test("en teléfono la confirmación cabe, con campo de 16 px, controles de 44 px y el pie con fondo propio", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("movil"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const nombre = "Viajes de fin de año con la familia y los primos";
  const area = await crearArea(page, espacio, nombre);
  const { version } = (await accion(page, "nucleo.listar_areas", {})).areas.find((a: { area: string }) => a.area === area);
  await accion(page, "nucleo.archivar_area", { area, version, motivo: "prueba" });

  await page.goto("/espacios");
  const lista = page.getByRole("region", { name: "Áreas archivadas" });
  await lista.waitFor();
  const sinDesborde = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  assert.equal(await sinDesborde(), true, "la lista no es más ancha que la pantalla");
  for (const b of await lista.getByRole("button").all()) assert.ok((await b.boundingBox())!.height >= 44, "botones de 44 px");

  await lista.getByRole("button", { name: /Eliminar definitivamente/ }).click();
  const d = page.getByRole("dialog", { name: /Eliminar «Viajes/ });
  await d.waitFor();
  const campo = d.getByRole("textbox");
  assert.equal(await campo.evaluate((el) => getComputedStyle(el).fontSize), "16px");
  assert.ok((await campo.boundingBox())!.height >= 44);
  const caja = (await d.boundingBox())!;
  assert.ok(caja.x >= 0 && caja.x + caja.width <= 390, "la hoja cabe en la pantalla");
  assert.equal(await sinDesborde(), true);
  const pie = d.locator(".acciones");
  assert.notEqual(await pie.evaluate((el) => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)", "el pie de botones lleva fondo propio");
  for (const b of await pie.getByRole("button").all()) assert.ok((await b.boundingBox())!.height >= 44);
  await campo.fill(nombre);
  await d.getByRole("button", { name: "Eliminar definitivamente" }).click();
  await page.locator(".aviso.ver").getByText(/Se eliminó/).waitFor();
  assert.equal(await hayAreas(area), 0);
  await ctx.close();
});

test("quien no es dueño ve el área archivada pero no puede eliminarla; un miembro ni la ve", async () => {
  const [ctxAna, ctxDani, ctxBeto] = [await entorno.contexto(), await entorno.contexto(), await entorno.contexto()];
  const [ana, dani, beto] = [await ctxAna.newPage(), await ctxDani.newPage(), await ctxBeto.newPage()];
  const [uAna, uDani, uBeto] = [usuarioNuevo("duena"), usuarioNuevo("admin"), usuarioNuevo("miembro")];
  await registrarse(ana, uAna);
  await ana.waitForURL("**/");
  await registrarse(dani, uDani);
  await dani.waitForURL("**/");
  await registrarse(beto, uBeto);
  await beto.waitForURL("**/");
  const { espacio } = await accion(ana, "nucleo.crear_espacio", { nombre: "Hogar" });
  const area = await crearArea(ana, espacio, "Cocina");
  const c = await entorno.base.admin();
  try {
    await c.query("insert into memberships (workspace_id, user_id, role) select $1, user_id, 'admin' from profiles where username = $2", [espacio, uDani]);
    await c.query("insert into memberships (workspace_id, user_id, role) select $1, user_id, 'member' from profiles where username = $2", [espacio, uBeto]);
    await c.query("insert into area_grants (area_id, workspace_id, user_id, level) select $1, $2, user_id, 'read' from profiles where username = $3", [area, espacio, uBeto]);
  } finally {
    await c.end();
  }
  const { version } = (await accion(ana, "nucleo.listar_areas", {})).areas.find((a: { area: string }) => a.area === area);
  await accion(ana, "nucleo.archivar_area", { area, version, motivo: "prueba" });

  await dani.goto("/espacios");
  const lista = dani.getByRole("region", { name: "Áreas archivadas" });
  await lista.getByText("Cocina", { exact: true }).waitFor();
  assert.equal(await lista.getByRole("button", { name: /Eliminar definitivamente/ }).count(), 0);
  await lista.getByText("Solo el dueño del espacio la elimina.").waitFor();
  await lista.getByRole("button", { name: "Restaurar Cocina" }).waitFor();

  await beto.goto("/espacios");
  await beto.getByRole("heading", { name: "Espacios", exact: true }).waitFor();
  await beto.waitForLoadState("networkidle");
  assert.equal(await beto.getByRole("region", { name: "Áreas archivadas" }).count(), 0);
  await Promise.all([ctxAna.close(), ctxDani.close(), ctxBeto.close()]);
});
