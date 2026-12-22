import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones, exportarDatos } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import type { Hono } from "hono";
import { createApp } from "../src/app.ts";

// La foto del ticket de un movimiento de Finanzas (migración 0054): quién la sube, quién la ve, el espacio que cuenta,
// la limpieza y que no viaje ningún metadato.

const ORIGEN = "http://localhost:3000";
let base: Base;
let pool: Pool;
let app: Hono;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const cleo: Actor = { userId: randomUUID() };
const dani: Actor = { userId: randomUUID() };
let movimiento = "";
let movimiento2 = "";
let otraColeccion = "";
let archivado = "";
let area = "";

const SECRETO = "GPSLatitud-19.4326";
/** Un JPEG mínimo con un segmento EXIF que lleva una ubicación inventada. */
function jpegConExif(ancho: number, alto: number): Buffer {
  const exif = Buffer.from(`Exif\0\0${SECRETO}`);
  const largo = exif.length + 2;
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, largo >> 8, largo & 255]), exif, Buffer.from([0xff, 0xc0, 0, 11, 8, alto >> 8, alto & 255, ancho >> 8, ancho & 255, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 1, 2, 3, 0xff, 0xd9])]);
}
const FOTO = jpegConExif(200, 100);

const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const pedir = (ruta: string, quien: Actor | null = ana, init: RequestInit = {}, extra: Record<string, string> = {}) =>
  app.request(ORIGEN + ruta, { ...init, headers: { ...(quien ? { cookie: `sesion=${quien.userId}` } : {}), origin: ORIGEN, ...extra } });
const subir = (registro: string, quien: Actor | null, bytes: Buffer = FOTO, extra: Record<string, string> = {}) =>
  pedir(`/api/ticket/${registro}`, quien, { method: "POST", body: Uint8Array.from(bytes).buffer as ArrayBuffer }, { "content-type": "image/jpeg", ...extra });
