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

// La sincronización de Trakt hacia Ver y jugar contra un Trakt falso (sin llave real). Las formas siguen la documentación de la API v2;
// con una llave real falta comprobarlas a mano.
const LLAVE = "client-id-de-trakt-falso-5521";
let puerto = 0;
let servidor: http.Server;
let base: Base;
let pool: Pool;
let cabecerasVistas: http.IncomingHttpHeaders = {};
const ana: Actor = { userId: randomUUID() };
const registro = createRegistry([...acciones, ...accionesVer]);
const anillo = Llavero.efimero();
const red = { esquemas: ["http"], puertos: [0], direccionesPermitidas: ["127.0.0.1"], resolver: async () => [{ address: "127.0.0.1", family: 4 }], tiempoMs: 3000 };
const real = conectores.find((c) => c.id === "trakt")!;
const conectoresDePrueba = createConnectorRegistry([{ ...real, base: () => `http://api.trakt.tv:${puerto}` }]);
const config = (): ConfigDeSync => ({ pool, conectores: conectoresDePrueba, llavero: anillo, red: { ...red, puertos: [puerto] } });

const ids = (n: number) => ({ trakt: n, slug: `x-${n}`, imdb: `tt${n}`, tmdb: n });
// a mediodía UTC, para que el día sea el mismo en la zona de la persona (México) que en UTC
const hace = (dias: number) => `${new Date(Date.now() - dias * 86_400_000).toISOString().slice(0, 10)}T12:00:00.000Z`;
const temporadas = (...caps: number[]) => caps.map((c, i) => ({ number: i + 1, episodes: Array.from({ length: c }, (_, k) => ({ number: k + 1, plays: 1 })) }));
let series: unknown[] = [];
let peliculas: unknown[] = [];
let pSeries: unknown[] = [];
let pPeliculas: unknown[] = [];
const datos = () => {
  series = [
    { plays: 10, last_watched_at: hace(400), show: { title: "Dark", year: 2017, ids: ids(1), aired_episodes: 26 }, seasons: temporadas(10, 8, 8) },
    { plays: 5, last_watched_at: hace(3), show: { title: "Severance", year: 2022, ids: ids(2), aired_episodes: 19 }, seasons: [{ number: 0, episodes: [{ number: 1 }] }, ...temporadas(9)] },
    { plays: 2, last_watched_at: hace(200), show: { title: "Lost", year: 2004, ids: ids(3), aired_episodes: 121 }, seasons: temporadas(5) },
  ];
  peliculas = [{ plays: 1, last_watched_at: hace(10), movie: { title: "Perfect Blue", year: 1997, ids: ids(10) } }];
  pSeries = [{ rank: 1, listed_at: hace(5), type: "show", show: { title: "Mushishi", year: 2005, ids: ids(4) } }, { rank: 2, type: "show", show: { title: "Severance", year: 2022, ids: ids(2) } }];
  pPeliculas = [{ rank: 1, type: "movie", movie: { title: "Akira", year: 1988, ids: ids(11) } }];
};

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
    cabecerasVistas = req.headers;
    const ok = req.headers["trakt-api-key"] === LLAVE && req.headers["trakt-api-version"] === "2";
    res.writeHead(!ok ? 403 : req.url!.includes("/nadie") ? 404 : 200, { "content-type": "application/json" });
    const { pathname } = new URL(req.url!, "http://x");
    const [, , usuario, grupo, tipo] = pathname.split("/");
    if (usuario !== "ana") return res.end("{}");
    if (!grupo) return res.end(JSON.stringify({ username: "ana" }));
    res.end(JSON.stringify(grupo === "watched" ? (tipo === "shows" ? series : peliculas) : tipo === "shows" ? pSeries : pPeliculas));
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
async function montar(usuario = "ana") {
  const n = ++contador;
  datos();
  const espacio = (await correr(ana, "nucleo.listar_espacios", {})).espacios[0].espacio;
  const { area } = await correr(ana, "ver.crear_ver", { espacio, nombre: `Ver ${n}`, motivo: "prueba" });
  const { conexion } = await correr(ana, "nucleo.conectar_api", { conector: "trakt", nombre: `Trakt ${n}`, secreto: LLAVE, ajustes: { usuario }, area });
  const [{ key_id }] = await sql("select key_id from connections where id = $1", [conexion]);
  const actor: Actor = { userId: ana.userId, keyId: key_id };
  const titulos = async () => (await sql("select r.id, r.version, r.data from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.key = 'titulos' and not r.archived order by r.data->>'nombre'", [area])) as { id: string; version: number; data: any }[];
  return { area, conexion, titulos, corrida: () => sincronizarConexion(config(), actor, conexion) };
}

