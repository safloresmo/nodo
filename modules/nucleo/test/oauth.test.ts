import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, Llavero, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type ConnectorRegistry, createRegistry, runAction } from "@nodo/plugin-sdk";
import { type ProveedorFalso, firmaDeHevy, proveedorFalso } from "../../../packages/plugin-sdk/test/proveedor-falso.ts";
import { catalogo } from "../src/catalogo/index.ts";
import { configurarConexiones } from "../src/conexiones/entorno.ts";
import { acciones, iniciarAutorizacion, procesarAviso, terminarAutorizacion } from "../src/index.ts";

// OAuth 2.0 de los conectores de punta a punta contra un Hevy falso (con su autorización incluida) y Postgres real: la
// aplicación del operador, el flujo de código con `state`, la renovación (automática, ante un 401 y en carrera), el
// rechazo definitivo, el aislamiento entre personas, desconectar y el aviso firmado de Hevy.
const ORIGEN = "https://nodo.prueba.test";
const RETORNO = `${ORIGEN}/api/conexiones/oauth/retorno`;
let base: Base;
let pool: Pool;
let falso: ProveedorFalso;
const registro = createRegistry(acciones);
const anillo = Llavero.efimero();
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const operador: Actor = { userId: randomUUID() };
const SESION_ANA = "sesion-de-ana";
let areaAna = "";

/** Todo lo que sale de una acción o del registro del servidor: al final, ni un token ni un secreto en ninguno. */
const salidas: string[] = [];
const consola: string[] = [];
const originales = { log: console.log, error: console.error, warn: console.warn, info: console.info };
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
async function correr(actor: Actor, id: string, entrada: unknown): Promise<any> {
  try {
    const salida = await runAction(pool, registro, actor, id, entrada);
    salidas.push(JSON.stringify(salida));
    return salida;
  } catch (error) {
    if (error instanceof DomainError) salidas.push(JSON.stringify({ mensaje: error.message, detalle: error.detail }));
    throw error;
  }
}
const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};

const real = catalogo.get("hevy")!;
const registroFalso = (): ConnectorRegistry =>
  new Map([["hevy", { ...real, base: () => `http://api.hevyapp.com:${falso.puerto}`, oauth2: { ...real.oauth2!, token: `http://hevy.test:${falso.puerto}/api/token` } }]]);

