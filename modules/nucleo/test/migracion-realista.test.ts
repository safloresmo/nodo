import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, Llavero, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type ConnectorDef, createConnectorRegistry, createRegistry, defineConnector, runAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { acciones as finanzas } from "../../finanzas/src/index.ts";
import { configurarConexiones } from "../src/conexiones/entorno.ts";
import { acciones } from "../src/index.ts";

// Lo que hay hoy en producción (hasta la 0008) con datos de verdad, y encima las migraciones 0010 a 0014 y las que sigan:
// no debe fallar ni perder nada, y lo nuevo debe convivir con lo viejo.
const registro = createRegistry([...acciones, ...finanzas]);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const correr = (actor: Actor, id: string, entrada: unknown): Promise<any> => runAction(pool, registro, actor, id, entrada);
const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};

const sync: ConnectorDef = defineConnector({
  id: "bascula",
  nombre: "Báscula",
  descripcion: "Una báscula de prueba",
  autorizacion: "llave",
  credencial: { tipo: "cabecera", nombre: "x-api-key" },
  base: () => "http://api.falsa.test",
  dominios: ["api.falsa.test"],
  operaciones: { pesajes: { descripcion: "Los pesajes", efecto: "lee", metodo: "GET", ruta: "/v1/pesajes", entrada: z.strictObject({}), respuesta: z.looseObject({}) } },
  escribe: { modulo: "libre", colecciones: ["pesajes"] },
  sincronizaciones: [{ id: "pesajes", descripcion: "Trae los pesajes", cadaMinutos: 30, coleccion: "pesajes", traer: async () => ({ registros: [] }) }],
});

const ids: Record<string, any> = {};

/** Lo que la persona ya tenía, leído directo de las tablas: sirve igual con el esquema viejo y con el nuevo. */
async function fotografia() {
  const una = async (texto: string) => (await sql(texto)).map((f) => Object.values(f).join("|"));
  return {
    saldos: await una("select data->>'nombre' || '|' || (data->>'importe') from records r join collections c on c.id = r.collection_id where c.key in ('cuentas', 'movimientos') and not r.archived order by 1"),
    areas: await una("select name from areas order by 1"),
    registros: await una("select data::text from records order by id"),
    libro: await una("select action || '|' || target_type || '|' || coalesce(reason, '') from ledger order by id"),
    llaves: await una("select name || '|' || kind || '|' || (revoked_at is null) from agent_keys order by name"),
    topes: await una("select level::text from key_grants order by key_id, area_id"),
    widgets: await una("select nombre from widgets order by id"),
    tableros: await una("select name from dashboards order by id"),
  };
}

