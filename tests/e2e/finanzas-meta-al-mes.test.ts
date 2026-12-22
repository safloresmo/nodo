import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("Finanzas: una meta con fecha límite dice cuánto apartar al mes y no toca lo que puedes gastar", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("metames"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  const f = await accion(page, "finanzas.crear_finanzas", { espacio: await espacioPersonal(page), motivo: "mis cuentas" });
  const area: string = f.area;

  // la fecha límite es el último día de este mes: queda un solo mes y se aparta todo lo que falta
  const hoy = new Date();
  const fin = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0);
  const limite = `${fin.getFullYear()}-${String(fin.getMonth() + 1).padStart(2, "0")}-${String(fin.getDate()).padStart(2, "0")}`;
  await accion(page, "nucleo.crear_registro", { coleccion: f.colecciones.metas, datos: { nombre: "Viaje", objetivo: "6000.00", moneda: "MXN", limite }, unidad: "pesos", motivo: "meta de prueba" });
  const antes = (await accion(page, "finanzas.resumen", { area, campos: ["puedes_gastar"] })).puedes_gastar.puedes;

  await page.goto(`/a/${area}`);
  await page.getByText(/Aparta \$6,000\.00 al mes para llegar el \d+ de /).first().waitFor();
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/meta-al-mes.png` });

  // es solo informativo: «Puedes gastar» no cambia
  assert.equal((await accion(page, "finanzas.resumen", { area, campos: ["puedes_gastar"] })).puedes_gastar.puedes, antes);
});
