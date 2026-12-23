import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

let entorno: Entorno;
before(async () => {
  entorno = await levantar();
});
after(() => entorno?.parar());

test("cada pantalla dice qué falló, ofrece reintentar y se recupera", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("ele"));
  await page.waitForURL("**/");
  const espacio = await espacioPersonal(page);
  const { area } = await accion(page, "nucleo.crear_area", { espacio, nombre: "Casa", motivo: "prueba" });

  // la acción falla una vez y luego responde de verdad
  const fallarUna = async (accionId: string) => {
    let pendientes = 1;
    await page.route(`**/api/v1/acciones/${accionId}`, (ruta) => (pendientes-- > 0 ? ruta.fulfill({ status: 503, json: { error: "no_disponible", mensaje: "algo falló de nuestro lado" } }) : ruta.fallback()));
  };

  const casos: [string, string, string, string][] = [
    ["nucleo.listar_integraciones", "/integraciones", "No se pudieron cargar las integraciones. Algo falló de nuestro lado.", "¿Qué quieres conectar?"],
    ["nucleo.listar_llaves", "/integraciones/llaves?a=1", "No se pudieron cargar las llaves. Algo falló de nuestro lado.", "Aún no tienes llaves"],
    ["nucleo.listar_widgets", "/integraciones/widgets?b=1", "No se pudieron cargar los widgets. Algo falló de nuestro lado.", "Aún no tienes enlaces"],
    ["nucleo.leer_notas", `/a/${area}/notas`, "No se pudieron cargar las notas. Algo falló de nuestro lado.", "Reglas"],
    ["nucleo.listar_tableros", `/a/${area}`, "Algo falló de nuestro lado.", "Esta área aún no tiene tableros."],
  ];
  for (const [id, ruta, mensaje, recuperado] of casos) {
    await fallarUna(id);
    await page.goto(ruta);
    const alerta = page.getByRole("alert").filter({ hasText: mensaje });
    await alerta.waitFor();
    await alerta.getByRole("button", { name: /Reintentar|Intentar otra vez/ }).click();
    await alerta.waitFor({ state: "hidden" });
    await page.getByText(recuperado, { exact: false }).first().waitFor();
    await page.unroute(`**/api/v1/acciones/${id}`);
  }

  // las plantillas no llegan: se puede crear un área en blanco igual y el aviso se anuncia
  await fallarUna("nucleo.listar_plantillas");
  await page.goto("/");
  await page.getByRole("button", { name: "Nueva área", exact: true }).click();
  const ficha = page.getByRole("dialog", { name: "Nueva área" });
  await ficha.getByText("No se pudieron cargar las plantillas, pero puedes crear un área en blanco.").waitFor();
  await ficha.getByLabel("Nombre").fill("Taller");
  await ficha.getByRole("button", { name: "Crear área" }).click();
  await page.waitForURL(/\/a\/[^/]+$/);
  await contexto.close();
});

test("sin red, el error no se queda en inglés ni sin salida", async () => {
  const contexto = await entorno.contexto();
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("noe"));
  await page.waitForURL("**/");
  await page.route("**/api/v1/acciones/nucleo.listar_llaves", (ruta) => ruta.abort());
  await page.goto("/integraciones/llaves");
  const alerta = page.getByRole("alert").filter({ hasText: "No se pudieron cargar las llaves." });
  await alerta.waitFor();
  assert.match(await alerta.innerText(), /No hay conexión con Nodo\. Revisa tu red e inténtalo otra vez\./);
  await contexto.close();
});
