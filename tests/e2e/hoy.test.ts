import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// El reloj de las acciones va fijo (martes 15 de diciembre, 10:00 en México): nada depende del día en que corra la prueba.
let entorno: Entorno;
before(async () => { entorno = await levantar({ ahora: () => new Date("2026-12-15T16:00:00Z") }); });
after(() => entorno?.parar());

test("en teléfono, Hoy es una línea sin pendientes y, con ellos, un resumen por áreas con su botón", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("hoy"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const espacio = await espacioPersonal(page);
  const casa = await accion(page, "casa.crear_casa", { espacio, motivo: "casa" });
  await page.goto("/");
  // sin nada que decir: una sola línea, sin recuadro, y las áreas vacías dicen en una frase cómo empezar
  await page.getByText("Nada pendiente en tus áreas.").waitFor();
  assert.equal(await page.locator("section.hoy").count(), 0);
  await page.getByText(/Esta casa todavía es de una persona/).waitFor();
  assert.equal(await page.getByText("Aún no hay nada que repartir").count(), 0, "un bloque vacío no ocupa el Inicio");
  assert.ok(casa.area);

  const finanzas = await accion(page, "finanzas.crear_finanzas", { espacio, motivo: "mis finanzas" });
  const cuenta = await accion(page, "nucleo.crear_registro", { coleccion: finanzas.colecciones.cuentas, datos: { nombre: "Nómina", clase: "corriente", moneda: "MXN" }, motivo: "cuenta" });
  await accion(page, "finanzas.saldo_inicial", { area: finanzas.area, cuenta: "Nómina", saldo: "12000.00", motivo: "saldo" });
  for (const [nombre, monto, fecha] of [["Luz", "500.00", "2026-12-15"], ["Agua", "200.00", "2026-12-16"], ["Internet", "600.00", "2026-12-18"]]) {
    await accion(page, "nucleo.crear_registro", { coleccion: finanzas.colecciones.recurrentes, datos: { nombre, monto, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: fecha, cuenta: cuenta.registro, estado: "activo" }, unidad: "pesos", motivo: "cargo" });
  }

  // «Hoy» se pide una sola vez, y la fecha abre la línea con mayúscula, sin coma
  const pedidos: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/acciones/nucleo.hoy")) pedidos.push(r.url()); });
  await page.goto("/");
  const hoy = page.locator("section.hoy");
  await hoy.getByText("Luz").waitFor();
  await hoy.getByText("Martes 15 de diciembre").waitFor();
  assert.equal(await page.getByRole("heading", { name: "Hoy" }).count(), 1, "el título de Hoy sale una sola vez");
  assert.equal(await hoy.getByText("Internet").count(), 0, "lo de dentro de tres días no es de hoy");
  await hoy.getByText("Agua").waitFor();
  await hoy.getByText("Mañana").waitFor();
  assert.equal(pedidos.length, 1, `Hoy se pidió ${pedidos.length} veces`);
  const ancho = await page.evaluate(() => ({ contenido: document.documentElement.scrollWidth, ventana: innerWidth }));
  assert.ok(ancho.contenido <= ancho.ventana, `desbordamiento horizontal: ${ancho.contenido} > ${ancho.ventana}`);

  // cada renglón lleva a su lugar y se alcanza con el teclado
  assert.match((await hoy.getByRole("link", { name: /Luz/ }).getAttribute("href")) ?? "", new RegExp(`/a/${finanzas.area}/vence$`));
  await hoy.getByRole("link", { name: /Luz/ }).focus();
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Registrar Luz");

  // «Registrar» deja el cargo hecho y lo quita de Hoy
  await hoy.getByRole("button", { name: "Registrar Luz" }).click();
  await page.getByText("Registrado: Luz").waitFor();
  await hoy.getByRole("link", { name: /Luz/ }).waitFor({ state: "detached" });
  await contexto.close();
});
