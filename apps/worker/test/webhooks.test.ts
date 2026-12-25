import assert from "node:assert/strict";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { type Actor, Llavero, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones, configurarConexiones } from "@nodo/nucleo";
import { type AvisosDeModulo, createRegistry, runAction } from "@nodo/plugin-sdk";
import { crearCola } from "../src/cola.ts";
import { type ConfigDeWebhooks, manejadoresDeWebhooks } from "../src/webhooks.ts";
import { CERTIFICADO_TLS, LLAVE_TLS } from "./tls-falso.ts";

// Webhooks de salida (docs/adr/0013): un receptor https de mentira con certificado autofirmado (esta prueba apaga la
// verificación en su propio proceso) y la cola real con un reloj que se adelanta para los reintentos.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

const HOST = "hook.ejemplo.test";
let puerto = 0;
let servidor: https.Server;
let base: Base;
let pool: Pool;
const registro = createRegistry(acciones);
const anillo = Llavero.efimero();
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const carla: Actor = { userId: randomUUID() };

/** A dónde resuelve cada nombre; las pruebas lo cambian para ver que la dirección se revisa también al enviar. */
const destinos = new Map<string, string>([[HOST, "127.0.0.1"]]);
const red = () => ({
  esquemas: ["https"],
  puertos: [puerto],
  direccionesPermitidas: ["127.0.0.1"],
  resolver: async (host: string) => (destinos.has(host) ? [{ address: destinos.get(host)!, family: 4 }] : Promise.reject(Object.assign(new Error("no existe"), { code: "ENOTFOUND" }))),
  tiempoMs: 3000,
});

interface Llamada {
  headers: Record<string, string | string[] | undefined>;
  cuerpo: string;
}
let llamadas: Llamada[] = [];
/** Qué contesta el receptor a la llamada número `n` (1, 2, 3…) desde la última vez que se reinició. */
let estado: (n: number) => number = () => 200;
let desfase = 0;
const reloj = () => new Date(Date.now() + desfase);
const adelantar = (minutos: number) => {
  desfase += minutos * 60_000;
};

/** El código del error con que falla una acción, o «ok». */
const falla = (p: Promise<unknown>): Promise<string> => p.then(() => "ok", (e) => String(e?.code ?? e));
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
  servidor = https.createServer({ key: LLAVE_TLS, cert: CERTIFICADO_TLS }, (req, res) => {
    const trozos: Buffer[] = [];
    req.on("data", (t: Buffer) => trozos.push(t));
    req.on("end", () => {
      llamadas.push({ headers: req.headers, cuerpo: Buffer.concat(trozos).toString("utf8") });
      res.writeHead(estado(llamadas.length));
      res.end("recibido");
    });
  });
  await new Promise<void>((r) => servidor.listen(0, "127.0.0.1", r));
  puerto = (servidor.address() as AddressInfo).port;
  configurarConexiones({ llavero: anillo, red: red() });
  base = await startDatabase();
  pool = createPool(base.appUrl, 5);
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'ana', 'Ana'), app.register_user($2, 'beto', 'Beto'), app.register_user($3, 'carla', 'Carla')", [ana.userId, beto.userId, carla.userId]));
});
after(async () => {
  await pool?.end();
  await base?.stop();
  await new Promise((r) => servidor.close(r));
});

let n = 0;
/** Un área de Ana con una colección «cosas» y una función para escribir en ella. */
async function montar(quien: Actor = ana, compartido = false) {
  n++;
  const espacio = compartido ? (await correr(quien, "nucleo.crear_espacio", { nombre: `Compartido ${n}` })).espacio : (await correr(quien, "nucleo.listar_espacios", {})).espacios[0].espacio;
  const area = (await correr(quien, "nucleo.crear_area", { espacio, nombre: `Casa ${n}`, motivo: "prueba" })).area;
  const coleccion = (await correr(quien, "nucleo.crear_coleccion", { area, clave: "cosas", nombre: "Cosas", campos: { cosa: { tipo: "texto" } }, motivo: "prueba" })).coleccion;
  const crear = async (cosa: string) => (await correr(quien, "nucleo.crear_registro", { coleccion, datos: { cosa }, motivo: "prueba" })) as { registro: string; version: number };
  return { area, coleccion, crear, espacio };
}

