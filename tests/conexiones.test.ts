import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { acciones as accionesAuto } from "@nodo/auto";
import { acciones as accionesCasa } from "@nodo/casa";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesDeseados } from "@nodo/deseados";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones as accionesMascotas } from "@nodo/mascotas";
import { accionesEstudio } from "@nodo/estudio";
import { acciones as accionesNucleo } from "@nodo/nucleo";
import { aprobarSolicitud, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones as accionesSalud } from "@nodo/salud";
import { acciones as accionesViajes } from "@nodo/viajes";

// Las conexiones de dinero con Postgres real (docs/plan/conexiones.md): que un gasto no se cuente doble, que los dos lados se sigan, que
// deshacer revierta los dos, y que nadie se entere de lo que no puede ver. Cifras inventadas.

const registro = createRegistry([...accionesNucleo, ...accionesFinanzas, ...accionesViajes, ...accionesCasa, ...accionesSalud, ...accionesAuto, ...accionesMascotas, ...accionesEstudio(accionesDeseados), ...accionesDeseados]);
const HOY = "2026-12-15";
const reloj = new Date("2026-12-15T18:00:00Z");
const motivo = "preparo la prueba";
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let espacio = "";
const areas: Record<string, string> = {};
const cols: Record<string, Record<string, string>> = {};
let finBeto = "";
let viaje = "";
let deLlave = 0;

const correr = (actor: Actor, id: string, entrada: unknown = {}) => runAction(pool, registro, actor, id, entrada, reloj) as Promise<any>;
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const errorDe = async (p: Promise<unknown>): Promise<DomainError> => {
  try {
    await p;
  } catch (e) {
    if (e instanceof DomainError) return e;
    throw e;
  }
  throw new assert.AssertionError({ message: "debía fallar" });
};
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const crear = async (coleccion: string, datos: object): Promise<string> => (await withActor(pool, ana, (tx) => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: datos as Record<string, unknown> }, reason: motivo, unit: "centavos" }))).recordId;
const reg = async (id: string) => (await sql("select data, version, archived from records where id = $1", [id]))[0];
const cambiar = async (actor: Actor, coleccion: string, id: string, campos: object, mas: object = {}) => correr(actor, "nucleo.cambiar_registro", { coleccion, registro: id, campos, version: (await reg(id)).version, motivo: "corrijo", unidad: "pesos", ...mas });
const archivar = async (actor: Actor, coleccion: string, id: string, mas: object = {}) => correr(actor, "nucleo.archivar_registro", { coleccion, registro: id, version: (await reg(id)).version, motivo: "ya no", ...mas });
const saldo = async (cuenta = "Nómina") => (await correr(ana, "finanzas.resumen", { area: areas.finanzas, campos: ["cuentas"] })).cuentas.find((c: any) => c.nombre === cuenta).saldo;
const gasto = (concepto: string, monto: string, mas: object = {}, actor: Actor = ana) => correr(actor, "viajes.anotar_gasto", { area: areas.viajes, viaje, concepto, categoria: "Comida", monto, fecha: HOY, motivo: "gasto", ...mas });
const conexion = async (id: string, actor: Actor = ana) => (await correr(actor, "finanzas.ver_conexion", { registro: id })).conexion;
const movimientos = async (texto: string) => sql("select r.id, r.data, r.archived from records r where r.area_id = $1 and r.collection_id = $2 and r.data->>'concepto' ilike $3 order by r.id", [areas.finanzas, cols.finanzas!.movimientos, `%${texto}%`]);
const llave = async (niveles: Record<string, "read" | "write">): Promise<Actor> =>
  withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, `llave ${++deLlave}`, randomUUID()])).rows[0].id;
    for (const [a, nivel] of Object.entries(niveles)) await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, areas[a], espacio, nivel]);
    return { userId: ana.userId, keyId: k as string };
  });
