import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, Llavero, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones, catalogo, configurarConexiones, iniciarAutorizacion, terminarAutorizacion } from "@nodo/nucleo";
import { type ConnectorRegistry, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones as accionesSalud } from "@nodo/salud";
import { type ConfigDeSync, sincronizarConexion } from "../src/sincronizar.ts";

// Withings de punta a punta contra un Withings falso: la autorización (con su envoltura {status, body} y el parámetro
// `action`), la renovación con token de renovación que rota, getmeas por POST de formulario con `lastupdate` y paginación
// por `more`, y la sincronización de pesajes sin duplicar (también lo importado de «yo»).
const ORIGEN = "https://nodo.prueba.test";
const ID = "cliente-withings-1";
const SECRETO = "secreto-withings-abcdef123456";
let base: Base;
let pool: Pool;
let servidor: http.Server;
let puerto = 0;
const ana: Actor = { userId: randomUUID() };
const registro = createRegistry([...acciones, ...accionesSalud]);
const anillo = Llavero.efimero();
const real = catalogo.get("withings")!;
let conectores: ConnectorRegistry;
const red = () => ({ esquemas: ["http"], puertos: [puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async () => [{ address: "127.0.0.1", family: 4 }], tiempoMs: 3000 });
const config = (): ConfigDeSync => ({ pool, conectores, llavero: anillo, red: red() });

// el estado del servicio
let codigos = new Set<string>();
const accesos = new Map<string, number>();
const refrescos = new Set<string>();
let vida = 10800;
let renovaciones = 0;
let retrasoMs = 0;
let ahoraDelServidor = 1_800_000_000;
interface Grupo { grpid: number; date: number; modified: number; attrib: number; measures: { type: number; value: number; unit: number }[] }
let grupos: Grupo[] = [];
const peticiones: { ruta: string; cuerpo: URLSearchParams; autorizacion?: string }[] = [];
const PAGINA = 2;

const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const correr = (actor: Actor, id: string, entrada: unknown): Promise<any> => runAction(pool, registro, actor, id, entrada);
const emitir = () => {
  const access = `wacc-${randomBytes(10).toString("hex")}`;
  const refresh = `wref-${randomBytes(10).toString("hex")}`;
  accesos.set(access, Date.now() + vida * 1000);
  refrescos.add(refresh);
  return { userid: 1234, access_token: access, refresh_token: refresh, expires_in: vida, scope: "user.metrics", token_type: "Bearer" };
};

before(async () => {
  servidor = http.createServer((req, res) => {
    const partes: Buffer[] = [];
    req.on("data", (t: Buffer) => partes.push(t));
    req.on("end", async () => {
      const cuerpo = new URLSearchParams(Buffer.concat(partes).toString());
      const ruta = new URL(req.url!, "http://x").pathname;
      peticiones.push({ ruta, cuerpo, autorizacion: req.headers.authorization });
      // Withings contesta 200 aun con error: el resultado va en `status`
      const dar = (c: unknown) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(c));
      };
      if (ruta === "/v2/oauth2") {
        if (retrasoMs) await new Promise((r) => setTimeout(r, retrasoMs));
        if (cuerpo.get("action") !== "requesttoken" || cuerpo.get("client_id") !== ID || cuerpo.get("client_secret") !== SECRETO) return dar({ status: 342 });
        if (cuerpo.get("grant_type") === "authorization_code") {
          if (!codigos.delete(cuerpo.get("code") ?? "")) return dar({ status: 293 });
          return dar({ status: 0, body: emitir() });
        }
        if (cuerpo.get("grant_type") === "refresh_token") {
          // el anterior deja de valer cuando se usa
          if (!refrescos.delete(cuerpo.get("refresh_token") ?? "")) return dar({ status: 401 });
          renovaciones++;
          return dar({ status: 0, body: emitir() });
        }
        return dar({ status: 201 });
      }
      if (ruta === "/measure" && req.method === "POST") {
        const t = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
        const exp = t ? accesos.get(t) : undefined;
        if (!exp || exp <= Date.now()) return dar({ status: 401 });
        const desde = Number(cuerpo.get("lastupdate") ?? 0);
        const offset = Number(cuerpo.get("offset") ?? 0);
        const todos = grupos.filter((g) => g.modified > desde);
        const pagina = todos.slice(offset, offset + PAGINA);
        const mas = offset + PAGINA < todos.length;
        return dar({ status: 0, body: { updatetime: ahoraDelServidor, timezone: "America/Mexico_City", measuregrps: pagina, more: mas ? 1 : 0, offset: mas ? offset + PAGINA : 0 } });
      }
      dar({ status: 2554 });
    });
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  puerto = (servidor.address() as AddressInfo).port;
  conectores = new Map([["withings", {
    ...real,
    base: () => `http://wbsapi.withings.net:${puerto}`,
    oauth2: { ...real.oauth2!, token: `http://wbsapi.withings.net:${puerto}/v2/oauth2` },
  }]]);
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  configurarConexiones({ llavero: anillo, registro: conectores, origen: ORIGEN, pool, red: red() });
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]));
  await sql("update profiles set is_operator = true where user_id = $1", [ana.userId]);
  await correr(ana, "nucleo.configurar_aplicacion_de_api", { conector: "withings", client_id: ID, secreto: SECRETO });
});
after(async () => {
  await pool?.end();
  await base?.stop();
  await new Promise((r) => servidor.close(r));
});