const crearWebhook = (extra: Record<string, unknown> & { area: string }, quien: Actor = ana) =>
  correr(quien, "nucleo.crear_webhook", { nombre: "Mi servidor", url: `https://${HOST}:${puerto}/nodo`, eventos: ["creado", "cambiado", "archivado"], ...extra }) as Promise<{ webhook: string; secreto: string }>;

function colaDe(extra: Partial<ConfigDeWebhooks> = {}) {
  const avisados: { clave: string; carga: any }[] = [];
  const manejadores = manejadoresDeWebhooks({ pool, llavero: anillo, red: red(), retrasoMs: 0, avisar: async (_t, clave, carga) => void avisados.push({ clave, carga }), ...extra });
  return { cola: crearCola({ pool, manejadores, reloj }), avisados };
}

const firmaValida = (l: Llamada, secreto: string): boolean => {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(l.headers["nodo-firma"]));
  if (!m) return false;
  const esperada = createHmac("sha256", secreto).update(`${m[1]}.${l.cuerpo}`).digest("hex");
  return timingSafeEqual(Buffer.from(esperada), Buffer.from(m[2]!));
};

/** Programa y corre hasta que no quede nada listo (la lectura encola las entregas, que corren en la misma vuelta). */
async function vaciar(cola: ReturnType<typeof crearCola>) {
  await cola.programar();
  let total = { hechos: 0, fallidos: 0 };
  for (let i = 0; i < 4; i++) {
    const r = await cola.procesar();
    total = { hechos: total.hechos + r.hechos, fallidos: total.fallidos + r.fallidos };
    if (r.hechos + r.fallidos === 0) break;
  }
  return total;
}
const reiniciar = () => {
  llamadas = [];
  estado = () => 200;
};