const aprobar = (e: DomainError) => withActor(pool, ana, (tx) => aprobarSolicitud(tx, (e.detail as any).solicitud));
const preferir = (area: string, modo: string, mas: object = {}) => correr(ana, "finanzas.preferir_conexion", { area: areas[area], modo, motivo, ...mas });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 8);
  let suyo = "";
  await withActor(pool, null, async (tx) => {
    espacio = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    suyo = (await tx.query("select app.register_user($1, 'beto', 'Beto') as ws", [beto.userId])).rows[0].ws;
  });
  for (const [k, id] of [["finanzas", "finanzas.crear_finanzas"], ["viajes", "viajes.crear_viajes"], ["casa", "casa.crear_casa"], ["salud", "salud.crear_salud"], ["auto", "auto.crear_auto"], ["mascotas", "mascotas.crear_mascotas"], ["deseados", "deseados.crear_deseados"]] as const) {
    const n = await correr(ana, id, { espacio, nombre: k === "deseados" ? "Por comprar" : k[0]!.toUpperCase() + k.slice(1), motivo });
    areas[k] = n.area;
    cols[k] = n.colecciones;
  }
  await crear(cols.finanzas!.cuentas!, { nombre: "Nómina", clase: "corriente", moneda: "MXN" });
  await crear(cols.finanzas!.cuentas!, { nombre: "Tarjeta azul", clase: "credito", moneda: "MXN", dia_corte: 10, dia_pago: 28 });
  await crear(cols.finanzas!.cuentas!, { nombre: "Ahorro en dólares", clase: "ahorro", moneda: "USD" });
  for (const nombre of ["Comida", "Viajes", "Salud y farmacia", "Casa"]) await crear(cols.finanzas!.categorias!, { nombre, tipo: "gasto" });
  await correr(ana, "finanzas.saldo_inicial", { area: areas.finanzas, cuenta: "Nómina", saldo: "100000.00", fecha: "2026-11-01", motivo: "saldo" });
  viaje = (await correr(ana, "viajes.definir_viaje", { area: areas.viajes, destino: "Lago Azul", salida: "2026-12-10", regreso: "2026-12-20", moneda: "MXN", presupuesto: "20000", motivo })).viaje;
  // Beto entra solo a Casa, con escritura; tiene sus propias Finanzas
  await sql("with m as (insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true) on conflict do nothing) insert into area_grants (area_id, workspace_id, user_id, level) values ($3, $1, $2, 'write')", [espacio, beto.userId, areas.casa]);
  const f = await correr(beto, "finanzas.crear_finanzas", { espacio: suyo, nombre: "Finanzas de Beto", motivo });
  finBeto = f.area;
  await withActor(pool, beto, (tx) => applyChange(tx, { collectionId: f.colecciones.cuentas, change: { kind: "create", data: { nombre: "Efectivo", clase: "efectivo", moneda: "MXN" } }, reason: motivo }));
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("una sola llamada lo anota en los dos lados, con el mismo lote y sin contarse doble", async () => {
  const antes = Number(await saldo());
  const r = await gasto("Cena en el muelle", "800.00", { finanzas: { cuenta: "Nómina" } });
  assert.deepEqual([r.en_finanzas.monto, r.en_finanzas.cuenta_nombre, r.en_finanzas.ya_estaba], ["800.00", "Nómina", false]);
  assert.equal(Number(await saldo()), antes - 800);
  const m = await reg(r.en_finanzas.movimiento);
  assert.deepEqual([m.data.concepto, m.data.importe, m.data.fecha, m.data.clase], ["Cena en el muelle", -80000, HOY, "gasto"]);
  const [{ lotes }] = await sql("select count(distinct batch)::int as lotes from ledger where target_id = any($1::uuid[]) and batch is not null", [[r.gasto, r.en_finanzas.movimiento]]);
  assert.equal(lotes, 1);
  const c = await conexion(r.en_finanzas.movimiento);
  assert.deepEqual([c.frase, c.estado, c.registro], ["De tu viaje a Lago Azul", "igual", r.gasto]);
  assert.equal((await conexion(r.gasto)).cuenta_nombre, "Nómina");
  // pedirlo otra vez no lo repite
  const otra = await correr(ana, "finanzas.anotar_de_area", { registro: r.gasto, cuenta: "Nómina", motivo: "otra vez" });
  assert.deepEqual([otra.ya_estaba, otra.movimiento], [true, r.en_finanzas.movimiento]);
  assert.equal(Number(await saldo()), antes - 800);
  // y en la lista de Finanzas dice de dónde vino
  const lista = await correr(ana, "finanzas.movimientos", { area: areas.finanzas, texto: "muelle" });
  assert.equal(lista.movimientos[0].de, "De tu viaje a Lago Azul");
});

test("sin decirlo no se anota, y con false tampoco aunque esté en «anotar solo»", async () => {
  const r = await gasto("Helado", "60.00");
  assert.equal(r.en_finanzas, undefined);
  assert.equal(await conexion(r.gasto), null);
});

test("dos toques a la vez, con la misma huella, dejan un gasto y un movimiento", async () => {
  const huella = `web|${randomUUID()}`;
  const rs = await Promise.allSettled([1, 2, 3].map(() => gasto("Lancha doble toque", "350.00", { huella, finanzas: { cuenta: "Nómina" } })));
  assert.ok(rs.some((r) => r.status === "fulfilled"));
  assert.equal((await movimientos("Lancha doble toque")).filter((m) => !m.archived).length, 1);
  assert.equal((await sql("select 1 from records where collection_id = $1 and data->>'concepto' = 'Lancha doble toque' and not archived", [cols.viajes!.gastos])).length, 1);
});

test("monto, fecha y concepto se corrigen en cualquiera de los dos lados; cuenta y categoría solo en Finanzas", async () => {
  const r = await gasto("Museo", "200.00", { finanzas: { cuenta: "Nómina", categoria: "Viajes" } });
  const mov = r.en_finanzas.movimiento;
  await cambiar(ana, cols.viajes!.gastos!, r.gasto, { monto: "250.00", fecha: "2026-12-14" });
  assert.deepEqual([(await reg(mov)).data.importe, (await reg(mov)).data.fecha], [-25000, "2026-12-14"]);
  await correr(ana, "finanzas.corregir_movimiento", { area: areas.finanzas, movimiento: mov, version: (await reg(mov)).version, concepto: "Museo y guía", motivo: "texto" });
  assert.equal((await reg(r.gasto)).data.concepto, "Museo y guía");
  await cambiar(ana, cols.finanzas!.movimientos!, mov, { importe: "-300.00" });
  assert.equal((await reg(r.gasto)).data.monto, 30000);
  const antes = (await reg(r.gasto)).version;
  const comida = (await sql("select id from records where collection_id = $1 and data->>'nombre' = 'Comida'", [cols.finanzas!.categorias]))[0].id;
  await correr(ana, "finanzas.recategorizar", { area: areas.finanzas, movimientos: [{ registro: mov, version: (await reg(mov)).version }], categoria: comida, motivo: "otra" });
  assert.equal((await reg(r.gasto)).version, antes, "la categoría no toca el viaje");
});

test("lo que la persona hizo distinto a propósito no se pisa", async () => {
  const r = await gasto("Taxi", "120.00", { finanzas: { cuenta: "Nómina" } });
  const mov = r.en_finanzas.movimiento;
  await withActor(pool, ana, async (tx) => tx.query("update records set data = jsonb_set(data, '{concepto}', '\"Taxi del aeropuerto\"') where id = $1", [mov]));
  await cambiar(ana, cols.viajes!.gastos!, r.gasto, { concepto: "Taxi al hotel", monto: "130.00" });
  assert.deepEqual([(await reg(mov)).data.concepto, (await reg(mov)).data.importe], ["Taxi del aeropuerto", -13000]);
});

test("una versión vieja es un conflicto en el lado que se toca, y el otro no se mueve", async () => {
  const r = await gasto("Souvenir", "90.00", { finanzas: { cuenta: "Nómina" } });
  await cambiar(ana, cols.finanzas!.movimientos!, r.en_finanzas.movimiento, { importe: "-95.00" });
  await assert.rejects(correr(ana, "nucleo.cambiar_registro", { coleccion: cols.viajes!.gastos, registro: r.gasto, campos: { monto: "99.00" }, version: 1, motivo: "vieja", unidad: "pesos" }), falla("conflicto"));
  assert.deepEqual([(await reg(r.gasto)).data.monto, (await reg(r.en_finanzas.movimiento)).data.importe], [9500, -9500]);
});

