import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { Llavero, type Pool, createPool } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones, catalogo, configurarConexiones } from "@nodo/nucleo";
import { type ConnectorRegistry, createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import type pg from "pg";
import { type ProveedorFalso, firmaDeHevy, proveedorFalso } from "../../../packages/plugin-sdk/test/proveedor-falso.ts";
import { createApp } from "../src/app.ts";
import { INVITATION_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";

// Las dos rutas de OAuth de los conectores y el punto de entrada de los avisos de Hevy, por HTTP, con sesión real, contra
// un Hevy falso: el CSRF, la sesión a la que se ata el `state`, que la vuelta nunca salga de la web y el tope del aviso.
const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";
let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let app: Hono;
let falso: ProveedorFalso;
const cookie = {} as Record<string, string>;
let areaAna = "";
const real = catalogo.get("hevy")!;

async function pedir(path: string, o: { metodo?: string; body?: unknown; cuerpoCrudo?: string; cookie?: string; headers?: Record<string, string> } = {}) {
  const res = await app.request(ORIGEN + path, {
    method: o.metodo ?? (o.body === undefined && o.cuerpoCrudo === undefined ? "GET" : "POST"),
    headers: { ...(o.body === undefined ? {} : { "content-type": "application/json" }), ...(o.cookie ? { cookie: o.cookie } : {}), ...o.headers },
    body: o.cuerpoCrudo ?? (o.body === undefined ? undefined : JSON.stringify(o.body)),
    redirect: "manual",
  });
  const texto = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(texto);
  } catch {}
  return { status: res.status, json, texto, headers: res.headers, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}
const accion = async (quien: string, id: string, body: unknown = {}) => (await pedir(`/api/v1/acciones/${id}`, { body, cookie: cookie[quien] })).json;
const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};

before(async () => {
  falso = await proveedorFalso();
  const registro: ConnectorRegistry = new Map([["hevy", { ...real, base: () => `http://api.hevyapp.com:${falso.puerto}`, oauth2: { ...real.oauth2!, token: `http://hevy.test:${falso.puerto}/api/token` } }]]);
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 6);
  authDb = authPool(base.authUrl);
  configurarConexiones({ llavero: Llavero.efimero(), registro, origen: ORIGEN, pool: appDb, red: { esquemas: ["http"], puertos: [falso.puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async () => [{ address: "127.0.0.1", family: 4 }], tiempoMs: 3000 } });
  const auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  app = createApp({ pool: appDb, auth, registry: createRegistry(acciones), origin: ORIGEN, maxPerMinute: 1000 });
  for (const nombre of ["ana", "beto"]) {
    const r = await pedir("/api/auth/sign-up/email", { body: { email: `${nombre}@ejemplo.test`, password: "una-clave-larga-de-prueba", name: nombre, username: nombre }, headers: { origin: ORIGEN, [INVITATION_HEADER]: INVITACION } });
    assert.equal(r.status, 200);
    cookie[nombre] = r.cookie;
  }
  await sql("update profiles set is_operator = true where username = 'ana'");
  const personal = (await accion("ana", "nucleo.listar_espacios")).espacios[0].espacio;
  areaAna = (await accion("ana", "nucleo.crear_area", { espacio: personal, nombre: "Salud", motivo: "para Hevy" })).area;
  const r = await accion("ana", "nucleo.configurar_aplicacion_de_api", { conector: "hevy", client_id: falso.clienteId, secreto: falso.secreto });
  assert.equal(r.conector, "hevy");
});
after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
  await falso.cerrar();
});

const iniciar = (quien: string | null, body: unknown, extra: Record<string, string> = {}) => pedir("/api/conexiones/oauth/iniciar", { body, cookie: quien ? cookie[quien] : undefined, headers: { origin: ORIGEN, ...extra } });

