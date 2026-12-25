import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { type Actor, Llavero, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones, conectores, configurarConexiones } from "@nodo/nucleo";
import { createConnectorRegistry, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones as accionesVer } from "@nodo/ver";
import { type ConfigDeSync, sincronizarConexion } from "../src/sincronizar.ts";

// La sincronización de Steam hacia Ver y jugar contra un Steam falso (sin llave real). Las formas de las respuestas siguen la
// documentación de la Web API; con una llave real falta comprobarlas a mano.
const LLAVE = "llave-de-steam-falsa-5521";
const ID = "76561198000000001";
let puerto = 0;
let servidor: http.Server;
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const registro = createRegistry([...acciones, ...accionesVer]);
const anillo = Llavero.efimero();
const red = { esquemas: ["http"], puertos: [0], direccionesPermitidas: ["127.0.0.1"], resolver: async () => [{ address: "127.0.0.1", family: 4 }], tiempoMs: 3000 };
const real = conectores.find((c) => c.id === "steam")!;
const conectoresDePrueba = createConnectorRegistry([{ ...real, base: () => `http://api.steampowered.com:${puerto}` }]);
const config = (): ConfigDeSync => ({ pool, conectores: conectoresDePrueba, llavero: anillo, red: { ...red, puertos: [puerto] } });

let propios: unknown = {};
let recientes: unknown = {};
const juego = (appid: number, name: string, playtime_forever: number, rtime_last_played = 0) => ({ appid, name, playtime_forever, rtime_last_played });
const biblioteca = () => ({ response: { game_count: 3, games: [juego(10, "Celeste", 600, 1766000000), juego(20, "Hades", 120, 1750000000), juego(30, "Sin jugar", 0)] } });

const correr = (actor: Actor, id: string, entrada: unknown): Promise<any> => runAction(pool, registro, actor, id, entrada);
const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};

before(async () => {
  servidor = http.createServer((req, res) => {
    req.resume();
    const url = new URL(req.url!, "http://x");
    res.writeHead(url.searchParams.get("key") === LLAVE ? 200 : 403, { "content-type": "application/json" });
    if (url.pathname.startsWith("/ISteamUser/ResolveVanityURL")) return res.end(JSON.stringify({ response: url.searchParams.get("vanityurl") === "ana" ? { steamid: ID, success: 1 } : { success: 42 } }));
    if (url.searchParams.get("steamid") !== ID) return res.end("{}");
    res.end(JSON.stringify(url.pathname.includes("GetRecentlyPlayedGames") ? recientes : propios));
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  puerto = (servidor.address() as AddressInfo).port;
  configurarConexiones({ llavero: anillo, registro: conectoresDePrueba, red: { ...red, puertos: [puerto] } });
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]));
});
after(async () => {
  await pool?.end();
  await base?.stop();
  await new Promise((r) => servidor.close(r));
});

let contador = 0;
async function montar(usuario = ID) {
  const n = ++contador;
  propios = biblioteca();
  recientes = { response: { total_count: 1, games: [{ appid: 10, name: "Celeste", playtime_2weeks: 90, playtime_forever: 600 }] } };
  const espacio = (await correr(ana, "nucleo.listar_espacios", {})).espacios[0].espacio;
  const { area } = await correr(ana, "ver.crear_ver", { espacio, nombre: `Ver ${n}`, motivo: "prueba" });
  const { conexion } = await correr(ana, "nucleo.conectar_api", { conector: "steam", nombre: `Steam ${n}`, secreto: LLAVE, ajustes: { usuario }, area });
  const [{ key_id }] = await sql("select key_id from connections where id = $1", [conexion]);
  const actor: Actor = { userId: ana.userId, keyId: key_id };
  const titulos = async () => (await sql("select r.id, r.version, r.data from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.key = 'titulos' and not r.archived order by r.data->>'nombre'", [area])) as { id: string; version: number; data: any }[];
  return { area, conexion, titulos, corrida: () => sincronizarConexion(config(), actor, conexion) };
}

