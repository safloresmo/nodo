import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("un área de Auto se crea, sale en Inicio con su acento y se abre sin errores, con datos o sin ellos", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));
  // una respuesta de error a una acción de la app (la 401 de antes de entrar y lo ajeno al área no cuentan)
  page.on("response", (r) => r.status() >= 400 && /\/acciones\//.test(r.url()) && r.status() !== 401 && errores.push(`${r.status()} ${r.url()}`));
  await registrarse(page, usuarioNuevo("auto"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion<{ area: string }>(page, "auto.crear_auto", { espacio, nombre: "Auto", motivo: "mis autos" });

  // sin nada anotado
  await page.goto("/");
  const tarjeta = page.getByRole("region", { name: "Auto, de un vistazo" });
  await tarjeta.waitFor();
  assert.equal(await tarjeta.getAttribute("data-area"), "auto");
  await page.goto(`/a/${area}`);
  await page.getByRole("heading", { name: "Auto" }).first().waitFor();

  // con un auto, una carga y un trámite
  await accion(page, "auto.definir_auto", { area, nombre: "Norvia", motor: "Gasolina", moneda: "MXN", placa: { numero: "NDO-20-21" }, motivo: "mi auto" });
  await accion(page, "auto.anotar_carga", { area, energia: "Gasolina", cantidad: 25, costo: "600.00", km: 31650, lleno: true, motivo: "carga" });
  await accion(page, "auto.definir_tramite", { area, tipo: "Seguro", vence: "2030-01-15", motivo: "seguro" });
  await page.goto("/");
  await tarjeta.waitFor();
  await page.goto(`/a/${area}`);
  await page.getByRole("heading", { name: /en tus autos$/ }).waitFor();
  assert.deepEqual(errores, []);
  // la placa es un dato personal: en Inicio no sale nunca
  await page.goto("/");
  await tarjeta.waitFor();
  await tarjeta.getByText(/Norvia/).first().waitFor();
  assert.equal((await page.content()).includes("NDO"), false);

  // la plantilla se ofrece al crear un área
  await page.goto("/");
  const plantillas = await accion<{ plantillas: { plantilla: string; via: string | null }[] }>(page, "nucleo.listar_plantillas", {});
  assert.equal(plantillas.plantillas.find((p) => p.plantilla === "auto")?.via, "auto.crear_auto");
  await contexto.close();
});