// pesajes: 2026-12-1x a las 14:00 UTC; el grpid es de Withings
const grupo = (grpid: number, dia: number, kilos: number, extra: Grupo["measures"] = [], attrib = 0, modified = 1_000 + grpid): Grupo => ({
  grpid, attrib, modified, date: Date.UTC(2026, 11, dia, 14) / 1000,
  measures: [{ type: 1, value: Math.round(kilos * 1000), unit: -3 }, ...extra],
});

let contador = 0;
async function area() {
  const n = ++contador;
  const espacio = (await correr(ana, "nucleo.listar_espacios", {})).espacios[0].espacio;
  const { area, colecciones } = await correr(ana, "salud.crear_salud", { espacio, nombre: `Salud ${n}`, motivo: "prueba" });
  return { n, area, colecciones, pesajes: async () => (await sql("select data, fingerprint, version from records where collection_id = $1 and not archived order by data->>'fecha'", [colecciones.pesajes])) };
}
async function conectar(a: { area: string }, nombre: string) {
  const { url } = await iniciarAutorizacion(pool, { userId: ana.userId, sesion: "s", conector: "withings", nombre, area: a.area });
  const q = new URL(url).searchParams;
  const codigo = randomBytes(6).toString("hex");
  codigos.add(codigo);
  const r = await terminarAutorizacion(pool, { userId: ana.userId, sesion: "s", consulta: new URLSearchParams({ code: codigo, state: q.get("state")! }) });
  assert.equal(r.ok, true, r.mensaje);
  const [c] = await sql("select id, key_id from connections where user_id = $1 and name = $2", [ana.userId, nombre]);
  return { url, conexion: c.id as string, actor: { userId: ana.userId, keyId: c.key_id } as Actor };
}