test("trae vistos como Terminado, series a medias como Viendo o En pausa y pendientes como Quiero ver, sin duplicar lo que está en las dos listas", async () => {
  const m = await montar();
  const r = await m.corrida();
  assert.equal(r.creados, 6);
  assert.equal(cabecerasVistas["trakt-api-version"], "2");
  const t = await m.titulos();
  assert.deepEqual(t.map((x) => [x.data.nombre, x.data.tipo, x.data.estado, x.data.trakt_id]), [
    ["Akira", "Película", "Quiero ver", "pelicula-11"],
    ["Dark", "Serie", "Terminado", "serie-1"],
    ["Lost", "Serie", "En pausa", "serie-3"],
    ["Mushishi", "Serie", "Quiero ver", "serie-4"],
    ["Perfect Blue", "Película", "Terminado", "pelicula-10"],
    ["Severance", "Serie", "Viendo", "serie-2"],
  ]);
  assert.equal(t.find((x) => x.data.nombre === "Dark")!.data.total_capitulos, 26);
  assert.equal(t.find((x) => x.data.nombre === "Severance")!.data.tocado, hace(3).slice(0, 10));
  const otra = await m.corrida();
  assert.deepEqual([otra.creados, (await m.titulos()).length], [0, 6]);
});

test("avanzar en Trakt actualiza el estado; lo demás que se cambió a mano no se pisa", async () => {
  const m = await montar();
  await m.corrida();
  const mushishi = (await m.titulos()).find((x) => x.data.nombre === "Mushishi")!;
  await correr(ana, "ver.definir_titulo", { area: m.area, titulo: mushishi.id, nombre: "Mushishi (anime)", nota: "me gusta", motivo: "a mano" });
  pSeries.shift();
  series.push({ plays: 1, last_watched_at: hace(1), show: { title: "Mushishi (anime)", year: 2005, ids: ids(4), aired_episodes: 26 }, seasons: temporadas(3) });
  await m.corrida();
  const t = await m.titulos();
  assert.equal(t.length, 6);
  const despues = t.find((x) => x.data.trakt_id === "serie-4")!;
  assert.deepEqual([despues.data.nombre, despues.data.nota, despues.data.estado], ["Mushishi (anime)", "me gusta", "Viendo"]);
});

test("un título escrito a mano con el mismo nombre y tipo se adopta sin duplicarlo", async () => {
  const m = await montar();
  await correr(ana, "ver.definir_titulo", { area: m.area, nombre: "Dark", tipo: "Serie", estado: "Lo dejé", plataforma: "Netflix", motivo: "a mano" });
  await m.corrida();
  const t = await m.titulos();
  assert.equal(t.length, 6);
  const dark = t.find((x) => x.data.nombre === "Dark")!;
  assert.deepEqual([dark.data.plataforma, dark.data.trakt_id, dark.data.estado], ["Netflix", "serie-1", "Terminado"]);
});

test("un usuario que no existe o un perfil privado no escribe nada y dice cómo arreglarlo", async () => {
  const m = await montar("nadie");
  await assert.rejects(m.corrida(), /perfil en público/);
  assert.equal((await m.titulos()).length, 0);
});