test("avisa de lo que pasa con una firma válida y solo lleva identificadores, no el contenido", async () => {
  reiniciar();
  const m = await montar();
  const w = await crearWebhook({ area: m.area });
  assert.match(w.secreto, /^nodo_wh_/);
  const { cola } = colaDe();
  const r = await m.crear("leche con nombre secreto");
  await vaciar(cola);
  assert.equal(llamadas.length, 1);
  const l = llamadas[0]!;
  assert.equal(firmaValida(l, w.secreto), true);
  assert.equal(firmaValida(l, "nodo_wh_otro"), false);
  const cuerpo = JSON.parse(l.cuerpo);
  assert.deepEqual([cuerpo.evento, cuerpo.area, cuerpo.coleccion.clave, cuerpo.registro, l.headers["nodo-evento"], l.headers["nodo-entrega"]], ["registro.creado", m.area, "cosas", { id: r.registro, version: 1 }, "registro.creado", cuerpo.id]);
  assert.doesNotMatch(l.cuerpo, /leche|secreto|datos|cosa"/, "nada del contenido");
  assert.equal(l.headers["content-type"], "application/json");

  // un cambio y un archivado dicen lo suyo, una vez cada uno, y una vuelta sin novedades no manda nada
  const c = await correr(ana, "nucleo.cambiar_registro", { coleccion: m.coleccion, registro: r.registro, campos: { cosa: "pan" }, version: 1, motivo: "p" });
  await correr(ana, "nucleo.archivar_registro", { coleccion: m.coleccion, registro: r.registro, version: c.version, motivo: "p" });
  await vaciar(cola);
  await vaciar(cola);
  assert.deepEqual(llamadas.slice(1).map((x) => JSON.parse(x.cuerpo).evento).sort(), ["registro.archivado", "registro.cambiado"]);
  assert.ok(llamadas.every((x) => firmaValida(x, w.secreto)));

  // el registro de entregas: estado, código y duración, sin el cuerpo
  const { entregas } = await correr(ana, "nucleo.ver_entregas_webhook", { webhook: w.webhook });
  assert.deepEqual(entregas.map((e: any) => [e.evento, e.estado, e.codigo, e.intentos]).sort(), [["registro.archivado", "entregada", 200, 1], ["registro.cambiado", "entregada", 200, 1], ["registro.creado", "entregada", 200, 1]]);
  assert.ok(entregas.every((e: any) => typeof e.ms === "number"));
  assert.deepEqual(Object.keys(entregas[0]).sort(), ["actualizada", "codigo", "creada", "entrega", "error", "evento", "intentos", "ms", "estado"].sort());
});

test("el contenido solo viaja si se activó para ese webhook", async () => {
  reiniciar();
  const m = await montar();
  const con = await crearWebhook({ area: m.area, con_contenido: true, eventos: ["creado"] });
  const sin = await crearWebhook({ area: m.area, nombre: "Otro", eventos: ["creado"] });
  const { cola } = colaDe();
  await m.crear("manzana");
  await vaciar(cola);
  assert.equal(llamadas.length, 2);
  const cuerpos = llamadas.map((l) => ({ l, c: JSON.parse(l.cuerpo) }));
  const deCon = cuerpos.find((x) => firmaValida(x.l, con.secreto))!.c;
  const deSin = cuerpos.find((x) => firmaValida(x.l, sin.secreto))!.c;
  assert.deepEqual(deCon.datos, { cosa: "manzana" });
  assert.equal("datos" in deSin, false);
});

test("reintenta con retroceso: una sola entrega exitosa, con el mismo id en cada intento", async () => {
  reiniciar();
  const m = await montar();
  const w = await crearWebhook({ area: m.area, eventos: ["creado"] });
  estado = (k) => (k <= 2 ? 500 : 200);
  const { cola } = colaDe();
  await m.crear("x");
  await vaciar(cola);
  assert.equal(llamadas.length, 1, "falló una vez y espera su turno");
  const fila = async () => (await correr(ana, "nucleo.ver_entregas_webhook", { webhook: w.webhook })).entregas[0];
  assert.deepEqual([(await fila()).estado, (await fila()).codigo, (await fila()).intentos], ["pendiente", 500, 1]);
  // aún no es la hora del segundo intento (1 minuto)
  await vaciar(cola);
  assert.equal(llamadas.length, 1);
  adelantar(2);
  await vaciar(cola);
  adelantar(10);
  await vaciar(cola);
  assert.equal(llamadas.length, 3);
  assert.equal(new Set(llamadas.map((l) => l.headers["nodo-entrega"])).size, 1, "es la misma entrega");
  assert.deepEqual([(await fila()).estado, (await fila()).codigo, (await fila()).intentos], ["entregada", 200, 3]);
  adelantar(500);
  await vaciar(cola);
  assert.equal(llamadas.length, 3, "ya entregada: no vuelve a mandarse");
  assert.equal((await correr(ana, "nucleo.listar_webhooks", {})).webhooks.find((x: any) => x.webhook === w.webhook).fallos_seguidos, 0);
});

test("tras diez intentos fallidos seguidos se apaga, avisa a la persona y deja de mandar; reactivarlo lo devuelve", async () => {
  reiniciar();
  const m = await montar();
  const w = await crearWebhook({ area: m.area, eventos: ["creado"] });
  estado = () => 503;
  const { cola, avisados } = colaDe();
  await m.crear("a");
  await m.crear("b");
  for (let i = 0; i < 7; i++) {
    await vaciar(cola);
    adelantar(200);
  }
  const lista = (await correr(ana, "nucleo.listar_webhooks", {})).webhooks.find((x: any) => x.webhook === w.webhook);
  assert.deepEqual([lista.estado, lista.motivo_apagado], ["apagado", "diez intentos fallidos seguidos"]);
  assert.equal(llamadas.length, 10);
  assert.deepEqual(avisados.map((a) => a.clave), [`webhook-apagado:${w.webhook}`]);
  assert.match(avisados[0]!.carga.cuerpo, /Mi servidor/);
  const mandadas = llamadas.length;
  await m.crear("c");
  await vaciar(cola);
  adelantar(200);
  await vaciar(cola);
  assert.equal(llamadas.length, mandadas, "apagado no manda");

  estado = () => 200;
  await correr(ana, "nucleo.reactivar_webhook", { webhook: w.webhook });
  await m.crear("d");
  await vaciar(cola);
  assert.ok(llamadas.length > mandadas);
  assert.equal((await correr(ana, "nucleo.listar_webhooks", {})).webhooks.find((x: any) => x.webhook === w.webhook).estado, "activo");
});

test("no llama a redes internas: se rechaza al crearlo y también al mandar", async () => {
  reiniciar();
  const m = await montar();
  destinos.set("interno.ejemplo.test", "10.0.0.5");
  const p = `:${puerto}`;
  for (const url of [`https://127.0.0.1${p}/x`, `https://localhost${p}/x`, `https://10.0.0.1${p}/x`, `https://[::1]${p}/x`, `https://0x7f.0.0.1${p}/x`, `https://interno.ejemplo.test${p}/x`, `http://${HOST}${p}/x`, `https://usuario:clave@${HOST}${p}/x`, `https://no-existe.ejemplo.test${p}/x`, `ftp://${HOST}${p}/x`, `https://${HOST}/x`, "no es una dirección"]) {
    assert.equal(await falla(crearWebhook({ area: m.area, url })), "invalido", url);
  }
  assert.equal((await correr(ana, "nucleo.listar_webhooks", {})).webhooks.filter((x: any) => x.area === m.area).length, 0);

  // creado bien, y el nombre pasa a apuntar adentro: el envío lo revisa otra vez
  const w = await crearWebhook({ area: m.area, eventos: ["creado"] });
  destinos.set(HOST, "10.0.0.9");
  const { cola } = colaDe();
  await m.crear("x");
  await vaciar(cola);
  destinos.set(HOST, "127.0.0.1");
  assert.equal(llamadas.length, 0, "no llegó nada al receptor");
  const e = (await correr(ana, "nucleo.ver_entregas_webhook", { webhook: w.webhook })).entregas[0];
  assert.deepEqual([e.estado, e.codigo], ["pendiente", null]);
  assert.match(e.error, /^bloqueada/);
  // que no quede un reintento pendiente que corra en otra prueba
  await correr(ana, "nucleo.eliminar_webhook", { webhook: w.webhook });
});

test("el botón de prueba manda un aviso firmado y deja su renglón", async () => {
  reiniciar();
  const m = await montar();
  const w = await crearWebhook({ area: m.area, eventos: ["creado"] });
  const { entrega } = await correr(ana, "nucleo.probar_webhook", { webhook: w.webhook });
  assert.ok(entrega);
  const { cola } = colaDe();
  await vaciar(cola);
  assert.equal(llamadas.length, 1);
  assert.equal(firmaValida(llamadas[0]!, w.secreto), true);
  assert.deepEqual([JSON.parse(llamadas[0]!.cuerpo).evento, JSON.parse(llamadas[0]!.cuerpo).id], ["prueba", entrega]);
  const e = (await correr(ana, "nucleo.ver_entregas_webhook", { webhook: w.webhook })).entregas[0];
  assert.deepEqual([e.evento, e.estado, e.codigo], ["prueba", "entregada", 200]);
});

test("el secreto se muestra una vez y se guarda cifrado; nodo_app no puede leerlo", async () => {
  const m = await montar();
  const w = await crearWebhook({ area: m.area });
  const lista = JSON.stringify(await correr(ana, "nucleo.listar_webhooks", {}));
  assert.ok(!lista.includes(w.secreto));
  assert.match(lista, new RegExp(w.secreto.slice(-4)));
  const [fila] = await sql("select secret_enc, secret_version, secret_hint from webhook_endpoints where id = $1", [w.webhook]);
  assert.ok(!fila.secret_enc.toString("latin1").includes(w.secreto));
  assert.equal(fila.secret_version, anillo.version);
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select secret_enc from webhook_endpoints")));
  await assert.rejects(withActor(pool, ana, (tx) => tx.query("select * from webhook_endpoints")));
  // otra persona no lo ve ni lo toca
  assert.deepEqual((await correr(beto, "nucleo.listar_webhooks", {})).webhooks, []);
  assert.equal(await falla(correr(beto, "nucleo.eliminar_webhook", { webhook: w.webhook })), "no_existe");
});

test("un webhook de un área que su persona dejó de leer no manda nada", async () => {
  reiniciar();
  const de = await montar(beto, true);
  const inv = await correr(beto, "nucleo.invitar", { espacio: de.espacio, rol: "miembro", areas: [{ area: de.area, nivel: "leer" }], motivo: "x" });
  await correr(ana, "nucleo.aceptar_invitacion", { token: inv.token });
  const w = await crearWebhook({ area: de.area, eventos: ["creado"] });
  // quien solo lee no puede pedir el contenido
  assert.equal(await falla(crearWebhook({ area: de.area, con_contenido: true })), "sin_permiso");
  const { cola } = colaDe();
  await de.crear("uno");
  await vaciar(cola);
  assert.equal(llamadas.length, 1);
  await sql("delete from area_grants where user_id = $1 and area_id = $2", [ana.userId, de.area]);
  await de.crear("dos");
  await vaciar(cola);
  adelantar(5);
  await vaciar(cola);
  assert.equal(llamadas.length, 1, "ya no lee el área: no sale nada");
  void w;
});

test("los vencimientos salen una vez cada uno, con texto solo si se activó el contenido", async () => {
  reiniciar();
  const m = await montar();
  const aporte: AvisosDeModulo = {
    tipos: [{ id: "pago", nombre: "Pagos", cosa: ["pago", "pagos"] }],
    hoy: async () => [{ clave: "libre:cuota:1", tipo: "pago", fecha: "2026-12-14", texto: "Luz", monto: "$5.00" }],
  };
  const sin = await crearWebhook({ area: m.area, eventos: ["vence"] });
  const con = await crearWebhook({ area: m.area, nombre: "Con texto", eventos: ["vence"], con_contenido: true });
  const { cola } = colaDe({ avisos: [["libre", aporte]] });
  await vaciar(cola);
  adelantar(61);
  await vaciar(cola);
  assert.equal(llamadas.length, 2, "una por webhook aunque se vuelva a mirar");
  const por = (s: string) => JSON.parse(llamadas.find((l) => firmaValida(l, s))!.cuerpo);
  assert.deepEqual([por(sin.secreto).evento, por(sin.secreto).vence], ["vencimiento", { tipo: "pago", fecha: "2026-12-14", clave: "libre:cuota:1" }]);
  assert.doesNotMatch(JSON.stringify(por(sin.secreto)), /Luz|\$5/);
  assert.deepEqual([por(con.secreto).texto, por(con.secreto).monto], ["Luz", "$5.00"]);
});

test("hay un tope de webhooks por persona y eliminar uno borra su secreto y deja sin efecto lo pendiente", async () => {
  const m = await montar(carla);
  const hechos: string[] = [];
  for (let i = 0; i < 10; i++) hechos.push((await crearWebhook({ area: m.area, nombre: `w${i}` }, carla)).webhook);
  assert.equal(await falla(crearWebhook({ area: m.area, nombre: "once" }, carla)), "limite");
  await m.crear("x");
  await correr(carla, "nucleo.probar_webhook", { webhook: hechos[0] });
  await correr(carla, "nucleo.eliminar_webhook", { webhook: hechos[0] });
  assert.equal((await sql("select count(*)::int as n from webhook_endpoints where id = $1", [hechos[0]]))[0].n, 0);
  assert.equal((await sql("select count(*)::int as n from agent_keys where kind = 'webhook' and revoked_at is not null"))[0].n >= 1, true);
  reiniciar();
  const { cola } = colaDe();
  const antes = llamadas.length;
  await cola.procesar();
  assert.equal(llamadas.length, antes);
});

test("un webhook con colecciones solo avisa de ellas, y una colección que no existe se rechaza", async () => {
  reiniciar();
  // Ana ya llegó al tope de webhooks en las pruebas anteriores
  const dora: Actor = { userId: randomUUID() };
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'dora', 'Dora')", [dora.userId]));
  const m = await montar(dora);
  const otra = (await correr(dora, "nucleo.crear_coleccion", { area: m.area, clave: "libros", nombre: "Libros", campos: { titulo: { tipo: "texto" } }, motivo: "prueba" })).coleccion;
  assert.equal(await falla(crearWebhook({ area: m.area, colecciones: ["nada"] }, dora)), "invalido");
  const w = await crearWebhook({ area: m.area, eventos: ["creado"], colecciones: ["libros"] }, dora);
  assert.deepEqual((await correr(dora, "nucleo.listar_webhooks", {})).webhooks.find((x: any) => x.webhook === w.webhook).colecciones, ["libros"]);
  const { cola } = colaDe();
  await m.crear("manzana");
  await correr(dora, "nucleo.crear_registro", { coleccion: otra, datos: { titulo: "Dune" }, motivo: "prueba" });
  await vaciar(cola);
  const suyas = llamadas.filter((l) => firmaValida(l, w.secreto));
  assert.equal(suyas.length, 1);
  assert.equal(JSON.parse(suyas[0]!.cuerpo).coleccion.clave, "libros");
});