test("archivar un lado pregunta por el otro; deshacer y restaurar devuelven los dos", async () => {
  const antes = Number(await saldo());
  const r = await gasto("Boletos de barco", "600.00", { finanzas: { cuenta: "Nómina" } });
  const mov = r.en_finanzas.movimiento;
  const e = await errorDe(archivar(ana, cols.viajes!.gastos!, r.gasto));
  assert.deepEqual((e.detail as any).ligado, { area: "Finanzas", modulo: "finanzas", concepto: "Boletos de barco", monto: "600.00", moneda: "MXN" });
  assert.equal((await reg(r.gasto)).archived, false, "preguntar no guarda nada");
  const q = await archivar(ana, cols.viajes!.gastos!, r.gasto, { ligado: "los_dos" });
  assert.deepEqual([(await reg(r.gasto)).archived, (await reg(mov)).archived], [true, true]);
  assert.equal(Number(await saldo()), antes);
  await correr(ana, "nucleo.deshacer", { renglon: q.renglon, motivo: "me equivoqué" });
  assert.deepEqual([(await reg(r.gasto)).archived, (await reg(mov)).archived], [false, false]);
  assert.equal(Number(await saldo()), antes - 600);
  // desde Finanzas es igual, y restaurar devuelve lo que se quitó junto
  await assert.rejects(archivar(ana, cols.finanzas!.movimientos!, mov), falla("invalido", /también está en «Viajes»/));
  await archivar(ana, cols.finanzas!.movimientos!, mov, { ligado: "los_dos" });
  await correr(ana, "nucleo.restaurar_registro", { coleccion: cols.finanzas!.movimientos, registro: mov, version: (await reg(mov)).version, motivo: "vuelve" });
  assert.deepEqual([(await reg(r.gasto)).archived, (await reg(mov)).archived], [false, false]);
  // solo este: el otro se queda
  await archivar(ana, cols.viajes!.gastos!, r.gasto, { ligado: "solo_este" });
  assert.deepEqual([(await reg(r.gasto)).archived, (await reg(mov)).archived, (await conexion(mov)).estado], [true, false, "sin_area"]);
  assert.equal(Number(await saldo()), antes - 600);
});

test("deshacer revierte los dos o ninguno", async () => {
  const antes = Number(await saldo());
  const r = await gasto("Fotos", "150.00", { finanzas: { cuenta: "Nómina" } });
  const mov = r.en_finanzas.movimiento;
  const c = await cambiar(ana, cols.viajes!.gastos!, r.gasto, { monto: "180.00" });
  await correr(ana, "nucleo.deshacer", { renglon: c.renglon, motivo: "no era" });
  assert.deepEqual([(await reg(r.gasto)).data.monto, (await reg(mov)).data.importe], [15000, -15000]);
  // el alta se deshace también desde Finanzas, con su acción
  const s = await gasto("Mapa", "40.00", { finanzas: { cuenta: "Nómina" } });
  await correr(ana, "finanzas.deshacer_operacion", { movimiento: s.en_finanzas.movimiento, motivo: "no fue" });
  assert.deepEqual([(await reg(s.gasto)).archived, (await reg(s.en_finanzas.movimiento)).archived], [true, true]);
  // si el otro lado cambió después, no se deshace ninguno
  const d = await cambiar(ana, cols.viajes!.gastos!, r.gasto, { monto: "170.00" });
  await correr(ana, "finanzas.corregir_movimiento", { area: areas.finanzas, movimiento: mov, version: (await reg(mov)).version, nota: "con recibo", motivo: "nota" });
  await assert.rejects(correr(ana, "nucleo.deshacer", { renglon: d.renglon, motivo: "tarde" }), falla("conflicto"));
  assert.deepEqual([(await reg(r.gasto)).data.monto, (await reg(mov)).data.importe], [17000, -17000]);
  assert.equal(Number(await saldo()), antes - 170);
  // el lote de una corrección de Finanzas también trae al otro
  const t = await correr(ana, "finanzas.corregir_movimiento", { area: areas.finanzas, movimiento: mov, version: (await reg(mov)).version, concepto: "Fotos impresas", motivo: "texto" });
  assert.equal((await reg(r.gasto)).data.concepto, "Fotos impresas");
  await correr(ana, "finanzas.deshacer_operacion", { lote: t.lote, motivo: "no" });
  assert.deepEqual([(await reg(r.gasto)).data.concepto, (await reg(mov)).data.concepto], ["Fotos", "Fotos"]);
});

test("archivar un viaje entero pregunta una vez y su lote devuelve todo", async () => {
  const v = (await correr(ana, "viajes.definir_viaje", { area: areas.viajes, destino: "Sierra", salida: "2026-12-10", regreso: "2026-12-20", moneda: "MXN", motivo })).viaje;
  const antes = Number(await saldo());
  for (const [c, m] of [["Cabaña", "900.00"], ["Leña", "100.00"]] as const) await correr(ana, "viajes.anotar_gasto", { area: areas.viajes, viaje: v, concepto: c, categoria: "Otro", monto: m, fecha: HOY, motivo, finanzas: { cuenta: "Nómina" } });
  await assert.rejects(correr(ana, "viajes.archivar_viaje", { area: areas.viajes, viaje: v, motivo: "ya" }), falla("invalido", /«ligado»/));
  const q = await correr(ana, "viajes.archivar_viaje", { area: areas.viajes, viaje: v, motivo: "ya", ligado: "los_dos" });
  assert.equal(Number(await saldo()), antes);
  await correr(ana, "nucleo.deshacer_carga", { lote: q.lote, motivo: "siempre sí" });
  assert.equal(Number(await saldo()), antes - 1000);
  assert.equal((await reg(v)).archived, false);
});

