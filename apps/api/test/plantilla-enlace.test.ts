import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { type Pool, createPool } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import type pg from "pg";
import { createApp } from "../src/app.ts";
import { INVITATION_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";

// «Compartir esta área como plantilla»: un enlace público a la estructura de un área, contra la API levantada y Postgres real.
const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";
const SECRETO = "tornillo-secreto-7731";
const NOMBRE = "Ximena Quispe Valdivia";

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let app: Hono;
let appConIp: Hono;
const ids = {} as Record<"casa" | "casaWs" | "taller" | "tablero", string>;
const cookie = {} as Record<"ximena" | "beto", string>;

async function pedir(path: string, o: { body?: unknown; cookie?: string; headers?: Record<string, string>; en?: Hono } = {}) {
  const res = await (o.en ?? app).request(ORIGEN + path, {
    method: o.body === undefined ? "GET" : "POST",
    headers: { ...(o.body === undefined ? {} : { "content-type": "application/json" }), ...(o.cookie ? { cookie: o.cookie } : {}), ...o.headers },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const texto = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(texto);
  } catch {}
  return { status: res.status, json, texto, headers: res.headers, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}
const como = (quien: keyof typeof cookie) => async (accion: string, body: unknown = {}) => (await pedir(`/api/v1/acciones/${accion}`, { body, cookie: cookie[quien] })).json;
const ximena = como("ximena");
const beto = como("beto");

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 6);
  authDb = authPool(base.authUrl);
  const auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  const registry = createRegistry(acciones);
  app = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 1000 });
  appConIp = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 1000, ipHeader: "x-ip" });
  for (const [usuario, nombre] of [["ximena", NOMBRE], ["beto", "Beto"]] as const) {
    const r = await pedir("/api/auth/sign-up/email", { body: { email: `${usuario}@ejemplo.test`, password: "una-clave-larga-de-prueba", name: nombre, username: usuario }, headers: { origin: ORIGEN, [INVITATION_HEADER]: INVITACION } });
    assert.equal(r.status, 200);
    cookie[usuario] = r.cookie;
  }
  ids.casaWs = (await ximena("nucleo.crear_espacio", { nombre: "Casa de Ximena" })).espacio;
  ids.casa = (await ximena("nucleo.crear_area", { espacio: ids.casaWs, nombre: "Taller", motivo: "m" })).area;
  const piezas = (await ximena("nucleo.crear_coleccion", { area: ids.casa, clave: "piezas", nombre: "Piezas", campos: { nombre: { tipo: "texto", requerido: true }, estado: { tipo: "texto", etiqueta: "Estado", opciones: ["abierto", "cerrado"] }, dueno: { tipo: "texto", etiqueta: "Dueño" }, costo: { tipo: "dinero", moneda: "MXN" } }, motivo: "m" })).coleccion;
  await ximena("nucleo.crear_registro", { coleccion: piezas, datos: { nombre: SECRETO, estado: "abierto", dueno: NOMBRE }, motivo: "m" });
  await ximena("nucleo.crear_nota", { area: ids.casa, clase: "observacion", texto: `nota privada ${SECRETO}`, motivo: "m" });
  ids.tablero = (await ximena("nucleo.crear_tablero", {
    area: ids.casa,
    nombre: "Resumen",
    definicion: { bloques: [
      { id: "abiertas", tipo: "cifra", opciones: { titulo: "Abiertas", coleccion: piezas, operacion: "cuenta", filtro: [{ campo: "estado", op: "igual", valor: "abierto" }] } },
      { id: "de-alguien", tipo: "cifra", opciones: { titulo: "De alguien", coleccion: piezas, operacion: "cuenta", filtro: [{ campo: "dueno", op: "igual", valor: NOMBRE }] } },
    ] },
    motivo: "m",
  })).tablero;
});

after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

const compartir = async (extra: Record<string, unknown> = {}) => (await ximena("nucleo.compartir_area_como_plantilla", { area: ids.casa, motivo: "prueba", ...extra })) as { enlace: string; token: string; direccion: string; titulo: string; vista: any; error?: string };
const abrir = (token: string, body: unknown = {}, en?: Hono, headers?: Record<string, string>) => pedir(`/p/${token}/datos`, { body, en, headers });

