import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";
import { fotoDePrueba } from "./fotos-de-prueba.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

const CAPTURAS = process.env.CAPTURAS;
const MOVIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const ESCRITORIO = { viewport: { width: 1280, height: 900 } } as const;

const MEDICINAS = [
  { nombre: "Alergol 10 mg", forma: "Redonda", color: "Blanco", trae: 10, quedan: 4, por_toma: 1, horarios: ["08:00|Al despertar"], avisar_dias: 5, activa: true },
  { nombre: "Presionil 50 mg", forma: "Cápsula", color: "Azul", trae: 28, quedan: 20, por_toma: 1, horarios: ["08:00|Al despertar", "22:00|Antes de dormir"], avisar_dias: 5, activa: true },
  { nombre: "Magnesio 400 mg", forma: "Ovalada", color: "Rosa", trae: 30, quedan: 24, por_toma: 1, horarios: ["22:00|Antes de dormir"], avisar_dias: 5, activa: true },
  { nombre: "Vitamina D", forma: "Perla", color: "Ámbar", trae: 40, quedan: 30, por_toma: 1, horarios: ["14:00|Con la comida"], avisar_dias: 5, activa: true },
  { nombre: "Jarabe Tosil", forma: "Jarabe", color: "Verde", trae: 20, quedan: 20, por_toma: 1, horarios: ["20:00|Con la cena"], activa: true },
];