test("quien no puede ver las Finanzas de la otra persona corrige lo suyo y no se entera de nada", async () => {
  const luz = (await correr(ana, "casa.registrar_vencimiento", { area: areas.casa, concepto: "Luz", fecha: HOY, cada_meses: 2, pago: true, motivo })).vencimiento;
  const p = await correr(ana, "casa.cumplir_vencimiento", { area: areas.casa, vencimiento: luz, monto: "540.00", fecha: HOY, motivo: "pagada", finanzas: { cuenta: "Nómina" } });
  const mov = p.en_finanzas.movimiento;
  // Beto no ve la conexión, ni por la acción ni por la tabla, y nada se la cuenta
  assert.deepEqual(await correr(beto, "finanzas.ver_conexion", { registro: p.pago }), { es_gasto: true, conexion: null });
  await assert.rejects(correr(beto, "finanzas.ver_conexion", { registro: mov }), falla("no_existe"));
  assert.equal((await withActor(pool, beto, (tx) => tx.query("select 1 from money_links"))).rowCount, 0);
  const c = await cambiar(beto, cols.casa!.pagos_hechos!, p.pago, { monto: "560.00" });
  assert.equal(c.en_finanzas, undefined);
  assert.equal((await reg(mov)).data.importe, -54000, "sin permiso allá, el movimiento de Ana no cambia");
  const libro = await correr(beto, "nucleo.ver_libro", { area: areas.casa, limite: 100, detalle: true });
  assert.ok(!/finanzas|n[oó]mina/i.test(JSON.stringify(libro)), "el libro de Casa no menciona Finanzas");
  // Ana ve que se separaron y elige; Casa manda esta vez
  const s = await conexion(mov);
  assert.deepEqual([s.estado, s.en_area.monto, s.en_finanzas.monto], ["separados", "560.00", "540.00"]);
  assert.deepEqual((await correr(ana, "finanzas.lo_que_te_cuesta", { area: areas.finanzas, hoy: HOY })).separados.map((x: any) => x.movimiento), [mov]);
  await correr(ana, "finanzas.igualar_conexion", { conexion: s.conexion, usar: "area", motivo: "era lo que dice el recibo" });
  assert.deepEqual((await correr(ana, "finanzas.lo_que_te_cuesta", { area: areas.finanzas, hoy: HOY })).separados, []);
  assert.deepEqual([(await reg(mov)).data.importe, (await conexion(mov)).estado], [-56000, "igual"]);
  // Beto lo lleva a sus Finanzas sin que nada le diga que otra persona ya lo tiene
  const suyo = await correr(beto, "finanzas.anotar_de_area", { registro: p.pago, en: finBeto, cuenta: "Efectivo", motivo: "yo puse la mitad", monto: "280.00" });
  assert.equal(suyo.ya_estaba, false);
  assert.equal((await conexion(p.pago)).movimiento, mov, "Ana sigue viendo solo la suya");
  // y archiva su lado sin preguntas por el de Ana: solo le preguntan por el suyo
  await assert.rejects(archivar(beto, cols.casa!.pagos_hechos!, p.pago), (e: any) => e.detail?.ligado?.area === "Finanzas de Beto");
  await archivar(beto, cols.casa!.pagos_hechos!, p.pago, { ligado: "los_dos" });
  assert.deepEqual([(await reg(mov)).archived, (await conexion(mov)).estado], [false, "sin_area"]);
});

test("hace falta escribir en las dos áreas, también por la tabla y con llave", async () => {
  const r = await gasto("Kayak", "310.00", { finanzas: { cuenta: "Nómina" } });
  const mov = r.en_finanzas.movimiento;
  const soloViajes = await llave({ viajes: "write" });
  assert.equal((await withActor(pool, soloViajes, (tx) => tx.query("select 1 from money_links"))).rowCount, 0);
  await cambiar(soloViajes, cols.viajes!.gastos!, r.gasto, { monto: "320.00" });
  assert.equal((await reg(mov)).data.importe, -31000);
  await assert.rejects(gasto("Snorkel", "100.00", { finanzas: { area: areas.finanzas, cuenta: "Nómina" } }, soloViajes), falla("no_existe"));
  assert.equal((await sql("select 1 from records where data->>'concepto' = 'Snorkel'")).length, 0, "o los dos lados o ninguno");
  const lee = await llave({ viajes: "write", finanzas: "read" });
  assert.equal((await conexion(mov, lee)).se_puede_corregir, false);
  await assert.rejects(correr(lee, "finanzas.igualar_conexion", { conexion: (await conexion(mov)).conexion, usar: "area", motivo: "no" }), falla("sin_permiso"));
  await assert.rejects(withActor(pool, lee, (tx) => tx.query("insert into money_links (record_id, movement_id, seen_record, seen_movement) values ($1, $2, 1, 1)", [r.gasto, mov])), (e: any) => ["42501", "23505"].includes(e.code));
  assert.equal((await withActor(pool, lee, (tx) => tx.query("delete from money_links where movement_id = $1", [mov]))).rowCount, 0);
  // con las dos, el conector corrige en un lado y el otro sigue
  const dos = await llave({ viajes: "write", finanzas: "write" });
  await correr(ana, "finanzas.igualar_conexion", { conexion: (await conexion(mov)).conexion, usar: "finanzas", motivo: "era 310" });
  await cambiar(dos, cols.viajes!.gastos!, r.gasto, { monto: "330.00" });
  assert.equal((await reg(mov)).data.importe, -33000);
  await assert.rejects(correr(dos, "finanzas.preferir_conexion", { area: areas.viajes, modo: "solo", motivo }), falla("sin_permiso"));
});