/** Los webhooks de Ana de pruebas anteriores estorban con el tope de diez. */
const sinWebhooks = () => sql("delete from webhook_endpoints where user_id = $1", [ana.userId]);

/** Un área con una colección de clave dada, para los avisos que dependen de una colección concreta. */
async function conColeccion(clave: string, campos: Record<string, { tipo: string }>) {
  const m = await montar();
  const coleccion = (await correr(ana, "nucleo.crear_coleccion", { area: m.area, clave, nombre: clave, campos, motivo: "prueba" })).coleccion;
  const crear = async (datos: Record<string, unknown>) => (await correr(ana, "nucleo.crear_registro", { coleccion, datos, motivo: "prueba" })) as { registro: string; version: number };
  return { ...m, coleccion, crearEn: crear };
}
const eventosMandados = () => llamadas.map((l) => JSON.parse(l.cuerpo).evento).sort();

test("tarea hecha: avisa una sola vez al marcarla, no al crearla ni al reabrirla, y respeta la colección", async () => {
  reiniciar();
  await sinWebhooks();
  const m = await conColeccion("tareas", { tarea: { tipo: "texto" }, hecha: { tipo: "booleano" } });
  const w = await crearWebhook({ area: m.area, eventos: ["tarea_hecha"] });
  const { cola } = colaDe();
  const t = await m.crearEn({ tarea: "llamar", hecha: false });
  await vaciar(cola);
  assert.equal(llamadas.length, 0, "crearla no es hacerla");
  const h = await correr(ana, "nucleo.cambiar_registro", { coleccion: m.coleccion, registro: t.registro, campos: { hecha: true }, version: 1, motivo: "p" });
  await vaciar(cola);
  await vaciar(cola);
  assert.deepEqual(eventosMandados(), ["tarea.hecha"]);
  const cuerpo = JSON.parse(llamadas[0]!.cuerpo);
  assert.deepEqual([cuerpo.coleccion.clave, cuerpo.registro.id, cuerpo.area], ["tareas", t.registro, m.area]);
  assert.equal(firmaValida(llamadas[0]!, w.secreto), true);
  assert.doesNotMatch(llamadas[0]!.cuerpo, /llamar/);
  await correr(ana, "nucleo.cambiar_registro", { coleccion: m.coleccion, registro: t.registro, campos: { hecha: false }, version: h.version, motivo: "p" });
  await vaciar(cola);
  assert.equal(llamadas.length, 1, "reabrirla no avisa");
  await correr(ana, "nucleo.eliminar_webhook", { webhook: w.webhook });
});