test("la dirección de autorización de Withings, el canje con `action=requesttoken` y su envoltura {status, body}", async () => {
  const a = await area();
  const c = await conectar(a, `Withings ${a.n}`);
  const u = new URL(c.url);
  assert.equal(`${u.origin}${u.pathname}`, "https://account.withings.com/oauth2_user/authorize2");
  assert.deepEqual([u.searchParams.get("response_type"), u.searchParams.get("scope"), u.searchParams.get("client_id"), u.searchParams.get("redirect_uri")], ["code", "user.metrics,user.activity", ID, `${ORIGEN}/api/conexiones/oauth/retorno`]);
  const canje = peticiones.filter((p) => p.ruta === "/v2/oauth2").at(-1)!.cuerpo;
  assert.deepEqual([canje.get("action"), canje.get("grant_type"), canje.get("client_secret"), canje.get("redirect_uri")], ["requesttoken", "authorization_code", SECRETO, `${ORIGEN}/api/conexiones/oauth/retorno`]);
  const [f] = await sql("select credential, external_id, status from connections where id = $1", [c.conexion]);
  assert.deepEqual([f.credential, f.external_id, f.status], ["oauth2", "1234", "activa"]);
  // un código que Withings no reconoce (estado 293 en un 200) es un rechazo, no una conexión a medias
  const { url } = await iniciarAutorizacion(pool, { userId: ana.userId, sesion: "s", conector: "withings", nombre: "No sale", area: a.area });
  const r = await terminarAutorizacion(pool, { userId: ana.userId, sesion: "s", consulta: new URLSearchParams({ code: "inventado", state: new URL(url).searchParams.get("state")! }) });
  assert.equal(r.ok, false);
  assert.match(r.mensaje, /estado 293/);
  assert.equal((await sql("select count(*)::int as n from connections where name = 'No sale'"))[0].n, 0);
});

test("la primera corrida trae todo el historial por `lastupdate=0`, con paginación; la segunda no duplica y pide desde la marca", async () => {
  grupos = [
    grupo(1, 1, 80, [{ type: 6, value: 200, unit: -1 }, { type: 8, value: 160, unit: -1 }]),
    grupo(2, 2, 79.5),
    grupo(3, 3, 79.9, [], 1), // ambigua: otra persona usó la báscula
    grupo(4, 4, 79),
    { grpid: 5, attrib: 0, modified: 1_005, date: Date.UTC(2026, 11, 5, 14) / 1000, measures: [{ type: 6, value: 200, unit: -1 }] }, // sin peso: no es un pesaje
    grupo(6, 6, 78.5),
  ];
  const a = await area();
  const c = await conectar(a, `Withings ${a.n}`);
  peticiones.length = 0;
  const r = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([r.creados, r.cambiados, r.archivados], [4, 0, 0]);
  const p = await a.pesajes();
  assert.deepEqual(p.map((x) => x.data.kilos), [80, 79.5, 79, 78.5]);
  assert.equal(p[0].data.grasa, 20);
  assert.deepEqual([p[0].data.origen, p[0].data.medido_en, p[0].data.fecha], ["withings", "2026-12-01T14:00:00Z", "2026-12-01"]);
  assert.deepEqual(p.map((x) => x.fingerprint.replace(`conector:${c.conexion}:`, "")), ["1", "2", "4", "6"]);
  // pidió con POST de formulario, Bearer, los tipos de medida y solo mediciones reales, por páginas
  const medidas = peticiones.filter((x) => x.ruta === "/measure");
  assert.equal(medidas.length, 3, "6 grupos de a 2");
  assert.deepEqual([medidas[0]!.cuerpo.get("action"), medidas[0]!.cuerpo.get("meastypes"), medidas[0]!.cuerpo.get("category"), medidas[0]!.cuerpo.get("lastupdate"), medidas[1]!.cuerpo.get("offset")], ["getmeas", "1,6,8,76,77,88", "1", "0", "2"]);
  assert.match(medidas[0]!.autorizacion ?? "", /^Bearer wacc-/);

  peticiones.length = 0;
  const otra = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([otra.creados, otra.cambiados, otra.archivados], [0, 0, 0]);
  const marca = Number(peticiones.find((x) => x.ruta === "/measure")!.cuerpo.get("lastupdate"));
  assert.equal(marca, ahoraDelServidor - 60, "desde la marca de la corrida anterior, con margen");
  assert.equal((await a.pesajes()).length, 4);
});

test("una medida que Withings corrigió se aplica con la versión leída; lo nuevo llega sin repetir lo viejo", async () => {
  grupos = [grupo(10, 1, 70), grupo(11, 2, 70.4)];
  const a = await area();
  const c = await conectar(a, `Withings ${a.n}`);
  await sincronizarConexion(config(), c.actor, c.conexion);
  ahoraDelServidor += 600;
  // Withings corrige el segundo y añade uno
  grupos = [grupo(10, 1, 70), { ...grupo(11, 2, 70.1), modified: ahoraDelServidor - 10 }, { ...grupo(12, 3, 69.9), modified: ahoraDelServidor - 5 }];
  const r = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([r.creados, r.cambiados, r.archivados], [1, 1, 0]);
  const p = await a.pesajes();
  assert.deepEqual(p.map((x) => [x.data.kilos, x.version]), [[70, 1], [70.1, 2], [69.9, 1]]);
});

