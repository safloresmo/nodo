import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { AHORA, ESCRITORIO, TELEFONO, contextoYPagina, revisarPantalla as revisar } from "./auto-datos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Campos propios en una colección de módulo: en Casa › Plantas se añade «Color» (opción) desde Colecciones, se anota en la ficha de
// una planta a 390 y 1280 px, y se quita; lo del módulo no se puede tocar y el dato se conserva.

let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: AHORA });
});
after(() => entorno?.parar());

const motivo = "prueba";
const revisarPantalla = async (page: Page, o: { telefono: boolean }) => (await revisar(page, o)).filter((f) => f !== "fuera A");

for (const [vista, opciones] of [["390", TELEFONO], ["1280", ESCRITORIO]] as const) {
  test(`campos propios en las plantas de Casa a ${vista} px`, async () => {
    const { contexto, page, errores } = await contextoYPagina((o) => entorno.contexto(o), opciones);
    await registrarse(page, usuarioNuevo("propios"));
    await page.waitForURL("**/");
    const area = (await accion<{ area: string }>(page, "casa.crear_casa", { espacio: await espacioPersonal(page), nombre: "Casa", motivo })).area;
    const planta = (await accion<{ planta: string }>(page, "casa.anadir_planta", { area, nombre: "Helecho", tipo: "hierba", cuarto: "Sala", motivo })).planta;

    // la ficha todavía no tiene lo tuyo: invita a añadirlo
    await page.goto(`/a/${area}/casa/plantas/${planta}`);
    await page.getByRole("link", { name: "Añadir un campo tuyo" }).click();
    await page.getByRole("heading", { name: "Colecciones" }).waitFor();
    await page.getByRole("button", { name: "Abrir la colección Plantas" }).click();
    await page.getByRole("heading", { name: "Tus campos" }).waitFor();
    assert.equal(await page.getByLabel("Nombre de la colección").count(), 0, "el editor de módulo no deja tocar sus campos");
    await page.getByLabel("Etiqueta").fill("Color");
    await page.getByLabel("Tipo").selectOption("opcion");
    await page.locator("form.campo-editor textarea").fill("Verde\nMorada");
    assert.deepEqual(await revisarPantalla(page, { telefono: vista === "390" }), []);
    await page.getByRole("button", { name: "Añadir campo" }).click();
    await page.getByText("Tipo: opción").waitFor();

    // se anota en la ficha de la planta
    await page.goto(`/a/${area}/casa/plantas/${planta}`);
    await page.getByRole("heading", { name: "Lo tuyo" }).waitFor();
    await page.getByRole("button", { name: "Anotar lo tuyo" }).click();
    const dialogo = page.getByRole("dialog");
    assert.equal(await dialogo.getByLabel("Cada").count(), 0, "solo sus campos");
    await dialogo.getByLabel("Color").selectOption("Morada");
    assert.deepEqual(await revisarPantalla(page, { telefono: vista === "390" }), []);
    await dialogo.getByRole("button", { name: "Guardar" }).click();
    await page.locator(".propios").getByText("Morada").waitFor();
    // la planta sigue funcionando con el módulo
    await page.getByRole("button", { name: "Regar", exact: true }).click();
    await page.getByText("¿Cómo estaba la tierra?").waitFor();
    await page.keyboard.press("Escape");
    assert.deepEqual(await revisarPantalla(page, { telefono: vista === "390" }), []);

    // lo del módulo no se puede quitar; lo propio sí, y el dato queda
    const c = await accion<{ coleccion: string; version: number }>(page, "nucleo.describir_coleccion", { coleccion: (await accion<{ areas: { area: string; colecciones: { clave: string; coleccion: string }[] }[] }>(page, "nucleo.listar_areas", {})).areas.find((a) => a.area === area)!.colecciones.find((x) => x.clave === "plantas")!.coleccion });
    await assert.rejects(accion(page, "nucleo.campo_propio", { operacion: "quitar", coleccion: c.coleccion, campo: "nombre", version: c.version, motivo }));
    await page.goto(`/a/${area}/colecciones`);
    await page.getByRole("button", { name: "Abrir la colección Plantas" }).click();
    await page.getByRole("button", { name: "Quitar" }).click();
    await page.getByText("Todavía no añadiste ninguno.").waitFor();
    await page.goto(`/a/${area}/casa/plantas/${planta}`);
    await page.getByRole("link", { name: "Añadir un campo tuyo" }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Lo tuyo" }).count(), 0);
    assert.deepEqual(errores, []);
    await contexto.close();
  });
}

test("la ficha de cada módulo (cosa, auto, mascota, viaje) invita a añadir un campo y luego muestra «Lo tuyo» a 390 px", async () => {
  const { contexto, page, errores } = await contextoYPagina((o) => entorno.contexto(o), TELEFONO);
  await registrarse(page, usuarioNuevo("fichas"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const crear = (id: string, entrada: object) => accion<any>(page, id, { motivo, ...entrada });
  const casa = (await crear("casa.crear_casa", { espacio, nombre: "Casa" })).area;
  const autos = (await crear("auto.crear_auto", { espacio, nombre: "Autos" })).area;
  const mascotas = (await crear("mascotas.crear_mascotas", { espacio, nombre: "Mascotas" })).area;
  const viajes = (await crear("viajes.crear_viajes", { espacio, nombre: "Viajes" })).area;
  const fichas = [
    { area: casa, clave: "cosas", ruta: `/a/${casa}/casa/inventario/`, id: (await crear("casa.anadir_cosa", { area: casa, nombre: "Lámpara", cuarto: "Sala" })).cosa },
    { area: autos, clave: "autos", ruta: `/a/${autos}/auto/`, id: (await crear("auto.definir_auto", { area: autos, nombre: "Mi auto", motor: "Gasolina" })).auto },
    { area: mascotas, clave: "mascotas", ruta: `/a/${mascotas}/mascota/`, id: (await crear("mascotas.definir_mascota", { area: mascotas, nombre: "Luna", especie: "Perro" })).mascota },
    { area: viajes, clave: "viajes", ruta: `/a/${viajes}/viajes/`, id: (await crear("viajes.definir_viaje", { area: viajes, destino: "Oaxaca", moneda: "MXN" })).viaje },
  ];
  for (const f of fichas) {
    await page.goto(f.ruta + f.id);
    await page.getByRole("link", { name: "Añadir un campo tuyo" }).waitFor();
    assert.deepEqual(await revisarPantalla(page, { telefono: true }), [], `${f.clave} sin campos`);
    const col = (await accion<any>(page, "nucleo.listar_areas", {})).areas.find((a: any) => a.area === f.area).colecciones.find((c: any) => c.clave === f.clave).coleccion;
    const d = await accion<any>(page, "nucleo.describir_coleccion", { coleccion: col });
    await accion(page, "nucleo.campo_propio", { operacion: "anadir", coleccion: col, version: d.version, etiqueta: "Apodo", tipo: "texto", motivo });
    await accion(page, "nucleo.anotar_propios", { coleccion: col, registro: f.id, version: (await accion<any>(page, "nucleo.leer_registros", { coleccion: col })).registros.find((r: any) => r.registro === f.id).version, datos: { x_apodo: "Con un apodo bastante largo para probar el ancho de la ficha en el teléfono" }, motivo });
    await page.goto(f.ruta + f.id);
    await page.getByRole("heading", { name: "Lo tuyo" }).waitFor();
    await page.getByRole("button", { name: "Anotar lo tuyo" }).waitFor();
    if (f.clave === "viajes") {
      const [tarjeta, cuerpo] = await Promise.all([page.locator(".vj-alrededor").boundingBox(), page.locator(".vj-cuerpo").boundingBox()]);
      assert.ok(tarjeta!.width >= cuerpo!.width - 1, "«El destino hoy» ocupa todo el ancho");
    }
    assert.deepEqual(await revisarPantalla(page, { telefono: true }), [], `${f.clave} con campos`);
  }
  assert.deepEqual(errores, []);
  await contexto.close();
});
