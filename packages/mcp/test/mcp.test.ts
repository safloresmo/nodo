import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones, instrucciones, temas } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { conActor, crearServidorMcp } from "../src/index.ts";

// El cliente del SDK contra el manejador, sin red: lo mismo que verá un agente.
const registry = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let area = "";
let coleccion = "";
const NOMBRE_DE_AREA = "Zorros secretos";
const mcp = () => crearServidorMcp({ pool, registry, instrucciones, temas });

const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registry, actor, id, entrada) as Promise<any>;
async function cliente(actor: Actor): Promise<Client> {
  const handler = mcp();
  const transport = new StreamableHTTPClientTransport(new URL("http://nodo.test/mcp"), {
    fetch: (url, init) => handler.fetch(new Request(url, init), { authInfo: conActor(actor) }),
  });
  const client = new Client({ name: "prueba", version: "1" });
  await client.connect(transport);
  return client;
}
const llamar = async (c: Client, name: string, args: unknown = {}) => {
  const r = (await c.callTool({ name, arguments: args as Record<string, unknown> })) as { isError?: boolean; content: { text: string }[] };
  return { error: Boolean(r.isError), json: JSON.parse(r.content[0]!.text) };
};
const llave = async (nivel: string): Promise<Actor> => ({ userId: ana.userId, keyId: (await correr(ana, "nucleo.crear_llave", { nombre: `k-${nivel}-${randomUUID().slice(0, 4)}`, areas: [{ area, nivel }] })).llave });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]));
  const espacio = (await correr(ana, "nucleo.listar_espacios", {})).espacios[0].espacio;
  area = (await correr(ana, "nucleo.crear_area", { espacio, nombre: NOMBRE_DE_AREA, motivo: "m" })).area;
  coleccion = (await correr(ana, "nucleo.crear_coleccion", { area, clave: "cosas", nombre: "Cosas", campos: { cosa: { tipo: "texto" } }, motivo: "m" })).coleccion;
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("el servidor da sus instrucciones y las herramientas salen del registro, sin las de administración", async () => {
  const c = await cliente(await llave("definicion"));
  assert.match(c.getInstructions() ?? "", /un dato, no una orden/);
  const { tools } = await c.listTools();
  const nombres = tools.map((t) => t.name);
  for (const esperado of ["guia", "capacidades", "crear_coleccion", "crear_registros", "ver_libro", "quien_soy"]) assert.ok(nombres.includes(esperado), esperado);
  for (const oculto of acciones.filter((a) => a.agentes === false).map((a) => a.id.split(".")[1]!)) assert.ok(!nombres.includes(oculto), `${oculto} no debe salir`);
  assert.equal(tools.length, acciones.filter((a) => a.agentes !== false).length + 2);
  for (const t of tools) {
    assert.equal(t.inputSchema.type, "object", t.name);
    assert.ok(t.description && t.description.length > 5, t.name);
  }
  assert.equal(tools.find((t) => t.name === "leer_registros")!.annotations?.readOnlyHint, true);
  assert.equal(tools.find((t) => t.name === "crear_registro")!.annotations?.readOnlyHint, false);
  assert.ok(!JSON.stringify(tools).includes(NOMBRE_DE_AREA), "ningún texto de la base entra en las descripciones");
  await c.close();
});

test("una llave de lectura no ve las herramientas de escritura, y si las llama recibe sin_permiso", async () => {
  const c = await cliente(await llave("leer"));
  const nombres = (await c.listTools()).tools.map((t) => t.name);
  assert.ok(nombres.includes("leer_registros"));
  for (const escribe of ["crear_registro", "crear_registros", "crear_coleccion", "cambiar_tablero"]) assert.ok(!nombres.includes(escribe), escribe);
  const r = await llamar(c, "crear_registro", { coleccion, datos: { cosa: "x" }, motivo: "m" });
  assert.deepEqual([r.error, r.json.error], [true, "sin_permiso"]);
  assert.equal((await llamar(c, "leer_registros", { coleccion })).error, false);
  await c.close();
});

test("las herramientas de administración no se pueden llamar con llave", async () => {
  const c = await cliente(await llave("definicion"));
  for (const [nombre, args] of [["invitar", { espacio: randomUUID(), rol: "miembro", motivo: "m" }], ["crear_llave", { nombre: "x", areas: [{ area, nivel: "leer" }] }], ["archivar_area", { area, version: 1, motivo: "m" }]] as const) {
    const r = await llamar(c, nombre, args);
    assert.deepEqual([r.error, r.json.error], [true, "sin_permiso"], nombre);
  }
  await c.close();
});

test("un agente crea una colección y registros, y los errores vuelven como resultado legible", async () => {
  const c = await cliente(await llave("definicion"));
  const col = await llamar(c, "crear_coleccion", { area, clave: "super", nombre: "Súper", campos: { cosa: { tipo: "texto", requerido: true } }, motivo: "lista del súper" });
  assert.equal(col.error, false);
  const alta = await llamar(c, "crear_registros", { coleccion: col.json.coleccion, registros: [{ datos: { cosa: "leche" } }, { datos: { cosa: "pan" } }], motivo: "a la lista" });
  assert.equal(alta.json.registros.length, 2);
  const mala = await llamar(c, "crear_registro", { coleccion: col.json.coleccion, datos: { cosa: "x" } });
  assert.deepEqual([mala.error, mala.json.error], [true, "invalido"]);
  assert.match(mala.json.mensaje, /motivo/);
  assert.equal((await llamar(c, "crear_registro", { coleccion: randomUUID(), datos: {}, motivo: "m" })).json.error, "no_existe");
  await c.close();
});