test("una carga larga sigue por la página en que se quedó", async () => {
  grupos = Array.from({ length: 13 }, (_, i) => grupo(100 + i, 1 + i, 75 - i * 0.1));
  const a = await area();
  const c = await conectar(a, `Withings ${a.n}`);
  const uno = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.equal(uno.creados, 10, "5 páginas de 2 por corrida");
  assert.equal((await sql("select position->'pesajes'->>'offset' as o from connections where id = $1", [c.conexion]))[0].o, "10");
  const dos = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.equal(dos.creados, 3);
  assert.equal((await a.pesajes()).length, 13);
  assert.equal((await sincronizarConexion(config(), c.actor, c.conexion)).creados, 0);
});

test("lo importado de «yo» con su huella de Withings se reconoce y no se duplica", async () => {
  grupos = [grupo(200, 1, 81), grupo(201, 2, 80.8)];
  const a = await area();
  await withActor(pool, ana, async (tx) => {
    await applyChange(tx, { collectionId: a.colecciones.pesajes!, change: { kind: "create", data: { fecha: "2026-12-01", medido_en: "2026-12-01T14:00:00Z", kilos: 80.9, origen: "withings" } }, reason: "traído de yo", fingerprint: "withings|200" });
  });
  const c = await conectar(a, `Withings ${a.n}`);
  const r = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([r.creados, r.cambiados], [1, 1], "w200 se toma por suyo y se corrige (80.9 a 81)");
  const p = await a.pesajes();
  assert.equal(p.length, 2);
  assert.deepEqual(p.map((x) => x.data.kilos), [81, 80.8]);
});

test("la renovación rota el token de renovación y se guarda siempre el nuevo; en carrera solo renueva una", async () => {
  vida = 200;
  const a = await area();
  const c = await conectar(a, `Withings ${a.n}`);
  vida = 10800;
  retrasoMs = 200;
  const antes = renovaciones;
  const salidas = await Promise.all([1, 2, 3].map(() => correr(ana, "nucleo.probar_conexion", { conexion: c.conexion })));
  retrasoMs = 0;
  assert.ok(salidas.every((s) => s.ok === true), JSON.stringify(salidas));
  assert.equal(renovaciones, antes + 1);
  // un 401 dentro de un 200 (el estilo de Withings) también renueva y reintenta
  accesos.clear();
  assert.equal((await correr(ana, "nucleo.probar_conexion", { conexion: c.conexion })).ok, true);
  assert.equal(renovaciones, antes + 2);
  // con el token de renovación revocado (Withings contesta 401 dentro de un 200) la conexión pide volver a autorizar
  refrescos.clear();
  accesos.clear();
  await assert.rejects(correr(ana, "nucleo.probar_conexion", { conexion: c.conexion }), (e: unknown) => e instanceof DomainError && (e.detail as { reautorizar?: boolean })?.reautorizar === true);
  assert.equal((await sql("select status from connections where id = $1", [c.conexion]))[0].status, "reautorizar");
});

test("desconectar borra los tokens; Withings no firma sus avisos, así que no hay punto de entrada para ellos", async () => {
  const a = await area();
  const c = await conectar(a, `Withings ${a.n}`);
  assert.deepEqual(await correr(ana, "nucleo.desconectar_conexion", { conexion: c.conexion }), { conexion: c.conexion, revocada: null });
  const [f] = await sql("select status, secret_enc, external_id from connections where id = $1", [c.conexion]);
  assert.deepEqual([f.status, f.secret_enc, f.external_id], ["desconectada", null, null]);
  assert.equal(catalogo.get("withings")!.webhook, undefined);
  const { servicios } = await correr(ana, "nucleo.listar_catalogo_de_apis", {});
  assert.equal(servicios.find((s: any) => s.id === "withings").oauth.aviso, null);
});