test("un gasto de Salud llega como «Salud»; el detalle, solo si se pide", async () => {
  const r = await correr(ana, "salud.anotar_gasto_de_salud", { area: areas.salud, concepto: "Dermatólogo", tipo: "Consulta", monto: "900.00", fecha: HOY, motivo: "consulta de la piel", finanzas: { cuenta: "Nómina" } });
  const m = await reg(r.en_finanzas.movimiento);
  assert.equal(m.data.concepto, "Salud");
  assert.ok(!/derma|piel/i.test(JSON.stringify([m.data, await sql("select reason, after from ledger where target_id = $1", [r.en_finanzas.movimiento])])));
  assert.equal((await sql("select data->>'nombre' as n from records where id = $1", [m.data.categoria]))[0].n, "Salud y farmacia");
  // aunque el gasto se llame «Salud», su nuevo nombre no viaja
  const s = await correr(ana, "salud.anotar_gasto_de_salud", { area: areas.salud, concepto: "Salud", monto: "100.00", fecha: HOY, motivo, finanzas: { cuenta: "Nómina" } });
  await cambiar(ana, cols.salud!.gastos_de_salud!, s.gasto, { concepto: "Psiquiatra", monto: "110.00" });
  assert.deepEqual([(await reg(s.en_finanzas.movimiento)).data.concepto, (await reg(s.en_finanzas.movimiento)).data.importe], ["Salud", -11000]);
  const d = await correr(ana, "salud.anotar_gasto_de_salud", { area: areas.salud, concepto: "Lentes", monto: "1200.00", fecha: HOY, motivo, finanzas: { cuenta: "Nómina", detalle: true } });
  assert.equal((await reg(d.en_finanzas.movimiento)).data.concepto, "Lentes");
  // quien lee Finanzas pero no Salud ve el movimiento sin origen
  const lee = await llave({ finanzas: "read" });
  assert.equal(await conexion(r.en_finanzas.movimiento, lee), null);
  assert.equal((await correr(lee, "finanzas.movimientos", { area: areas.finanzas, texto: "salud" })).movimientos.every((x: any) => x.de === null), true);
  assert.deepEqual((await correr(lee, "finanzas.lo_que_te_cuesta", { area: areas.finanzas, hoy: HOY })).cosas, []);
});

test("otra moneda: se dice cuánto cobraron, la fecha sigue y el monto avisa", async () => {
  await assert.rejects(gasto("Tren", "40.00", { moneda: "USD", finanzas: { cuenta: "Nómina" } }), falla("invalido", /cuánto te cobraron en MXN/));
  const r = await gasto("Tren", "40.00", { moneda: "USD", finanzas: { cuenta: "Nómina", monto: "742.10" } });
  const mov = r.en_finanzas.movimiento;
  assert.equal((await reg(mov)).data.importe, -74210);
  assert.equal((await conexion(mov)).estado, "igual");
  await cambiar(ana, cols.viajes!.gastos!, r.gasto, { fecha: "2026-12-13", monto: "50.00" });
  assert.deepEqual([(await reg(mov)).data.fecha, (await reg(mov)).data.importe], ["2026-12-13", -74210]);
  const c = await conexion(mov);
  assert.equal(c.estado, "separados");
  await assert.rejects(correr(ana, "finanzas.igualar_conexion", { conexion: c.conexion, usar: "area", motivo: "no se puede" }), falla("invalido", /monedas distintas/));
  await correr(ana, "finanzas.igualar_conexion", { conexion: c.conexion, usar: "asi", motivo: "así está bien" });
  assert.equal((await conexion(mov)).estado, "igual");
  // y uno en dólares cabe en la cuenta en dólares sin preguntar nada
  const u = await gasto("Propina", "5.00", { moneda: "USD", finanzas: { cuenta: "ahorro en dolares" } });
  assert.equal((await reg(u.en_finanzas.movimiento)).data.moneda, "USD");
});

test("desde $5,000 pide confirmación y mientras tanto no guarda nada", async () => {
  const entrada = { finanzas: { cuenta: "Nómina" }, huella: `web|${randomUUID()}` };
  const e = await errorDe(gasto("Hotel", "8000.00", entrada));
  const codigo = (e.detail as any).confirmacion;
  assert.match(e.message, /8,000\.00 pesos en Finanzas y pide confirmación/);
  assert.equal((await sql("select 1 from records where data->>'concepto' = 'Hotel'")).length, 0);
  await assert.rejects(gasto("Hotel", "9000.00", { ...entrada, confirmacion: codigo }), falla("invalido", /pide confirmación/));
  const r = await gasto("Hotel", "8000.00", { ...entrada, confirmacion: codigo });
  assert.equal(r.en_finanzas.monto, "8000.00");
  // sin Finanzas no hay nada que confirmar
  await gasto("Hotel de antes", "8000.00", { finanzas: false });
  // con llave, también una corrección grande espera a la persona
  const dos = await llave({ viajes: "write", finanzas: "write" });
  const corrige = () => cambiar(dos, cols.viajes!.gastos!, r.gasto, { monto: "8500.00" });
  const s = await errorDe(corrige());
  assert.equal((await reg(r.en_finanzas.movimiento)).data.importe, -800000);
  assert.ok(await aprobar(s));
  await corrige();
  assert.equal((await reg(r.en_finanzas.movimiento)).data.importe, -850000);
  // y quitar los dos lados
  assert.ok(((await errorDe(archivar(dos, cols.viajes!.gastos!, r.gasto, { ligado: "los_dos" }))).detail as any).solicitud);
  assert.equal((await reg(r.gasto)).archived, false);
});

test("un gasto grande que pide una llave no guarda nada, deja su solicitud, pasa una sola vez y no se va a otra cuenta", async () => {
  const k = await llave({ viajes: "write", finanzas: "write" });
  const hay = async () => (await sql("select 1 from records where data->>'concepto' = 'Crucero'")).length;
  const pide = (cuenta: string) => gasto("Crucero", "12000.00", { finanzas: { cuenta } }, k);
  const e = await errorDe(pide("Nómina"));
  assert.match(e.message, /la apruebe en Nodo/);
  assert.equal(await hay(), 0, "nada a medias");
  assert.equal((await sql("select 1 from money_links l join records r on r.id = l.record_id where r.data->>'concepto' = 'Crucero'")).length, 0);
  assert.equal((await sql("select 1 from approval_requests where id = $1 and approved_at is null", [(e.detail as any).solicitud])).length, 1, "la solicitud sí queda guardada");
  assert.ok(await aprobar(e));
  // lo aprobado dice de qué cuenta sale: con otra es otra solicitud
  assert.ok(((await errorDe(pide("Ahorro en dólares"))) as DomainError).message.length > 0);
  assert.equal(await hay(), 0);
  // dos a la vez: la aprobación se gasta en una
  const r = await Promise.allSettled([pide("Nómina"), pide("Nómina")]);
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(await hay(), 2, "el gasto y su movimiento, una vez");

  // sin decir la cuenta sale de la habitual: si la persona la cambia después de aprobar, se vuelve a pedir
  const cuentas = (await correr(ana, "finanzas.destino_de_gasto", { area: areas.viajes })).cuentas as { cuenta: string; nombre: string; moneda: string }[];
  const [una, otra] = cuentas.filter((c) => c.moneda === "MXN");
  if (una && otra) {
    await preferir("viajes", "preguntar", { en: areas.finanzas, cuenta: una.cuenta });
    const sinCuenta = () => gasto("Avión", "7000.00", { finanzas: {} }, k);
    assert.ok(await aprobar(await errorDe(sinCuenta())));
    await preferir("viajes", "preguntar", { en: areas.finanzas, cuenta: otra.cuenta });
    assert.match((await errorDe(sinCuenta())).message, /algo cambió desde que se pidió/);
  }
});

