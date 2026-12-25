import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { AHORA, ESCRITORIO, TELEFONO, captura, contextoYPagina, revisarPantalla } from "./auto-datos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar({ ahora: AHORA });
});
after(() => entorno?.parar());

const motivo = "prueba";
const NOMBRES = ["Luna", "Misu", "Kiwi", "Nube", "Fresa", "Copo"];
const ESPECIES = ["Perro", "Gato", "Ave", "Conejo", "Roedor", "Reptil"];

async function area(page: Page, mascotas = 2): Promise<string> {
  await registrarse(page, usuarioNuevo("mascotas"));
  await page.waitForURL("**/");
  const { area } = await accion<{ area: string }>(page, "mascotas.crear_mascotas", { espacio: await espacioPersonal(page), nombre: "Mascotas", motivo });
  for (let i = 0; i < mascotas; i++) await accion(page, "mascotas.definir_mascota", { area, nombre: NOMBRES[i], especie: ESPECIES[i], color: "Arena", nacimiento: "2023-04-12", motivo });
  return area;
}

const nivelDelPlato = (page: Page, nombre: string) => page.locator(`article[data-mascota] >> text=${nombre}`).first().evaluate((h) => Number(h.closest("article")!.querySelector(".m-comida")?.getAttribute("height") ?? "0"));