test("tarea hecha con la colección filtrada: solo avisa de las que se eligieron", async () => {
  reiniciar();
  await sinWebhooks();
  const m = await conColeccion("tareas", { tarea: { tipo: "texto" }, hecha: { tipo: "booleano" } });
  await correr(ana, "nucleo.crear_coleccion", { area: m.area, clave: "otras", nombre: "Otras", campos: { tarea: { tipo: "texto" }, hecha: { tipo: "booleano" } }, motivo: "prueba" });
  const w = await crearWebhook({ area: m.area, eventos: ["tarea_hecha"], colecciones: ["otras"] });
  const { cola } = colaDe();
  const t = await m.crearEn({ tarea: "x", hecha: false });
  await correr(ana, "nucleo.cambiar_registro", { coleccion: m.coleccion, registro: t.registro, campos: { hecha: true }, version: 1, motivo: "p" });
  await vaciar(cola);
  assert.equal(llamadas.length, 0);
  await correr(ana, "nucleo.eliminar_webhook", { webhook: w.webhook });
});

test("cargo pagado: avisa del gasto que deja un cargo fijo, no de uno manual, y puede ir junto con «creado» sin chocar", async () => {
  reiniciar();
  await sinWebhooks();
  const m = await conColeccion("movimientos", { concepto: { tipo: "texto" }, origen: { tipo: "texto" }, clase: { tipo: "texto" } });
  const w = await crearWebhook({ area: m.area, eventos: ["creado", "cargo_pagado"] });
  const { cola } = colaDe();
  await m.crearEn({ concepto: "luz", origen: "manual", clase: "gasto" });
  await m.crearEn({ concepto: "netflix", origen: "recurrente", clase: "gasto" });
  await m.crearEn({ concepto: "sueldo", origen: "recurrente", clase: "ingreso" });
  await vaciar(cola);
  await vaciar(cola);
  assert.deepEqual(eventosMandados(), ["cargo.pagado", "registro.creado", "registro.creado", "registro.creado"]);
  const pago = llamadas.map((l) => JSON.parse(l.cuerpo)).find((c) => c.evento === "cargo.pagado");
  assert.equal(pago.coleccion.clave, "movimientos");
  assert.doesNotMatch(JSON.stringify(pago), /netflix/);
  await correr(ana, "nucleo.eliminar_webhook", { webhook: w.webhook });
});