before(async () => {
  // corregida: las 0010 a 0014 ya están en producción y el código que siembra estos datos usa la 0016, así que ya no se puede sembrar sobre la 0008
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]));
  ids.espacio = (await sql("select workspace_id from memberships where user_id = $1", [ana.userId]))[0].workspace_id;

  const f = await correr(ana, "finanzas.crear_finanzas", { espacio: ids.espacio, nombre: "Finanzas", motivo: "mis cuentas" });
  ids.finanzas = f.area;
  const cuenta = (datos: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: f.colecciones.cuentas, change: { kind: "create", data: datos as Record<string, unknown> }, reason: "cuenta", unit: "centavos" }));
  await cuenta({ nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  await cuenta({ nombre: "Efectivo", clase: "efectivo", moneda: "MXN" });
  await correr(ana, "finanzas.saldo_inicial", { area: ids.finanzas, cuenta: "Nómina", saldo: "10000.00", fecha: "2026-11-30", motivo: "arranque" });
  await correr(ana, "finanzas.registrar_movimiento", { area: ids.finanzas, cuenta: "Nómina", monto: "250.00", concepto: "Súper", fecha: "2026-12-02", motivo: "gasto" });
  await correr(ana, "finanzas.registrar_traspaso", { area: ids.finanzas, de: "Nómina", a: "Efectivo", monto: "500.00", fecha: "2026-12-03", motivo: "efectivo" });

  ids.casa = (await correr(ana, "nucleo.crear_area", { espacio: ids.espacio, nombre: "Casa", motivo: "prueba" })).area;
  ids.cosas = (await correr(ana, "nucleo.crear_coleccion", { area: ids.casa, clave: "super", nombre: "Súper", campos: { cosa: { tipo: "texto", requerido: true } }, motivo: "prueba" })).coleccion;
  for (const cosa of ["leche", "pan"]) await correr(ana, "nucleo.crear_registro", { coleccion: ids.cosas, datos: { cosa }, motivo: "prueba" });
  ids.tablero = (await correr(ana, "nucleo.crear_tablero", { area: ids.casa, nombre: "Hoy", definicion: { bloques: [{ id: "lista", tipo: "lista", ancho: 12, opciones: { coleccion: ids.cosas, campos: ["cosa"] } }] }, motivo: "prueba" })).tablero;
  ids.llave = (await correr(ana, "nucleo.crear_llave", { nombre: "mandados", areas: [{ area: ids.casa, nivel: "datos" }] })).llave;
  ids.widget = await correr(ana, "nucleo.crear_widget", { tablero: ids.tablero, bloque: "lista" });
  // una conexión OAuth de agente: una llave de la clase «oauth» con tope en el área
  const [{ id: oauth }] = await sql("insert into agent_keys (user_id, name, kind, client_id) values ($1, 'Mi agente', 'oauth', 'cliente') returning id", [ana.userId]);
  const [{ workspace_id }] = await sql("select workspace_id from areas where id = $1", [ids.casa]);
  await sql("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [oauth, ids.casa, workspace_id]);
  ids.oauth = oauth;
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("las migraciones 0010 a 0014 y las que sigan encima de datos reales no fallan ni pierden nada, y lo nuevo funciona con lo viejo", async () => {
  const antes = await fotografia();
  assert.deepEqual(await base.migrar(), [], "no queda nada pendiente");
  assert.deepEqual(await fotografia(), antes);
  const resumen = await correr(ana, "finanzas.resumen", { area: ids.finanzas, hoy: "2026-12-13" });
  assert.deepEqual(resumen.cuentas.map((c: any) => [c.nombre, c.saldo]).sort(), [["Efectivo", "500.00"], ["Nómina", "9250.00"]]);
  assert.equal((await correr(ana, "nucleo.listar_widgets", {})).widgets.length, 1);
  assert.deepEqual((await correr(ana, "nucleo.listar_llaves", {})).llaves.map((l: any) => l.nombre).sort(), ["Mi agente", "mandados"]);

  // el widget, la llave y la conexión de agente siguen sirviendo
  const [{ n }] = await sql("select count(*)::int as n from agent_keys where id = any($1) and revoked_at is null", [[ids.llave, ids.oauth]]);
  assert.equal(n, 2);
  await withActor(pool, { userId: ana.userId, keyId: ids.oauth }, async (tx) => assert.equal((await tx.query("select 1 from areas where id = $1", [ids.casa])).rowCount, 1));

  // un área de Finanzas vieja no tiene el campo «marca» hasta que se pone al día, y entonces no pierde nada
  const campos = async () => (await sql("select schema::text as s from collections where area_id = $1 and key = 'cuentas'", [ids.finanzas]))[0].s as string;
  // como estaba antes: se quita el campo con las reglas de la base apagadas solo para esta sentencia
  const admin = await base.admin();
  await admin.query("begin");
  await admin.query("set local session_replication_role = replica");
  await admin.query(`update collections set schema = jsonb_set(schema #- '{campos,marca}', '{orden}', (select jsonb_agg(x) from jsonb_array_elements(schema -> 'orden') x where x <> '"marca"')) where area_id = $1 and key = 'cuentas'`, [ids.finanzas]);
  await admin.query("commit");
  await admin.end();
  assert.doesNotMatch(await campos(), /"marca"/);
  await correr(ana, "finanzas.actualizar_area", { area: ids.finanzas, motivo: "prueba" });
  assert.match(await campos(), /"marca"/);
  assert.deepEqual((await correr(ana, "finanzas.resumen", { area: ids.finanzas, hoy: "2026-12-13" })).cuentas.map((c: any) => [c.nombre, c.saldo]).sort(), [["Efectivo", "500.00"], ["Nómina", "9250.00"]]);

  // lo nuevo: una conexión que sincroniza a un área vieja, mover el área y eliminarla sin dejar nada huérfano
  configurarConexiones({ llavero: Llavero.efimero(), registro: createConnectorRegistry([sync]) });
  const { conexion } = await correr(ana, "nucleo.conectar_api", { conector: "bascula", secreto: "llave-de-la-bascula-5588", area: ids.casa });
  await correr(ana, "nucleo.permitir_api_a_llave", { conexion, llave: ids.llave, permitir: true });
  const otro = (await correr(ana, "nucleo.crear_espacio", { nombre: "Otro" })).espacio;
  await correr(ana, "nucleo.mover_area", { area: ids.casa, espacio: otro, motivo: "prueba" });
  assert.equal((await sql("select area_id from connections where id = $1", [conexion]))[0].area_id, ids.casa, "mover el área no suelta la conexión");

  const { areas } = await correr(ana, "nucleo.listar_areas", {});
  const casa = areas.find((a: any) => a.area === ids.casa);
  await correr(ana, "nucleo.archivar_area", { area: ids.casa, version: casa.version, motivo: "prueba" });
  await correr(ana, "nucleo.eliminar_area", { area: ids.casa, confirmar: "Casa", motivo: "prueba" });
  const [resto] = await sql("select (select count(*) from connections where area_id = $1)::int as conexiones, (select count(*) from key_connections where connection_id = $2)::int as permisos, (select count(*) from agent_keys where id = $3)::int as llave", [ids.casa, conexion, ids.oauth]);
  assert.deepEqual(resto, { conexiones: 0, permisos: 0, llave: 1 }, "la conexión se va con el área; la llave de agente se queda");
  assert.equal((await sql("select count(*)::int as n from agent_keys where kind = 'conector' and revoked_at is null"))[0].n, 0, "su llave de conector quedó revocada");
});
