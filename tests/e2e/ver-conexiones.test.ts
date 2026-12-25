import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { Llavero } from "@nodo/db";
import { catalogo, configurarConexiones } from "@nodo/nucleo";
import { type ConnectorDef, createConnectorRegistry, defineConnector } from "@nodo/plugin-sdk";
import { AHORA, TELEFONO, revisarPantalla } from "./auto-datos.ts";
import { type Entorno, accion, espacioPersonal, levantar, registrarse, usuarioNuevo } from "./entorno.ts";

// Steam y Last.fm de Ver y jugar contra servicios falsos en 127.0.0.1: nada sale a internet. Lo que trae Steam al área lo prueba
// apps/worker/test/steam.test.ts; aquí, lo que la persona ve y pega.
const STEAM = "api.steam-falso.test";
const LASTFM = "ws.lastfm-falso.test";
const TRAKT = "api.trakt-falso.test";
let servicio: http.Server;
let entorno: Entorno;
before(async () => {
  servicio = http.createServer((req, res) => {
    req.resume();
    const url = new URL(req.url!, "http://x");
    res.writeHead(200, { "content-type": "application/json" });
    if (url.pathname.startsWith("/users/")) return res.end(JSON.stringify(url.pathname.split("/").length > 3 ? [] : { username: "ana" }));
    if (url.pathname.startsWith("/ISteamUser")) return res.end(JSON.stringify({ response: { steamid: "76561198000000001", success: 1 } }));
    const metodo = url.searchParams.get("method");
    if (metodo === "user.gettopartists") return res.end(JSON.stringify({ topartists: { artist: [{ name: "Cocteau Twins", playcount: "42" }, { name: "Slowdive", playcount: "7" }] } }));
    if (metodo === "user.gettoptracks") return res.end(JSON.stringify({ toptracks: { track: [{ name: "Heaven or Las Vegas", playcount: "9", artist: { name: "Cocteau Twins" } }] } }));
    res.end(JSON.stringify({ recenttracks: { track: [{ name: "Alison", artist: { "#text": "Slowdive" }, "@attr": { nowplaying: "true" } }] } }));
  });
  await new Promise<void>((r) => servicio.listen(0, "127.0.0.1", r));
  const puerto = (servicio.address() as AddressInfo).port;
  const falso = (id: string, host: string): ConnectorDef => defineConnector({ ...catalogo.get(id)!, base: () => `http://${host}:${puerto}`, dominios: [host] });
  configurarConexiones({
    llavero: Llavero.efimero(),
    registro: createConnectorRegistry([...[...catalogo.values()].filter((c) => c.id !== "steam" && c.id !== "lastfm" && c.id !== "trakt"), falso("steam", STEAM), falso("lastfm", LASTFM), falso("trakt", TRAKT)]),
    red: { esquemas: ["http", "https"], puertos: [puerto, 443], direccionesPermitidas: ["127.0.0.1"], resolver: async () => [{ address: "127.0.0.1", family: 4 }], tiempoMs: 3000 },
  });
  entorno = await levantar({ ahora: AHORA });
});
after(async () => {
  await entorno?.parar();
  await new Promise((r) => servicio.close(r));
});

test("Steam, Last.fm y Trakt se conectan desde Ver y jugar en el teléfono: se pega la llave y el usuario, y «Lo que escuchas» muestra la semana", { timeout: 120_000 }, async () => {
  const contexto = await entorno.contexto(TELEFONO);
  const page = await contexto.newPage();
  await registrarse(page, usuarioNuevo("conex"));
  await page.waitForURL("**/");
  const { area } = await accion<{ area: string }>(page, "ver.crear_ver", { espacio: await espacioPersonal(page), nombre: "Ver y jugar", motivo: "prueba" });
  await page.goto(`/a/${area}`);
  await page.getByText("Conexiones: Steam, Last.fm y Trakt").click();
  await page.getByText(/steamcommunity\.com\/dev\/apikey/).waitFor();
  await page.getByText(/last\.fm\/api\/account\/create/).first().waitFor();
  await page.getByText(/trakt\.tv\/oauth\/applications/).first().waitFor();

  await page.getByRole("button", { name: "Conectar Steam" }).click();
  const steam = page.getByRole("dialog", { name: "Conectar Steam" });
  assert.match(await steam.getByLabel("Dónde guardar lo que traiga").innerText(), /Ver y jugar/);
  await steam.getByLabel("Tu usuario de Steam").fill("ana");
  await steam.getByLabel("Llave").fill("llave-de-prueba-steam-123");
  await steam.getByRole("button", { name: "Conectar y probar" }).click();
  await steam.getByRole("button", { name: "Listo" }).waitFor();
  await steam.getByRole("button", { name: "Listo" }).click();
  await page.getByRole("button", { name: "Traer de Steam" }).click();
  await page.getByText(/Se pidió traer tus juegos/).waitFor();

  assert.equal(await page.getByRole("heading", { name: "Lo que escuchas" }).count(), 0, "sin Last.fm no hay tarjeta");
  await page.getByRole("button", { name: "Conectar Last.fm" }).click();
  const lastfm = page.getByRole("dialog", { name: "Conectar Last.fm" });
  await lastfm.getByLabel("Tu usuario de Last.fm").fill("ana_musica");
  await lastfm.getByLabel("Llave").fill("llave-de-prueba-lastfm-123");
  await lastfm.getByRole("button", { name: "Conectar y probar" }).click();
  await lastfm.getByRole("button", { name: "Listo" }).waitFor();
  await lastfm.getByRole("button", { name: "Listo" }).click();

  await page.getByRole("button", { name: "Conectar Trakt" }).click();
  const trakt = page.getByRole("dialog", { name: "Conectar Trakt" });
  await trakt.getByLabel("Tu usuario de Trakt").fill("ana");
  await trakt.getByLabel("Llave").fill("client-id-de-prueba-trakt-123");
  await trakt.getByRole("button", { name: "Conectar y probar" }).click();
  await trakt.getByRole("button", { name: "Listo" }).waitFor();
  await trakt.getByRole("button", { name: "Listo" }).click();
  await page.getByRole("button", { name: "Traer de Trakt" }).waitFor();

  await page.getByRole("heading", { name: "Lo que escuchas" }).waitFor();
  await page.getByText("Suena ahora: Alison · Slowdive").waitFor();
  await page.getByText("Cocteau Twins", { exact: true }).first().waitFor();
  await page.getByText("Heaven or Las Vegas").waitFor();
  const { conexiones } = await accion(page, "nucleo.listar_conexiones", {});
  assert.equal(conexiones.find((c: any) => c.conector === "steam").area, area);
  assert.equal(conexiones.find((c: any) => c.conector === "trakt").area, area);
  assert.deepEqual(await revisarPantalla(page, { telefono: true }), []);
  await contexto.close();
});