test("falla una sincronización: avisa en el primer fallo y al pasar a «con error», no en cada reintento", async () => {
  reiniciar();
  await sinWebhooks();
  const m = await montar();
  const w = await crearWebhook({ area: m.area, eventos: ["sync_fallo"] });
  const llave = (await sql("insert into agent_keys (user_id, name, kind) values ($1, 'hevy prueba', 'conector') returning id", [ana.userId]))[0].id;
  const conexion = (await sql("insert into connections (user_id, connector_id, name, area_id, key_id, sync_every) values ($1, 'hevy', $2, $3, $4, 60) returning id", [ana.userId, `Hevy ${n}`, m.area, llave]))[0].id;
  const falla = () => withActor(pool, { userId: ana.userId, keyId: llave }, (tx) => tx.query("select app.connection_sync_result($1, false, null, 'se cayó', 3)", [conexion]));
  const { cola } = colaDe();
  await falla();
  await falla();
  await vaciar(cola);
  assert.deepEqual(llamadas.map((l) => { const c = JSON.parse(l.cuerpo); return [c.evento, c.fallos, c.estado]; }), [["sincronizacion.fallo", 1, "activa"]]);
  await falla();
  await vaciar(cola);
  await falla();
  await vaciar(cola);
  assert.deepEqual(llamadas.map((l) => JSON.parse(l.cuerpo).estado), ["activa", "con_error"]);
  const cuerpo = JSON.parse(llamadas[1]!.cuerpo);
  assert.deepEqual([cuerpo.conexion.id, cuerpo.conexion.servicio], [conexion, "hevy"]);
  assert.equal(firmaValida(llamadas[1]!, w.secreto), true);
  assert.doesNotMatch(llamadas[1]!.cuerpo, /se cayó|Hevy/, "sin contenido no va el error ni el nombre");
  // al volver a funcionar y fallar otra vez, vuelve a avisar
  await withActor(pool, { userId: ana.userId, keyId: llave }, (tx) => tx.query("select app.connection_sync_result($1, true, null, null, 3)", [conexion]));
  await falla();
  await vaciar(cola);
  assert.equal(llamadas.length, 3);
  await correr(ana, "nucleo.eliminar_webhook", { webhook: w.webhook });
});
