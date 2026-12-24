import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

// Inversiones y Afore en un teléfono, con cifras inventadas: ahorro, efectivo, una tarjeta y una Afore sin valor.

test("en un teléfono: lo que tienes, el patrimonio y una Afore sin valor que pide el estado de cuenta, y con valores dibuja su gráfica", async () => {
  const contexto = await entorno.contexto({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("inv"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const area: string = f.area;
  const cuenta = (nombre: string, clase: string) => accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.cuentas, datos: { nombre, clase, moneda: "MXN" }, motivo: "cuenta" });
  for (const [nombre, clase, saldo] of [["Efectivo", "efectivo", "10000.00"], ["Cuenta Uno", "ahorro", "15000.00"], ["Cuenta Dos", "ahorro", "20000.00"], ["Tarjeta", "credito", "-8000.00"]] as const) {
    await cuenta(nombre, clase);
    await accion(page, "finanzas.saldo_inicial", { area, cuenta: nombre, saldo, fecha: "2026-06-01", motivo: "arranque" });
  }
  await accion(page, "finanzas.definir_retiro", { area, cuenta: "Afore", crear: true, tipo: "afore", institucion: "Profuturo", motivo: "mi Afore" });
  for (const fecha of ["2026-12-06", "2026-12-13"]) await accion(page, "finanzas.aportar_a_retiro", { area, cuenta: "Afore", origen: "propia", de: "Efectivo", monto: "50.00", fecha, motivo: "aportación semanal" });

  const r = await accion(page, "finanzas.inversiones", { area });
  assert.deepEqual(r.distribucion.partes.map((p: any) => [p.clave, p.monto]), [["efectivo", "9900.00"], ["ahorro", "35000.00"], ["retiro", "100.00"]]);
  assert.equal(r.distribucion.retiro_sin_valor, true);
  assert.equal(r.patrimonio.length, 7);
  assert.equal(r.patrimonio.at(-1).valor, "37000.00");

  await page.goto(`/a/${area}/finanzas/inversiones`);
  await page.getByRole("heading", { name: "Lo que tienes", level: 2 }).waitFor();
  await page.getByRole("heading", { name: "Patrimonio mes a mes" }).waitFor();
  await page.getByText("Ahorro", { exact: true }).first().waitFor();
  await page.getByText("Copia de tu estado de cuenta").waitFor();
  await page.getByText("El retiro va por lo aportado (estimado)").waitFor();
  const ancho = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  assert.equal(await ancho(), true);

  // el valor total y una subcuenta, en dos fechas: aparecen la gráfica y el desglose
  for (const [fecha, valor, subcuenta] of [["2026-12-08", "52", ""], ["2026-12-18", "108", ""], ["2026-12-18", "40", "Vivienda"]] as const) {
    await accion(page, subcuenta ? "finanzas.capturar_subcuenta" : "finanzas.capturar_valor", { area, cuenta: "Afore", valor, fecha, ...(subcuenta ? { subcuenta } : {}), motivo: "estado de cuenta" });
  }
  const { tableros } = await accion(page, "nucleo.listar_tableros", { area });
  await page.goto(`/a/${area}/${tableros.find((t: any) => t.nombre === "Inversiones").tablero}`);
  await page.getByRole("region", { name: /Toca una cuenta/ }).getByRole("button", { name: "Afore" }).click();
  const ficha = page.getByRole("dialog");
  await ficha.locator(".plano").waitFor();
  await ficha.getByRole("list", { name: "Por subcuenta (estimado)" }).getByText("Vivienda").waitFor();
  assert.equal(await ficha.getByText("Copia de tu estado de cuenta").count(), 0);
  // solo con lo propio anotado, el valor de la Afore no es rendimiento: se dice qué falta en vez de un porcentaje inventado
  const inv = await accion(page, "finanzas.inversiones", { area });
  assert.deepEqual([inv.posiciones.find((p: any) => p.nombre === "Afore").rendimiento, inv.posiciones.find((p: any) => p.nombre === "Afore").aportado_incompleto], [null, true]);
  await ficha.getByText(/Falta lo que aportan tu patrón y el gobierno/).first().waitFor();
  assert.equal(await ancho(), true);
});