test("«anotar solo»: también lo que anota una llave, nunca lo grande, y nunca donde no puede", async () => {
  await assert.rejects(preferir("viajes", "solo", { en: areas.finanzas, cuenta: null }), falla("invalido", /elige la cuenta/));
  const d = await correr(ana, "finanzas.destino_de_gasto", { area: areas.viajes });
  assert.deepEqual([d.modo, d.areas.length], ["preguntar", 1]);
  const nomina = d.cuentas.find((c: any) => c.nombre === "Nómina").cuenta;
  await preferir("viajes", "solo", { en: areas.finanzas, cuenta: nomina });
  const dos = await llave({ viajes: "write", finanzas: "write" });
  const r = await gasto("Café del agente", "55.00", {}, dos);
  assert.equal(r.en_finanzas.monto, "55.00");
  const g = await gasto("Vuelo grande", "9000.00");
  assert.equal(g.en_finanzas, undefined);
  assert.equal(await conexion(g.gasto), null);
  assert.equal((await gasto("Este no", "20.00", { finanzas: false })).en_finanzas, undefined);
  const una = await llave({ viajes: "write" });
  assert.equal((await gasto("Sin Finanzas", "70.00", {}, una)).en_finanzas, undefined);
  // en otra moneda no se inventa el cobro: se guarda en el viaje y queda por anotar
  assert.equal((await gasto("Metro", "3.00", { moneda: "USD" })).en_finanzas, undefined);
  await preferir("viajes", "preguntar");
});

test("una compra a meses se conecta entera y sus cuotas no se tocan", async () => {
  const c = await correr(ana, "finanzas.registrar_compra_a_meses", { area: areas.finanzas, tarjeta: "Tarjeta azul", monto: "3000.00", meses: 3, concepto: "Cámara", fecha: HOY, motivo: "a meses" });
  const mov = (await movimientos("Cámara"))[0]!.id;
  const r = await gasto("Cámara", "3000.00", { finanzas: { area: areas.finanzas, movimiento: mov } });
  assert.equal(r.en_finanzas.ya_estaba, true);
  await cambiar(ana, cols.viajes!.gastos!, r.gasto, { monto: "3100.00" });
  assert.equal((await reg(mov)).data.importe, -300000);
  const s = await conexion(mov);
  assert.equal(s.estado, "separados");
  await assert.rejects(correr(ana, "finanzas.igualar_conexion", { conexion: s.conexion, usar: "area", motivo: "no" }), falla("invalido", /a meses/));
  await correr(ana, "finanzas.igualar_conexion", { conexion: s.conexion, usar: "finanzas", motivo: "sí" });
  assert.equal((await reg(r.gasto)).data.monto, 300000);
  const q = await archivar(ana, cols.viajes!.gastos!, r.gasto, { ligado: "los_dos" });
  const vivas = () => sql("select 1 from records where area_id = $1 and data->>'operacion' = $2 and not archived", [areas.finanzas, c.operacion]);
  assert.equal((await vivas()).length, 0);
  await correr(ana, "nucleo.deshacer", { renglon: q.renglon, motivo: "vuelve" });
  assert.equal((await vivas()).length, 4);
});

test("un pago de Casa que ya es un cargo fijo registra ese y no otro", async () => {
  const cuenta = (await sql("select id from records where collection_id = $1 and data->>'nombre' = 'Nómina'", [cols.finanzas!.cuentas]))[0].id;
  const cargo = await crear(cols.finanzas!.recurrentes!, { nombre: "Internet de casa", monto: 60000, moneda: "MXN", frecuencia: "mensual", dia: 15, siguiente_fecha: HOY, cuenta, estado: "activo" });
  const v = (await correr(ana, "casa.registrar_vencimiento", { area: areas.casa, concepto: "Internet", fecha: HOY, cada_meses: 1, pago: true, motivo })).vencimiento;
  const d = await correr(ana, "finanzas.destino_de_gasto", { area: areas.casa, clave: "pagos_hechos", concepto: "Internet", monto: "620.00", fecha: HOY });
  assert.deepEqual(d.cargos.map((c: any) => c.cargo), [cargo]);
  const antes = Number(await saldo());
  const p = await correr(ana, "casa.cumplir_vencimiento", { area: areas.casa, vencimiento: v, monto: "620.00", fecha: HOY, motivo: "pagado", finanzas: { cuenta: "Nómina", cargo } });
  assert.equal(Number(await saldo()), antes - 620);
  assert.equal((await reg(cargo)).data.siguiente_fecha, "2027-01-15");
  assert.equal((await reg(p.en_finanzas.movimiento)).data.origen, "recurrente");
  await correr(ana, "nucleo.deshacer_carga", { lote: p.lote, motivo: "aún no" });
  assert.deepEqual([Number(await saldo()), (await reg(cargo)).data.siguiente_fecha, (await reg(v)).data.fecha], [antes, HOY, HOY]);
  // si ya estaba registrado en Finanzas, se ofrece ese
  const m = await correr(ana, "finanzas.registrar_recurrente", { area: areas.finanzas, recurrente: cargo, version: (await reg(cargo)).version, motivo: "allá primero" });
  const e = await correr(ana, "finanzas.destino_de_gasto", { area: areas.casa, clave: "pagos_hechos", concepto: "Internet", monto: "600.00", fecha: HOY });
  assert.deepEqual(e.parecidos.map((x: any) => x.movimiento), [m.movimiento]);
});