test("trae los juegos como títulos con sus horas; lo jugado hace poco queda «Viendo»; volver a traer no duplica y actualiza los minutos", async () => {
  const m = await montar();
  const r = await m.corrida();
  assert.equal(r.creados, 3);
  const t = await m.titulos();
  assert.deepEqual(t.map((x) => [x.data.nombre, x.data.tipo, x.data.plataforma, x.data.estado, x.data.minutos_steam, x.data.steam_appid]), [
    ["Celeste", "Juego", "Steam", "Viendo", 600, "10"],
    ["Hades", "Juego", "Steam", "En pausa", 120, "20"],
    ["Sin jugar", "Juego", "Steam", "Quiero ver", 0, "30"],
  ]);
  assert.match(t[0]!.data.portada, /steamstatic\.com\/steam\/apps\/10\/header\.jpg$/);
  assert.equal(t[2]!.data.portada ?? null, null, "sin jugar no lleva portada");
  assert.equal(t[0]!.data.tocado, "2025-12-17");
  const resumen = await correr(ana, "ver.resumen_ver", { area: m.area });
  assert.equal(resumen.titulos.find((x: any) => x.nombre === "Celeste").minutos_total, 600);

  (propios as any).response.games[0].playtime_forever = 700;
  const otra = await m.corrida();
  assert.deepEqual([otra.creados, otra.cambiados], [0, 1]);
  assert.equal((await m.titulos()).length, 3);
  assert.equal((await m.titulos())[0]!.data.minutos_steam, 700);
});

test("lo que la persona cambió a mano no se pisa; una corrida nueva solo actualiza los minutos", async () => {
  const m = await montar();
  await m.corrida();
  const celeste = (await m.titulos())[0]!;
  await correr(ana, "ver.definir_titulo", { area: m.area, titulo: celeste.id, nombre: "Celeste (100%)", estado: "Terminado", plataforma: "Nintendo", motivo: "a mano" });
  (propios as any).response.games[0].playtime_forever = 900;
  await m.corrida();
  const despues = (await m.titulos())[0]!;
  assert.deepEqual([despues.data.nombre, despues.data.estado, despues.data.plataforma, despues.data.minutos_steam], ["Celeste (100%)", "Terminado", "Nintendo", 900]);
  assert.equal((await m.titulos()).length, 3);
});

test("un título escrito a mano con el mismo nombre se adopta: conserva lo suyo, recibe el appid y los minutos, y sigue al día", async () => {
  const m = await montar();
  await correr(ana, "ver.definir_titulo", { area: m.area, nombre: "Hades", tipo: "Juego", estado: "Terminado", plataforma: "PlayStation", motivo: "a mano" });
  await m.corrida();
  const hades = (await m.titulos()).find((x) => x.data.nombre === "Hades")!;
  assert.deepEqual([hades.data.estado, hades.data.plataforma, hades.data.steam_appid, hades.data.minutos_steam], ["Terminado", "PlayStation", "20", 120]);
  (propios as any).response.games[1].playtime_forever = 300;
  await m.corrida();
  assert.equal((await m.titulos()).length, 3);
  assert.equal((await m.titulos()).find((x) => x.data.nombre === "Hades")!.data.minutos_steam, 300);
});

test("con el nombre del perfil resuelve el SteamID64; uno que no existe da un error claro", async () => {
  assert.equal((await (await montar("ana")).corrida()).creados, 3);
  await assert.rejects((await montar("nadie")).corrida(), /Steam no conoce el perfil «nadie»/);
});

test("un perfil privado (respuesta vacía) no escribe nada y dice cómo arreglarlo", async () => {
  const m = await montar();
  propios = { response: {} };
  await assert.rejects(m.corrida(), /«Detalles del juego» en público/);
  assert.equal((await m.titulos()).length, 0);
  assert.match((await sql("select last_error from connections where id = $1", [m.conexion]))[0].last_error ?? "", /en público/);
});
