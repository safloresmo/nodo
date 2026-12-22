import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("Finanzas: un cargo fijo con «Termina el» dice cuándo acaba y, al registrar su último cobro, deja de salir", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("termina"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion<{ area: string; colecciones: Record<string, string> }>(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const hoy = (await accion<{ hoy: string }>(page, "finanzas.resumen", { area: f.area })).hoy;
  const dia = (n: number) => new Date(Date.parse(`${hoy}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const crear = (coleccion: string, datos: object) => accion<{ registro: string }>(page, "nucleo.crear_registro", { coleccion, datos, unidad: "pesos", motivo: "prueba" });
  const nomina = (await crear(f.colecciones.cuentas!, { nombre: "Nómina", clase: "corriente", moneda: "MXN" })).registro;
  await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: "Nómina", saldo: "10000.00", fecha: dia(-3), motivo: "arranque" });
  const cargo = (nombre: string, termina: string | null, siguiente: string) =>
    crear(f.colecciones.recurrentes!, { nombre, monto: "100.00", moneda: "MXN", frecuencia: "mensual", siguiente_fecha: siguiente, cuenta: nomina, estado: "activo", ...(termina ? { termina } : {}) });
  await cargo("Revista", dia(1), dia(1));
  await cargo("Gimnasio", dia(120), dia(2));

  await page.goto(`/a/${f.area}/vence`);
  await page.getByRole("heading", { name: "Lo que vence" }).waitFor();
  const revista = page.getByRole("listitem").filter({ hasText: "Revista" });
  await revista.getByText(/Termina el/).waitFor();
  await page.getByRole("listitem").filter({ hasText: "Gimnasio" }).getByText(/Termina el/).waitFor();
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/cargo-termina.png` });

  // el último cobro: al registrarlo, la siguiente fecha pasa de «termina» y el cargo ya no sale; el otro sigue
  await revista.getByRole("button", { name: "Registrar" }).click();
  await page.getByRole("listitem").filter({ hasText: "Revista" }).waitFor({ state: "detached" });
  assert.equal(await page.getByRole("listitem").filter({ hasText: "Gimnasio" }).count(), 1);
  assert.equal((await accion<{ vence: { concepto: string }[] }>(page, "finanzas.resumen", { area: f.area, campos: ["vence"] })).vence.some((v) => v.concepto === "Revista"), false);
});