test("el pago que se corrige en Finanzas es el que Casa compara la próxima vez", async () => {
  const v = (await correr(ana, "casa.registrar_vencimiento", { area: areas.casa, concepto: "Agua", fecha: HOY, cada_meses: 1, pago: true, motivo })).vencimiento;
  const p = await correr(ana, "casa.cumplir_vencimiento", { area: areas.casa, vencimiento: v, monto: "300.00", motivo: "pagada", finanzas: { cuenta: "Nómina" } });
  await cambiar(ana, cols.finanzas!.movimientos!, p.en_finanzas.movimiento, { importe: "-310.00" });
  const otro = await correr(ana, "casa.cumplir_vencimiento", { area: areas.casa, vencimiento: v, monto: "330.00", motivo: "la siguiente" });
  assert.deepEqual([otro.anterior, otro.diferencia], ["310.00", "20.00"]);
});

test("de un gasto compartido va lo que pagaste, solo a quien pagó, y su monto se corrige en Casa", async () => {
  const antes = Number(await saldo());
  const g = await correr(ana, "casa.registrar_gasto", { area: areas.casa, concepto: "Pizza", monto: "500.00", fecha: HOY, motivo: "cena", finanzas: { cuenta: "Nómina" } });
  assert.equal(Number(await saldo()), antes - 500);
  await assert.rejects(correr(beto, "finanzas.anotar_de_area", { registro: g.gasto, en: finBeto, cuenta: "Efectivo", motivo: "no" }), falla("invalido", /lo pagó otra persona/));
  await cambiar(ana, cols.finanzas!.movimientos!, g.en_finanzas.movimiento, { importe: "-520.00" });
  assert.equal((await reg(g.gasto)).data.monto, 50000);
  const c = await conexion(g.gasto);
  assert.equal(c.estado, "separados");
  await assert.rejects(correr(ana, "finanzas.igualar_conexion", { conexion: c.conexion, usar: "finanzas", motivo: "no" }), falla("invalido", /reparte/));
});

test("lo anotado antes se reconoce por su huella; lo parecido se propone y nada se conecta solo", async () => {
  const uno = await gasto("Desayuno de antes", "210.00");
  await correr(ana, "finanzas.registrar_movimiento", { area: areas.finanzas, cuenta: "Nómina", monto: "210.00", concepto: "Desayuno de antes, Lago Azul", fecha: HOY, huella: `viajes|gasto|${uno.gasto}`, motivo: "como antes" });
  const dos = await gasto("Bici", "333.00");
  const m = await correr(ana, "finanzas.registrar_movimiento", { area: areas.finanzas, cuenta: "Nómina", monto: "333.00", concepto: "Renta de bicis", fecha: "2026-12-13", motivo: "a mano" });
  const antes = Number(await saldo());
  const p = await correr(ana, "finanzas.gastos_parecidos", { area: areas.finanzas });
  const de = (id: string) => p.pares.find((x: any) => x.registro === id);
  assert.deepEqual([de(uno.gasto).seguro, de(dos.gasto).seguro, de(dos.gasto).movimiento], [true, false, m.movimiento]);
  assert.equal(await conexion(dos.gasto), null, "proponer no conecta");
  // anotarlo con su botón de siempre conecta el que ya estaba
  const r = await correr(ana, "finanzas.anotar_de_area", { registro: uno.gasto, cuenta: "Nómina", motivo: "conectar" });
  assert.equal(r.ya_estaba, true);
  const c = await correr(ana, "finanzas.conectar_gastos", { area: areas.finanzas, pares: [{ registro: dos.gasto, movimiento: m.movimiento }], motivo: "son los mismos" });
  assert.equal(Number(await saldo()), antes);
  assert.equal((await conexion(dos.gasto)).estado, "igual");
  await correr(ana, "finanzas.soltar_conexion", { conexiones: c.conexiones, motivo: "no eran" });
  assert.equal(await conexion(dos.gasto), null);
  assert.equal((await reg(m.movimiento)).archived, false);
});

test("«es de…»: desde Finanzas se dice de qué es, y un reembolso resta", async () => {
  const m = await correr(ana, "finanzas.registrar_movimiento", { area: areas.finanzas, cuenta: "Nómina", monto: "400.00", concepto: "Veterinaria", fecha: HOY, motivo: "a mano" });
  const luna = (await correr(ana, "mascotas.definir_mascota", { area: areas.mascotas, nombre: "Luna", especie: "Gato", motivo })).mascota;
  const cosas = await correr(ana, "finanzas.cosas_para_conectar", { movimiento: m.movimiento });
  assert.deepEqual(cosas.areas.map((a: any) => a.modulo).sort(), ["casa", "mascotas", "salud", "viajes"], "un auto sin autos no se ofrece");
  await assert.rejects(correr(ana, "finanzas.es_de", { movimiento: m.movimiento, de: areas.mascotas, motivo: "sin decir cuál" }), falla("invalido", /cosa/));
  const r = await correr(ana, "finanzas.es_de", { movimiento: m.movimiento, de: areas.mascotas, cosa: luna, motivo: "es de Luna" });
  assert.equal(r.frase, "De Luna");
  assert.deepEqual([(await reg(r.registro)).data.costo, (await reg(r.registro)).data.nombre], [40000, "Veterinaria"]);
  await assert.rejects(correr(ana, "finanzas.es_de", { movimiento: m.movimiento, de: areas.casa, motivo: "y de la casa" }), falla("invalido"));
  const re = await correr(ana, "finanzas.registrar_movimiento", { area: areas.finanzas, cuenta: "Nómina", monto: "150.00", concepto: "Devolución de la vacuna", clase: "reembolso", fecha: HOY, motivo: "devolvieron" });
  const cual = await correr(ana, "finanzas.cosas_para_conectar", { movimiento: re.movimiento });
  assert.ok(cual.gastos.some((g: any) => g.movimiento === m.movimiento));
  await correr(ana, "finanzas.es_de", { movimiento: re.movimiento, gasto: m.movimiento, motivo: "de la vacuna" });
  const costo = await correr(ana, "finanzas.lo_que_te_cuesta", { area: areas.finanzas, hoy: HOY });
  const deLuna = costo.cosas.find((c: any) => c.nombre === "Luna");
  assert.deepEqual([deLuna.total, deLuna.por_mes[11], deLuna.gastos], ["250.00", "250.00", 1]);
  assert.equal((await reg(r.registro)).data.costo, 40000, "el gasto del área no cambia");
});

