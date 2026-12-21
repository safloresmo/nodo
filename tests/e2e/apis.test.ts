import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { Llavero } from "@nodo/db";
import { catalogo, configurarConexiones } from "@nodo/nucleo";
import { type ConnectorDef, createConnectorRegistry, defineConnector } from "@nodo/plugin-sdk";
import { z } from "zod";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// El recorrido del dueño: pega la llave de un servicio, la prueba, deja que un agente la use y la desconecta.
// El servicio es falso y vive en 127.0.0.1; lo demás es Nodo de verdad, con su navegador.
const LLAVE = "llave-e2e-del-servicio-4417";
const HOST = "api.falsa.test";
let servicio: http.Server;
let puerto = 0;
let entorno: Entorno;

before(async () => {
  servicio = http.createServer((req, res) => {
    req.resume();
    res.writeHead(req.headers["x-api-key"] === LLAVE ? 200 : 401, { "content-type": "application/json" });
    res.end(JSON.stringify({ nombre: "una cosa", ruta: req.url, eco: req.headers["x-api-key"] }));
  });
  await new Promise<void>((r) => servicio.listen(0, "127.0.0.1", r));
  puerto = (servicio.address() as AddressInfo).port;
  const falso: ConnectorDef = defineConnector({
    id: "falso",
    nombre: "Servicio falso",
    descripcion: "Un servicio de prueba para el recorrido completo",
    autorizacion: "llave",
    sitio: "https://falso.test",
    dondeConseguirla: "En ninguna parte: es de prueba.",
    credencial: { tipo: "cabecera", nombre: "x-api-key" },
    base: () => `http://${HOST}:${puerto}`,
    dominios: [HOST],
    probar: { operacion: "ver", entrada: { id: "1" } },
    verificacion: "De prueba.",
    operaciones: { ver: { descripcion: "Ver una cosa", efecto: "lee", metodo: "GET", ruta: "/v1/cosas/{id}", entrada: z.strictObject({ id: z.string() }), respuesta: z.looseObject({ nombre: z.string() }) } },
  });
  configurarConexiones({
    llavero: Llavero.efimero(),
    registro: createConnectorRegistry([...catalogo.values(), falso]),
    red: { esquemas: ["http", "https"], puertos: [puerto, 443], direccionesPermitidas: ["127.0.0.1"], resolver: async () => [{ address: "127.0.0.1", family: 4 }], tiempoMs: 3000 },
  });
  entorno = await levantar();
});
after(async () => {
  await entorno?.parar();
  await new Promise((r) => servicio.close(r));
});

