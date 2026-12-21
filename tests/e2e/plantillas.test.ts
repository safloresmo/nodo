import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("una cuenta nueva elige una plantilla, ve lo que trae, la crea con ejemplos y abre su tablero", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("lupe"));

  // el primer paso son las plantillas, a la vista
  await page.getByRole("button", { name: /^Casa/ }).waitFor();
  await page.getByRole("button", { name: /^Salud/ }).waitFor();
  await page.getByRole("button", { name: /^Casa/ }).click();

  const ficha = page.getByRole("dialog");
  const previa = ficha.getByRole("region", { name: "Lo que trae Casa" });
  await previa.waitFor();
  assert.equal(await ficha.getByLabel("Nombre").inputValue(), "Casa");
  await previa.getByText("Lista de compras", { exact: false }).waitFor();
  await previa.getByText("4 colecciones").waitFor();
  await previa.getByText("Hoy en casa").waitFor();
  // otra plantilla cambia la vista previa
  await ficha.getByRole("radio", { name: "Viajes" }).check();
  await ficha.getByRole("region", { name: "Lo que trae Viajes" }).getByText("Presupuesto", { exact: true }).first().waitFor();
  await ficha.getByRole("radio", { name: "Casa" }).check();

  await ficha.getByLabel("Añadir datos de ejemplo").check();
  await ficha.getByRole("button", { name: "Crear área" }).click();
  await page.waitForURL(/\/a\/[^/]+$/);

  const lista = page.getByRole("region", { name: "Lista del súper" });
  await lista.getByRole("button", { name: "Leche (ejemplo)" }).waitFor();
  await page.getByRole("region", { name: "Quehaceres por urgencia" }).getByRole("button", { name: "Sacar la basura (ejemplo)" }).waitFor();

  // el segundo tablero también abre, con su calendario
  await page.getByRole("link", { name: "Vencimientos y despensa" }).click();
  await page.getByRole("region", { name: "Por caducar" }).getByRole("button", { name: "Arroz (ejemplo)" }).waitFor();

  // y por el lado del servidor quedó lo mismo
  const area = page.url().split("/a/")[1]!.split("/")[0]!;
  const { areas } = await accion<{ areas: { area: string; modulo: string; colecciones: { clave: string }[] }[] }>(page, "nucleo.listar_areas", {});
  const casa = areas.find((a) => a.area === area)!;
  assert.equal(casa.modulo, "casa");
  assert.deepEqual(casa.colecciones.map((c) => c.clave), ["despensa", "notas", "quehaceres", "super", "vencimientos"]);
  await contexto.close();
});

test("en el teléfono la hoja de plantillas cabe, con campos de 16 px y controles de 44 px", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("lola"));
  await page.getByRole("button", { name: "Crear mi primera área" }).click();
  const ficha = page.getByRole("dialog");
  await ficha.getByRole("radio", { name: "Estudio" }).waitFor();
  await ficha.getByRole("radio", { name: "Estudio" }).check();
  await ficha.getByRole("region", { name: "Lo que trae Estudio" }).waitFor();

  const medidas = await page.evaluate(() => {
    const d = document.querySelector("dialog")!;
    const alto = (e: Element) => e.getBoundingClientRect().height;
    return {
      desborda: document.documentElement.scrollWidth > window.innerWidth || d.scrollWidth > d.clientWidth,
      letra: parseFloat(getComputedStyle(d.querySelector("input[type=text], input:not([type])")!).fontSize),
      opciones: [...d.querySelectorAll("label.opcion-plantilla")].map(alto),
      botones: [...d.querySelectorAll(".acciones button")].map(alto),
    };
  });
  assert.equal(medidas.desborda, false);
  assert.ok(medidas.letra >= 16, `el campo mide ${medidas.letra} px`);
  assert.ok(medidas.opciones.every((h) => h >= 44), `opciones de ${medidas.opciones.join(", ")} px`);
  assert.ok(medidas.botones.every((h) => h >= 44), `botones de ${medidas.botones.join(", ")} px`);
  await contexto.close();
});
