import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("Finanzas: «¿Te alcanza los próximos 30 días?» dice el día más bajo con lo ya anotado y cabe en el teléfono", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("saldodia"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion<{ area: string; colecciones: Record<string, string> }>(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const hoy = (await accion<{ hoy: string }>(page, "finanzas.resumen", { area: f.area })).hoy;
  const dia = (n: number) => new Date(Date.parse(`${hoy}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const crear = (coleccion: string, datos: object) => accion<{ registro: string }>(page, "nucleo.crear_registro", { coleccion, datos, unidad: "pesos", motivo: "prueba" });
  const nomina = (await crear(f.colecciones.cuentas!, { nombre: "Nómina", clase: "corriente", moneda: "MXN" })).registro;
  await accion(page, "finanzas.saldo_inicial", { area: f.area, cuenta: "Nómina", saldo: "10000.00", fecha: dia(-3), motivo: "arranque" });
  const cargo = (nombre: string, monto: string, siguiente: string) => crear(f.colecciones.recurrentes!, { nombre, monto, moneda: "MXN", frecuencia: "mensual", siguiente_fecha: siguiente, cuenta: nomina, estado: "activo" });
  await cargo("Renta", "3000.00", dia(5));
  await cargo("Gimnasio", "500.00", dia(12));

  const campos = await accion<{ saldo_por_dia: { inicial: string; mas_bajo: { saldo: string } } }>(page, "finanzas.resumen", { area: f.area, campos: ["saldo_por_dia"] });
  assert.equal(campos.saldo_por_dia.inicial, "10000.00");
  assert.equal(campos.saldo_por_dia.mas_bajo.saldo, "6500.00");

  await page.goto(`/a/${f.area}/vence`);
  const tarjeta = page.getByRole("region", { name: "¿Te alcanza los próximos 30 días?" });
  await tarjeta.getByText(/El día más bajo es el/).waitFor();
  assert.match(await tarjeta.locator(".fin-saldo-frase").innerText(), /con \$6,500\.00/);
  await tarjeta.getByText("Cuenta solo lo que ya anotaste").waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/finanzas-saldo-por-dia.png`, fullPage: true });
});
