import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright-core";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// La casa conectada: la página de Home Assistant crea una llave solo de Casa y da la configuración; lo que mide la casa se ve en Casa.

let entorno: Entorno;
let page: Page;
let espacio = "";
const M = { motivo: "prueba" };

before(async () => {
  entorno = await levantar();
  const contexto = await entorno.contexto();
  page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("hass"));
  await page.getByRole("heading", { name: "Inicio" }).waitFor();
  espacio = await espacioPersonal(page);
});
after(() => entorno?.parar());

test("la página de Home Assistant crea una llave solo de Casa y muestra la configuración con su dirección", async () => {
  const area = (await accion<{ area: string }>(page, "casa.crear_casa", { espacio, nombre: "Mi casa", ...M })).area;
  await page.goto("/integraciones");
  await page.getByRole("link", { name: /^Home Assistant/ }).click();
  await page.getByRole("heading", { name: "Home Assistant", level: 1 }).waitFor();
  await page.getByRole("button", { name: "Crear llave para Home Assistant" }).click();
  const secreto = await page.getByRole("group", { name: "Para secrets.yaml de Home Assistant" }).textContent();
  assert.match(secreto ?? "", /^nodo_llave: "Bearer nodo_/);
  const yaml = (await page.getByRole("group", { name: "Configuración de Home Assistant" }).textContent()) ?? "";
  assert.ok(yaml.includes(`${new URL(page.url()).origin}/api/v1/acciones/casa.anotar_lectura`), "lleva la dirección de Nodo");
  assert.ok(yaml.includes(area) && yaml.includes("Tender la ropa") && !yaml.includes("nodo_llave: \"Bearer"), "lleva la casa y no la llave");
  // la llave quedó limitada a Casa con «datos»
  const { llaves } = await accion<{ llaves: { nombre: string; areas: { area: string; nivel: string }[] }[] }>(page, "nucleo.listar_llaves", {});
  const ha = llaves.find((l) => l.nombre === "Home Assistant");
  assert.deepEqual(ha?.areas.map((a) => [a.area, a.nivel]), [[area, "datos"]]);
});

test("lo que mide la casa se ve en Casa: temperatura del cuarto y energía del mes", async () => {
  const area = (await accion<{ area: string }>(page, "casa.crear_casa", { espacio, nombre: "Casa medida", ...M })).area;
  await accion(page, "casa.anotar_lectura", { area, tipo: "temperatura", cuarto: "sala", valor: 22.5, ...M });
  await accion(page, "casa.anotar_lectura", { area, tipo: "humedad", cuarto: "Sala", valor: 48, ...M });
  await accion(page, "casa.anotar_lectura", { area, tipo: "energia", valor: 12.5, ...M });
  await page.goto(`/a/${area}`);
  await page.getByText(/22[.,]5 °C · 48 %/).first().waitFor();
  await page.getByText(/Este mes la casa lleva 12[.,]5 kWh/).waitFor();
});