test("al anotar en Finanzas se dice de qué es, en la misma operación", async () => {
  const antes = Number(await saldo());
  const r = await correr(ana, "finanzas.registrar_movimiento", { area: areas.finanzas, cuenta: "Nómina", monto: "260.00", concepto: "Renta de kayak", fecha: HOY, es_de: { area: areas.viajes, cosa: viaje }, motivo: "a mano" });
  const c = await conexion(r.movimiento);
  assert.deepEqual([c.frase, c.en_area.monto, c.en_area.concepto], ["De tu viaje a Lago Azul", "260.00", "Renta de kayak"]);
  await correr(ana, "nucleo.deshacer", { renglon: r.renglon, motivo: "no era" });
  assert.deepEqual([(await reg(c.registro)).archived, Number(await saldo())], [true, antes]);
  await assert.rejects(correr(ana, "finanzas.registrar_movimiento", { area: areas.finanzas, cuenta: "Nómina", monto: "10.00", concepto: "X", fecha: HOY, es_de: { area: areas.viajes }, motivo }), falla("invalido", /cosa/));
});

test("el ensayo de cada acción corre entero y no deja nada", async () => {
  const r = await gasto("Paseo", "75.00", { finanzas: { cuenta: "Nómina" } });
  const suelto = await gasto("Agua", "15.00");
  const mov = (await correr(ana, "finanzas.registrar_movimiento", { area: areas.finanzas, cuenta: "Nómina", monto: "15.00", concepto: "Tienda", fecha: HOY, motivo })).movimiento;
  const c = (await conexion(r.gasto)).conexion;
  const estado = () => sql("select (select count(*) from ledger) as libro, (select coalesce(sum(version), 0) from records) as v, (select count(*) from money_links) as c, (select count(*) from money_preferences) as p");
  const antes = await estado();
  for (const [id, e] of [
    ["finanzas.anotar_de_area", { registro: suelto.gasto, cuenta: "Nómina" }],
    ["finanzas.igualar_conexion", { conexion: c, usar: "area" }],
    ["finanzas.soltar_conexion", { conexiones: [c] }],
    ["finanzas.conectar_gastos", { area: areas.finanzas, pares: [{ registro: suelto.gasto, movimiento: mov }] }],
    ["finanzas.es_de", { movimiento: mov, de: areas.casa }],
  ] as const) assert.equal((await correr(ana, id, { ...e, motivo: "ensayo", prueba: true })).prueba, true, id);
  assert.deepEqual(await estado(), antes);
  // y quien solo lee Finanzas no puede ninguna
  const lee = await llave({ viajes: "read", finanzas: "read" });
  for (const [id, e] of [["finanzas.igualar_conexion", { conexion: c, usar: "area" }], ["finanzas.soltar_conexion", { conexiones: [c] }]] as const) await assert.rejects(correr(lee, id, { ...e, motivo: "no" }), falla("sin_permiso"), id);
});

test("un movimiento conectado no se divide", async () => {
  const r = await gasto("Súper del viaje", "500.00", { finanzas: { cuenta: "Nómina" } });
  await assert.rejects(correr(ana, "finanzas.dividir_movimiento", { area: areas.finanzas, movimiento: r.en_finanzas.movimiento, version: 1, partes: [{ monto: "300", categoria: "Comida" }, { monto: "200", categoria: "Casa" }], motivo: "dos" }), falla("invalido", /suéltalo primero/));
});

test("Auto, Mascotas y Por comprar usan la misma pieza", async () => {
  const antes = Number(await saldo());
  const rayo = (await correr(ana, "auto.definir_auto", { area: areas.auto, nombre: "Rayo", motor: "Gasolina", motivo })).auto;
  const carga = await correr(ana, "auto.anotar_carga", { area: areas.auto, auto: rayo, energia: "Gasolina", cantidad: 30, costo: "700.00", fecha: HOY, motivo: "carga", finanzas: { cuenta: "Nómina" } });
  assert.deepEqual([carga.en_finanzas.monto, (await conexion(carga.carga)).frase], ["700.00", "De Rayo"]);
  const vac = await correr(ana, "mascotas.anotar_cuidado", { area: areas.mascotas, mascota: "Luna", que: "Vacuna", hecho: true, fecha: HOY, costo: "350.00", motivo: "vacuna", finanzas: { cuenta: "Nómina" } });
  assert.equal(vac.en_finanzas.monto, "350.00");
  const deseo = (await correr(ana, "deseados.desear", { area: areas.deseados, cosa: "Audífonos", precio: "1500.00", motivo })).deseado;
  await correr(ana, "deseados.comprado", { area: areas.deseados, deseado: deseo, fecha: HOY, motivo: "por fin", finanzas: { cuenta: "Nómina" } });
  assert.equal(Number(await saldo()), antes - 2550);
  // devolverlo a pendiente deja de ser un gasto: pregunta por el otro lado
  await assert.rejects(correr(ana, "deseados.comprado", { area: areas.deseados, deseado: deseo, comprado: false, motivo: "lo devolví" }), falla("invalido", /«ligado»/));
  await correr(ana, "deseados.comprado", { area: areas.deseados, deseado: deseo, comprado: false, motivo: "lo devolví", ligado: "los_dos" });
  assert.equal(Number(await saldo()), antes - 1050);
  await correr(ana, "deseados.comprado", { area: areas.deseados, deseado: deseo, precio_pagado: "1400.00", fecha: HOY, motivo: "otra vez", finanzas: { cuenta: "Nómina" } });
  assert.equal(Number(await saldo()), antes - 2450);
});

test("sin área de Finanzas no hay nada que ofrecer", async () => {
  await sql("update areas set archived = true where id = $1", [finBeto]);
  const d = await correr(beto, "finanzas.destino_de_gasto", { area: areas.casa });
  assert.deepEqual([d.areas, d.en, d.cuentas], [[], null, []]);
});
