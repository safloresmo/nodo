import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

/** Lo que se compara de un tablero: cuántas hojas, qué dicen y cuánto ocupan en la rejilla. */
async function rejilla(page: Page, area: string, tablero: string) {
  await page.goto(`/a/${area}/${tablero}`);
  await page.locator(".rejilla-area > section").first().waitFor();
  await page.getByRole("heading", { level: 2 }).first().waitFor();
  return page.locator(".rejilla-area").evaluate((el) =>
    [...el.children].map((hoja) => {
      const estilo = getComputedStyle(hoja);
      return {
        titulo: hoja.querySelector("h2")?.textContent?.trim() ?? "",
        texto: (hoja as HTMLElement).innerText.replace(/\s+/g, " ").trim(),
        columnas: `${estilo.gridColumnStart} / ${estilo.gridColumnEnd}`,
        ancho: Math.round(hoja.getBoundingClientRect().width),
      };
    }),
  );
}

test("un tablero enviado como JSON se ve igual que el armado paso a paso", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("dani"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion(page, "nucleo.crear_area", { espacio, nombre: "Gastos", motivo: "prueba" });
  const { coleccion } = await accion(page, "nucleo.crear_coleccion", {
    area,
    clave: "gastos",
    nombre: "gastos",
    campos: { cosa: { tipo: "texto", requerido: true, etiqueta: "Cosa" }, monto: { tipo: "numero", etiqueta: "Monto" } },
    motivo: "prueba",
  });
  for (const [cosa, monto] of [["leche", 30], ["pan", 20], ["queso", 45]] as const) {
    await accion(page, "nucleo.crear_registro", { coleccion, datos: { cosa, monto }, motivo: "prueba" });
  }

  const bloques = [
    { id: "cuantas", tipo: "cifra", ancho: 4, opciones: { titulo: "Cuántas", coleccion, operacion: "cuenta" } },
    { id: "total", tipo: "cifra", ancho: 8, opciones: { titulo: "Total", coleccion, operacion: "suma", campo: "monto" } },
    { id: "lista", tipo: "lista", ancho: 7, opciones: { titulo: "Compras", coleccion, campos: ["cosa", "monto"], limite: 10 } },
    { id: "meta", tipo: "progreso", ancho: 5, opciones: { titulo: "Meta", coleccion, operacion: "suma", campo: "monto", meta: 200 } },
  ];

  // de golpe, con el JSON entero
  const entero = await accion(page, "nucleo.crear_tablero", { area, nombre: "Entero", definicion: { bloques }, motivo: "prueba" });

  // paso a paso: poner (con y sin ancho), configurar el ancho y mover
  const paso = await accion(page, "nucleo.crear_tablero", { area, nombre: "Paso a paso", definicion: { bloques: [] }, motivo: "prueba" });
  let version: number = paso.version;
  const cambiar = async (entrada: Record<string, unknown>) => {
    const r = await accion(page, "nucleo.cambiar_tablero", { tablero: paso.tablero, version, motivo: "prueba", ...entrada });
    version = r.version;
  };
  await cambiar({ operacion: "poner", bloque: bloques[3] });
  await cambiar({ operacion: "poner", bloque: { id: "lista", tipo: "lista", opciones: bloques[2]!.opciones } });
  await cambiar({ operacion: "configurar", bloque: "lista", ancho: 7 });
  await cambiar({ operacion: "poner", bloque: bloques[1], posicion: 0 });
  await cambiar({ operacion: "poner", bloque: bloques[0], posicion: 0 });
  await cambiar({ operacion: "mover", bloque: "meta", posicion: 3 });

  const a = await rejilla(page, area, entero.tablero);
  const b = await rejilla(page, area, paso.tablero);
  assert.equal(a.length, 4);
  assert.deepEqual(a.map((h) => h.titulo), ["Cuántas", "Total", "Compras", "Meta"]);
  assert.deepEqual(a.map((h) => h.columnas), ["span 4 / auto", "span 8 / auto", "span 7 / auto", "span 5 / auto"]);
  assert.match(a[1]!.texto, /95/);
  assert.deepEqual(b, a);

  const abierto = await accion<{ definicion: { bloques: unknown[] } }>(page, "nucleo.ver_tablero", { tablero: paso.tablero });
  const referencia = await accion<{ definicion: { bloques: unknown[] } }>(page, "nucleo.ver_tablero", { tablero: entero.tablero });
  assert.deepEqual(abierto.definicion, referencia.definicion);
  await contexto.close();
});

test("tocar un evento del calendario abre la ficha de ese registro y se puede cambiar", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 1280, height: 900 } });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("cali"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion(page, "nucleo.crear_area", { espacio, nombre: "Agenda", motivo: "prueba" });
  const { coleccion } = await accion(page, "nucleo.crear_coleccion", {
    area,
    clave: "citas",
    nombre: "citas",
    campos: { titulo: { tipo: "texto", requerido: true, etiqueta: "Título" }, fecha: { tipo: "fecha", requerido: true, etiqueta: "Fecha" } },
    motivo: "prueba",
  });
  // el día 15 cae dentro del mes sin importar la zona horaria de quien mira
  const hoy = new Date();
  const fecha = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, "0")}-${String(hoy.getDate()).padStart(2, "0")}`; // el día elegido al abrir es hoy: su panel trae el botón del evento
  await accion(page, "nucleo.crear_registro", { coleccion, datos: { titulo: "Dentista", fecha }, motivo: "prueba" });
  const { tablero } = await accion(page, "nucleo.crear_tablero", {
    area,
    nombre: "Agenda",
    definicion: { bloques: [{ id: "mes", tipo: "calendario", ancho: 12, opciones: { titulo: "Mes", coleccion, campo_fecha: "fecha", campo_titulo: "titulo", vista: "mes" } }] },
    motivo: "prueba",
  });
  await page.goto(`/a/${area}/${tablero}`);
  await page.getByRole("button", { name: "Dentista" }).first().click();
  const ficha = page.getByRole("dialog");
  await ficha.getByLabel("Título").fill("Dentista a las 5");
  await ficha.getByRole("button", { name: "Guardar" }).click();
  await page.locator(".aviso.ver").getByText("Registro cambiado").waitFor();
  await page.getByRole("button", { name: "Dentista a las 5" }).first().waitFor();
  await contexto.close();
});