const llamar = <T = any>(actor: Actor, texto: string, args: unknown[] = []) => withActor(pool, actor, async (tx) => (await tx.query(texto, args)).rows as T[]);
const hex = (b: Buffer) => createHash("sha256").update(b).digest("hex");

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"], [cleo, "cleo"], [dani, "dani"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  const ws = (await withActor(pool, ana, async (tx) => (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws)) as string;
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member'), ($1, $3, 'member')", [ws, beto.userId, dani.userId]);
  area = (await sql("insert into areas (workspace_id, module, name) values ($1, 'finanzas', 'Finanzas') returning id", [ws]))[0].id;
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read'), ($1, $2, $4, 'write')", [area, ws, beto.userId, dani.userId]);
  const esquema = JSON.stringify({ campos: { concepto: { tipo: "texto" } } });
  const movs = (await sql("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, 'movimientos', 'Movimientos', $3, 'finanzas') returning id", [ws, area, esquema]))[0].id;
  const otra = (await sql("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'cosas', 'Cosas', $3) returning id", [ws, area, esquema]))[0].id;
  // sin los disparadores de Finanzas: aquí solo importa quién ve y quién escribe, no el contenido de un movimiento
  const nuevo = async (coleccion: string, concepto: string, archivado = false) => {
    const admin = await base.admin();
    try {
      await admin.query("set session_replication_role = replica");
      return (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by, archived) values ($1, $2, $3, $4, $5, $6) returning id", [ws, area, coleccion, JSON.stringify({ concepto }), ana.userId, archivado])).rows[0].id as string;
    } finally {
      await admin.end();
    }
  };
  movimiento = await nuevo(movs, "Súper");
  movimiento2 = await nuevo(movs, "Gasolina");
  archivado = await nuevo(movs, "Viejo", true);
  otraColeccion = await nuevo(otra, "No es un movimiento");
  const auth = {
    api: { getSession: async ({ headers }: { headers: Headers }) => { const id = /sesion=([\w-]+)/.exec(headers.get("cookie") ?? "")?.[1]; return id ? { user: { id } } : null; } },
    handler: async () => new Response("auth"),
  } as never;
  app = createApp({ pool, auth, registry: createRegistry(acciones), origin: ORIGEN });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("el dueño y quien escribe suben el ticket; no sale ningún metadato y las cabeceras no dejan ejecutar nada", async () => {
  assert.deepEqual(await (await pedir(`/api/ticket/${movimiento}/estado`)).json(), { hay: false, huella: null, ancho: null, alto: null });
  assert.equal((await subir(movimiento, ana)).status, 204);
  const r = await pedir(`/api/ticket/${movimiento}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/jpeg");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.match(r.headers.get("cache-control") ?? "", /private, max-age=/);
  assert.equal(r.headers.get("cross-origin-resource-policy"), "same-origin");
  const bytes = Buffer.from(await r.arrayBuffer());
  assert.ok(!bytes.includes(SECRETO) && !bytes.includes("Exif"), "ni EXIF ni ubicación");
  assert.equal((await pedir(`/api/ticket/${movimiento}`, ana, {}, { "if-none-match": r.headers.get("etag")! })).status, 304);
  const e = await (await pedir(`/api/ticket/${movimiento}/estado`)).json();
  assert.deepEqual([e.hay, e.ancho, e.alto, e.huella], [true, 200, 100, hex(bytes)]);
  // quien escribe en el área cambia la foto; el espacio se le cuenta a él
  assert.equal((await subir(movimiento, dani, jpegConExif(300, 150))).status, 204);
  assert.deepEqual((await (await pedir(`/api/ticket/${movimiento}/estado`)).json()).ancho, 300);
  assert.equal((await sql("select user_id from tickets where registro_id = $1", [movimiento]))[0].user_id, dani.userId);
});

test("quien solo lee ve la foto pero no la cambia ni la quita; un extraño no sabe que existe", async () => {
  assert.equal((await pedir(`/api/ticket/${movimiento}`, beto)).status, 200);
  assert.equal((await subir(movimiento, beto)).status, 403);
  assert.equal((await pedir(`/api/ticket/${movimiento}`, beto, { method: "DELETE" })).status, 404);
  for (const [metodo, ruta] of [["GET", `/api/ticket/${movimiento}`], ["GET", `/api/ticket/${movimiento}/estado`], ["DELETE", `/api/ticket/${movimiento}`]] as const) {
    const r = await pedir(ruta, cleo, { method: metodo });
    assert.equal(r.status, ruta.endsWith("estado") ? 200 : 404, `${metodo} ${ruta}`);
  }
  assert.deepEqual(await (await pedir(`/api/ticket/${movimiento}/estado`, cleo)).json(), { hay: false, huella: null, ancho: null, alto: null });
  assert.equal((await subir(movimiento, cleo)).status, 404);
  assert.equal((await subir(movimiento, null)).status, 401);
  assert.equal((await sql("select count(*)::int as n from tickets where registro_id = $1", [movimiento]))[0].n, 1, "nada cambió");
});

test("una llave de agente no entra, ni por la API ni por la base; el origen se comprueba", async () => {
  const llave = { authorization: "Bearer nk_cualquiera" };
  assert.equal((await pedir(`/api/ticket/${movimiento}`, ana, {}, llave)).status, 404);
  assert.equal((await subir(movimiento2, ana, FOTO, llave)).status, 404);
  assert.equal((await pedir(`/api/ticket/${movimiento}`, ana, { method: "DELETE" }, llave)).status, 404);
  assert.ok([401, 404].includes((await pedir(`/api/ticket/${movimiento}`, null, {}, llave)).status));
  const conLlave: Actor = { userId: ana.userId, keyId: randomUUID() };
  await assert.rejects(llamar(conLlave, "select app.ticket_poner($1, 'image/jpeg', 2, 2, $2, 1000000)", [movimiento2, FOTO]), /sin actor/);
  await assert.rejects(llamar(conLlave, "select app.ticket_quitar($1)", [movimiento]), /sin actor/);
  assert.equal((await llamar(conLlave, "select * from app.ticket_estado($1)", [movimiento])).length, 0, "una llave sin concesión en el área tampoco lo lee");
  const ajeno = await pedir(`/api/ticket/${movimiento2}`, ana, { method: "POST", body: FOTO.toString("latin1") }, { "content-type": "text/plain", origin: "https://otro.ejemplo" });
  assert.equal(ajeno.status, 403);
  assert.equal((await sql("select count(*)::int as n from tickets where registro_id = $1", [movimiento2]))[0].n, 0);
});

test("solo un movimiento de Finanzas, no archivado, y bytes que sean una foto de verdad", async () => {
  assert.equal((await subir(otraColeccion, ana)).status, 404, "otra colección del mismo área");
  assert.equal((await subir(archivado, ana)).status, 404);
  assert.equal((await subir(randomUUID(), ana)).status, 404);
  assert.equal((await subir("no-es-uuid", ana)).status, 404);
  assert.equal((await subir(movimiento2, ana, Buffer.from("<svg></svg>"))).status, 400);
  assert.equal((await subir(movimiento2, ana, Buffer.from("hola"))).status, 400);
  assert.equal((await subir(movimiento2, ana, Buffer.alloc(5 * 1024 * 1024 + 1))).status, 413);
  assert.equal((await sql("select count(*)::int as n from tickets where registro_id = any($1)", [[otraColeccion, archivado, movimiento2]]))[0].n, 0);
});

test("quitar borra la fila del ticket y borrar el movimiento también", async () => {
  assert.equal((await subir(movimiento2, ana)).status, 204);
  assert.equal((await pedir(`/api/ticket/${movimiento2}`, ana, { method: "DELETE" })).status, 204);
  assert.equal((await pedir(`/api/ticket/${movimiento2}`, ana, { method: "DELETE" })).status, 404, "ya no había");
  assert.equal((await pedir(`/api/ticket/${movimiento2}`)).status, 404);
  assert.equal((await subir(movimiento2, ana)).status, 204);
  await sql("delete from records where id = $1", [movimiento2]);
  assert.equal((await sql("select count(*)::int as n from tickets where registro_id = $1", [movimiento2]))[0].n, 0);
});

test("la limpieza no borra la huella de un ticket ni la de una receta, y sí la que nadie usa", async () => {
  const muerta = Buffer.from("no la usa nadie");
  const huellaMuerta = hex(muerta);
  await sql("insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values ($1, 'image/png', 1, 1, $2, $3)", [huellaMuerta, muerta.length, muerta]);
  const receta = Buffer.from("foto de receta");
  const huellaReceta = hex(receta);
  await sql("insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values ($1, 'image/png', 1, 1, $2, $3)", [huellaReceta, receta.length, receta]);
  await sql("insert into recetas (autor_id, nombre, tipo_comida, foto_huella) values ($1, 'Sopa', 'comida', $2)", [ana.userId, huellaReceta]);
  await sql("update imagenes set creada_en = now() - interval '10 days'");
  await sql("select app.imagenes_limpiar(now())");
  const quedan = (await sql("select huella from imagenes")).map((f) => f.huella);
  assert.ok(!quedan.includes(huellaMuerta), "la que nadie usa se va");
  assert.ok(quedan.includes(huellaReceta), "la de una receta se queda");
  const deTicket = (await sql("select huella from tickets where registro_id = $1", [movimiento]))[0].huella;
  assert.ok(quedan.includes(deTicket), "la de un ticket se queda");
  await sql("delete from tickets where registro_id = $1", [movimiento]);
  await sql("select app.imagenes_limpiar(now())");
  assert.ok(!(await sql("select huella from imagenes")).some((f) => f.huella === deTicket), "sin ticket, se va");
});

test("el tope de espacio suma tickets, fotos de registros, miniaturas y fotos de recetas, en los dos sentidos", async () => {
  await sql("delete from tickets");
  await sql("delete from recetas");
  const grande = Buffer.alloc(600, 7);
  const hGrande = hex(grande);
  await sql("insert into imagenes (huella, tipo, ancho, alto, tamano, datos) values ($1, 'image/png', 1, 1, $2, $3)", [hGrande, grande.length, grande]);
  // Ana ya usa 600 bytes con la foto de una receta
  await sql("insert into recetas (autor_id, nombre, tipo_comida, foto_huella) values ($1, 'Caldo', 'comida', $2)", [ana.userId, hGrande]);
  const poner = (actor: Actor, registro: string, tope: number) => llamar<{ r: string }>(actor, "select app.ticket_poner($1, 'image/jpeg', 200, 100, $2, $3) as r", [registro, FOTO, tope]).then((f) => f[0]!.r);
  assert.equal(await poner(ana, movimiento, 600 + FOTO.length - 1), "cuota", "600 de la receta + el ticket pasan el tope");
  assert.equal(await poner(ana, movimiento, 600 + FOTO.length), "ok");
  assert.equal(await poner(ana, movimiento, 600 + FOTO.length), "ok", "cambiar el ticket por otro igual no cuenta dos veces");
  // ahora el ticket pesa en el espacio de Ana: una foto de un campo de imagen que no cabe falla con 'cuota'
  const reg = otraColeccion;
  const pedida = () => sql("insert into imagenes_de_registro (registro_id, campo, user_id, url, estado) values ($1, 'foto', $2, 'https://cdn.ejemplo.com/a.png', 'pendiente') on conflict (registro_id, campo) do update set estado = 'pendiente', huella = null, motivo = null", [reg, ana.userId]);
  await pedida();
  const nueva = Buffer.alloc(50, 9);
  const guardar = (tope: number) => llamar<{ r: string }>(ana, "select app.imagen_guardar($1, 'foto', 'https://cdn.ejemplo.com/a.png', 'image/png', 1, 1, $2, $3) as r", [reg, nueva, tope]).then((f) => f[0]!.r);
  assert.equal(await guardar(600 + FOTO.length + 49), "cuota", "receta + ticket + foto nueva");
  await pedida();
  assert.equal(await guardar(600 + FOTO.length + 50), "ok");
  // y la de una persona no se cuenta a otra
  assert.equal(await poner(dani, movimiento, FOTO.length), "ok", "Dani no carga con lo de Ana");
});

test("la exportación de datos lleva los bytes del ticket a quien puede leerlo, y a nadie más", async () => {
  assert.equal((await subir(movimiento, ana)).status, 204);
  const exportar = async (actor: Actor) => {
    const archivos = new Map<string, Buffer>();
    const salida = {
      archivo: async (ruta: string, producir: (w: (t: string | Uint8Array) => Promise<void>) => Promise<void>) => {
        const trozos: Buffer[] = [];
        await producir(async (t) => void trozos.push(Buffer.from(t)));
        archivos.set(ruta, Buffer.concat(trozos));
      },
    };
    await withActor(pool, actor, (tx) => exportarDatos(tx, salida));
    return [...archivos].filter(([ruta]) => ruta.includes("/tickets/"));
  };
  const guardada = Buffer.from(await (await pedir(`/api/ticket/${movimiento}`)).arrayBuffer());
  for (const quien of [ana, beto]) {
    const f = await exportar(quien);
    assert.equal(f.length, 1);
    assert.match(f[0]![0], new RegExp(`/tickets/${movimiento}\\.jpg$`));
    assert.deepEqual(f[0]![1], guardada);
  }
  assert.deepEqual(await exportar(cleo), []);
});

test("la foto propia de un auto va por el mismo camino: la ve quien lee, la cambia quien escribe y se exporta", async () => {
  const ws = (await sql("select workspace_id from areas where id = $1", [area]))[0].workspace_id as string;
  const areaAuto = (await sql("insert into areas (workspace_id, module, name) values ($1, 'auto', 'Auto') returning id", [ws]))[0].id as string;
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read'), ($1, $2, $4, 'write')", [areaAuto, ws, beto.userId, dani.userId]);
  const esquema = JSON.stringify({ campos: { nombre: { tipo: "texto" } } });
  const col = async (clave: string) => (await sql("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, $3, $3, $4, 'auto') returning id", [ws, areaAuto, clave, esquema]))[0].id as string;
  const [autos, placas] = [await col("autos"), await col("placas")];
  const nuevo = async (coleccion: string) => {
    const admin = await base.admin();
    try {
      await admin.query("set session_replication_role = replica");
      return (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, '{\"nombre\":\"Norvia\"}', $4) returning id", [ws, areaAuto, coleccion, ana.userId])).rows[0].id as string;
    } finally {
      await admin.end();
    }
  };
  const auto = await nuevo(autos);
  const placa = await nuevo(placas);

  assert.equal((await subir(placa, ana)).status, 404, "la placa no lleva foto");
  assert.equal((await subir(auto, null)).status, 401);
  assert.equal((await subir(auto, cleo)).status, 404, "quien no tiene acceso no sabe que existe");
  assert.equal((await subir(auto, beto)).status, 403, "quien solo lee no la sube");
  assert.equal((await subir(auto, ana)).status, 204);
  const r = await pedir(`/api/ticket/${auto}`, beto);
  assert.equal(r.status, 200);
  const bytes = Buffer.from(await r.arrayBuffer());
  assert.ok(!bytes.includes(SECRETO) && !bytes.includes("Exif"), "ni EXIF ni ubicación");
  assert.equal((await pedir(`/api/ticket/${auto}`, cleo)).status, 404);
  assert.deepEqual(await (await pedir(`/api/ticket/${auto}/estado`, cleo)).json(), { hay: false, huella: null, ancho: null, alto: null });
  assert.equal((await pedir(`/api/ticket/${auto}`, beto, { method: "DELETE" })).status, 404, "quien solo lee no la quita");
  assert.equal((await pedir(`/api/ticket/${auto}`, cleo, { method: "DELETE" })).status, 404);
  assert.equal((await subir(auto, dani, jpegConExif(300, 150))).status, 204, "quien escribe la cambia");

  const exportar = async (actor: Actor) => {
    const archivos: string[] = [];
    const salida = { archivo: async (ruta: string, producir: (w: (t: string | Uint8Array) => Promise<void>) => Promise<void>) => void (await producir(async () => {}), archivos.push(ruta)) };
    await withActor(pool, actor, (tx) => exportarDatos(tx, salida));
    return archivos.filter((ruta) => ruta.includes("/tickets/"));
  };
  assert.ok((await exportar(beto)).some((ruta) => ruta.endsWith(`/tickets/${auto}.jpg`)), "quien lee la lleva en su exportación");
  assert.ok(!(await exportar(cleo)).some((ruta) => ruta.includes(auto)));

  assert.equal((await pedir(`/api/ticket/${auto}`, ana, { method: "DELETE" })).status, 204);
  assert.equal((await pedir(`/api/ticket/${auto}`, ana)).status, 404);
  assert.equal((await subir(auto, ana)).status, 204);
  await sql("delete from records where id = $1", [auto]);
  assert.equal((await sql("select count(*)::int as n from tickets where registro_id = $1", [auto]))[0].n, 0, "al borrar el auto se va su foto");
});