// El resumen cuenta desde el día real: las fechas van relativas a hoy (México) para que la prueba no dependa de cuándo corre.
const diaMx = (dias: number) => {
  const hoy = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date());
  return new Date(Date.parse(`${hoy}T12:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);
};

test("el plato de la portada baja con el alimento que queda y la frase dice lo que toca", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  const a = await area(page);
  const siguiente = diaMx(4);
  const frase = `A Luna le toca vacuna el ${new Date(`${siguiente}T12:00:00Z`).toLocaleDateString("es-MX", { weekday: "long", timeZone: "UTC" })}.`;
  await accion(page, "mascotas.anotar_cuidado", { area: a, mascota: "Luna", que: "Vacuna", nombre: "Rabia", siguiente, motivo });
  await accion(page, "mascotas.abrir_alimento", { area: a, mascota: "Luna", nombre: "Croquetas", costal_kg: 15, gramos_dia: 250, abierto: diaMx(-10), costo: "900.00", motivo });
  await accion(page, "mascotas.abrir_alimento", { area: a, mascota: "Misu", nombre: "Croquetas", costal_kg: 3, gramos_dia: 100, abierto: diaMx(-20), motivo });
  await page.goto(`/a/${a}`);
  await page.getByText(frase).waitFor();
  const luna = await nivelDelPlato(page, "Luna");
  const misu = await nivelDelPlato(page, "Misu");
  assert.ok(luna > misu && misu > 0, `el plato de Luna (${luna}) tiene más que el de Misu (${misu})`);
  // cambiar el dato cambia el dibujo: con otro costal, el plato de Misu vuelve a llenarse
  await accion(page, "mascotas.abrir_alimento", { area: a, mascota: "Misu", nombre: "Croquetas", costal_kg: 3, gramos_dia: 100, abierto: diaMx(0), motivo });
  await page.reload();
  await page.getByText(frase).waitFor();
  assert.ok((await nivelDelPlato(page, "Misu")) > misu);
  await captura(page, "mascotas-portada-1280-claro");
  await contexto.close();
});

test("en teléfono nada se sale, en portada y en ficha", async () => {
  const contexto = await entorno.contexto({ ...TELEFONO });
  const page = await contexto.newPage();
  const a = await area(page);
  await accion(page, "mascotas.abrir_alimento", { area: a, mascota: "Luna", nombre: "Croquetas de la marca más larga que se encuentra", costal_kg: 15, gramos_dia: 250, abierto: "2026-12-12", motivo });
  await page.goto(`/a/${a}`);
  await page.getByRole("link", { name: "Luna" }).waitFor();
  assert.deepEqual(await revisarPantalla(page, { telefono: true }), []);
  await captura(page, "mascotas-portada-390-claro");
  await page.getByRole("link", { name: "Luna" }).click();
  await page.getByRole("heading", { name: "Luna" }).waitFor();
  assert.deepEqual(await revisarPantalla(page, { telefono: true }), []);
  await captura(page, "mascotas-ficha-390-claro");
  await contexto.close();
});

test("de una a seis mascotas las tarjetas llenan cada fila sin dejar huecos a 1280 y 1840 px", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  const a = await area(page, 1);
  const medir = () =>
    page.evaluate(() => {
      const caja = document.querySelector(".m-tarjetas")!.getBoundingClientRect();
      const porFila = new Map<number, DOMRect[]>();
      for (const c of document.querySelectorAll("article.m-tarjeta")) {
        const r = c.getBoundingClientRect();
        porFila.set(Math.round(r.top), [...(porFila.get(Math.round(r.top)) ?? []), r]);
      }
      return [...porFila.values()].map((f) => Math.abs(f.reduce((s, c) => s + c.width, 0) + (f.length - 1) * 12 - caja.width));
    });
  for (let n = 1; n <= 6; n++) {
    if (n > 1) await accion(page, "mascotas.definir_mascota", { area: a, nombre: NOMBRES[n - 1], especie: ESPECIES[n - 1], motivo });
    for (const ancho of [1280, 1840]) {
      await page.setViewportSize({ width: ancho, height: 900 });
      await page.goto(`/a/${a}`);
      await page.locator("article.m-tarjeta").nth(n - 1).waitFor();
      assert.equal(await page.locator("article.m-tarjeta").count(), n);
      for (const falta of await medir()) assert.ok(falta <= 2, `con ${n} mascotas a ${ancho} px una fila queda corta por ${falta} px`);
    }
  }
  await contexto.close();
});

test("sin mascotas la portada invita con su dibujo; con «ocultar datos» el costo del año no se ve", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  const a = await area(page, 0);
  await page.goto(`/a/${a}`);
  await page.getByRole("heading", { name: "Añade a tu primera mascota" }).waitFor();
  assert.ok((await page.locator(".m-vacio svg.m-escena").count()) === 1);
  await captura(page, "mascotas-vacio-1280-claro");
  await accion(page, "mascotas.definir_mascota", { area: a, nombre: "Luna", especie: "Perro", motivo });
  await accion(page, "mascotas.anotar_cuidado", { area: a, mascota: "Luna", que: "Baño", fecha: "2026-12-10", costo: "777.00", motivo });
  await page.goto(`/a/${a}`);
  await page.getByText("$777.00").first().waitFor();
  await page.getByRole("button", { name: "Ocultar datos sensibles" }).click();
  await page.waitForTimeout(200);
  assert.equal((await page.content()).includes("777"), false, "con los datos ocultos el costo no está en la página");
  await contexto.close();
});

test("Inicio: la tarjeta de Mascotas pasa de vacía a una y a varias, con su dibujo, y lo atrasado se dice", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  const a = await area(page, 0);
  await page.goto("/");
  const tarjeta = page.getByRole("region", { name: "Mascotas, de un vistazo" });
  await tarjeta.waitFor();
  await tarjeta.getByText("Agrega a tu mascota").waitFor();
  await accion(page, "mascotas.definir_mascota", { area: a, nombre: "Luna", especie: "Perro", color: "Café", motivo });
  await accion(page, "mascotas.anotar_cuidado", { area: a, mascota: "Luna", que: "Baño", siguiente: "2026-12-18", motivo });
  await page.goto("/");
  await tarjeta.getByText(/Baño, Luna: desde hace \d+ días/).waitFor();
  await tarjeta.locator("svg.m-escena").waitFor();
  await accion(page, "mascotas.definir_mascota", { area: a, nombre: "Misu", especie: "Gato", motivo });
  await page.goto("/");
  await tarjeta.getByText("Luna y 1 más").waitFor();
  await tarjeta.locator("svg.m-escena").waitFor();
  await captura(page, "mascotas-inicio-1280-claro");
  await contexto.close();
});
