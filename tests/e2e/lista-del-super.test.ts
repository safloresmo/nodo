import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("«créame una lista del súper»: se ve, se le añaden cosas, se marca una y se deshace", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("lupe"));

  // por la interfaz: crear el área
  await page.getByRole("button", { name: "Crear mi primera área" }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill("Casa");
  await page.getByRole("dialog").getByRole("button", { name: "Crear área" }).click();
  await page.waitForURL(/\/a\/[^/]+$/);
  const area = page.url().split("/a/")[1]!;
  await page.getByText("Esta área aún no tiene tableros.").waitFor();

  // el editor de colecciones y tableros no es de esta prueba: se define por las acciones, con la misma sesión
  const { coleccion } = await accion(page, "nucleo.crear_coleccion", {
    area,
    clave: "super",
    nombre: "súper",
    campos: { cosa: { tipo: "texto", requerido: true, etiqueta: "Cosa" }, comprado: { tipo: "booleano", etiqueta: "Comprado" } },
    motivo: "lista del súper",
  });
  await accion(page, "nucleo.crear_tablero", {
    area,
    nombre: "Casa",
    definicion: { bloques: [{ id: "super", tipo: "lista", opciones: { titulo: "Súper", coleccion, campos: ["cosa", "comprado"], limite: 20 } }] },
    motivo: "que se vea la lista",
  });
  await page.reload();

  const lista = page.locator('section[aria-label="Súper"], section.sin-datos');
  const aviso = page.locator(".aviso.ver");
  await lista.getByText("Todavía no hay registros.").waitFor();

  const anadir = async (cosa: string) => {
    await lista.getByRole("button", { name: "Añadir" }).click();
    const ficha = page.getByRole("dialog");
    await ficha.getByLabel("Cosa").fill(cosa);
    await ficha.getByRole("button", { name: "Añadir" }).click();
    await aviso.getByText("Registro añadido").waitFor();
  };

  // añadir y deshacer
  await anadir("leche");
  await lista.getByRole("button", { name: "leche" }).waitFor();
  await aviso.getByRole("button", { name: "Deshacer" }).click();
  await aviso.getByText("Cambio deshecho").waitFor();
  await lista.getByText("Todavía no hay registros.").waitFor();

  await anadir("leche");
  await anadir("huevos");
  await lista.getByRole("button", { name: "huevos" }).waitFor();
  assert.equal(await lista.getByRole("checkbox").count(), 2);

  // marcar una como comprada, y que se quede al recargar
  await lista.getByRole("checkbox", { name: "Comprado: leche" }).check();
  await aviso.getByText("Registro cambiado").waitFor();
  await page.reload();
  // al recargar se pinta primero la última copia: se espera a que llegue lo guardado
  await lista.getByRole("checkbox", { name: "Comprado: leche", checked: true }).waitFor();
  assert.equal(await lista.getByRole("checkbox", { name: "Comprado: huevos" }).isChecked(), false);

  // cambiar el nombre desde la ficha
  await lista.getByRole("button", { name: "huevos" }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByLabel("Cosa").fill("huevos de rancho");
  await ficha.getByRole("button", { name: "Guardar" }).click();
  await aviso.getByText("Registro cambiado").waitFor();
  await lista.getByRole("button", { name: "huevos de rancho" }).waitFor();

  // archivar, y traerlo de vuelta con «Deshacer»
  await lista.getByRole("button", { name: "huevos de rancho" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Archivar" }).click();
  await aviso.getByText("Registro archivado").waitFor();
  await lista.getByRole("button", { name: "huevos de rancho" }).waitFor({ state: "detached" });
  await aviso.getByRole("button", { name: "Deshacer" }).click();
  await lista.getByRole("button", { name: "huevos de rancho" }).waitFor();

  // y por el lado del servidor está lo mismo que se ve
  const { registros } = await accion<{ registros: { datos: { cosa: string; comprado?: boolean } }[] }>(page, "nucleo.leer_registros", { coleccion });
  assert.deepEqual(registros.map((r) => r.datos.cosa).sort(), ["huevos de rancho", "leche"]);
  assert.equal(registros.find((r) => r.datos.cosa === "leche")?.datos.comprado, true);
  await contexto.close();
});

test("el aviso se esconde solo a los 5 segundos y no deja nada enfocable", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("lola"));
  await page.getByRole("button", { name: "Crear mi primera área" }).click();
  await page.getByRole("dialog").getByLabel("Nombre").fill("Casa");
  await page.getByRole("dialog").getByRole("button", { name: "Crear área" }).click();
  await page.waitForURL(/\/a\//);
  const area = page.url().split("/a/")[1]!;
  const { coleccion } = await accion(page, "nucleo.crear_coleccion", { area, clave: "super", nombre: "súper", campos: { cosa: { tipo: "texto", requerido: true } }, motivo: "prueba" });
  await accion(page, "nucleo.crear_tablero", { area, nombre: "Casa", definicion: { bloques: [{ id: "super", tipo: "lista", opciones: { titulo: "Súper", coleccion, campos: ["cosa"] } }] }, motivo: "prueba" });
  await page.reload();
  await page.locator('section[aria-label="Súper"], section.sin-datos').getByRole("button", { name: "Añadir" }).click();
  await page.getByRole("dialog").getByLabel("Cosa").fill("pan");
  await page.getByRole("dialog").getByRole("button", { name: "Añadir" }).click();
  await page.locator(".aviso.ver").waitFor();
  await page.locator(".aviso:not(.ver)").waitFor({ timeout: 8000 });
  assert.equal(await page.locator(".aviso").getAttribute("inert"), "");
  await contexto.close();
});
