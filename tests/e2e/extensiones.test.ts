import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, delMenu, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const COCHE = {
  colecciones: {
    coches: { nombre: "Coches", campos: { nombre: { tipo: "texto", requerido: true, etiqueta: "Nombre" }, placas: { tipo: "texto", etiqueta: "Placas" } } },
    servicios: {
      nombre: "Servicios",
      campos: { coche: { tipo: "relacion", coleccion: "coches", etiqueta: "Coche" }, fecha: { tipo: "fecha", requerido: true, etiqueta: "Fecha" }, costo: { tipo: "dinero", moneda: "MXN", etiqueta: "Costo" } },
    },
  },
  tableros: [{ nombre: "Mi coche", bloques: [{ id: "gasto", tipo: "cifra", opciones: { coleccion: "servicios", operacion: "suma", campo: "costo", titulo: "Gastado" } }] }],
};

const nuevaCuenta = async (prefijo: string, opciones?: Parameters<Entorno["contexto"]>[0]) => {
  const contexto = await entorno.contexto(opciones);
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo(prefijo));
  await page.waitForURL("**/");
  return { contexto, page, personal: await espacioPersonal(page) };
};
const cuantasAreas = async (page: Page) => (await accion<{ areas: unknown[] }>(page, "nucleo.listar_areas", {})).areas.length;
const llamar = async (token: string, ruta: string, entrada: unknown) => {
  const res = await fetch(`${entorno.url}/api/v1/acciones/${ruta}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(entrada) });
  return { status: res.status, cuerpo: (await res.json()) as any };
};

test("exportar un área como plantilla, instalarla desde el archivo en otro espacio con vista previa y que quede igual", async () => {
  const { contexto, page, personal } = await nuevaCuenta("ana");
  const casa = (await accion<{ espacio: string }>(page, "nucleo.crear_espacio", { nombre: "Casa" })).espacio;
  const { area } = await accion<{ area: string }>(page, "nucleo.armar_area", { espacio: personal, nombre: "Coche", definicion: COCHE, motivo: "prueba" });

  await page.goto(`/a/${area}`);
  await delMenu(page, "Guardar como plantilla");
  const ficha = page.getByRole("dialog");
  const descarga = page.waitForEvent("download");
  await ficha.getByRole("button", { name: "Descargar plantilla" }).click();
  const bajado = await descarga;
  assert.equal(bajado.suggestedFilename(), "coche.nodo.json");
  const carpeta = await mkdtemp(join(tmpdir(), "nodo-ext-"));
  const ruta = join(carpeta, "coche.nodo.json");
  await bajado.saveAs(ruta);
  await ficha.getByText("Se descargó").waitFor();
  const archivo = JSON.parse(await readFile(ruta, "utf8"));
  assert.equal(archivo.formato, "nodo-plantilla");
  assert.doesNotMatch(JSON.stringify(archivo), /[0-9a-f]{8}-[0-9a-f]{4}-/, "el archivo no lleva ningún id");
  await ficha.getByRole("button", { name: "Listo" }).click();

  // la sección Extensiones: plantillas de Nodo y el camino a instalar
  await page.goto("/integraciones/extensiones");
  await page.getByRole("heading", { name: "Extensiones", level: 1 }).waitFor();
  await page.getByRole("button", { name: "Instalar desde un archivo" }).click();
  const hoja = page.getByRole("dialog");
  await hoja.getByLabel("Archivo de plantilla").setInputFiles(ruta);
  await hoja.getByLabel("Espacio").selectOption({ label: "Casa" });
  const previa = hoja.getByRole("region", { name: "Lo que creará Coche" });
  await previa.getByText("2 colecciones, 1 tablero, sin registros").waitFor();
  await previa.getByText("Servicios").waitFor();
  await previa.getByText("Mi coche").waitFor();
  assert.equal(await cuantasAreas(page), 1, "el ensayo no creó nada");
  await hoja.getByRole("button", { name: "Crear área" }).click();
  await page.waitForURL(/\/a\/[^/]+$/);
  const nueva = page.url().split("/a/")[1]!;

  const original = await accion<{ definicion: unknown }>(page, "nucleo.exportar_area", { area });
  const copia = await accion<{ definicion: unknown }>(page, "nucleo.exportar_area", { area: nueva });
  assert.deepEqual(copia.definicion, original.definicion, "el área instalada queda igual");
  const { areas } = await accion<{ areas: { area: string; espacio_id: string }[] }>(page, "nucleo.listar_areas", {});
  assert.equal(areas.find((a) => a.area === nueva)!.espacio_id, casa);

  // lo instalado queda a mano en esta sesión
  await page.getByRole("link", { name: "Integraciones", exact: true }).click();
  await page.getByRole("link", { name: /^Aplicaciones/ }).click();
  await page.getByRole("link", { name: /^Extensiones/ }).click();
  await page.getByText("De un archivo", { exact: true }).waitFor();
  await contexto.close();
});

test("un archivo con errores muestra todos juntos y no crea nada; uno enorme o roto se rechaza", async () => {
  const { contexto, page } = await nuevaCuenta("beto");
  const antes = await cuantasAreas(page);
  await page.goto("/integraciones/extensiones");
  await page.getByRole("button", { name: "Instalar desde un archivo" }).click();
  const hoja = page.getByRole("dialog");
  const archivo = hoja.getByLabel("Archivo de plantilla");

  const roto = { colecciones: { a: { campos: { x: { tipo: "relacion", coleccion: "fantasma" } } }, b: { campos: { y: { tipo: "inventado" } } } }, tableros: [{ nombre: "T", bloques: [{ id: "g", tipo: "cifra", opciones: { coleccion: "a", operacion: "suma", campo: "noexiste" } }] }] };
  await archivo.setInputFiles({ name: "errores.nodo.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ nombre: "<img src=x onerror=alert(1)>", definicion: roto })) });
  const problemas = hoja.getByRole("region", { name: /Problemas de/ });
  await problemas.waitFor();
  assert.ok((await problemas.locator("li").count()) >= 2, "se ven varios problemas juntos");
  await problemas.getByText("fantasma", { exact: false }).first().waitFor();
  assert.equal(await hoja.locator("img").count(), 0, "el nombre del archivo se pinta como texto");
  assert.equal(await hoja.getByRole("button", { name: "Crear área" }).isDisabled(), true);
  assert.equal(await cuantasAreas(page), antes, "no se creó nada");

  await archivo.setInputFiles({ name: "grande.json", mimeType: "application/json", buffer: Buffer.alloc(300_000, "a") });
  await hoja.getByText("el tope es 256 KB", { exact: false }).waitFor();
  await archivo.setInputFiles({ name: "roto.json", mimeType: "application/json", buffer: Buffer.from("{no es json") });
  await hoja.getByText("no es JSON válido", { exact: false }).waitFor();
  assert.equal(await cuantasAreas(page), antes);
  await contexto.close();
});

test("el permiso de crear áreas: una llave sin él no crea, con él sí, y se da y se quita después", async () => {
  const { contexto, page, personal } = await nuevaCuenta("carla");
  const { area } = await accion<{ area: string }>(page, "nucleo.crear_area", { espacio: personal, nombre: "Casa", motivo: "prueba" });
  const antes = await cuantasAreas(page);

  async function nuevaLlave(nombre: string, conPermiso: boolean): Promise<string> {
    await page.goto("/integraciones");
    await page.getByRole("button", { name: "Crear llave" }).click();
    const ficha = page.getByRole("dialog");
    await ficha.getByLabel("Nombre").fill(nombre);
    await ficha.getByLabel("Casa · ").selectOption("definicion");
    await ficha.getByText("Más opciones").click();
    const interruptor = ficha.getByRole("switch", { name: /Puede crear áreas en/ });
    assert.equal(await interruptor.isChecked(), false, "apagado por omisión");
    await ficha.getByText("no le da acceso a las áreas que ya existen", { exact: false }).waitFor();
    if (conPermiso) await interruptor.check();
    await ficha.getByRole("button", { name: "Crear llave" }).click();
    const token = await page.getByLabel(`Llave «${nombre}»`).inputValue();
    await page.getByRole("button", { name: "Ya la guardé" }).click();
    return token;
  }
  const armar = (token: string, nombre: string) => llamar(token, "nucleo.armar_area", { espacio: personal, nombre, definicion: { colecciones: { lista: { campos: { cosa: { tipo: "texto" } } } } }, motivo: "prueba" });

  const sin = await nuevaLlave("sin-permiso", false);
  const con = await nuevaLlave("con-permiso", true);

  const rechazada = await armar(sin, "No debe");
  assert.ok([403, 404].includes(rechazada.status), `sin el permiso: ${rechazada.status} ${JSON.stringify(rechazada.cuerpo)}`);
  assert.equal(await cuantasAreas(page), antes, "no creó nada");
  const hecha = await armar(con, "Sí puede");
  assert.equal(hecha.status, 200, JSON.stringify(hecha.cuerpo));
  assert.equal(await cuantasAreas(page), antes + 1);

  // darlo y quitarlo después, desde la página de la llave
  async function cambiarPermiso(nombre: string, dar: boolean) {
    await page.goto("/integraciones/llaves");
    await page.getByRole("link", { name: `Abrir «${nombre}»` }).click();
    await page.getByText("Más opciones").click();
    const interruptor = page.getByRole("switch", { name: /Puede crear áreas en/ });
    if (dar) await interruptor.check();
    else await interruptor.uncheck();
    await Promise.all([page.waitForResponse((r) => r.url().includes("/acciones/nucleo.editar_llave") && r.ok()), page.getByRole("button", { name: "Guardar", exact: true }).click()]);
  }
  await cambiarPermiso("sin-permiso", true);
  assert.equal((await armar(sin, "Ahora sí")).status, 200);
  await cambiarPermiso("con-permiso", false);
  const quitada = await armar(con, "Ya no");
  assert.ok([403, 404].includes(quitada.status), `quitado: ${quitada.status}`);
  void area;
  await contexto.close();
});

test("restaurar un tablero y una colección archivados desde el área", async () => {
  const { contexto, page, personal } = await nuevaCuenta("dora");
  const { area } = await accion<{ area: string }>(page, "nucleo.armar_area", { espacio: personal, nombre: "Taller", definicion: { ...COCHE, tableros: [{ nombre: "Uno", bloques: [] }] }, motivo: "prueba" });
  const dos = await accion<{ tablero: string; version: number }>(page, "nucleo.crear_tablero", { area, nombre: "Dos", definicion: { bloques: [] }, motivo: "prueba" });
  await accion(page, "nucleo.archivar_tablero", { tablero: dos.tablero, version: dos.version, motivo: "prueba" });
  const { colecciones } = await accion<{ colecciones: { coleccion: string; clave: string; version: number }[] }>(page, "nucleo.listar_colecciones", { area });
  const servicios = colecciones.find((c) => c.clave === "servicios")!;
  await accion(page, "nucleo.archivar_coleccion", { coleccion: servicios.coleccion, version: servicios.version, motivo: "prueba" });

  await page.goto(`/a/${area}`);
  await delMenu(page, "Archivados");
  const ficha = page.getByRole("dialog");
  await ficha.getByRole("button", { name: "Restaurar el tablero Dos" }).click();
  await page.getByText("«Dos» volvió al área.").waitFor();
  await ficha.getByRole("button", { name: "Restaurar la colección Servicios" }).click();
  await page.getByText("«Servicios» volvió al área.").waitFor();
  await ficha.getByText("No hay tableros archivados.").waitFor();
  await ficha.getByText("No hay colecciones archivadas.").waitFor();
  const { tableros } = await accion<{ tableros: { nombre: string; archivado: boolean }[] }>(page, "nucleo.listar_tableros", { area });
  assert.deepEqual(tableros.map((t) => t.nombre).sort(), ["Dos", "Uno"]);
  const vivas = await accion<{ colecciones: { clave: string }[] }>(page, "nucleo.listar_colecciones", { area });
  assert.ok(vivas.colecciones.some((c) => c.clave === "servicios"));
  await contexto.close();
});

test("lo que una llave hizo con las definiciones se ve y se deshace", async () => {
  const { contexto, page, personal } = await nuevaCuenta("eva");
  const { area } = await accion<{ area: string }>(page, "nucleo.crear_area", { espacio: personal, nombre: "Casa", motivo: "prueba" });
  const { llave, token } = await accion<{ llave: string; token: string }>(page, "nucleo.crear_llave", { nombre: "armadora", areas: [{ area, nivel: "definicion" }] });
  const col = await llamar(token, "nucleo.crear_coleccion", { area, clave: "plantas", nombre: "Plantas", campos: { nombre: { tipo: "texto", requerido: true, etiqueta: "Nombre" } }, motivo: "armar las plantas" });
  assert.equal(col.status, 200, JSON.stringify(col.cuerpo));

  await page.goto(`/integraciones/llaves/${llave}`);
  const renglon = page.locator("li.fila", { hasText: "armar las plantas" });
  await renglon.getByText("Colección creada").waitFor();
  await renglon.getByRole("button", { name: "Deshacer", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Deshacer", exact: true }).click();
  await page.getByText("Cambio deshecho").waitFor();
  const archivadas = await accion<{ colecciones: { clave: string }[] }>(page, "nucleo.listar_colecciones", { area, archivadas: true });
  assert.deepEqual(archivadas.colecciones.map((c) => c.clave), ["plantas"]);

  // el historial de estructura del área también lo muestra
  await page.goto(`/a/${area}`);
  await delMenu(page, "Cambios de estructura");
  await page.getByRole("dialog").getByText("armar las plantas").first().waitFor();
  await contexto.close();
});

test("en el teléfono las pantallas nuevas caben, con campos de 16 px y controles de 44 px", async () => {
  const { contexto, page, personal } = await nuevaCuenta("fer", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const { area } = await accion<{ area: string }>(page, "nucleo.armar_area", { espacio: personal, nombre: "Coche", definicion: COCHE, motivo: "prueba" });
  const medir = () =>
    page.evaluate(() => {
      const d = document.querySelector("dialog[open]");
      const alto = (e: Element) => e.getBoundingClientRect().height;
      return {
        desborda: document.documentElement.scrollWidth > window.innerWidth || (d ? d.scrollWidth > d.clientWidth : false),
        letra: [...document.querySelectorAll("dialog[open] input:not([type=checkbox]):not([type=radio]):not([type=file]), dialog[open] select")].map((e) => parseFloat(getComputedStyle(e).fontSize)),
        controles: [...document.querySelectorAll("dialog[open] .acciones button, dialog[open] .interruptor, dialog[open] .opcion-plantilla")].map(alto),
      };
    });
  const bien = (m: Awaited<ReturnType<typeof medir>>, donde: string) => {
    assert.equal(m.desborda, false, `${donde} desborda`);
    assert.ok(m.letra.every((f) => f >= 16), `${donde}: letra de ${m.letra.join(", ")} px`);
    assert.ok(m.controles.every((h) => h >= 44), `${donde}: controles de ${m.controles.join(", ")} px`);
  };

  await page.goto("/integraciones");
  await page.getByRole("button", { name: "Crear llave" }).click();
  await page.getByRole("dialog").getByText("Más opciones").click();
  await page.getByRole("dialog").getByRole("switch").first().waitFor();
  bien(await medir(), "nueva llave");
  await page.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click();

  const carpeta = await mkdtemp(join(tmpdir(), "nodo-ext-"));
  const ruta = join(carpeta, "coche.nodo.json");
  await writeFile(ruta, JSON.stringify({ formato: "nodo-plantilla", nombre: "Coche", definicion: COCHE }));
  await page.goto("/integraciones/extensiones");
  await page.getByRole("button", { name: "Instalar desde un archivo" }).click();
  await page.getByRole("dialog").getByLabel("Archivo de plantilla").setInputFiles(ruta);
  await page.getByRole("dialog").getByRole("region", { name: "Lo que creará Coche" }).waitFor();
  bien(await medir(), "instalar desde archivo");
  await page.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click();

  await page.goto(`/a/${area}`);
  await page.locator("summary[aria-label='Más opciones del área']").click();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, "el menú abierto desborda");
  await page.getByRole("button", { name: "Archivados", exact: true }).click();
  await page.getByRole("dialog").getByText("No hay tableros archivados.").waitFor();
  bien(await medir(), "archivados");
  await contexto.close();
});

test("el editor de tableros muestra una vista previa del bloque con datos reales sin guardar nada", async () => {
  const { contexto, page, personal } = await nuevaCuenta("gus");
  const { area, colecciones } = await accion<{ area: string; colecciones: Record<string, string> }>(page, "nucleo.armar_area", { espacio: personal, nombre: "Coche", definicion: COCHE, motivo: "prueba" });
  await accion(page, "nucleo.crear_registro", { coleccion: colecciones.servicios, datos: { fecha: "2026-12-01", costo: 25000 }, motivo: "prueba", unidad: "centavos" });

  await page.goto(`/a/${area}`);
  await delMenu(page, "Editar tablero");
  await page.getByRole("button", { name: "Añadir bloque" }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByRole("button", { name: /^Cifra/ }).click();
  await ficha.getByRole("combobox", { name: /^Colección/ }).selectOption({ label: "Servicios" });
  await ficha.getByLabel("Título (opcional)").fill("Total del coche");
  await ficha.getByLabel("Qué se calcula").selectOption("suma");
  await ficha.getByRole("combobox", { name: /^Campo/ }).selectOption({ label: "Costo" });
  await ficha.getByRole("button", { name: "Vista previa" }).click();
  const previa = ficha.getByRole("region", { name: "Vista previa del bloque" });
  await previa.getByText("$250.00").waitFor();
  const { tableros } = await accion<{ tableros: { tablero: string }[] }>(page, "nucleo.listar_tableros", { area });
  const guardado = await accion<{ definicion: { bloques: unknown[] } }>(page, "nucleo.ver_tablero", { tablero: tableros[0]!.tablero });
  assert.equal(guardado.definicion.bloques.length, 1, "la vista previa no guardó el bloque");
  await contexto.close();
});