before(async () => {
  falso = await proveedorFalso();
  configurarConexiones({
    llavero: anillo,
    registro: registroFalso(),
    origen: ORIGEN,
    limiteDeLlavePorMinuto: 100,
    red: { esquemas: ["http"], puertos: [falso.puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async () => [{ address: "127.0.0.1", family: 4 }], tiempoMs: 3000 },
  });
  for (const nivel of ["log", "error", "warn", "info"] as const) console[nivel] = (...a: unknown[]) => void consola.push(a.map(String).join(" "));
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  configurarConexiones({ pool });
  await withActor(pool, null, async (tx) => {
    for (const [a, nombre] of [[ana, "ana"], [beto, "beto"], [operador, "oper"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, nombre]);
  });
  await sql("update profiles set is_operator = true where user_id = $1", [operador.userId]);
  const personal = (await correr(ana, "nucleo.listar_espacios", {})).espacios[0].espacio;
  areaAna = (await correr(ana, "nucleo.crear_area", { espacio: personal, nombre: "Salud", motivo: "para Hevy" })).area;
});
after(async () => {
  Object.assign(console, originales);
  await pool?.end();
  await base?.stop();
  await falso.cerrar();
});

const parametrosDe = (url: string) => new URL(url).searchParams;
/** Lo que haría el navegador: ir a Hevy, aceptar y volver con el código. */
const autorizar = async (actor: Actor, usuario: string, extra: { sesion?: string; conexion?: string; nombre?: string; area?: string; volver?: string } = {}) => {
  const { url } = await iniciarAutorizacion(pool, { userId: actor.userId, sesion: extra.sesion ?? SESION_ANA, conector: "hevy", nombre: extra.nombre, area: extra.area ?? (extra.conexion ? undefined : areaAna), conexion: extra.conexion, volver: extra.volver });
  const q = parametrosDe(url);
  return { url, state: q.get("state")!, codigo: falso.autorizar(usuario) };
};
const conectarHevy = async (actor: Actor, usuario: string, nombre: string) => {
  const a = await autorizar(actor, usuario, { nombre });
  const r = await terminarAutorizacion(pool, { userId: actor.userId, sesion: SESION_ANA, consulta: new URLSearchParams({ code: a.codigo, state: a.state }) });
  assert.equal(r.ok, true, r.mensaje);
  return (await sql("select id from connections where user_id = $1 and name = $2", [actor.userId, nombre]))[0].id as string;
};

test("sin la aplicación del operador no se puede empezar, y el servicio se muestra como pendiente de configurar", async () => {
  await assert.rejects(iniciarAutorizacion(pool, { userId: ana.userId, sesion: SESION_ANA, conector: "hevy", area: areaAna }), falla("no_disponible"));
  const { servicios, es_operador } = await correr(ana, "nucleo.listar_catalogo_de_apis", {});
  const hevy = servicios.find((s: any) => s.id === "hevy");
  assert.equal(es_operador, false);
  assert.deepEqual([hevy.autorizacion, hevy.estado, hevy.oauth.configurada, hevy.oauth.retorno, hevy.oauth.aviso], ["ambas", "listo", false, RETORNO, `${ORIGEN}/api/conexiones/hevy/aviso`]);
  assert.deepEqual(hevy.oauth.alcances, ["read-workout", "read-exercise", "read-body-measurement", "read-profile"]);
  assert.ok(hevy.oauth.pasos.length >= 4);
});

test("solo el operador pone las credenciales de la aplicación; se guardan cifradas y el secreto no vuelve", async () => {
  const entrada = { conector: "hevy", client_id: falso.clienteId, secreto: falso.secreto };
  await assert.rejects(correr(ana, "nucleo.configurar_aplicacion_de_api", entrada), falla("sin_permiso"));
  const espacioOp = (await correr(operador, "nucleo.listar_espacios", {})).espacios[0].espacio;
  const areaOp = (await correr(operador, "nucleo.crear_area", { espacio: espacioOp, nombre: "Mesa", motivo: "para un agente" })).area;
  const agente = { userId: operador.userId, keyId: (await correr(operador, "nucleo.crear_llave", { nombre: "agente", areas: [{ area: areaOp, nivel: "datos" }] })).llave };
  await assert.rejects(correr(agente, "nucleo.configurar_aplicacion_de_api", entrada), falla("sin_permiso"), "ni un agente del operador");
  await assert.rejects(correr(operador, "nucleo.configurar_aplicacion_de_api", { ...entrada, conector: "api_con_llave" }), falla("no_existe"));
  await assert.rejects(correr(operador, "nucleo.configurar_aplicacion_de_api", { ...entrada, secreto: "corto" }), falla("invalido"));
  const r = await correr(operador, "nucleo.configurar_aplicacion_de_api", entrada);
  assert.deepEqual(r, { conector: "hevy", client_id: falso.clienteId, terminacion: falso.secreto.slice(-4) });
  const [fila] = await sql("select secret_enc, secret_version, client_id from connector_apps where connector_id = 'hevy'");
  assert.ok(Buffer.isBuffer(fila.secret_enc) && !fila.secret_enc.includes(Buffer.from(falso.secreto)));
  assert.equal(fila.secret_version, anillo.version);
  // la aplicación aparece configurada para todos, sin el secreto
  const { servicios, es_operador } = await correr(ana, "nucleo.listar_catalogo_de_apis", {});
  const hevy = servicios.find((s: any) => s.id === "hevy");
  assert.deepEqual([es_operador, hevy.oauth.configurada, hevy.oauth.client_id, hevy.oauth.terminacion], [false, true, falso.clienteId, falso.secreto.slice(-4)]);
  // `nodo_app` no lee el cifrado ni con «select *»
  await assert.rejects(pool.query("select secret_enc from connector_apps"), /permission denied/);
  await assert.rejects(pool.query("select * from connector_apps"), /permission denied/);
  await assert.rejects(pool.query("select verifier_enc from oauth_requests"), /permission denied/);
});

test("el flujo completo: ir a Hevy, volver con el código y quedar conectado; los tokens solo existen cifrados", async () => {
  const a = await autorizar(ana, "ana", { nombre: "Hevy de Ana" });
  const u = new URL(a.url);
  assert.equal(`${u.origin}${u.pathname}`, "https://hevy.com/oauth/authorize");
  assert.deepEqual([u.searchParams.get("client_id"), u.searchParams.get("redirect_uri"), u.searchParams.has("scope"), u.searchParams.has("response_type")], [falso.clienteId, RETORNO, false, false]);
  assert.ok(a.state.length >= 40);
  const r = await terminarAutorizacion(pool, { userId: ana.userId, sesion: SESION_ANA, consulta: new URLSearchParams({ code: a.codigo, state: a.state }) });
  assert.deepEqual([r.ok, r.conector, r.volver], [true, "hevy", "/integraciones"]);
  assert.match(r.mensaje, /Hevy quedó conectado como ana/);
  // el canje fue con el secreto de la aplicación, la dirección de retorno exacta y desde el servidor
  const canje = new URLSearchParams(falso.llamadas.filter((l) => l.ruta === "/api/token").at(-1)!.cuerpo);
  assert.deepEqual([canje.get("grant_type"), canje.get("client_secret"), canje.get("redirect_uri")], ["authorization_code", falso.secreto, RETORNO]);

  const { conexiones } = await correr(ana, "nucleo.listar_conexiones", {});
  const c = conexiones.find((x: any) => x.nombre === "Hevy de Ana");
  assert.deepEqual([c.estado, c.credencial, c.cuenta, c.terminacion, c.sincroniza, c.area], ["activa", "oauth2", "ana", null, true, areaAna]);
  const [fila] = await sql("select secret_enc, external_id, account, credential, key_id from connections where id = $1", [c.conexion]);
  assert.deepEqual([fila.external_id, fila.account, fila.credential], ["hevy-ana", "ana", "oauth2"]);
  assert.ok(fila.key_id, "tiene su llave de conector para escribir solo en su área");
  const tokens = [...falso.accesos.keys(), ...falso.refrescos.keys()];
  assert.ok(tokens.length >= 2 && tokens.every((t) => !fila.secret_enc.includes(Buffer.from(t))), "cifrados en la base");
  // el cifrado no se abre en otra fila
  await assert.rejects(pool.query("select secret_enc from connections"), /permission denied/);

  const prueba = await correr(ana, "nucleo.probar_conexion", { conexion: c.conexion });
  assert.deepEqual([prueba.ok, prueba.estado], [true, 200]);
  const uso = await correr(ana, "nucleo.usar_api", { conexion: c.conexion, operacion: "contar_entrenos" });
  assert.deepEqual([uso.ok, uso.contenido.workout_count], [true, 0]);
  assert.match(falso.llamadas.filter((l) => l.ruta === "/v1/workouts/count").at(-1)!.autorizacion ?? "", /^Bearer acc-/);
});

test("la vuelta se rechaza con un `state` inválido, repetido, de otra sesión, de otra persona o vencido; el código no se reutiliza", async () => {
  const vuelve = (actor: Actor, sesion: string, q: Record<string, string>) => terminarAutorizacion(pool, { userId: actor.userId, sesion, consulta: new URLSearchParams(q) });
  // sin `state` o con uno inventado
  assert.equal((await vuelve(ana, SESION_ANA, { code: "x" })).ok, false);
  const inventado = await vuelve(ana, SESION_ANA, { code: falso.autorizar("ana"), state: "inventado" });
  assert.equal(inventado.ok, false);
  assert.match(inventado.mensaje, /venció, ya se usó o no es tuya/);

  // repetido: el segundo uso no encuentra nada
  const a = await autorizar(ana, "ana", { nombre: "Repetida" });
  assert.equal((await vuelve(ana, SESION_ANA, { code: a.codigo, state: a.state })).ok, true);
  const otra = await vuelve(ana, SESION_ANA, { code: falso.autorizar("ana"), state: a.state });
  assert.equal(otra.ok, false);
  assert.equal((await sql("select count(*)::int as n from connections where user_id = $1 and name = 'Repetida'", [ana.userId]))[0].n, 1);

  // de otra sesión de la misma persona: se rechaza y el `state` queda quemado
  const b = await autorizar(ana, "ana", { nombre: "Otra sesión" });
  const ajena = await vuelve(ana, "otra-sesion", { code: b.codigo, state: b.state });
  assert.equal(ajena.ok, false);
  assert.match(ajena.mensaje, /otra sesión/);
  assert.equal((await vuelve(ana, SESION_ANA, { code: b.codigo, state: b.state })).ok, false, "quemado");
  assert.equal((await sql("select count(*)::int as n from connections where name = 'Otra sesión'"))[0].n, 0);

  // de otra persona: ni siquiera lo consume
  const c = await autorizar(ana, "ana", { nombre: "De Ana" });
  assert.equal((await vuelve(beto, SESION_ANA, { code: c.codigo, state: c.state })).ok, false);
  assert.equal((await vuelve(ana, SESION_ANA, { code: c.codigo, state: c.state })).ok, true, "el de Beto no lo quemó");

  // vencido
  const d = await autorizar(ana, "ana", { nombre: "Vencida" });
  await sql("update oauth_requests set expires_at = now() - interval '1 second' where state_hash is not null and name = 'Vencida'");
  const vencida = await vuelve(ana, SESION_ANA, { code: d.codigo, state: d.state });
  assert.equal(vencida.ok, false);
  assert.match(vencida.mensaje, /venció/);

  // un código ya usado (o inventado) no canjea nada
  const e = await autorizar(ana, "ana", { nombre: "Código gastado" });
  const gastado = await vuelve(ana, SESION_ANA, { code: "codigo-que-no-existe", state: e.state });
  assert.equal(gastado.ok, false);
  assert.match(gastado.mensaje, /no aceptó el código/);
  assert.equal((await sql("select count(*)::int as n from connections where name = 'Código gastado'"))[0].n, 0, "no deja una conexión a medias");
});

test("si Hevy rechaza la autorización, la persona ve el error concreto; el `state` se gasta; la vuelta nunca sale de la web", async () => {
  const a = await autorizar(ana, "ana", { nombre: "Negada" });
  const r = await terminarAutorizacion(pool, { userId: ana.userId, sesion: SESION_ANA, consulta: new URLSearchParams({ error: "invalid_scope", error_description: "scope read-routine was not granted to this app <script>", state: a.state }) });
  assert.equal(r.ok, false);
  assert.match(r.mensaje, /Hevy no concedió la autorización \(invalid_scope: scope read-routine was not granted to this app script\)/);
  assert.ok(!/[<>]/.test(r.mensaje));
  assert.equal((await terminarAutorizacion(pool, { userId: ana.userId, sesion: SESION_ANA, consulta: new URLSearchParams({ code: a.codigo, state: a.state }) })).ok, false, "gastado");
  const b = await autorizar(ana, "ana", { nombre: "Negada 2" });
  const negada = await terminarAutorizacion(pool, { userId: ana.userId, sesion: SESION_ANA, consulta: new URLSearchParams({ error: "access_denied", state: b.state }) });
  assert.match(negada.mensaje, /access_denied/);

  // adónde se vuelve: solo rutas propias
  for (const [pide, vuelve] of [["https://evil.test/x", "/integraciones"], ["//evil.test", "/integraciones"], ["/a?x=1", "/integraciones"], ["/salud/conexiones", "/salud/conexiones"], [undefined, "/integraciones"]] as const) {
    const c = await autorizar(ana, "ana", { nombre: `Vuelta ${vuelve}`.slice(0, 40), volver: pide });
    const f = await terminarAutorizacion(pool, { userId: ana.userId, sesion: SESION_ANA, consulta: new URLSearchParams({ error: "access_denied", state: c.state }) });
    assert.equal(f.volver, vuelve, String(pide));
  }
  // solo un tope de autorizaciones a medias por persona
  await sql("delete from oauth_requests where user_id = $1", [ana.userId]);
  for (let i = 0; i < 10; i++) await autorizar(ana, "ana", { nombre: `Pendiente ${i}` });
  await assert.rejects(autorizar(ana, "ana", { nombre: "Una de más" }), falla("limite"));
  await sql("delete from oauth_requests where user_id = $1", [ana.userId]);
});

test("la autorización exige un área donde escribir cuando el servicio trae datos, y no la de otra persona", async () => {
  await assert.rejects(iniciarAutorizacion(pool, { userId: ana.userId, sesion: SESION_ANA, conector: "hevy" }), falla("invalido"));
  await assert.rejects(iniciarAutorizacion(pool, { userId: beto.userId, sesion: SESION_ANA, conector: "hevy", area: areaAna }), falla("no_existe"));
  await assert.rejects(iniciarAutorizacion(pool, { userId: ana.userId, sesion: SESION_ANA, conector: "no_existe", area: areaAna }), falla("no_existe"));
  await assert.rejects(iniciarAutorizacion(pool, { userId: ana.userId, sesion: SESION_ANA, conector: "hevy", conexion: randomUUID() }), falla("no_existe"));
});

test("renovación: un token por caducar se renueva solo, y el de renovación nuevo es el que queda guardado", async () => {
  falso.vida = 200; // menos que el margen: ya hay que renovar
  const c = await conectarHevy(ana, "ana", "Por caducar");
  falso.vida = 3600;
  const antes = falso.renovaciones;
  const [{ secret_enc: viejo }] = await sql("select secret_enc from connections where id = $1", [c]);
  const r = await correr(ana, "nucleo.probar_conexion", { conexion: c });
  assert.equal(r.ok, true);
  assert.equal(falso.renovaciones, antes + 1);
  const [{ secret_enc: nuevo }] = await sql("select secret_enc from connections where id = $1", [c]);
  assert.ok(!viejo.equals(nuevo), "se guardaron los tokens nuevos");
  // ya vigente: no se vuelve a renovar
  await correr(ana, "nucleo.probar_conexion", { conexion: c });
  assert.equal(falso.renovaciones, antes + 1);
  // la renovación usó la aplicación del operador y el token de renovación, sin mandar el de acceso viejo
  const ultima = new URLSearchParams(falso.llamadas.filter((l) => l.ruta === "/api/token").at(-1)!.cuerpo);
  assert.deepEqual([ultima.get("grant_type"), ultima.get("client_id"), ultima.get("client_secret")], ["refresh_token", falso.clienteId, falso.secreto]);
});

test("renovación ante un 401: se renueva una vez y se reintenta; si el servicio olvidó el token, el uso sigue bien", async () => {
  const c = await conectarHevy(ana, "ana", "Ante 401");
  falso.accesos.clear();
  const antes = falso.renovaciones;
  const r = await correr(ana, "nucleo.usar_api", { conexion: c, operacion: "contar_entrenos" });
  assert.deepEqual([r.ok, r.estado], [true, 200]);
  assert.equal(falso.renovaciones, antes + 1);
});

test("dos renovaciones a la vez no gastan el mismo token de renovación: una renueva y la otra usa lo que dejó", async () => {
  falso.vida = 200;
  const c = await conectarHevy(ana, "ana", "Carrera");
  falso.vida = 3600;
  falso.retrasoMs = 200;
  const antes = falso.renovaciones;
  const salidas2 = await Promise.all([1, 2, 3].map(() => correr(ana, "nucleo.probar_conexion", { conexion: c })));
  falso.retrasoMs = 0;
  assert.ok(salidas2.every((s) => s.ok === true), JSON.stringify(salidas2));
  assert.equal(falso.renovaciones, antes + 1, "una sola renovación con ese token de renovación");
  assert.equal((await sql("select status from connections where id = $1", [c]))[0].status, "activa");
});

test("un agente con permiso también usa la conexión (y la renueva) sin ver ningún token", async () => {
  falso.vida = 200;
  const c = await conectarHevy(ana, "ana", "Para el agente");
  falso.vida = 3600;
  const agente: Actor = { userId: ana.userId, keyId: (await correr(ana, "nucleo.crear_llave", { nombre: "agente de hevy", areas: [{ area: areaAna, nivel: "datos" }] })).llave };
  await assert.rejects(correr(agente, "nucleo.usar_api", { conexion: c, operacion: "contar_entrenos" }), falla("no_existe"));
  await correr(ana, "nucleo.permitir_api_a_llave", { conexion: c, llave: agente.keyId, permitir: true });
  const antes = falso.renovaciones;
  const r = await correr(agente, "nucleo.usar_api", { conexion: c, operacion: "contar_entrenos" });
  assert.deepEqual([r.ok, r.estado], [true, 200]);
  assert.equal(falso.renovaciones, antes + 1);
});

test("un fallo pasajero al renovar no toca nada; un rechazo definitivo borra los tokens y pide volver a autorizar", async () => {
  falso.vida = 200;
  const c = await conectarHevy(ana, "ana", "Se revoca");
  falso.vida = 3600;
  const [{ secret_enc: antes }] = await sql("select secret_enc from connections where id = $1", [c]);
  falso.fallo = { estado: 503, cuerpo: {} };
  await assert.rejects(correr(ana, "nucleo.probar_conexion", { conexion: c }), falla("no_disponible"));
  falso.fallo = null;
  const [pasajero] = await sql("select status, secret_enc from connections where id = $1", [c]);
  assert.equal(pasajero.status, "activa");
  assert.ok(pasajero.secret_enc.equals(antes), "los tokens siguen igual");

  // Hevy revocó el token de renovación
  falso.refrescos.clear();
  falso.accesos.clear();
  await assert.rejects(correr(ana, "nucleo.probar_conexion", { conexion: c }), (e: unknown) => e instanceof DomainError && (e.detail as any)?.reautorizar === true);
  const [fila] = await sql("select status, secret_enc, last_error from connections where id = $1", [c]);
  assert.deepEqual([fila.status, fila.secret_enc], ["reautorizar", null]);
  assert.match(fila.last_error, /rechazó la renovación/);
  const { conexiones } = await correr(ana, "nucleo.listar_conexiones", {});
  assert.equal(conexiones.find((x: any) => x.conexion === c).estado, "reautorizar");
  // ni sincroniza ni se reactiva sola
  await assert.rejects(correr(ana, "nucleo.sincronizar_ahora", { conexion: c }), falla("no_existe"));
  await sql("select 1");
  assert.equal((await sql("select count(*)::int as n from jobs where key like $1", [`sync:${c}:%`]))[0].n, 0);
  assert.equal((await sql("select app.schedule_sync_jobs(now() + interval '2 days') as n"))[0].n >= 0, true);
  assert.equal((await sql("select count(*)::int as n from jobs where key like $1", [`sync:${c}:%`]))[0].n, 0, "ya no se programa");
  await assert.rejects(correr(ana, "nucleo.usar_api", { conexion: c, operacion: "contar_entrenos" }), (e: unknown) => e instanceof DomainError && (e.detail as any)?.reautorizar === true);

  // «Volver a autorizar»: la misma conexión, con tokens nuevos
  const a = await autorizar(ana, "ana", { conexion: c });
  const r = await terminarAutorizacion(pool, { userId: ana.userId, sesion: SESION_ANA, consulta: new URLSearchParams({ code: a.codigo, state: a.state }) });
  assert.equal(r.ok, true, r.mensaje);
  const [vuelta] = await sql("select status, secret_enc is not null as con, last_error, failures from connections where id = $1", [c]);
  assert.deepEqual([vuelta.status, vuelta.con, vuelta.last_error, vuelta.failures], ["activa", true, null, 0]);
  assert.equal((await correr(ana, "nucleo.probar_conexion", { conexion: c })).ok, true);
});

test("pasar una conexión de llave a OAuth conserva la conexión (y con ella lo ya traído)", async () => {
  const { conexion } = await correr(ana, "nucleo.conectar_api", { conector: "hevy", nombre: "Con llave", secreto: "llave-de-hevy-12345678", area: areaAna });
  const [{ key_id }] = await sql("select key_id from connections where id = $1", [conexion]);
  const a = await autorizar(ana, "ana", { conexion });
  assert.equal((await terminarAutorizacion(pool, { userId: ana.userId, sesion: SESION_ANA, consulta: new URLSearchParams({ code: a.codigo, state: a.state }) })).ok, true);
  const [fila] = await sql("select credential, key_id, name, last_four, status from connections where id = $1", [conexion]);
  assert.deepEqual([fila.credential, fila.key_id, fila.name, fila.last_four, fila.status], ["oauth2", key_id, "Con llave", null, "activa"]);
  assert.equal((await correr(ana, "nucleo.probar_conexion", { conexion })).ok, true);
  // con el mismo nombre no se puede crear otra
  await assert.rejects(correr(ana, "nucleo.conectar_api", { conector: "hevy", nombre: "Con llave", secreto: "llave-de-hevy-12345678", area: areaAna }), falla("repetido"));
});

test("aislamiento: otra persona no usa, prueba, reautoriza ni desconecta la conexión de Ana", async () => {
  const c = await conectarHevy(ana, "ana", "Solo de Ana");
  await assert.rejects(correr(beto, "nucleo.probar_conexion", { conexion: c }), falla("no_existe"));
  await assert.rejects(correr(beto, "nucleo.usar_api", { conexion: c, operacion: "contar_entrenos" }), falla("no_existe"));
  await assert.rejects(correr(beto, "nucleo.desconectar_conexion", { conexion: c }), falla("no_existe"));
  await assert.rejects(iniciarAutorizacion(pool, { userId: beto.userId, sesion: "s", conector: "hevy", conexion: c }), falla("no_existe"));
  assert.deepEqual((await correr(beto, "nucleo.listar_conexiones", {})).conexiones, []);
  // ni leer ni cambiar la aplicación del operador
  await assert.rejects(correr(beto, "nucleo.quitar_aplicacion_de_api", { conector: "hevy" }), falla("sin_permiso"));
  await assert.rejects(withActor(pool, { userId: beto.userId }, (tx) => tx.query("select app.connector_app_set('hevy', 'x', '\\x00', 'v', '1234')")), /solo el operador/);
  // ni cambiar sus tokens por SQL: la función no deja a quien no puede usar la conexión
  const cambiado = await withActor(pool, { userId: beto.userId }, (tx) => tx.query("select app.connection_oauth_swap($1, '\\x00', '\\x01', 'v') as ok", [c]));
  assert.equal(cambiado.rows[0].ok, false);
  const marcada = await withActor(pool, { userId: beto.userId }, (tx) => tx.query("select app.connection_needs_reauth($1, 'x') as ok", [c]));
  assert.equal(marcada.rows[0].ok, false);
  assert.equal((await sql("select status from connections where id = $1", [c]))[0].status, "activa");
});

test("desconectar borra los tokens de verdad; Hevy no ofrece revocar y se dice", async () => {
  const c = await conectarHevy(ana, "ana", "A desconectar");
  const agente: Actor = { userId: ana.userId, keyId: (await correr(ana, "nucleo.crear_llave", { nombre: "agente desconexión", areas: [{ area: areaAna, nivel: "datos" }] })).llave };
  await correr(ana, "nucleo.permitir_api_a_llave", { conexion: c, llave: agente.keyId, permitir: true });
  const r = await correr(ana, "nucleo.desconectar_conexion", { conexion: c });
  assert.deepEqual(r, { conexion: c, revocada: null });
  const [fila] = await sql("select status, secret_enc, secret_version, external_id, account, last_four from connections where id = $1", [c]);
  assert.deepEqual([fila.status, fila.secret_enc, fila.secret_version, fila.external_id, fila.account, fila.last_four], ["desconectada", null, null, null, null, null]);
  assert.equal((await sql("select count(*)::int as n from key_connections where connection_id = $1", [c]))[0].n, 0);
  await assert.rejects(correr(ana, "nucleo.usar_api", { conexion: c, operacion: "contar_entrenos" }), falla("no_existe"));
  await assert.rejects(correr(ana, "nucleo.desconectar_conexion", { conexion: c }), falla("no_existe"));
});

test("cambiar de aplicación invalida lo autorizado con la anterior; quitarla también", async () => {
  const c = await conectarHevy(ana, "ana", "Con la aplicación vieja");
  await correr(operador, "nucleo.configurar_aplicacion_de_api", { conector: "hevy", client_id: "cliente-nuevo", secreto: falso.secreto });
  const [fila] = await sql("select status, secret_enc from connections where id = $1", [c]);
  assert.deepEqual([fila.status, fila.secret_enc], ["reautorizar", null]);
  // vuelve a ser la de siempre
  await correr(operador, "nucleo.configurar_aplicacion_de_api", { conector: "hevy", client_id: falso.clienteId, secreto: falso.secreto });
  const q = await correr(operador, "nucleo.quitar_aplicacion_de_api", { conector: "hevy" });
  assert.equal(q.quitada, true);
  await assert.rejects(iniciarAutorizacion(pool, { userId: ana.userId, sesion: SESION_ANA, conector: "hevy", area: areaAna }), falla("no_disponible"));
  await correr(operador, "nucleo.configurar_aplicacion_de_api", { conector: "hevy", client_id: falso.clienteId, secreto: falso.secreto });
});

test("el aviso de Hevy: solo con la firma del secreto de la aplicación, sin confiar en el cuerpo, una sincronización por conexión y sin apilar", async () => {
  const c = await conectarHevy(ana, "ana", "Con aviso");
  const [{ key_id }] = await sql("select key_id from connections where id = $1", [c]);
  assert.ok(key_id);
  await sql("delete from jobs where kind = 'sincronizar'");
  const envia = (cuerpo: string, firma: string | undefined) => procesarAviso(pool, { conector: "hevy", cuerpo, cabeceras: firma ? { "hevy-signature": firma } : {} });
  const aviso = JSON.stringify({ type: "workout.created", workoutId: "w-1", userId: "hevy-ana" });
  // firma inválida o ausente o de otro secreto: no entra nada
  for (const firma of [undefined, "sha256=00", firmaDeHevy("otro-secreto", aviso), firmaDeHevy(falso.secreto, `${aviso} `)]) {
    assert.deepEqual(await envia(aviso, firma), { estado: 401, encolados: 0 });
  }
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'sincronizar'"))[0].n, 0);
  // válido: encola una corrida de esa conexión
  assert.deepEqual(await envia(aviso, firmaDeHevy(falso.secreto, aviso)), { estado: 200, encolados: 1 });
  const trabajos = await sql("select key, user_id, state from jobs where kind = 'sincronizar'");
  assert.equal(trabajos.length, 1);
  assert.ok(trabajos[0].key.startsWith(`sync:${c}:aviso:`) && trabajos[0].user_id === ana.userId);
  // repetido (Hevy reintenta): no se apila otra mientras la primera espera
  assert.deepEqual(await envia(aviso, firmaDeHevy(falso.secreto, aviso)), { estado: 200, encolados: 0 });
  assert.equal((await sql("select count(*)::int as n from jobs where kind = 'sincronizar'"))[0].n, 1);
  // de alguien que no usa Nodo, de otro tipo o con la firma buena pero un cuerpo que no es JSON: se responde bien o mal, sin encolar
  const desconocido = JSON.stringify({ type: "workout.created", workoutId: "w", userId: "hevy-nadie" });
  assert.deepEqual(await envia(desconocido, firmaDeHevy(falso.secreto, desconocido)), { estado: 200, encolados: 0 });
  const otro = JSON.stringify({ type: "workout.deleted", workoutId: "w", userId: "hevy-ana" });
  assert.deepEqual(await envia(otro, firmaDeHevy(falso.secreto, otro)), { estado: 200, encolados: 0 });
  assert.deepEqual(await envia("no es json", firmaDeHevy(falso.secreto, "no es json")), { estado: 400, encolados: 0 });
  // un servicio sin avisos no tiene punto de entrada
  assert.deepEqual(await procesarAviso(pool, { conector: "no_existe", cuerpo: "{}", cabeceras: {} }), { estado: 404, encolados: 0 });
  // desconectada, ya no se sincroniza por aviso
  await sql("delete from jobs where kind = 'sincronizar'");
  await correr(ana, "nucleo.desconectar_conexion", { conexion: c });
  assert.deepEqual(await envia(aviso, firmaDeHevy(falso.secreto, aviso)), { estado: 200, encolados: 0 });
  // sin la aplicación del operador no hay con qué verificar
  await correr(operador, "nucleo.quitar_aplicacion_de_api", { conector: "hevy" });
  assert.deepEqual(await envia(aviso, firmaDeHevy(falso.secreto, aviso)), { estado: 401, encolados: 0 });
  await correr(operador, "nucleo.configurar_aplicacion_de_api", { conector: "hevy", client_id: falso.clienteId, secreto: falso.secreto });
  // el aviso no lo encola quien tiene sesión: la función es solo del proceso del servidor
  await assert.rejects(withActor(pool, { userId: ana.userId }, (tx) => tx.query("select app.notice_sync('hevy', 'hevy-ana')")), /solo el proceso del servidor/);
});

test("ningún token, secreto ni verificador apareció en una respuesta, en la consola ni en el registro de usos", async () => {
  const secretos = [falso.secreto, ...falso.accesos.keys(), ...falso.refrescos.keys()];
  for (const t of falso.llamadas.map((l) => l.cuerpo)) for (const k of new URLSearchParams(t).keys()) assert.ok(k.length < 40);
  const texto = [...salidas, ...consola].join("\n");
  for (const s of secretos) assert.ok(!texto.includes(s), `apareció «${s.slice(0, 8)}…»`);
  assert.ok(!texto.includes("code_verifier"));
  const usos = JSON.stringify(await sql("select operation, error from connection_uses"));
  for (const s of secretos) assert.ok(!usos.includes(s));
  const ultimosErrores = JSON.stringify(await sql("select last_error from connections"));
  for (const s of secretos) assert.ok(!ultimosErrores.includes(s));
});