test("el enlace muestra la estructura sin sesión y nunca un dato ni una persona", async () => {
  const e = await compartir();
  assert.match(e.token, /^nodo_p_[A-Za-z0-9]{40}$/);
  assert.equal(e.direccion, `/p/${e.token}`);
  const r = await abrir(e.token, { abierta: true });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow, noarchive");
  assert.deepEqual(r.json.vista.colecciones.map((c: any) => [c.nombre, c.campos.map((f: any) => f.etiqueta)]), [["Piezas", ["nombre", "Estado", "Dueño", "costo"]]]);
  assert.deepEqual(r.json.vista.colecciones[0].campos[1].opciones, ["abierto", "cerrado"]);
  assert.deepEqual(r.json.vista.tableros[0].bloques.map((b: any) => b.titulo), ["Abiertas", "De alguien"]);
  // ni el valor de un registro, ni la nota, ni quien lo comparte, ni ids, ni el filtro escrito a mano
  for (const fuga of [SECRETO, NOMBRE, "Quispe", "ximena", "@ejemplo.test", ids.casa, ids.casaWs, ids.tablero, "Casa de Ximena"]) assert.ok(!r.texto.includes(fuga), `fuga: ${fuga}`);
  assert.ok(r.json.vista.avisos.some((a: string) => /valor escrito a mano/.test(a)), "avisa del filtro que quitó");
  // lo guardado para instalar tampoco lleva datos
  const [fila] = await sqlAdmin("select definicion from plantilla_enlaces where id = $1", [e.enlace]);
  assert.doesNotMatch(JSON.stringify(fila), new RegExp(`${SECRETO}|Quispe`));
  assert.equal(JSON.stringify(fila.definicion).includes("abierto"), true, "el filtro por una opción del campo sí se queda");
});

async function sqlAdmin(texto: string, args: unknown[] = []) {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
}

test("solo quien define crea el enlace; un agente no; con «prueba» no se guarda nada", async () => {
  const antes = (await ximena("nucleo.listar_plantillas_compartidas")).plantillas.length;
  const ensayo = await compartir({ prueba: true });
  assert.equal(ensayo.vista.colecciones.length, 1);
  assert.equal((await ximena("nucleo.listar_plantillas_compartidas")).plantillas.length, antes);
  assert.equal((await beto("nucleo.compartir_area_como_plantilla", { area: ids.casa, motivo: "m" })).error, "no_existe");
  const llave = await ximena("nucleo.crear_llave", { nombre: "agente", areas: [{ area: ids.casa, nivel: "definicion" }] });
  for (const [accion, body] of [
    ["nucleo.compartir_area_como_plantilla", { area: ids.casa, motivo: "m" }],
    ["nucleo.listar_plantillas_compartidas", {}],
    ["nucleo.instalar_plantilla_compartida", { token: `nodo_p_${"a".repeat(40)}`, espacio: ids.casaWs, motivo: "m" }],
  ] as const) assert.equal((await pedir(`/api/v1/acciones/${accion}`, { body, headers: { authorization: `Bearer ${llave.token}` } })).status, 403, accion);
});

test("el token no sirve como llave y uno falso, revocado o con otra forma dan lo mismo", async () => {
  const e = await compartir();
  assert.equal((await pedir("/api/v1/acciones/nucleo.quien_soy", { body: {}, headers: { authorization: `Bearer ${e.token}` } })).status, 401);
  assert.equal((await pedir(`/w/${e.token}.json`)).status, 404);
  const falso = await abrir(`nodo_p_${"z".repeat(40)}`);
  const raro = await abrir("nodo_p_corto");
  assert.deepEqual([falso.status, raro.status, falso.texto], [404, 404, raro.texto]);
  assert.equal((await beto("nucleo.dejar_de_compartir_plantilla", { enlace: e.enlace })).error, "no_existe");
  assert.equal((await abrir(e.token)).status, 200);
  await ximena("nucleo.dejar_de_compartir_plantilla", { enlace: e.enlace });
  const muerto = await abrir(e.token);
  assert.deepEqual([muerto.status, muerto.texto], [404, falso.texto]);
});

