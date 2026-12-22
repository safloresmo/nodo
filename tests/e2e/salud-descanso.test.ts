import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("Salud: tras añadir una serie corre el descanso, se puede sumar tiempo, omitir y dejar sin descanso", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("descanso"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  await accion(page, "salud.crear_salud", { espacio: await espacioPersonal(page), motivo: "mi salud" });
  await page.goto("/");
  await page.getByRole("button", { name: "Captura rápida" }).click();
  await page.getByRole("button", { name: "Registrar un entrenamiento" }).click();
  const e = page.getByRole("dialog", { name: "Entrenamiento" });
  await e.getByLabel("Kilos de la serie 1").fill("60");
  await e.getByLabel("Repeticiones de la serie 1").fill("8");

  await e.getByRole("button", { name: "120 s" }).click();
  await e.getByRole("button", { name: "Otra igual" }).click();
  const cuenta = e.getByRole("timer", { name: "Descanso" });
  await cuenta.waitFor();
  assert.match((await cuenta.textContent()) ?? "", /^[12]:\d\d$/);
  // no mueve el foco ni impide capturar la serie siguiente
  await e.getByLabel("Kilos de la serie 2").fill("62");
  assert.equal(await e.getByLabel("Kilos de la serie 2").inputValue(), "62");
  await e.getByRole("button", { name: "+30 s" }).click();
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/descanso.png` });
  await e.getByRole("button", { name: "Omitir" }).click();
  await cuenta.waitFor({ state: "detached" });

  // «Sin descanso» se recuerda al volver a abrir la hoja
  await e.getByRole("button", { name: "Sin descanso" }).click();
  await e.getByRole("button", { name: "Otra igual" }).click();
  assert.equal(await cuenta.count(), 0);
  await page.reload();
  await page.getByRole("button", { name: "Captura rápida" }).click();
  await page.getByRole("button", { name: "Registrar un entrenamiento" }).click();
  assert.equal(await page.getByRole("dialog", { name: "Entrenamiento" }).getByRole("button", { name: "Sin descanso" }).getAttribute("aria-pressed"), "true");
});