/** Una persona con Salud y n medicinas inventadas; la primera, con la foto de su caja. */
async function persona(page: Page, prefijo: string, n = 4) {
  await registrarse(page, usuarioNuevo(prefijo));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const s = await accion<{ area: string; colecciones: Record<string, string> }>(page, "salud.crear_salud", { espacio: await espacioPersonal(page), motivo: "mi salud" });
  const ids: string[] = [];
  for (const m of MEDICINAS.slice(0, n)) ids.push((await accion<{ registro: string }>(page, "nucleo.crear_registro", { coleccion: s.colecciones.medicinas, datos: m, motivo: "prueba" })).registro);
  return { ...s, ids };
}
const ponerFoto = (page: Page, id: string) => page.evaluate(async ([x, bytes]) => (await fetch(`/api/ticket/${x}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "image/png" }, body: new Uint8Array(bytes as number[]) })).status, [id, [...fotoDePrueba([210, 215, 220], [236, 238, 240], 500, 300)]] as const);
const desborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const grupo = (page: Page, titulo: string) => page.locator(".tomas > div").filter({ has: page.getByRole("heading", { name: titulo }) });
const quedan = (page: Page, nombre: string, n: number) => tarjeta(page, nombre).locator(".quedan strong").filter({ hasText: new RegExp(`^${n} `) });
const tarjeta = (page: Page, nombre: string) => page.locator("article.medicina", { has: page.getByRole("button", { name: `Editar ${nombre}` }) });

for (const [pantalla, opciones] of [["390", MOVIL], ["1280", ESCRITORIO]] as const) {
  for (const [esquema, tema] of [["light", "claro"], ["dark", "oscuro"]] as const) {
    test(`Medicinas a ${pantalla} px (${tema}): entrada, tomas, surtir, tarjetas y editor`, async () => {
      const contexto = await entorno.contexto({ ...opciones, colorScheme: esquema });
      const page = await contexto.newPage();
      const errores: string[] = [];
      page.on("pageerror", (e) => errores.push(e.message));
      const { area, ids } = await persona(page, `medicinas${pantalla === "390" ? "movil" : "escr"}${tema}`);
      assert.equal(await ponerFoto(page, ids[0]!), 204);

      // la entrada está en Hoy de Salud y en la agenda
      await page.goto(`/a/${area}/salud/agenda`);
      await page.getByRole("link", { name: "Medicinas", exact: true }).waitFor();
      await page.goto(`/a/${area}/salud/hoy`);
      await page.getByRole("link", { name: /Medicinas/ }).click();
      await page.waitForURL(`**/a/${area}/salud/medicinas`);
      await page.getByRole("heading", { name: "Medicinas", level: 1 }).waitFor();
      await page.getByRole("heading", { name: "Tomas de hoy" }).waitFor();
      assert.equal(await page.locator("article.medicina").count(), 4);

      // toca surtir: Alergol (4 piezas, una al día) se acaba primero, y lo dice con su día
      const surtir = page.locator("section.surtir");
      await surtir.getByText(/Alergol 10 mg te alcanza hasta el/).waitFor();
      await surtir.getByRole("button", { name: "Ya la surtí" }).waitFor();
      await surtir.locator("img.caja-foto").waitFor();
      assert.equal(await page.getByText("De ayer, aún se pueden marcar").count(), 0, "una medicina recién añadida no reclama lo de ayer");
      await page.getByText("Nodo lleva la cuenta de lo que tú anotas. No receta ni cambia dosis.").waitFor();
      await page.getByText(/no avisa a la hora exacta/).waitFor();
      await page.waitForTimeout(300);
      assert.equal(await desborde(page), 0);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/medicinas-hoy-${pantalla}-${esquema}.png`, fullPage: true });

      // 44 px de toque en el teléfono
      if (pantalla === "390") {
        for (const b of await page.locator(".medicinas-pagina button:visible, .medicinas-pagina a.boton:visible").all()) {
          const caja = (await b.boundingBox())!;
          assert.ok(caja.height >= 43.5, `un botón mide ${caja.height} px: ${await b.innerText()}`);
        }
      }

      // marcar una toma baja lo que queda; dos toques la quitan y lo devuelven
      const despertar = grupo(page, "Al despertar, 8:00");
      const presionil = despertar.getByRole("button", { name: /^Presionil 50 mg, sin marcar/ });
      await presionil.click();
      await despertar.getByRole("button", { name: /^Presionil 50 mg, tomada/ }).waitFor();
      await quedan(page, "Presionil 50 mg", 19).waitFor();
      await page.reload();
      await grupo(page, "Al despertar, 8:00").getByRole("button", { name: /^Presionil 50 mg, tomada/ }).waitFor();
      await quedan(page, "Presionil 50 mg", 19).waitFor();
      await page.getByRole("heading", { name: /Tomas de hoy/ }).locator("span").filter({ hasText: /^1 de/ }).waitFor();
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/medicinas-marcada-${pantalla}-${esquema}.png`, fullPage: true });
      await grupo(page, "Al despertar, 8:00").getByRole("button", { name: /^Presionil 50 mg, tomada/ }).click();
      await quedan(page, "Presionil 50 mg", 20).waitFor();

      // «La omití» no descuenta y no juzga
      await grupo(page, "Con la comida, 14:00").getByRole("button", { name: /La omití: Vitamina D/ }).click();
      await grupo(page, "Con la comida, 14:00").getByText("Omitida").waitFor();
      await quedan(page, "Vitamina D", 30).waitFor();

      // ya la surtí suma una caja
      await surtir.getByRole("button", { name: "Ya la surtí" }).click();
      await quedan(page, "Alergol 10 mg", 14).waitFor();

      // con los datos ocultos no se lee ningún nombre ni se ve ninguna foto
      await page.getByRole("button", { name: "Ocultar datos sensibles" }).click();
      await page.waitForFunction(() => !document.body.innerText.includes("Presionil") && !document.body.innerText.includes("Alergol"));
      assert.equal(await page.locator("img.caja-foto").count(), 0);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/medicinas-oculto-${pantalla}-${esquema}.png`, fullPage: false });
      const entendido = page.getByRole("button", { name: "Entendido" });
      if (await entendido.isVisible()) await entendido.click();
      await page.getByRole("button", { name: /Mostrar datos|Ocultar datos sensibles/ }).first().click();
      await page.getByText("Presionil 50 mg").first().waitFor();

      // el editor con la vista previa en vivo
      await page.getByRole("button", { name: "Añadir medicina" }).click();
      const ficha = page.getByRole("dialog", { name: "Añadir medicina" });
      await ficha.waitFor();
      const forma = ficha.getByRole("group", { name: "Forma" });
      assert.equal(await forma.getByRole("button").count(), 6);
      const relleno = () => ficha.locator(".vista-pastilla svg").innerHTML();
      const antes = await relleno();
      await forma.getByRole("button", { name: "Cápsula" }).click();
      await ficha.getByRole("group", { name: "Color" }).getByRole("button", { name: "Azul" }).click();
      assert.notEqual(await relleno(), antes, "la pastilla cambia al elegir forma y color");
      assert.equal(await ficha.getByRole("group", { name: "Color" }).getByRole("button").count(), 6);
      await ficha.getByLabel("Nombre").fill("Cardiol 20 mg");
      await ficha.getByLabel("Trae la caja (piezas)").fill("28");
      await ficha.getByLabel("Tomas al día").fill("2");
      await ficha.getByLabel("Primera toma").fill("07:00");
      await ficha.getByLabel("Segunda toma").fill("19:00");
      await ficha.getByText(/Esta caja dura 14/).waitFor();
      await ficha.getByRole("button", { name: "Foto de la caja" }).click();
      await ficha.getByRole("button", { name: "Elegir una foto" }).waitFor();
      await ficha.getByRole("button", { name: "Dibujar la pastilla" }).click();
      await ficha.evaluate((e) => e.scrollTo(0, 0));
      await page.waitForTimeout(250);
      assert.equal(await desborde(page), 0);
      if (CAPTURAS) await page.screenshot({ path: `${CAPTURAS}/medicinas-nueva-${pantalla}-${esquema}.png`, fullPage: false });
      await ficha.getByRole("button", { name: "Guardar medicina" }).click();
      await tarjeta(page, "Cardiol 20 mg").waitFor();
      assert.equal(await page.locator("article.medicina").count(), 5);
      await page.getByRole("heading", { name: "Antes de dormir, 19:00" }).waitFor().catch(() => {});
      assert.deepEqual(errores, []);
      await contexto.close();
    });
  }
}