test("otra persona la instala en su espacio, igual que desde un archivo, sin registros, y la cuenta sube", async () => {
  const e = await compartir();
  const espacio = (await beto("nucleo.listar_espacios")).espacios.find((x: any) => x.tipo === "personal").espacio;
  const ensayo = await beto("nucleo.instalar_plantilla_compartida", { token: e.token, espacio, motivo: "m", prueba: true });
  assert.equal(Object.keys(ensayo.colecciones).length, 1);
  assert.equal((await ximena("nucleo.listar_plantillas_compartidas")).plantillas.find((p: any) => p.enlace === e.enlace).instalaciones, 0);
  const r = await beto("nucleo.instalar_plantilla_compartida", { token: e.token, espacio, nombre: "Mi taller", motivo: "m" });
  assert.equal(r.nombre, "Mi taller");
  assert.equal(r.registros, 0);
  const colecciones = (await beto("nucleo.listar_areas")).areas.find((a: any) => a.area === r.area).colecciones;
  assert.deepEqual(colecciones.map((c: any) => c.nombre).filter((n: string) => n !== "Notas"), ["Piezas"]);
  const regs = await beto("nucleo.leer_registros", { coleccion: Object.values(r.colecciones)[0], limite: 10 });
  assert.equal(regs.registros.length, 0);
  assert.doesNotMatch(JSON.stringify(await beto("nucleo.leer_notas", { area: r.area })), new RegExp(SECRETO));
  const mia = (await ximena("nucleo.listar_plantillas_compartidas")).plantillas.find((p: any) => p.enlace === e.enlace);
  assert.deepEqual([mia.instalaciones, mia.aperturas, mia.colecciones, mia.tableros], [1, 0, 1, 1]);
  // sin sesión no se instala, y un enlace revocado tampoco
  assert.equal((await pedir("/api/v1/acciones/nucleo.instalar_plantilla_compartida", { body: { token: e.token, espacio, motivo: "m" } })).status, 401);
  await ximena("nucleo.dejar_de_compartir_plantilla", { enlace: e.enlace });
  assert.equal((await beto("nucleo.instalar_plantilla_compartida", { token: e.token, espacio, motivo: "m" })).error, "no_existe");
});

test("reportar: uno por persona, el dueño los ve sin saber quién, y no hay reporte sin sesión", async () => {
  const e = await compartir();
  assert.equal((await pedir("/api/v1/acciones/nucleo.reportar_plantilla_compartida", { body: { token: e.token, motivo: "spam" } })).status, 401);
  assert.deepEqual(await beto("nucleo.reportar_plantilla_compartida", { token: e.token, motivo: "datos_personales", detalle: "trae un nombre" }), { reportada: true });
  assert.equal((await beto("nucleo.reportar_plantilla_compartida", { token: e.token, motivo: "spam" })).error, "repetido");
  assert.equal((await beto("nucleo.reportar_plantilla_compartida", { token: `nodo_p_${"q".repeat(40)}`, motivo: "spam" })).error, "no_existe");
  const mia = (await ximena("nucleo.listar_plantillas_compartidas")).plantillas.find((p: any) => p.enlace === e.enlace);
  assert.deepEqual(mia.reportes.map((r: any) => [r.motivo, r.detalle]), [["datos_personales", "trae un nombre"]]);
  assert.doesNotMatch(JSON.stringify(mia), /beto/i);
  // Beto no ve los reportes de enlaces ajenos
  assert.deepEqual((await beto("nucleo.listar_plantillas_compartidas")).plantillas, []);
});

test("límite de lecturas por dirección y de intentos con enlaces que no existen", async () => {
  const e = await compartir();
  const estados: number[] = [];
  for (let i = 0; i < 122; i++) estados.push((await abrir(e.token, {}, appConIp, { "x-ip": "198.51.100.4" })).status);
  assert.equal(estados.filter((s) => s === 200).length, 120);
  assert.deepEqual(estados.slice(120), [429, 429]);
  const fallos: number[] = [];
  for (let i = 0; i < 22; i++) fallos.push((await abrir(`nodo_p_${String(i).padStart(40, "b")}`, {}, appConIp, { "x-ip": "198.51.100.9" })).status);
  assert.deepEqual([fallos.slice(0, 20).every((s) => s === 404), fallos.slice(20)], [true, [429, 429]]);
});

test("la página sale de la web y el área registra que se compartió, sin el enlace", async () => {
  const e = await compartir();
  const libro = (await ximena("nucleo.ver_libro", { area: ids.casa, limite: 50, detalle: true })).renglones.filter((r: any) => r.tipo === "plantilla_link");
  assert.ok(libro.some((r: any) => r.accion === "plantilla_link_create" && r.objetivo === e.enlace));
  assert.doesNotMatch(JSON.stringify(libro), /nodo_p_[A-Za-z0-9]{40}/);
});