test("un pesaje migrado con el mismo origen e instante se adopta; uno que la base rechaza se salta sin tumbar la corrida, y la conexión lo cuenta", async () => {
  // dos migrados (uno con otra huella y otro con su peso editado), uno nuevo y uno con fecha futura que la base rechaza
  grupos = [grupo(300, 1, 82, [{ type: 6, value: 200, unit: -1 }]), grupo(301, 2, 81.5), grupo(302, 3, 81), { ...grupo(303, 4, 80.5), date: Date.UTC(2031, 0, 1, 14) / 1000 }];
  const a = await area();
  await withActor(pool, ana, async (tx) => {
    await applyChange(tx, { collectionId: a.colecciones.pesajes!, change: { kind: "create", data: { fecha: "2026-12-01", medido_en: "2026-12-01T14:00:00Z", kilos: 82, origen: "withings" } }, reason: "migrado", fingerprint: "salud|m1" });
    await applyChange(tx, { collectionId: a.colecciones.pesajes!, change: { kind: "create", data: { fecha: "2026-12-02", medido_en: "2026-12-02T14:00:00Z", kilos: 81.2, origen: "withings" } }, reason: "migrado", fingerprint: "salud|m2" });
  });
  const c = await conectar(a, `Withings ${a.n}`);
  const r = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([r.creados, r.adoptados, r.saltados], [1, 2, 1]);
  const p = await a.pesajes();
  assert.deepEqual(p.map((x) => x.data.kilos), [82, 81.2, 81], "lo editado no se pisa y lo que faltaba (la grasa) se completa");
  assert.equal(p[0].data.grasa, 20);
  // la segunda corrida: lo mismo, sin cambios, y el que no entra sigue sin tumbarla
  const otra = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([otra.creados, otra.cambiados, otra.saltados], [0, 0, 0]);
  assert.equal((await a.pesajes()).length, 3);
  const lista = await correr(ana, "nucleo.listar_conexiones", {});
  const u = lista.conexiones.find((x: any) => x.conexion === c.conexion).ultima_corrida;
  assert.ok(u && typeof u.adoptados === "number");
});

test("un pesaje que el servicio mueve a un instante que ya tiene otro del mismo origen cuenta como «ya estaba» y no tumba la corrida", async () => {
  ahoraDelServidor = 1_800_000_000;
  grupos = [grupo(500, 1, 82), grupo(501, 2, 81)];
  const a = await area();
  const c = await conectar(a, `Withings ${a.n}`);
  assert.equal((await sincronizarConexion(config(), c.actor, c.conexion)).creados, 2);
  // el servicio corrige el primero al instante del segundo
  grupos = [{ ...grupo(500, 2, 82, [], 0, 1_800_000_100), date: Date.UTC(2026, 11, 2, 14) / 1000 }];
  const r = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([r.creados, r.cambiados, r.adoptados, r.saltados], [0, 0, 1, 0]);
  assert.equal((await a.pesajes()).length, 2);
});

const migrado = (a: { colecciones: Record<string, string> }, dia: number, kilos: number, id: string) =>
  withActor(pool, ana, (tx) => applyChange(tx, { collectionId: a.colecciones.pesajes!, change: { kind: "create", data: { fecha: `2026-12-${String(dia).padStart(2, "0")}`, kilos, origen: "withings" } }, reason: "migrado", fingerprint: `salud|${id}` }));

