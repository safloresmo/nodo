import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("quien solo puede leer abre la ficha y ve todos los campos, sin controles que escriban", async () => {
  const ctxAna = await entorno.contexto();
  const ana = await ctxAna.newPage();
  await registrarse(ana, usuarioNuevo("ana"));
  await ana.waitForURL("**/");
  const espacio = await accion<{ espacio: string }>(ana, "nucleo.crear_espacio", { nombre: "Casa compartida" }).then((r) => r.espacio);
  const { area } = await accion(ana, "nucleo.crear_area", { espacio, nombre: "Cocina", motivo: "prueba" });
  const { coleccion } = await accion(ana, "nucleo.crear_coleccion", {
    area,
    clave: "super",
    nombre: "súper",
    campos: {
      cosa: { tipo: "texto", requerido: true, etiqueta: "Cosa" },
      nota: { tipo: "texto", etiqueta: "Nota" },
      precio: { tipo: "dinero", moneda: "MXN", etiqueta: "Precio" },
      secreto: { tipo: "texto", etiqueta: "Secreto", oculto: true },
    },
    motivo: "prueba",
  });
  await accion(ana, "nucleo.crear_registro", { coleccion, datos: { cosa: "leche", nota: "la de almendra", precio: 3250, secreto: "no se ve" }, unidad: "centavos", motivo: "prueba" });
  await accion(ana, "nucleo.crear_tablero", {
    area,
    nombre: "Súper",
    definicion: { bloques: [{ id: "lista", tipo: "lista", ancho: 12, opciones: { titulo: "Súper", coleccion, campos: ["cosa"] } }] },
    motivo: "prueba",
  });
  await ana.goto(`/espacios/${espacio}`);
  const invitar = ana.locator("section.hoja").filter({ has: ana.getByRole("heading", { name: "Invitar", exact: true }) });
  await invitar.getByLabel("Cocina").selectOption("leer");
  await invitar.getByRole("button", { name: "Crear enlace de invitación" }).click();
  const url = await invitar.getByLabel("Enlace de invitación").inputValue();

  const ctxBeto = await entorno.contexto();
  const beto = await ctxBeto.newPage();
  await beto.goto(url);
  await beto.getByRole("link", { name: "Crear cuenta" }).click();
  const usuario = usuarioNuevo("beto");
  await beto.getByLabel("Nombre", { exact: true }).fill(usuario);
  await beto.getByLabel("Nombre de usuario").fill(usuario);
  await beto.getByLabel("Correo").fill(`${usuario}@ejemplo.test`);
  await beto.getByLabel("Contraseña").fill("una-clave-larga-de-prueba");
  await beto.getByRole("button", { name: "Crear cuenta" }).click();
  await beto.waitForURL(`**/a/${area}`);

  await beto.getByRole("button", { name: "leche" }).click();
  const ficha = beto.getByRole("dialog");
  await ficha.getByText("la de almendra").waitFor();
  assert.equal(await ficha.getByText("$32.50").count(), 1);
  assert.equal(await ficha.getByText("no se ve").count(), 0);
  for (const nombre of ["Guardar", "Archivar", "Añadir"]) assert.equal(await ficha.getByRole("button", { name: nombre }).count(), 0, nombre);
  assert.equal(await ficha.locator("input, select, textarea").count(), 0);
  await ficha.getByRole("button", { name: "Cerrar", exact: true }).click();
  await ficha.waitFor({ state: "hidden" });
  await Promise.all([ctxAna.close(), ctxBeto.close()]);
});
