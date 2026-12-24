import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// «Tus lugares» del súper de Casa: quien define la casa añade un lugar y lo usa en un renglón.

const CAPTURAS = process.env.CAPTURAS;
let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("Súper: se añade el lugar «Costco» y un renglón lo usa", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await registrarse(page, usuarioNuevo("lug"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const c = await accion<{ area: string }>(page, "casa.crear_casa", { espacio: await espacioPersonal(page), nombre: "Casa", motivo: "mi casa" });
  await page.goto(`/a/${c.area}`);

  await page.getByRole("button", { name: "Tus lugares" }).click();
  await page.getByLabel("Otro lugar").fill("Costco");
  await page.getByRole("button", { name: "Añadir lugar" }).click();
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/casa-lugares-390.png` });
  await page.getByRole("button", { name: "Guardar lugares" }).click();
  await page.getByRole("button", { name: "Guardar lugares" }).waitFor({ state: "detached" });

  await accion(page, "casa.anadir_al_super", { area: c.area, cosa: "Papel de baño", lugar: "Costco", motivo: "prueba" });
  await page.reload();
  await page.getByText("Papel de baño").waitFor();
  await page.getByText("Costco", { exact: true }).first().waitFor();
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/casa-lugares-renglon-390.png` });
  assert.deepEqual(errores, []);
});