test("un pesaje migrado sin hora se adopta por fecha: el que coincide en kilos, si no el primero del día; los demás del día se crean", async () => {
  const a = await area();
  for (let d = 1; d <= 5; d++) await migrado(a, d, 80 + d / 10, `a${d}`);
  await migrado(a, 6, 80, "a6");
  await migrado(a, 7, 75, "a7");
  grupos = [
    ...[1, 2, 3, 4, 5].map((d) => grupo(400 + d, d, 80 + d / 10)),
    { ...grupo(406, 6, 79), date: Date.UTC(2026, 11, 6, 8) / 1000 },
    { ...grupo(407, 6, 80.1), date: Date.UTC(2026, 11, 6, 18) / 1000 },
    grupo(408, 7, 78),
  ];
  const c = await conectar(a, `Withings ${a.n}`);
  const r = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([r.adoptados, r.creados, r.saltados, r.reparados], [7, 1, 0, 0]);
  const p = await a.pesajes();
  assert.equal(p.length, 8, "5 + 2 del día 6 + 1 del día 7: ninguno duplicado");
  const dia6 = p.filter((x) => x.data.fecha === "2026-12-06");
  assert.deepEqual(dia6.map((x) => [x.data.kilos, x.data.medido_en]).sort(), [[79, "2026-12-06T08:00:00Z"], [80, "2026-12-06T18:00:00Z"]], "el de 80.1 adoptó al migrado de 80 y el de 79 se creó");
  const a7 = p.find((x) => x.data.fecha === "2026-12-07")!;
  assert.deepEqual([a7.data.kilos, a7.data.medido_en, a7.fingerprint], [75, "2026-12-07T14:00:00Z", "salud|a7"], "ninguno coincidía: el primero del día, sin pisar sus kilos");
  const otra = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([otra.creados, otra.cambiados, otra.adoptados, otra.saltados], [0, 0, 0, 0]);
  assert.equal((await a.pesajes()).length, 8);
});

test("lo que una corrida vieja ya duplicó se repara solo: se archiva el migrado sin hora; si los kilos difieren se deja y se cuenta; la tercera corrida no cambia nada", async () => {
  const a = await area();
  const c = await conectar(a, `Withings ${a.n}`);
  // 12 migrados sin hora y el mismo día, ya duplicados por la corrida vieja (con la huella de esta conexión y su hora)
  const dias = Array.from({ length: 12 }, (_, i) => i + 1);
  for (const d of dias) await migrado(a, d, 79 + d / 10, `v${d}`);
  await migrado(a, 13, 70, "v13");
  grupos = [...dias.map((d) => grupo(500 + d, d, 79 + d / 10)), grupo(513, 13, 80)];
  await withActor(pool, ana, async (tx) => {
    for (const g of grupos) {
      const f = new Date(g.date * 1000);
      await applyChange(tx, { collectionId: a.colecciones.pesajes!, change: { kind: "create", data: { fecha: f.toISOString().slice(0, 10), medido_en: f.toISOString().replace(/\.\d{3}Z$/, "Z"), kilos: g.measures[0]!.value / 1000, origen: "withings" } }, reason: "corrida vieja", fingerprint: `conector:${c.conexion}:${g.grpid}` });
    }
  });
  assert.equal((await a.pesajes()).length, 26, "hoy hay dos por día");
  const r = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([r.creados, r.reparados, r.revisar], [0, 12, 1]);
  const p = await a.pesajes();
  assert.equal(p.length, 14, "12 con su hora, y el del día 13 por duplicado: el migrado con otros kilos se dejó");
  assert.equal(p.filter((x) => x.fingerprint.startsWith("salud|")).length, 1);
  assert.match(r.motivos.join(" "), /revísalo/);
  // archivado, no borrado: se puede restaurar desde el libro
  assert.equal((await sql("select count(*)::int as n from records where collection_id = $1 and archived and fingerprint like 'salud|v%'", [a.colecciones.pesajes]))[0].n, 12);
  const lista = await correr(ana, "nucleo.listar_conexiones", {});
  const u = lista.conexiones.find((x: any) => x.conexion === c.conexion).ultima_corrida;
  assert.deepEqual([u.reparados, u.revisar], [12, 1]);
  // la tercera: nada se repara ni se crea otra vez; el del día 13 sigue pendiente de revisar
  const otra = await sincronizarConexion(config(), c.actor, c.conexion);
  assert.deepEqual([otra.creados, otra.cambiados, otra.archivados, otra.reparados, otra.revisar], [0, 0, 0, 0, 1]);
  assert.equal((await a.pesajes()).length, 14);
});
