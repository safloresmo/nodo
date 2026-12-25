import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Los tableros de Trabajo no ofrecen «Añadir» donde no hay colección que llenar.

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("Trabajo, Horas y pago: «Periodos de pago» sale de los turnos y no tiene botón Añadir", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("trab"));
  await page.waitForURL("**/");
  const t = await accion(page, "trabajo.crear_trabajo", { espacio: await espacioPersonal(page), nombre: "Trabajo", partes: ["turnos"], motivo: "prueba" });
  await accion(page, "trabajo.definir_empleo", { area: t.area, nombre: "Restaurante", moneda: "MXN", periodo_pago: "Semanal", motivo: "prueba" });
  // dos días atrás en la hora de México (la de la app): así el turno ya terminó a cualquier hora y en cualquier zona
  await accion(page, "trabajo.registrar_turno", { area: t.area, fecha: new Date(Date.now() - 2 * 86_400_000).toLocaleDateString("sv", { timeZone: "America/Mexico_City" }), entrada: "14:00", salida: "21:30", motivo: "prueba" });
  await page.goto(`/a/${t.area}`);
  await page.locator("nav[aria-label='Tableros']").getByRole("link", { name: "Horas y pago" }).click();
  const periodos = page.locator("section", { has: page.getByRole("heading", { name: "Periodos de pago" }) }).first();
  await periodos.waitFor();
  assert.equal(await periodos.getByRole("button", { name: "Añadir" }).count(), 0, "«Periodos de pago» ofrece Añadir pero no es una colección");
  await ctx.close();
});