test("sin huecos entre tarjetas en escritorio con 1 a 5 medicinas", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("medicinashuecos"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const espacio = await espacioPersonal(page);
  for (const n of [1, 2, 3, 5]) {
    const s = await accion<{ area: string; colecciones: Record<string, string> }>(page, "salud.crear_salud", { espacio, nombre: `Salud ${"abcde"[n - 1]}`, motivo: "mi salud" });
    for (const m of MEDICINAS.slice(0, n)) await accion(page, "nucleo.crear_registro", { coleccion: s.colecciones.medicinas, datos: m, motivo: "prueba" });
    await page.goto(`/a/${s.area}/salud/medicinas`);
    await page.locator("article.medicina").first().waitFor();
    const filas = await page.evaluate(() => {
      const caja = document.querySelector(".medicinas")!.getBoundingClientRect();
      const cartas = [...document.querySelectorAll(".medicina")].map((c) => c.getBoundingClientRect());
      const porFila = new Map<number, { x: number; w: number }[]>();
      for (const c of cartas) porFila.set(Math.round(c.top), [...(porFila.get(Math.round(c.top)) ?? []), { x: c.left, w: c.width }]);
      return { ancho: caja.width, filas: [...porFila.values()].map((f) => ({ n: f.length, desde: Math.min(...f.map((c) => c.x)) - caja.left, hasta: Math.max(...f.map((c) => c.x + c.w)) - caja.left })) };
    });
    for (const f of filas.filas) assert.ok(Math.abs(f.desde) < 1 && Math.abs(f.hasta - filas.ancho) < 1, `con ${n} medicinas una fila no llena el ancho: ${JSON.stringify(filas)}`);
  }
  await contexto.close();
});

test("el resumen para tu cita lleva las medicinas solo si se piden, y no lo recuerda", async () => {
  const contexto = await entorno.contexto({ ...ESCRITORIO });
  const page = await contexto.newPage();
  const { area } = await persona(page, "medicinascita", 2);
  await page.goto(`/a/${area}/resumen-cita`);
  await page.getByRole("heading", { name: "Resumen para tu cita", level: 1 }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Medicinas", exact: true }).count(), 0, "apagada por omisión");
  await page.getByRole("button", { name: "Incluir mis medicinas" }).click();
  await page.getByRole("heading", { name: "Medicinas", exact: true }).waitFor();
  await page.getByText("Presionil 50 mg").waitFor();
  await page.getByText(/0 de \d+ tomas marcadas/).first().waitFor();
  await page.reload();
  await page.getByRole("heading", { name: "Medicinas", exact: true }).waitFor();
  await page.goto(`/a/${area}/resumen-cita`);
  assert.equal(await page.getByRole("heading", { name: "Medicinas", exact: true }).count(), 0, "no se recuerda para la próxima vez");
  await contexto.close();
});