test("iniciar pide sesión, JSON y el mismo origen; no lleva al servicio sin un área válida", async () => {
  assert.equal((await iniciar(null, { conector: "hevy", area: areaAna })).status, 401);
  assert.equal((await pedir("/api/conexiones/oauth/iniciar", { cuerpoCrudo: "conector=hevy", cookie: cookie.ana, headers: { origin: ORIGEN, "content-type": "text/plain" } })).status, 400);
  // un formulario de otro sitio con la cookie de la persona: lo frena la protección contra CSRF de la API
  const ajeno = await pedir("/api/conexiones/oauth/iniciar", { cuerpoCrudo: JSON.stringify({ conector: "hevy", area: areaAna }), cookie: cookie.ana, headers: { origin: "https://evil.test", "content-type": "application/x-www-form-urlencoded" } });
  assert.equal(ajeno.status, 403);
  assert.equal((await iniciar("ana", { conector: "hevy" })).status, 400, "sin área");
  assert.equal((await iniciar("ana", { conector: "Hevy!", area: areaAna })).status, 400);
  assert.equal((await iniciar("ana", { conector: "hevy", area: "no-es-un-uuid" })).status, 400);
  assert.equal((await iniciar("beto", { conector: "hevy", area: areaAna })).status, 404, "el área de otra persona no existe para ella");
  const ok = await iniciar("ana", { conector: "hevy", area: areaAna });
  assert.equal(ok.status, 200);
  assert.ok(new URL(ok.json.url).searchParams.get("state"));
});

test("la vuelta: éxito con la sesión que inició, y nunca sale de la web", async () => {
  const { json } = await iniciar("ana", { conector: "hevy", area: areaAna, nombre: "Hevy por HTTP", volver: "/a/algo/salud/conexiones" });
  const state = new URL(json.url).searchParams.get("state")!;
  const codigo = falso.autorizar("ana");
  const vuelta = await pedir(`/api/conexiones/oauth/retorno?code=${codigo}&state=${state}`, { cookie: cookie.ana });
  assert.equal(vuelta.status, 302);
  const destino = vuelta.headers.get("location")!;
  assert.ok(destino.startsWith("/a/algo/salud/conexiones?"), destino);
  const q = new URL(destino, ORIGEN).searchParams;
  assert.deepEqual([q.get("conexion"), q.get("servicio")], ["ok", "hevy"]);
  assert.match(q.get("mensaje")!, /Hevy quedó conectado como ana/);
  assert.equal(vuelta.headers.get("cache-control"), "no-store");
  const { conexiones } = await accion("ana", "nucleo.listar_conexiones");
  assert.deepEqual(conexiones.map((c: any) => [c.nombre, c.estado, c.credencial, c.cuenta]), [["Hevy por HTTP", "activa", "oauth2", "ana"]]);

  // repetida: el `state` ya se gastó
  const otra = await pedir(`/api/conexiones/oauth/retorno?code=${falso.autorizar("ana")}&state=${state}`, { cookie: cookie.ana });
  assert.equal(otra.status, 302);
  assert.equal(new URL(otra.headers.get("location")!, ORIGEN).searchParams.get("conexion"), "error");
  // la vuelta siempre es una ruta propia, aunque lo pida otra cosa al iniciar
  for (const volver of ["https://evil.test/x", "//evil.test", "javascript:alert(1)"]) {
    const i = await iniciar("ana", { conector: "hevy", area: areaAna, volver });
    const v = await pedir(`/api/conexiones/oauth/retorno?error=access_denied&state=${new URL(i.json.url).searchParams.get("state")}`, { cookie: cookie.ana });
    assert.match(v.headers.get("location")!, /^\/integraciones\?conexion=error/);
  }
});