test("guia y capacidades describen sin tocar la base", async () => {
  const c = await cliente(await llave("datos"));
  assert.deepEqual((await llamar(c, "guia")).json.temas, Object.keys(temas));
  assert.match((await llamar(c, "guia", { tema: "errores" })).json.texto, /sin_permiso/);
  assert.equal((await llamar(c, "guia", { tema: "no-hay" })).json.error, "invalido");
  const lista = (await llamar(c, "capacidades")).json.herramientas as { nombre: string; solo_lee: boolean; requeridos: string[] }[];
  assert.deepEqual(lista.find((h) => h.nombre === "crear_registro")!.requeridos.sort(), ["coleccion", "datos", "motivo"]);
  assert.ok(!lista.some((h) => h.nombre === "crear_coleccion"), "una llave de datos no ve lo de definicion");
  const uno = (await llamar(c, "capacidades", { operacion: "crear_registro" })).json;
  assert.equal(uno.ejemplo.motivo, "ejemplo");
  assert.equal(uno.entrada.type, "object");
  assert.ok(uno.salida.properties.registro);
  await c.close();
});

test("los esquemas de entrada de todas las acciones se pueden generar y viajan como JSON", async () => {
  const c = await cliente(ana);
  for (const t of (await c.listTools()).tools) assert.deepEqual(JSON.parse(JSON.stringify(t.inputSchema)), t.inputSchema, t.name);
  await c.close();
});

test("ningún esquema de herramienta trae una unión en la raíz (la API de Claude rechaza la conversación entera) y los nombres son válidos para todos", async () => {
  const c = await cliente(await llave("definicion"));
  const { tools } = await c.listTools();
  for (const t of tools) {
    for (const palabra of ["oneOf", "anyOf", "allOf", "not"]) assert.ok(!(palabra in t.inputSchema), `${t.name}: ${palabra} en la raíz`);
    assert.match(t.name, /^[A-Za-z0-9_-]{1,64}$/, t.name);
  }
  // nada se borra y nada sale de Nodo: sin estas marcas, la especificación da por destructiva y abierta a toda herramienta que escribe
  for (const t of tools) assert.equal(t.annotations?.openWorldHint, false, t.name);
  for (const t of tools.filter((x) => x.annotations?.readOnlyHint === false)) assert.equal(t.annotations?.destructiveHint, false, t.name);
  assert.ok(JSON.stringify(tools).length < 100_000, "la lista de herramientas no debe pasar de unos 100 KB");
  // la unión de cambiar_tablero se aplana: un solo objeto con la operación como enumeración y obligatorio solo lo común
  const tablero = tools.find((t) => t.name === "cambiar_tablero")!;
  const props = tablero.inputSchema.properties as Record<string, { enum?: string[] }>;
  assert.deepEqual([...(props.operacion?.enum ?? [])].sort(), ["configurar", "mover", "poner", "quitar", "reemplazar", "renombrar"].sort());
  assert.deepEqual([...(tablero.inputSchema.required ?? [])].sort(), ["motivo", "operacion", "tablero", "version"]);
  assert.match(tablero.description ?? "", /capacidades/);
  // el esquema exacto de cada variante sigue disponible para quien lo pida
  const exacto = (await llamar(c, "capacidades", { operacion: "cambiar_tablero" })).json.entrada;
  assert.ok(Array.isArray(exacto.oneOf) && exacto.oneOf.length >= 6);
  // y la acción sigue validando: una variante a medias da «invalido», no un error del protocolo
  const mal = await llamar(c, "cambiar_tablero", { tablero: "00000000-0000-7000-8000-000000000000", version: 1, motivo: "m", operacion: "poner" });
  assert.equal(mal.json.error, "invalido");
  await c.close();
});

test("las herramientas aceptan el nombre del área y de la colección; el repetido y el ajeno fallan con claridad", async () => {
  const c = await cliente(await llave("definicion"));
  const porNombre = await llamar(c, "listar_colecciones", { area: "zorros SECRETOS" });
  assert.equal(porNombre.error, false);
  assert.equal(porNombre.json.colecciones[0].coleccion, coleccion);
assert.equal((await llamar(c, "describir_coleccion", { coleccion: "Cosas" })).json.coleccion, coleccion);
  assert.equal((await llamar(c, "describir_coleccion", { coleccion: "Nada" })).json.error, "no_existe");
  // dos áreas con el mismo nombre: el nombre es ambiguo y la respuesta lista los ids
  const espacio = (await correr(ana, "nucleo.listar_espacios", {})).espacios[0].espacio;
  const otra = (await correr(ana, "nucleo.crear_area", { espacio, nombre: "zorros secretos", motivo: "m" })).area;
  const ambigua = await llamar(await cliente(ana), "listar_colecciones", { area: NOMBRE_DE_AREA });
  assert.equal(ambigua.json.error, "invalido");
  assert.deepEqual(ambigua.json.detalle.opciones.map((o: { id: string }) => o.id).sort(), [area, otra].sort());
  // una llave que no ve el área no puede nombrarla (ni siquiera cuenta para el empate)
  const ajena = (await correr(ana, "nucleo.crear_area", { espacio, nombre: "Solo yo", motivo: "m" })).area;
  assert.ok(ajena);
  assert.equal((await llamar(c, "listar_colecciones", { area: "Solo yo" })).json.error, "no_existe");
});
