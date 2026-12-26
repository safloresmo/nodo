import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { Llavero, type Pool, createPool } from "@nodo/db";
import { conectores, configurarConexiones } from "@nodo/nucleo";
import type { ConnectorRegistry } from "@nodo/plugin-sdk";
import { type Entorno, accion, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Conectar Hevy iniciando sesión en Hevy: el recorrido completo contra un servicio falso que hace de página de
// autorización, de canje de tokens y de API de entrenamientos. Lo demás es Nodo de verdad, con su navegador.
const CODIGO = "codigo-falso-3318";
const ACCESO = "acceso-falso-9917";
const CLIENTE = "cliente-e2e-hevy";
const SECRETO = "secreto-e2e-hevy-5521";
const MOVIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } as const;
const HOST = "api.hevyapp.com";
let servicio: http.Server;
let puerto = 0;
let entorno: Entorno;
let pool: Pool;

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

before(async () => {
  servicio = http.createServer((req, res) => {
    const url = new URL(req.url!, "http://x");
    let cuerpo = "";
    req.on("data", (d) => (cuerpo += d));
    req.on("end", () => {
      // la página donde la persona autoriza o niega: vuelve a Nodo con `code` o con `error`, y siempre con su `state`
      if (url.pathname === "/oauth/authorize") {
        const vuelta = (extra: Record<string, string>) => {
          const u = new URL(url.searchParams.get("redirect_uri")!);
          for (const [k, v] of Object.entries({ ...extra, state: url.searchParams.get("state")! })) u.searchParams.set(k, v);
          return esc(u.href);
        };
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(`<!doctype html><title>Hevy falso</title><h1>Hevy falso</h1><a href="${vuelta({ code: CODIGO })}">Autorizar</a> <a href="${vuelta({ error: "access_denied" })}">Denegar</a>`);
      }
      res.setHeader("content-type", "application/json");
      if (url.pathname === "/api/token") {
        const p = new URLSearchParams(cuerpo);
        const bueno = p.get("grant_type") === "authorization_code" ? p.get("code") === CODIGO : p.get("grant_type") === "refresh_token";
        if (!bueno || p.get("client_id") !== CLIENTE || p.get("client_secret") !== SECRETO) {
          res.writeHead(400);
          return res.end(JSON.stringify({ error: "invalid_grant" }));
        }
        return res.end(JSON.stringify({ access_token: ACCESO, refresh_token: "renovar-falso-1", expires_in: 3600, token_type: "bearer", user_id: "u-1", username: "ana_hevy" }));
      }
      if (req.headers.authorization !== `Bearer ${ACCESO}`) {
        res.writeHead(401);
        return res.end("{}");
      }
      if (url.pathname === "/v1/workouts") return res.end(JSON.stringify({ page: 1, page_count: 1, workouts: [] }));
      if (url.pathname === "/v1/workouts/events") return res.end(JSON.stringify({ page: 1, page_count: 1, events: [] }));
      res.end(JSON.stringify({ workout_count: 0 }));
    });
  });
  await new Promise<void>((r) => servicio.listen(0, "127.0.0.1", r));
  puerto = (servicio.address() as AddressInfo).port;
  const real = conectores.find((c) => c.id === "hevy")!;
  // el Hevy de la librería, con la autorización y la API apuntando al servicio falso (el navegador va por 127.0.0.1; el servidor, por el nombre de Hevy)
  const falso = {
    ...real,
    base: () => `http://${HOST}:${puerto}`,
    oauth2: { ...real.oauth2!, autorizar: `http://127.0.0.1:${puerto}/oauth/authorize`, token: `http://${HOST}:${puerto}/api/token` },
  };
  configurarConexiones({
    llavero: Llavero.efimero(),
    // un Map a mano: el registro exige https y el servicio falso vive en http
    registro: new Map([["hevy", falso]]) as ConnectorRegistry,
    red: { esquemas: ["http"], puertos: [puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async () => [{ address: "127.0.0.1", family: 4 }], tiempoMs: 3000 },
  });
  entorno = await levantar();
  pool = createPool(entorno.base.appUrl, 2);
  configurarConexiones({ pool, origen: entorno.url });
});
after(async () => {
  await pool?.end();
  await entorno?.parar();
  await new Promise((r) => servicio.close(r));
});

test("el operador pone la aplicación, se crea el área desde el aviso y Hevy se conecta con su inicio de sesión", async () => {
  const ctx = await entorno.contexto();
  const page = await ctx.newPage();
  const usuario = usuarioNuevo("ana");
  await registrarse(page, usuario);
  await page.waitForURL("**/");
  const tarjeta = () => page.locator("li.api-servicio").filter({ hasText: "Hevy" });

  // sin las credenciales de la aplicación no se puede conectar, y quien no es operador lo dice
  await page.goto("/integraciones/servicios");
  await page.getByRole("heading", { name: "Librería de APIs" }).waitFor();
  await tarjeta().locator("summary").click();
  await tarjeta().getByText("Todavía no disponible en este servidor").waitFor();
  assert.equal(await tarjeta().getByText("Falta configurar la aplicación").count(), 0, "los pasos son del operador");
  assert.equal(await page.getByRole("button", { name: "Configurar la aplicación de Hevy" }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Conectar con Hevy", exact: true }).count(), 0);

  // (a) el operador las pone desde la librería
  const admin = await entorno.base.admin();
  await admin.query("update profiles set is_operator = true where username = $1", [usuario]);
  await admin.end();
  await page.goto("/integraciones/servicios");
  await tarjeta().locator("summary").click();
  await tarjeta().getByRole("heading", { name: "Falta configurar la aplicación de Hevy" }).waitFor();
  await tarjeta().getByText(/\/api\/conexiones\/oauth\/retorno$/).waitFor();
  await tarjeta().getByRole("button", { name: "Configurar la aplicación de Hevy" }).click();
  const ficha = page.getByRole("dialog");
  const id = ficha.getByLabel("Client ID");
  const secreto = ficha.getByLabel("Client secret");
  for (const campo of [id, secreto]) {
    assert.equal(await campo.getAttribute("type"), "password");
    assert.equal(await campo.getAttribute("autocomplete"), "new-password");
  }
  assert.equal(await ficha.getByRole("button", { name: "Guardar" }).isDisabled(), true);
  await ficha.getByText("Escribe el Client ID").waitFor();
  await id.fill(CLIENTE);
  await ficha.getByText("Escribe el Client secret").waitFor();
  await secreto.fill(SECRETO);
  await ficha.getByRole("button", { name: "Guardar" }).click();
  await page.getByText("Aplicación de Hevy guardada").waitFor();
  await tarjeta().getByRole("button", { name: "Conectar con Hevy", exact: true }).waitFor();
  assert.equal(await page.locator("input[type=password]").count(), 0, "los campos ya no están");
  assert.ok(!(await page.content()).includes(SECRETO), "el secreto no está en la página");

  // (b) sin ningún área de Salud: el aviso va arriba, no pide nada más y deja crearla ahí mismo
  assert.deepEqual((await accion<{ areas: unknown[] }>(page, "nucleo.listar_areas", {})).areas, []);
  await tarjeta().getByRole("button", { name: "Conectar con Hevy", exact: true }).click();
  const conectar = page.getByRole("dialog", { name: "Conectar con Hevy" });
  await conectar.getByRole("heading", { name: "Primero necesitas un área de Salud" }).waitFor();
  assert.equal(await conectar.getByLabel("Dónde guardar lo que traiga").count(), 0);
  assert.equal(await conectar.getByRole("button", { name: "Conectar con Hevy", exact: true }).count(), 0, "no ofrece seguir sin destino");
  await conectar.getByRole("button", { name: "Crear área de Salud" }).click();
  const destino = conectar.getByLabel("Dónde guardar lo que traiga");
  await destino.waitFor();
  assert.match(await destino.innerText(), /Salud/);
  assert.equal(await conectar.getByText("Primero necesitas un área de Salud").count(), 0);

  // (d) si en Hevy dice que no, vuelve con el motivo concreto y sin parámetros en la dirección
  await conectar.getByRole("button", { name: "Conectar con Hevy", exact: true }).click();
  await page.waitForURL(`http://127.0.0.1:${puerto}/oauth/authorize**`);
  await page.getByRole("link", { name: "Denegar" }).click();
  await page.waitForURL("**/integraciones/servicios");
  const error = page.getByRole("alert").filter({ hasText: "Hevy no concedió la autorización (access_denied)" });
  await error.waitFor();
  await page.waitForFunction(() => location.search === "");
  assert.equal(await page.locator("li.api-conexion").count(), 0, "no quedó ninguna conexión");
  await error.getByRole("button", { name: "Entendido" }).click();
  await error.waitFor({ state: "detached" });

  // (c) y si autoriza, vuelve a Nodo con el aviso de éxito y la conexión «Activa» «Autorizada como …»
  await tarjeta().locator("summary").click();
  await tarjeta().getByRole("button", { name: "Conectar con Hevy", exact: true }).click();
  await page.getByRole("dialog", { name: "Conectar con Hevy" }).getByRole("button", { name: "Conectar con Hevy", exact: true }).click();
  await page.waitForURL(`http://127.0.0.1:${puerto}/oauth/authorize**`);
  await page.getByRole("link", { name: "Autorizar" }).click();
  await page.waitForURL("**/integraciones/servicios");
  await page.getByRole("status").filter({ hasText: "Hevy quedó conectado como ana_hevy" }).waitFor();
  await page.waitForFunction(() => location.search === "");
  const fila = page.locator("li.api-conexion");
  assert.equal(await fila.getByText("Activa", { exact: true }).count(), 0);
  await fila.getByText(/Autorizada como ana_hevy/).waitFor();
  assert.equal(await fila.getByText(/llave terminada en/).count(), 0);
  assert.ok(!(await page.content()).includes(ACCESO), "el token no está en la página");

  // (e) en la pestaña Conexiones del área: sincronizar y desconectar
  const { area } = (await accion<{ conexiones: { area: string }[] }>(page, "nucleo.listar_conexiones", {})).conexiones[0]!;
  const { conexiones } = await accion<{ conexiones: { conexion: string; credencial: string; cuenta: string | null; estado: string }[] }>(page, "nucleo.listar_conexiones", {});
  assert.deepEqual([conexiones[0]!.credencial, conexiones[0]!.cuenta, conexiones[0]!.estado], ["oauth2", "ana_hevy", "activa"]);
  await page.goto(`/a/${area}/salud/conexiones`);
  const hevy = page.locator("section.sal-seccion").filter({ has: page.getByRole("heading", { name: "Hevy", exact: true }) });
  await hevy.getByText("Tus entrenamientos con sus ejercicios y series, cada 30 minutos").waitFor();
  assert.equal(await page.getByText("Próximamente").count(), 0);
  assert.equal(await hevy.getByText("Activa", { exact: true }).count(), 0);
  await hevy.getByText("Autorizada como ana_hevy").waitFor();
  await hevy.getByRole("button", { name: "Sincronizar ahora" }).click();
  await page.getByText(/Se pidió la sincronización/).waitFor();

  await hevy.getByRole("button", { name: "Desconectar" }).click();
  const confirmar = page.getByRole("dialog", { name: "Desconectar Hevy" });
  await confirmar.getByText(/Se borran los tokens guardados de .+ y, si el servicio lo permite, se revoca la autorización/).waitFor();
  await confirmar.getByRole("button", { name: "Desconectar" }).click();
  // Hevy no ofrece revocar: lo dice
  await page.getByText(/Conexión desconectada\. Hevy no permite revocar desde aquí/).waitFor();
  const sql = await entorno.base.admin();
  const [fila2] = (await sql.query("select secret_enc is null as sin_tokens, status from connections where id = $1", [conexiones[0]!.conexion])).rows;
  await sql.end();
  assert.deepEqual([fila2.sin_tokens, fila2.status], [true, "desconectada"]);

  // y se vuelve a conectar desde la misma pestaña: regresa a ella con el aviso
  await hevy.getByRole("button", { name: "Conectar con Hevy", exact: true }).click();
  await page.waitForURL(`http://127.0.0.1:${puerto}/oauth/authorize**`);
  await page.getByRole("link", { name: "Autorizar" }).click();
  await page.waitForURL(`**/a/${area}/salud/conexiones`);
  await page.getByRole("status").filter({ hasText: "Hevy quedó conectado como ana_hevy" }).waitFor();
  await page.waitForFunction(() => location.search === "");
  assert.equal(await hevy.getByText("Activa", { exact: true }).count(), 0);
  await ctx.close();
});

test("en el teléfono el aviso de área, los campos y el mensaje de vuelta caben sin desbordar", async () => {
  const ctx = await entorno.contexto(MOVIL);
  const page = await ctx.newPage();
  await registrarse(page, usuarioNuevo("lupe"));
  await page.waitForURL("**/");
  const cabe = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const alto = (l: ReturnType<typeof page.locator>) => l.evaluate((e) => e.getBoundingClientRect().height);

  // (f) el mensaje de vuelta, con un texto largo sin espacios
  const largo = `Hevy no concedió la autorización (${"a".repeat(140)})`;
  await page.goto(`/integraciones?conexion=error&servicio=hevy&mensaje=${encodeURIComponent(largo)}`);
  const aviso = page.getByRole("alert").filter({ hasText: "Hevy no concedió la autorización" });
  await aviso.waitFor();
  assert.ok(await cabe(), "el mensaje largo no desborda");
  assert.ok((await alto(aviso.getByRole("button", { name: "Entendido" }))) >= 44);
  await page.waitForFunction(() => location.search === "");
  await aviso.getByRole("button", { name: "Entendido" }).click();

  const tarjeta = page.locator("li.api-servicio").filter({ hasText: "Hevy" });
  await tarjeta.locator("summary").click();
  const boton = tarjeta.getByRole("button", { name: "Conectar con Hevy", exact: true });
  await boton.scrollIntoViewIfNeeded();
  assert.ok((await alto(boton)) >= 44);
  await boton.click();
  const ficha = page.getByRole("dialog", { name: "Conectar con Hevy" });
  await ficha.getByRole("heading", { name: "Primero necesitas un área de Salud" }).waitFor();
  assert.ok(await cabe(), "con el aviso de área abierto");
  const crear = ficha.getByRole("button", { name: "Crear área de Salud" });
  assert.ok((await alto(crear)) >= 44);
  await crear.click();
  const destino = ficha.getByLabel("Dónde guardar lo que traiga");
  await destino.waitFor();
  assert.equal(await destino.evaluate((e) => getComputedStyle(e).fontSize), "16px");
  assert.ok((await alto(destino)) >= 44);
  assert.ok((await alto(ficha.getByRole("button", { name: "Conectar con Hevy", exact: true }))) >= 44);
  assert.ok(await cabe(), "con el destino elegido");
  await ficha.getByRole("button", { name: "Cancelar" }).click();

  // la pestaña Conexiones de Salud, sin desbordar
  const { areas } = await accion<{ areas: { area: string }[] }>(page, "nucleo.listar_areas", {});
  await page.goto(`/a/${areas[0]!.area}/salud/conexiones`);
  await page.getByRole("heading", { name: "Hevy", exact: true }).waitFor();
  const conectarHevy = page.locator("section.sal-seccion").filter({ has: page.getByRole("heading", { name: "Hevy", exact: true }) }).getByRole("button", { name: "Conectar con Hevy", exact: true });
  await conectarHevy.waitFor();
  assert.ok((await alto(conectarHevy)) >= 44);
  assert.ok(await cabe(), "la pestaña no desborda");
  await ctx.close();
});