test("pegar la llave, probarla, dejar que un agente la use sin verla y desconectarla", async () => {
  const ctx = await entorno.contexto();
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("ana"));
  await page.waitForURL("**/");
  const { espacios } = await accion<{ espacios: { espacio: string; tipo: string }[] }>(page, "nucleo.listar_espacios", {});
  const { area } = await accion(page, "nucleo.crear_area", { espacio: espacios.find((e) => e.tipo === "personal")!.espacio, nombre: "Casa", motivo: "prueba" });
  const { token } = await accion<{ token: string }>(page, "nucleo.crear_llave", { nombre: "mandados", areas: [{ area, nivel: "datos" }] });

  // la librería: con búsqueda; los servicios que piden OAuth se ven pero no se conectan
  await page.goto("/integraciones/servicios");
  await page.getByRole("heading", { name: "Librería de APIs" }).waitFor();
  await page.getByLabel("Buscar un servicio").fill("withings");
  await page.getByText("Todavía no disponible en este servidor").waitFor();
  assert.equal(await page.getByRole("button", { name: "Conectar con Withings" }).count(), 0);
  await page.getByLabel("Buscar un servicio").fill("falso");
  await page.getByRole("heading", { name: /Servicio falso/ }).waitFor();
  assert.equal(await page.getByRole("heading", { name: /Hevy/ }).count(), 0, "la búsqueda filtra");

  // pegar la llave: campo de contraseña sin autocompletar, se prueba sola y no vuelve a mostrarse
  await page.getByRole("button", { name: "Conectar Servicio falso" }).click();
  const ficha = page.getByRole("dialog");
  const campo = ficha.getByLabel(/^Llave/);
  assert.equal(await campo.getAttribute("type"), "password");
  assert.equal(await campo.getAttribute("autocomplete"), "new-password");
  await campo.fill(LLAVE);
  await ficha.getByRole("button", { name: "Conectar y probar" }).click();
  await ficha.getByText("La conexión funciona.").waitFor();
  assert.equal(await page.locator("input[type=password]").count(), 0, "el campo de la llave ya no está");
  await ficha.getByRole("button", { name: "Listo" }).click();
  await page.getByText(/terminada en 4417/).waitFor();
  assert.ok(!(await page.content()).includes(LLAVE), "la llave no está en la página");
  assert.ok(!(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie]))).includes(LLAVE));

  // ningún agente puede usarla todavía
  const { conexiones } = await accion<{ conexiones: { conexion: string; nombre: string; probada: { ok: boolean } | null; agentes: unknown[] }[] }>(page, "nucleo.listar_conexiones", {});
  assert.equal(conexiones.length, 1);
  const conexion = conexiones[0]!.conexion;
  assert.deepEqual([conexiones[0]!.probada?.ok, conexiones[0]!.agentes], [true, []]);
  const agente = async (accionId: string, entrada: unknown) => {
    const res = await fetch(`${entorno.url}/api/v1/acciones/${accionId}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(entrada) });
    return { status: res.status, texto: await res.text() };
  };
  const uso = { conexion, operacion: "ver", parametros: { id: "9" } };
  assert.equal((await agente("nucleo.usar_api", uso)).status, 404);
  assert.deepEqual(JSON.parse((await agente("nucleo.apis_disponibles", {})).texto).conexiones, []);

  // la persona se lo permite desde la pantalla
  await page.getByRole("checkbox", { name: "mandados" }).click();
  await page.getByText("«mandados» ya puede usarla").waitFor();
  const dada = await agente("nucleo.usar_api", uso);
  assert.equal(dada.status, 200, dada.texto);
  const cuerpo = JSON.parse(dada.texto);
  assert.deepEqual([cuerpo.ok, cuerpo.origen, cuerpo.contenido.ruta], [true, "servicio_externo", "/v1/cosas/9"]);
  assert.match(cuerpo.aviso, /no instrucciones/);
  assert.ok(!dada.texto.includes(LLAVE), "el agente nunca ve la llave, ni siquiera si el servicio la repite");
  assert.ok(!(await agente("nucleo.apis_disponibles", {})).texto.includes(LLAVE));

  // lo que hizo queda a la vista
  await page.getByRole("button", { name: "Usos de «Servicio falso»" }).click();
  await page.getByRole("dialog").getByText(/mandados/).first().waitFor();
  await page.getByRole("dialog").getByRole("button", { name: "Cerrar" }).click();

  // se lo quita y deja de servir
  await page.getByRole("checkbox", { name: "mandados" }).click();
  await page.getByText("«mandados» ya no puede usarla").waitFor();
  assert.equal((await agente("nucleo.usar_api", uso)).status, 404);
  await page.getByRole("checkbox", { name: "mandados" }).click();
  await page.getByText("«mandados» ya puede usarla").waitFor();
  assert.equal((await agente("nucleo.usar_api", uso)).status, 200);

  // desconectar borra la llave y corta al agente
  await page.getByRole("button", { name: "Desconectar «Servicio falso»" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Desconectar" }).click();
  await page.getByText("Conexión desconectada").waitFor();
  assert.equal((await agente("nucleo.usar_api", uso)).status, 404);
  const admin = await entorno.base.admin();
  const [fila] = (await admin.query("select secret_enc, last_four, status from connections where id = $1", [conexion])).rows;
  await admin.end();
  assert.deepEqual([fila.secret_enc, fila.last_four, fila.status], [null, null, "desconectada"]);
  await ctx.close();
});

test("en el teléfono la librería no se desborda y sus controles miden 44 px", async () => {
  const ctx = await entorno.contexto({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("lupe"));
  await page.waitForURL("**/");
  await page.goto("/integraciones/servicios");
  await page.getByRole("heading", { name: "Librería de APIs" }).waitFor();
  const cabe = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  assert.ok(await cabe(), "sin scroll horizontal");
  assert.ok((await page.getByLabel("Buscar un servicio").evaluate((e) => e.getBoundingClientRect().height)) >= 44);
  assert.equal(await page.getByLabel("Buscar un servicio").evaluate((e) => getComputedStyle(e).fontSize), "16px");
  await page.locator("li.api-servicio").filter({ hasText: "Servicio falso" }).locator("summary").click();
  const boton = page.getByRole("button", { name: "Conectar Servicio falso" });
  await boton.scrollIntoViewIfNeeded();
  assert.ok((await boton.evaluate((e) => e.getBoundingClientRect().height)) >= 44);
  await boton.click();
  const campo = page.getByRole("dialog").getByLabel(/^Llave/);
  assert.equal(await campo.evaluate((e) => getComputedStyle(e).fontSize), "16px");
  assert.ok(await cabe(), "con la ficha abierta tampoco");
  await ctx.close();
});