test("la vuelta sin sesión, con la sesión de otra persona o de otra sesión de la misma no conecta nada", async () => {
  const { json } = await iniciar("ana", { conector: "hevy", area: areaAna, nombre: "Hevy robada" });
  const state = new URL(json.url).searchParams.get("state")!;
  const codigo = falso.autorizar("intruso");
  const mensajeDe = (r: { headers: Headers }) => new URL(r.headers.get("location")!, ORIGEN).searchParams;
  // sin cookie (alguien que abre el enlace sin sesión)
  const sin = await pedir(`/api/conexiones/oauth/retorno?code=${codigo}&state=${state}`);
  assert.equal(sin.status, 302);
  assert.equal(mensajeDe(sin).get("conexion"), "error");
  assert.match(mensajeDe(sin).get("mensaje")!, /sesión/);
  // con la sesión de otra persona
  const otra = await pedir(`/api/conexiones/oauth/retorno?code=${codigo}&state=${state}`, { cookie: cookie.beto });
  assert.equal(mensajeDe(otra).get("conexion"), "error");
  // con otra sesión de la misma persona: se rechaza y el `state` queda gastado
  const nueva = await pedir("/api/auth/sign-in/email", { body: { email: "ana@ejemplo.test", password: "una-clave-larga-de-prueba" }, headers: { origin: ORIGEN } });
  assert.equal(nueva.status, 200);
  const otraSesion = await pedir(`/api/conexiones/oauth/retorno?code=${codigo}&state=${state}`, { cookie: nueva.cookie });
  assert.equal(mensajeDe(otraSesion).get("conexion"), "error");
  assert.match(mensajeDe(otraSesion).get("mensaje")!, /otra sesión/);
  const enLaBuena = await pedir(`/api/conexiones/oauth/retorno?code=${codigo}&state=${state}`, { cookie: cookie.ana });
  assert.equal(mensajeDe(enLaBuena).get("conexion"), "error");
  assert.equal((await sql("select count(*)::int as n from connections where name = 'Hevy robada'"))[0].n, 0);
  assert.equal(falso.codigos.has(codigo), true, "el código nunca se canjeó");
});

test("el aviso de Hevy entra sin cookie ni Origin, solo con firma válida; responde rápido; tiene tope y límite de cuerpo", async () => {
  const [{ id: conexion }] = await sql("select id from connections where name = 'Hevy por HTTP'");
  await sql("delete from jobs where kind = 'sincronizar'");
  const cuerpo = JSON.stringify({ type: "workout.created", workoutId: "w-9", userId: "hevy-ana" });
  const aviso = (c: string, firma?: string, tipo = "application/json") => pedir("/api/conexiones/hevy/aviso", { cuerpoCrudo: c, headers: { "content-type": tipo, ...(firma ? { "hevy-signature": firma } : {}) } });
  assert.equal((await aviso(cuerpo)).status, 401);
  assert.equal((await aviso(cuerpo, firmaDeHevy("otro", cuerpo))).status, 401);
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'sincronizar'"))[0].n, 0);
  const inicio = Date.now();
  const ok = await aviso(cuerpo, firmaDeHevy(falso.secreto, cuerpo));
  assert.equal(ok.status, 200);
  assert.ok(Date.now() - inicio < 2000, "responde rápido: encola y no sincroniza en la petición");
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'sincronizar' and key like $1", [`sync:${conexion}:aviso:%`]))[0].n, 1);
  assert.equal((await aviso(cuerpo, firmaDeHevy(falso.secreto, cuerpo))).status, 200, "repetido: se responde bien y no se apila");
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'sincronizar'"))[0].n, 1);
  // un servicio sin avisos no tiene esa ruta
  assert.equal((await pedir("/api/conexiones/withings/aviso", { cuerpoCrudo: "{}", headers: { "content-type": "application/json" } })).status, 404);
  // cuerpo demasiado grande
  assert.equal((await aviso("x".repeat(20_000), undefined)).status, 413);
  // tope por dirección: tras 60 avisos en un minuto, 429
  let ultimo = 0;
  for (let i = 0; i < 70 && ultimo !== 429; i++) ultimo = (await aviso(cuerpo, "sha256=00")).status;
  assert.equal(ultimo, 429);
});

test("el esquema público de la API no trae secretos ni tokens", async () => {
  const doc = (await pedir("/api/docs")).texto;
  for (const s of [falso.secreto, falso.clienteId, ...falso.accesos.keys(), ...falso.refrescos.keys()]) assert.ok(!doc.includes(s));
  assert.ok(!doc.includes("secret_enc"));
});
