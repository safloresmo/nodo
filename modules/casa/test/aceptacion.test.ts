import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createPool, undoBatch, updateDashboard, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { aprobarSolicitud, createRegistry, runAction, solicitudesPendientes } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";
import { SIN_QUEHACERES, hoyEnCasa, hoyEnCasaAnterior } from "../src/tableros.ts";
import { avisosCasa } from "../src/avisos.ts";
import { sumarDias, sumarMeses } from "../src/calculos.ts";
import { fuentes, reiniciarTurnos } from "../src/fotos.ts";

// Casa con Postgres real: dos personas que se turnan, un gasto repartido que cuadra al centavo, una invitada con nivel
// «datos» y otra con «leer». Cifras inventadas, a mano.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const carla: Actor = { userId: randomUUID() };
const dani: Actor = { userId: randomUUID() };
const ewa: Actor = { userId: randomUUID() };
let personal = "";
let area = "";
let cols: Record<string, string> = {};
let tableros: string[] = [];
let anotacionAntigua = "";
let anotacionOtra = "";
let ultimoLote = "";

// hoy en la zona de las personas de prueba (la de siempre), para que nada dependa del día en que corra
const HOY = "2026-12-15";
// un vencimiento que siempre queda por delante del reloj real: «Pagado» lo avanza hasta una fecha futura, así que con un día fijo la prueba caduca
const PROXIMO = sumarDias(new Date().toISOString().slice(0, 10), 10);
const d = (n: number) => sumarDias(HOY, n);
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, `casa.${id}`, { area, ...(entrada as object) }) as Promise<any>;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const resumen = (actor: Actor, extra: object = {}) => correr(actor, "resumen_casa", { hoy: HOY, ...extra });
const registrosDe = (clave: string) => sql("select id, version, data, archived, created_by from records where collection_id = $1 order by id", [cols[clave]]);
const libroDe = (id: string) => sql("select action, actor_user_id, reason from ledger where target_id = $1 order by id", [id]);
const dar = (a: Actor, nivel: "read" | "write" | "define") =>
  sql(
    "with m as (insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true) on conflict do nothing) insert into area_grants (area_id, workspace_id, user_id, level) values ($3, $1, $2, $4)",
    [personal, a.userId, area, nivel],
  );
const quitar = (a: Actor) => sql("delete from area_grants where area_id = $1 and user_id = $2", [area, a.userId]);

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 8);
  await withActor(pool, null, async (tx) => {
    personal = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    for (const [a, u, n] of [[beto, "beto", "Beto"], [carla, "carla", "Carla"], [dani, "dani", "Dani"]] as const) await tx.query("select app.register_user($1, $2, $3)", [a.userId, u, n]);
    await tx.query("select app.register_user($1, 'ewa', 'Ewa')", [ewa.userId]);
  });
  const nueva = await runAction(pool, registro, ana, "casa.crear_casa", { espacio: personal, nombre: "Casa", motivo: "la casa de los dos" }) as any;
  area = nueva.area;
  cols = nueva.colecciones;
  tableros = nueva.tableros;
  await dar(beto, "write");
  await dar(carla, "read");
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("crear_casa: dieciocho colecciones del módulo y cuatro tableros válidos que se calculan sin error", async () => {
  assert.deepEqual(Object.keys(cols).sort(), ["arreglos", "ausencias", "cosas", "cuidados_plantas", "despensa", "gastos", "hechos", "lecturas", "liquidaciones", "menu", "pagos_hechos", "papeles", "partes", "plantas", "quehaceres", "salidas_plantas", "super", "vencimientos"]);
  assert.equal(tableros.length, 4);
  const filas = await sql("select key, owner_module, module_writes_only from collections where area_id = $1 and key <> 'notas' order by key", [area]);
  assert.ok(filas.every((f) => f.owner_module === "casa"));
  assert.deepEqual(filas.filter((f) => f.module_writes_only).map((f) => f.key), ["arreglos", "ausencias", "cosas", "cuidados_plantas", "gastos", "hechos", "lecturas", "liquidaciones", "menu", "papeles", "partes", "plantas", "salidas_plantas"]);
  for (const t of tableros) {
    const def = (await sql("select definition from dashboards where id = $1", [t]))[0].definition;
    assert.doesNotThrow(() => validateDashboard(def));
    const v = (await runAction(pool, registro, ana, "casa.ver_tablero_casa", { tablero: t, hoy: HOY })) as any;
    const malos = Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok");
    assert.deepEqual(malos, [], `el tablero ${v.nombre} tiene bloques que fallan`);
  }
  // lo ven también quienes tienen acceso, y ninguna cuenta ajena
  for (const quien of [beto, carla]) assert.ok(await runAction(pool, registro, quien, "casa.ver_tablero_casa", { tablero: tableros[0], hoy: HOY }));
  await assert.rejects(runAction(pool, registro, dani, "casa.ver_tablero_casa", { tablero: tableros[0] }), falla("no_existe"));
});

test("las anotaciones importadas no son personas: sin escritura genérica, se emparejan o archivan con prueba, libro y deshacer", async () => {
  // el estado de una área ya convertida con sus anotaciones sin cuenta (como queda tras la migración 0042)
  const admin = await base.admin();
  try {
    const m = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module, module_writes_only) select workspace_id, id, 'miembros', 'Personas de la casa', $2::jsonb, 'casa', true from areas where id = $1 returning id", [area, JSON.stringify({ campos: { nombre: { tipo: "texto", etiqueta: "Nombre" }, persona: { tipo: "texto", etiqueta: "Cuenta de la persona", oculto: true } }, orden: ["nombre", "persona"] })])).rows[0].id as string;
    cols.miembros = m;
    await admin.query("set session_replication_role = replica");
    const alta = async (nombre: string) => (await admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) select workspace_id, $1, $2, $3::jsonb, $4 from areas where id = $1 returning id", [area, m, JSON.stringify({ nombre }), ana.userId])).rows[0].id as string;
    anotacionAntigua = await alta("Marta");
    anotacionOtra = await alta("Luis");
    await admin.query("set session_replication_role = origin");
  } finally {
    await admin.end();
  }
  const r0 = await resumen(ana, { campos: ["personas", "anotaciones_sin_cuenta"] });
  assert.equal(r0.anotaciones_sin_cuenta, 2);
  assert.deepEqual(r0.personas.map((p: any) => [p.nombre, p.estado]).sort(), [["Ana", "acceso"], ["Beto", "acceso"], ["Carla", "acceso"]]);

  // ninguna vía genérica crea ni cambia anotaciones: ni con sesión ni con llave
  const llave: Actor = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'agente de anotaciones', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id as string;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'define')", [k, area, personal]);
    return { userId: ana.userId, keyId: k };
  });
  const soloCasa = falla("sin_permiso");
  for (const quien of [ana, llave]) {
    await assert.rejects(withActor(pool, quien, (tx) => applyChange(tx, { collectionId: cols.miembros!, change: { kind: "create", data: { nombre: "Falsa" } }, reason: "prueba" })), soloCasa);
    await assert.rejects(withActor(pool, quien, (tx) => applyChange(tx, { collectionId: cols.miembros!, change: { kind: "create", data: { persona: beto.userId } }, reason: "prueba" })), soloCasa);
    await assert.rejects(withActor(pool, quien, (tx) => applyChange(tx, { collectionId: cols.miembros!, recordId: anotacionAntigua, change: { kind: "update", patch: { persona: beto.userId }, version: 1 }, reason: "prueba" })), soloCasa);
    await assert.rejects(withActor(pool, quien, (tx) => applyChange(tx, { collectionId: cols.miembros!, recordId: anotacionAntigua, change: { kind: "archive", version: 1 }, reason: "prueba" })), soloCasa);
  }

  const antes = await libroDe(anotacionAntigua);
  const ensayo = await correr(ana, "resolver_anotacion_miembro", { anotacion: anotacionAntigua, version: 1, decision: "emparejar", persona: beto.userId, motivo: "ensayo", prueba: true });
  assert.equal(ensayo.prueba, true);
  assert.deepEqual(await libroDe(anotacionAntigua), antes);
  assert.equal((await registrosDe("miembros")).find((r: any) => r.id === anotacionAntigua).data.persona, undefined);

  // una cuenta sin acceso (Dani todavía no entra) no empareja nada
  await assert.rejects(correr(ana, "resolver_anotacion_miembro", { anotacion: anotacionAntigua, version: 1, decision: "emparejar", persona: dani.userId, motivo: "x" }), falla("no_existe"));
  // quien solo tiene «datos» no resuelve anotaciones
  await assert.rejects(correr(beto, "resolver_anotacion_miembro", { anotacion: anotacionAntigua, version: 1, decision: "archivar", motivo: "x" }), falla("sin_permiso"));

  const emparejada = await correr(ana, "resolver_anotacion_miembro", { anotacion: anotacionAntigua, version: 1, decision: "emparejar", persona: beto.userId, motivo: "corregir importación" });
  assert.equal((await resumen(ana, { campos: ["anotaciones_sin_cuenta"] })).anotaciones_sin_cuenta, 1);
  assert.ok((await libroDe(anotacionAntigua)).length > antes.length);
  await assert.rejects(correr(ana, "resolver_anotacion_miembro", { anotacion: anotacionAntigua, version: 2, decision: "archivar", motivo: "x" }), falla("invalido", /ya está emparejada/));
  await correr(ana, "deshacer_resolucion_miembro", { lote: emparejada.lote, motivo: "deshacer emparejamiento" });
  assert.equal((await resumen(ana, { campos: ["anotaciones_sin_cuenta"] })).anotaciones_sin_cuenta, 2);

  const version = (await registrosDe("miembros")).find((r: any) => r.id === anotacionAntigua).version;
  const archivada = await correr(ana, "resolver_anotacion_miembro", { anotacion: anotacionAntigua, version, decision: "archivar", motivo: "anotación sin cuenta" });
  assert.equal((await resumen(ana, { campos: ["anotaciones_sin_cuenta"] })).anotaciones_sin_cuenta, 1);
  // una anotación archivada no vuelve a la vida por la vía genérica, pero su archivo sí se deshace
  await assert.rejects(withActor(pool, ana, (tx) => applyChange(tx, { collectionId: cols.miembros!, recordId: anotacionAntigua, change: { kind: "restore", version: version + 1 }, reason: "prueba" })), soloCasa);
  assert.equal((await correr(ana, "deshacer_resolucion_miembro", { lote: archivada.lote, motivo: "ensayo", prueba: true })).prueba, true);
  assert.equal((await resumen(ana, { campos: ["anotaciones_sin_cuenta"] })).anotaciones_sin_cuenta, 1);
  await correr(ana, "deshacer_resolucion_miembro", { lote: archivada.lote, motivo: "deshacer archivo" });
  assert.equal((await resumen(ana, { campos: ["anotaciones_sin_cuenta"] })).anotaciones_sin_cuenta, 2);
  // el lote tiene que ser de una resolución de esta área
  await assert.rejects(correr(ana, "deshacer_resolucion_miembro", { lote: randomUUID(), motivo: "x" }), falla("no_existe"));
});

test("el súper: Beto lo añade a su nombre, Ana lo marca comprado, y repetir no duplica", async () => {
  const leche = await correr(beto, "anadir_al_super", { cosa: "Leche", cantidad: "2 litros", motivo: "falta leche" });
  assert.equal(leche.repetido, false);
  assert.equal((await correr(ana, "anadir_al_super", { cosa: " leche ", motivo: "otra vez" })).repetido, true, "sin importar mayúsculas ni espacios");
  const [fila] = (await registrosDe("super")).filter((r) => r.id === leche.registro);
  assert.equal(fila.created_by, beto.userId, "quién lo pidió es quien lo creó");
  assert.equal((await registrosDe("super")).length, 1);

  const comprado = await correr(ana, "marcar_comprado", { producto: "Leche", motivo: "ya la compré" });
  assert.deepEqual([comprado.ya_estaba, comprado.comprado_por], [false, "Ana"]);
  const despues = (await registrosDe("super"))[0];
  assert.deepEqual([despues.data.comprado, despues.data.comprado_por, despues.data.comprado_el !== null], [true, ana.userId, true]);
  // Beto lo marca después: no escribe y dice quién fue
  const otra = await correr(beto, "marcar_comprado", { producto: "Leche", motivo: "también" });
  assert.deepEqual([otra.ya_estaba, otra.comprado_por], [true, "Ana"]);
  assert.equal((await libroDe(leche.registro)).length, 2, "alta y compra, nada más");
  // devolverlo a la lista borra el comprador
  await correr(ana, "marcar_comprado", { producto: "Leche", comprado: false, motivo: "no la encontré" });
  assert.deepEqual([(await registrosDe("super"))[0].data.comprado_por, (await registrosDe("super"))[0].data.comprado], [null, false]);
  const r = await resumen(ana);
  assert.deepEqual(r.super.pendientes.map((p: any) => [p.cosa, p.cantidad, p.pidio]), [["Leche", "2 litros", "Beto"]]);
});

test("el reparto de un gasto suma al centavo; sin «reparto», en partes iguales entre quienes pueden anotar (Carla, con «leer», no)", async () => {
  const g = await correr(ana, "registrar_gasto", { concepto: "Súper del sábado", monto: "900.00", fecha: HOY, motivo: "súper" });
  assert.deepEqual(g.partes.map((p: any) => [p.persona, p.monto]), [["Ana", "450.00"], ["Beto", "450.00"]]);
  const hechos = await registrosDe("partes");
  assert.equal(hechos.reduce((a, p) => a + p.data.monto, 0), 90000);
  assert.deepEqual(g.saldos.mios, [{ moneda: "MXN", saldo: "450.00", frase: "Beto te debe $450.00", lineas: ["Beto te debe $450.00"] }]);
  assert.equal(g.saldos.cuadra, true);
});

test("plan 2.8-6: Ana paga 900.00 de súper y Beto 300.00 de gas, en partes iguales: Beto le debe 300.00 a Ana, y los dos ven lo mismo", async () => {
  // el gasto anterior (900.00 de Ana) ya está; se añade el gas de Beto y se limpia con una liquidación de lo que sobra
  await correr(beto, "registrar_gasto", { concepto: "Gas", monto: "300.00", fecha: HOY, motivo: "gas" });
  const ra = await resumen(ana);
  const rb = await resumen(beto);
  const mx = (r: any) => r.saldos.por_moneda.MXN.personas.map((p: any) => [p.nombre, p.saldo]);
  assert.deepEqual(mx(ra), [["Ana", "300.00"], ["Beto", "-300.00"]], "Carla, que solo lee, no entra al reparto");
  assert.deepEqual(mx(ra), mx(rb), "los dos ven el mismo saldo");
  assert.deepEqual(ra.saldos.mios[0].lineas, ["Beto te debe $300.00"]);
  assert.deepEqual(rb.saldos.mios[0].lineas, ["Le debes $300.00 a Ana"]);
  assert.deepEqual(ra.saldos.por_moneda.MXN.pagos.map((p: any) => [p.de_nombre, p.a_nombre, p.monto]), [["Beto", "Ana", "300.00"]]);
  assert.equal(ra.saldos.cuadra, true);
  // Carla (leer) lo ve y no escribe
  assert.equal((await resumen(carla)).saldos.mios.length, 1);
  await assert.rejects(correr(carla, "registrar_gasto", { concepto: "No", monto: "10.00", motivo: "no" }), falla("sin_permiso"));
  await assert.rejects(correr(carla, "liquidar", { a: "Ana", monto: "10.00", motivo: "no" }), falla("sin_permiso"));
});

test("liquidar: Beto paga 300.00 y quedan a mano; solo lo registra quien paga o quien recibe", async () => {
  await assert.rejects(correr(beto, "liquidar", { a: "Ana", monto: "300.01", motivo: "por encima del saldo" }), falla("invalido", /saldo actual permite liquidar/));
  // una cuenta ajena al pago no lo registra; Dani ni siquiera ve el área
  await assert.rejects(correr(dani, "liquidar", { de: "Beto", a: "Ana", motivo: "x" }), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  const l = await correr(beto, "liquidar", { a: "Ana", motivo: "le pagué" });
  assert.equal(l.monto, "300.00", "sin monto, todo lo que le debe");
  assert.deepEqual(l.saldos.mios[0], { moneda: "MXN", saldo: "0.00", frase: "Estás a mano", lineas: [] });
  const r = await resumen(ana);
  assert.deepEqual(r.saldos.por_moneda.MXN.pagos, []);
  await assert.rejects(correr(beto, "liquidar", { a: "Ana", motivo: "otra vez" }), falla("invalido", /no le debe nada/));
  // Carla, con datos, no puede registrar un pago entre Ana y Beto: no es de ella
  await sql("update area_grants set level = 'write' where area_id = $1 and user_id = $2", [area, carla.userId]);
  await assert.rejects(correr(carla, "liquidar", { de: "Beto", a: "Ana", monto: "10.00", motivo: "ajeno" }), falla("sin_permiso", /quien paga o quien recibe/));
  await sql("update area_grants set level = 'read' where area_id = $1 and user_id = $2", [area, carla.userId]);
});

test("reparto desigual: por proporciones 2 a 1 entre tres, con el centavo del que pagó; y por partes exactas que deben sumar", async () => {
  await dar(dani, "write");
  const g = await correr(ana, "registrar_gasto", { concepto: "Renta", monto: "10.01", reparto: { proporciones: [{ persona: "Ana", peso: 2 }, { persona: "Beto", peso: 1 }, { persona: "Dani", peso: 1 }] }, fecha: HOY, motivo: "renta" });
  // 1001 centavos por 2/4, 1/4 y 1/4: 500 + 250 + 250 = 1000 y sobra 1, que absorbe Ana, que pagó
  assert.deepEqual(g.partes.map((p: any) => p.monto), ["5.01", "2.50", "2.50"]);
  await assert.rejects(correr(ana, "registrar_gasto", { concepto: "Mal", monto: "900.00", reparto: { partes: [{ persona: "Ana", monto: "500.00" }, { persona: "Beto", monto: "300.00" }] }, motivo: "mal" }), falla("invalido", /suman 800\.00 y el gasto es de 900\.00/));
  const exacto = await correr(ana, "registrar_gasto", { concepto: "Luz", monto: "600.00", reparto: { partes: [{ persona: "Ana", monto: "300.00" }, { persona: "Beto", monto: "200.00" }, { persona: "Dani", monto: "100.00" }] }, fecha: HOY, motivo: "luz" });
  assert.equal(exacto.saldos.cuadra, true);
  ultimoLote = exacto.lote;
  const r = await resumen(ana);
  assert.equal(r.saldos.cuadra, true);
  const suma = r.saldos.por_moneda.MXN.personas.reduce((a: number, p: any) => a + Math.round(Number(p.saldo) * 100), 0);
  assert.equal(suma, 0, "la suma de todos los saldos es cero");
  // sale Dani a mitad: conserva su saldo y su nombre
  await quitar(dani);
  const despues = await resumen(ana);
  const dd = despues.saldos.por_moneda.MXN.personas.find((p: any) => p.nombre === "Dani");
  assert.ok(dd, "quien sale sigue en el reparto de lo que ya estaba");
  assert.equal(dd.ya_no_esta, true);
  assert.equal(despues.saldos.cuadra, true);
  const liquidada = await correr(ana, "liquidar", { de: dani.userId, a: ana.userId, motivo: "cerrar el saldo de Dani" });
  assert.ok(Number(liquidada.monto) > 0, "quien define puede liquidar el saldo histórico de quien salió");
  assert.equal((await resumen(ana)).saldos.cuadra, true);
  await assert.rejects(correr(ana, "liquidar", { de: dani.userId, a: ana.userId, motivo: "ya quedó" }), falla("no_existe"));
  await assert.rejects(correr(ana, "registrar_gasto", { concepto: "Con Dani", monto: "10.00", reparto: { entre: ["Dani"] }, motivo: "x" }), falla("no_existe"));
});

test("la base: un gasto con partes que no suman, o a nombre de alguien sin acceso, se rechaza por cualquier vía", async () => {
  const crear = (clave: string, data: object) => withActor(pool, ana, (tx) => applyChange(tx, { collectionId: cols[clave]!, change: { kind: "create", data: data as Record<string, unknown> }, reason: "directo", unit: "centavos" }));
  // 500 + 300 sobre 900: no suma; el reparto se comprueba al confirmar
  await assert.rejects(
    withActor(pool, ana, async (tx) => {
      const g = await applyChange(tx, { collectionId: cols.gastos!, change: { kind: "create", data: { fecha: HOY, concepto: "Directo", monto: 90000, moneda: "MXN", pago: ana.userId } }, reason: "directo", unit: "centavos" });
      for (const [p, m] of [[ana, 50000], [beto, 30000]] as const) await applyChange(tx, { collectionId: cols.partes!, change: { kind: "create", data: { gasto: g.recordId, persona: p.userId, monto: m, moneda: "MXN" } }, reason: "directo", unit: "centavos" });
    }),
    falla("invalido", /el reparto suma 80000 centavos y el gasto es de 90000/),
  );
  // un gasto sin reparto tampoco
  await assert.rejects(crear("gastos", { fecha: HOY, concepto: "Sin reparto", monto: 100, moneda: "MXN", pago: ana.userId }), falla("invalido", /necesita su reparto/));
  // quien pagó debe tener acceso (Dani salió; Dani de otra cuenta, nunca la tuvo)
  await assert.rejects(crear("gastos", { fecha: HOY, concepto: "De Dani", monto: 100, moneda: "MXN", pago: dani.userId }), falla("invalido", /debe ser una cuenta con acceso al área o con una invitación vigente/));
  await assert.rejects(crear("liquidaciones", { fecha: HOY, de: ana.userId, a: ana.userId, monto: 100, moneda: "MXN" }), falla("invalido", /no a sí misma/));
  // la base cuenta los centavos: un monto con decimales ni siquiera se guarda
  await assert.rejects(crear("liquidaciones", { fecha: HOY, de: ana.userId, a: beto.userId, monto: 10.5, moneda: "MXN" }), falla("invalido"));
});

test("quehaceres: Ana define la rotación entre los dos; Beto (datos) hace el suyo, el turno pasa a Ana, y no puede cambiar la rotación", async () => {
  const q = await correr(ana, "definir_quehacer", { tarea: "Sacar la basura", cada_dias: 2, rotacion: ["Ana", "Beto"], proxima: HOY, motivo: "turnos de la basura" });
  assert.deepEqual([q.creado, q.le_toca_a], [true, "Ana"]);
  // Beto no define: ni por la acción ni por la vía genérica
  await assert.rejects(correr(beto, "definir_quehacer", { quehacer: "Sacar la basura", cada_dias: 1, motivo: "mío" }), falla("sin_permiso"));
  const fila = (await registrosDe("quehaceres"))[0];
  await assert.rejects(withActor(pool, beto, (tx) => applyChange(tx, { collectionId: cols.quehaceres!, recordId: fila.id, change: { kind: "update", patch: { cada_dias: 5 }, version: fila.version }, reason: "directo", unit: "centavos" })), falla("sin_permiso", /quien define el área/));
  // lo que le toca a cada quien hoy
  assert.deepEqual((await resumen(ana)).te_toca.map((f: any) => f.tarea), ["Sacar la basura"]);
  assert.deepEqual((await resumen(beto)).te_toca, []);
  // Beto la hace aunque le tocaba a Ana: queda su nombre, y le toca después a Ana (Beto ya hizo uno)
  const h = await correr(beto, "hacer_quehacer", { quehacer: "Sacar la basura", fecha: HOY, motivo: "la saqué" });
  assert.deepEqual([h.ya_hecho, h.proxima, h.le_toca_a], [false, d(2), "Ana"]);
  const hecho = (await registrosDe("hechos"))[0];
  assert.deepEqual([hecho.data.persona, hecho.data.para, hecho.data.fecha], [beto.userId, ana.userId, HOY]);
  // un segundo toque el mismo día no lo repite
  const otra = await correr(beto, "hacer_quehacer", { quehacer: "Sacar la basura", fecha: HOY, motivo: "otra vez" });
  assert.equal(otra.ya_hecho, true);
  assert.equal((await registrosDe("hechos")).length, 1);
  // pasar turno: Ana lo tiene y se lo pasa a Beto; Carla no puede ni con un turno ajeno
  assert.equal((await correr(ana, "pasar_turno", { quehacer: "Sacar la basura", motivo: "no puedo" })).le_toca_a, "Beto");
  await assert.rejects(correr(ana, "pasar_turno", { quehacer: "Sacar la basura", a: "Beto", motivo: "otra" }), falla("invalido", /ya es de esa persona/));
  await assert.rejects(correr(carla, "pasar_turno", { quehacer: "Sacar la basura", motivo: "no" }), falla("sin_permiso"));
});

test("quienes no están se saltan: una ausencia de Beto deja el turno en Ana, y cada quien anota la suya", async () => {
  await assert.rejects(correr(beto, "registrar_ausencia", { persona: "Ana", desde: HOY, hasta: HOY, motivo: "x" }), falla("sin_permiso"));
  await correr(beto, "registrar_ausencia", { desde: d(2), hasta: d(4), nota: "viaje", motivo: "me voy" });
  await assert.rejects(correr(beto, "registrar_ausencia", { desde: d(4), hasta: d(2), motivo: "mal" }), falla("invalido"));
  const r = await resumen(ana, { hoy: d(2) });
  // el turno quedó de Beto, que no está esos días: salta a Ana
  const basura = r.quehaceres.find((q: any) => q.tarea === "Sacar la basura");
  assert.deepEqual([basura.nombre, basura.por], ["Ana", "salto"]);
  assert.equal(r.personas.find((p: any) => p.nombre === "Beto").ausente, true);
});

test("vencimientos: lo vencido primero, uno que se repite pasa a su siguiente fecha, y la despensa pasa al súper", async () => {
  await correr(ana, "registrar_vencimiento", { concepto: "Seguro de la casa", fecha: d(-13), tipo: "Seguro", costo: "3500.00", cada_meses: 12, motivo: "seguro" });
  await correr(beto, "registrar_vencimiento", { concepto: "Servicio del boiler", fecha: d(5), tipo: "Mantenimiento", motivo: "boiler" });
  await correr(ana, "registrar_vencimiento", { concepto: "Pago del agua", fecha: d(1), costo: "250.00", motivo: "agua" });
  let r = await resumen(ana);
  assert.deepEqual(r.vence.map((v: any) => [v.concepto, v.nivel]), [["Seguro de la casa", "vencido"], ["Pago del agua", "pronto"], ["Servicio del boiler", "pronto"]]);
  assert.equal(r.vencidos, 1);
  const c = await correr(beto, "cumplir_vencimiento", { vencimiento: "Seguro de la casa", fecha: HOY, motivo: "pagué el seguro" });
  assert.deepEqual([c.ya_estaba, c.siguiente], [false, sumarMeses(d(-13), 12)]);
  r = await resumen(ana);
  assert.deepEqual(r.vence.map((v: any) => v.concepto), ["Pago del agua", "Servicio del boiler"], "el que se repite ya no está vencido");
  const u = await correr(ana, "cumplir_vencimiento", { vencimiento: "Servicio del boiler", fecha: HOY, motivo: "listo" });
  assert.equal((await correr(ana, "cumplir_vencimiento", { vencimiento: "Servicio del boiler", motivo: "otra" })).ya_estaba, true);
  assert.equal(u.siguiente, null);

  await correr(ana, "ajustar_despensa", { producto: "Arroz", cantidad: 1, minimo: 1, motivo: "inventario" });
  await correr(ana, "ajustar_despensa", { producto: "Frijol", cantidad: 5, minimo: 2, motivo: "inventario" });
  const bajo = await correr(beto, "ajustar_despensa", { producto: "frijol", cambio: -4, motivo: "cociné" });
  assert.deepEqual([bajo.cantidad, bajo.falta], [1, true]);
  assert.deepEqual((await resumen(ana)).despensa.falta.map((x: any) => x.producto), ["Arroz", "Frijol"]);
  const pasa = await correr(ana, "pasar_a_super", { motivo: "a comprar" });
  assert.deepEqual(pasa.anadidos.sort(), ["Arroz", "Frijol"]);
  assert.deepEqual((await correr(ana, "pasar_a_super", { motivo: "otra vez" })).anadidos, []);
});

test("avisos: cada persona recibe lo que le toca a ELLA; lo de otra no entra a su aviso", async () => {
  const para = (quien: Actor, hoy: string) => withActor(pool, quien, (tx) => avisosCasa.hoy({ tx, userId: quien.userId, area, hoy }));
  // dentro de dos días la basura es de Beto, que no está: le toca a Ana
  const deAna = await para(ana, d(2));
  const deBeto = await para(beto, d(2));
  assert.deepEqual(deAna.filter((p) => p.tipo === "casa_turno").map((p) => p.texto), ["Sacar la basura"]);
  assert.deepEqual(deBeto.filter((p) => p.tipo === "casa_turno"), [], "el turno de Ana no está en el aviso de Beto");
  // lo que vence en la casa es de todos, con su monto para quien lo pida
  const vence = (a: Awaited<typeof deAna>) => a.filter((p) => p.tipo === "casa_vence").map((p) => [p.texto, p.fecha, p.monto]);
  const mañana = [["Pago del agua", d(1), "$250.00"]];
  assert.deepEqual(vence(await para(ana, HOY)), mañana);
  assert.deepEqual(vence(await para(beto, HOY)), mañana);
  // quien no tiene acceso al área no recibe nada de ella
  await assert.rejects(withActor(pool, dani, (tx) => avisosCasa.hoy({ tx, userId: dani.userId, area, hoy: HOY })));
});

test("quien sale del área: su turno queda sin asignar, sale de la rotación y el libro lo dice", async () => {
  await correr(ana, "definir_quehacer", { quehacer: "Sacar la basura", responsable: "Beto", motivo: "le toca a Beto" });
  const antes = (await registrosDe("quehaceres"))[0];
  assert.equal(antes.data.responsable_id, beto.userId);
  await quitar(beto);
  const despues = (await registrosDe("quehaceres"))[0];
  assert.equal(despues.data.responsable_id, null, "ya no está asignado a quien no tiene acceso");
  assert.deepEqual(despues.data.rotacion, [ana.userId]);
  const libro = await libroDe(antes.id);
  assert.equal(libro.at(-1).reason, "alguien dejó de tener acceso al área: su turno quedó sin asignar");
  // lo que Beto hizo antes sigue con su nombre
  assert.equal((await registrosDe("hechos"))[0].data.persona, beto.userId);
  assert.equal((await resumen(ana)).hechos_30_dias.find((h: any) => h.persona === beto.userId)?.nombre, "Beto");
  // y ya no entra: ni a un turno ni al área
  await assert.rejects(correr(beto, "hacer_quehacer", { quehacer: "Sacar la basura", motivo: "x" }), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  await dar(beto, "write");
});

test("concurrencia: dos personas marcan lo mismo a la vez y una sola lo escribe; el gasto con la misma huella tampoco se duplica", async () => {
  await correr(ana, "anadir_al_super", { cosa: "Huevo", motivo: "falta" });
  const [a, b] = await Promise.all([correr(ana, "marcar_comprado", { producto: "Huevo", motivo: "yo" }), correr(beto, "marcar_comprado", { producto: "Huevo", motivo: "yo también" })]);
  assert.deepEqual([a.ya_estaba, b.ya_estaba].sort(), [false, true]);
  assert.equal(a.comprado_por, b.comprado_por, "las dos respuestas dicen quién fue");
  const huevo = (await registrosDe("super")).find((r) => r.data.cosa === "Huevo");
  assert.equal((await libroDe(huevo.id)).length, 2);

  // dos «Hecho» a la vez del mismo quehacer
  await correr(ana, "definir_quehacer", { tarea: "Regar las plantas", cada_dias: 3, rotacion: ["Ana", "Beto"], proxima: HOY, motivo: "plantas" });
  const [h1, h2] = await Promise.all([correr(ana, "hacer_quehacer", { quehacer: "Regar las plantas", fecha: HOY, motivo: "ya" }), correr(beto, "hacer_quehacer", { quehacer: "Regar las plantas", fecha: HOY, motivo: "ya" })]);
  assert.deepEqual([h1.ya_hecho, h2.ya_hecho].sort(), [false, true]);
  assert.equal((await registrosDe("hechos")).filter((h) => h.data.fecha === HOY).length, 2, "uno de la basura y uno de las plantas");

  // con una versión leída, quien llega tarde recibe conflicto
  const plantas = (await registrosDe("quehaceres")).find((r) => r.data.tarea === "Regar las plantas");
  await assert.rejects(correr(beto, "hacer_quehacer", { quehacer: "Regar las plantas", fecha: HOY, version: plantas.version - 1, adelantado: true, motivo: "viejo" }), falla("conflicto"));

  // el mismo gasto avisado dos veces
  const entrada = { concepto: "Pizza", monto: "200.00", fecha: HOY, huella: "pizza-1", motivo: "pizza" };
  const [g1, g2] = await Promise.all([correr(ana, "registrar_gasto", entrada), correr(ana, "registrar_gasto", entrada)]);
  assert.deepEqual([g1.repetido, g2.repetido].sort(), [false, true]);
  assert.equal((await registrosDe("gastos")).filter((g) => g.data.concepto === "Pizza").length, 1);
  assert.equal((await resumen(ana)).saldos.cuadra, true);
  // y los anotados a la vez por las dos personas no se pisan
  await Promise.all([correr(ana, "anadir_al_super", { cosa: "Pan", motivo: "a" }), correr(beto, "anadir_al_super", { cosa: "pan", motivo: "b" })]);
  assert.equal((await registrosDe("super")).filter((r) => r.data.cosa.toLowerCase() === "pan").length, 1);
});

test("deshacer_carga quita el gasto y su reparto juntos, y los saldos vuelven a como estaban", async () => {
  const antes = (await resumen(ana)).saldos.por_moneda.MXN.personas;
  const g = await correr(ana, "registrar_gasto", { concepto: "Cena", monto: "450.00", fecha: HOY, motivo: "cena" });
  await withActor(pool, ana, (tx) => undoBatch(tx, g.lote, "me equivoqué"));
  assert.deepEqual((await resumen(ana)).saldos.por_moneda.MXN.personas, antes);
});

test("dinero grande: un gasto de $5,000 o más pide confirmación; con llave la aprueba una persona, no la llave", async () => {
  const entrada = { concepto: "Refri", monto: "7500.00", fecha: HOY, motivo: "refri" };
  // la persona confirma con el código de la primera respuesta
  const primera = await correr(ana, "registrar_gasto", entrada).catch((e) => e);
  assert.ok(primera instanceof DomainError && primera.code === "invalido");
  const codigo = (primera.detail as { confirmacion: string }).confirmacion;
  assert.ok(codigo);
  const hecho = await correr(ana, "registrar_gasto", { ...entrada, confirmacion: codigo });
  assert.equal(hecho.monto, "7500.00");
  // un agente con llave de «datos»: la solicitud espera a que Ana la apruebe
  const llave: Actor = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'agente-casa', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [k, area, personal]);
    return { userId: ana.userId, keyId: k as string };
  });
  const gasto2 = { concepto: "Lavadora", monto: "8000.00", fecha: HOY, motivo: "lavadora" };
  const pedida = await correr(llave, "registrar_gasto", gasto2).catch((e) => e);
  assert.ok(pedida instanceof DomainError && /necesita que una persona la apruebe/.test(pedida.message));
  const [solicitud] = await withActor(pool, ana, solicitudesPendientes);
  assert.ok(solicitud);
  assert.ok(await withActor(pool, ana, (tx) => aprobarSolicitud(tx, solicitud!.solicitud)));
  const escrito = await correr(llave, "registrar_gasto", gasto2);
  assert.equal(escrito.monto, "8000.00");
  // el libro dice quién fue: la persona y su llave
  const fila = await sql("select actor_user_id, key_id from ledger where target_id = $1 order by id limit 1", [escrito.gasto]);
  assert.deepEqual([fila[0].actor_user_id, fila[0].key_id], [ana.userId, llave.keyId]);
  // una llave no escribe por la vía genérica sobre el dinero: solo por las acciones de Casa
  await assert.rejects(withActor(pool, llave, (tx) => applyChange(tx, { collectionId: cols.liquidaciones!, change: { kind: "create", data: { fecha: HOY, de: ana.userId, a: beto.userId, monto: 100, moneda: "MXN" } }, reason: "directo", unit: "centavos" })), falla("sin_permiso"));
});

test("quien aprueba ve la entrada completa de lo que aprueba, y la aprobación vale solo para esa llamada exacta", async () => {
  const llave: Actor = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'agente 2', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [k, area, personal]);
    return { userId: ana.userId, keyId: k as string };
  });
  const entrada = { concepto: "Estufa", monto: "6000.00", fecha: HOY, motivo: "estufa nueva" };
  const pide = (extra: object = {}) => correr(llave, "registrar_gasto", { ...entrada, ...extra }).then(() => null, (e) => e);
  const pendiente = async (concepto: string) => (await withActor(pool, ana, solicitudesPendientes)).find((x) => (x.entrada as { concepto?: string }).concepto === concepto);
  assert.match((await pide())!.message, /necesita que una persona la apruebe/);
  const s = (await pendiente("Estufa"))!;
  // lo que ve la persona: qué acción, sobre qué área, con qué monto y a nombre de quién, y el motivo
  assert.equal(s.accion, "casa.registrar_gasto");
  assert.match(s.que, /este gasto de 6000\.00 \(«Estufa»\) lo pagó quien lo registra/);
  assert.deepEqual([s.entrada.area, s.entrada.monto, s.entrada.moneda, s.entrada.motivo], [area, "6000.00", "MXN", "estufa nueva"]);
  assert.ok(await withActor(pool, ana, (tx) => aprobarSolicitud(tx, s.solicitud)));
  // con un dato distinto (un centavo, otro pagador, otro concepto) la aprobación no vale y se pide otra
  for (const [cambio, concepto] of [[{ monto: "6000.01" }, "Estufa"], [{ pago: "Beto" }, "Estufa"], [{ concepto: "Estufa nueva" }, "Estufa nueva"], [{ nota: "x" }, "Estufa"]] as const) {
    const e = await pide(cambio);
    assert.ok(e instanceof DomainError && /necesita que una persona la apruebe/.test(e.message), JSON.stringify(cambio));
    assert.ok(await pendiente(concepto), "queda pendiente la nueva, con su propia entrada");
  }
  // y la exacta, sí: una sola vez
  assert.equal((await correr(llave, "registrar_gasto", entrada)).monto, "6000.00");
  assert.match((await pide())!.message, /necesita que una persona la apruebe/, "lo aprobado se gastó");
});

test("validar: sin errores en un área sana", async () => {
  const v = await correr(ana, "validar_casa", {});
  assert.deepEqual(v.errores, []);
});

test("una invitada que aún no entra recibe turnos y partes si se la nombra, nunca por omisión, y deja de recibirlos si la invitación se cae", async () => {
  const invitacion = await withActor(pool, ana, async (tx) => (await tx.query("select app.invite_user($1, $2, 'ewa', 'member', 'write', '[]'::jsonb, 30, 'invitar a Casa') as id", [personal, area])).rows[0].id as string);
  assert.equal((await sql("select app.has_area_access($1, $2) as ok", [area, ewa.userId]))[0].ok, false);
  const r = await resumen(ana, { campos: ["personas"] });
  assert.deepEqual(r.personas.filter((p: any) => p.estado === "invitada").map((p: any) => p.nombre), ["Ewa"]);
  // una invitación a un nombre que no existe no identifica a nadie
  await withActor(pool, ana, (tx) => tx.query("select app.invite_user($1, $2, 'nadie_aun', 'member', 'write', '[]'::jsonb, 30, 'invitar a Casa')", [personal, area]));
  assert.equal((await resumen(ana, { campos: ["personas"] })).personas.length, r.personas.length);

  const q = await correr(ana, "definir_quehacer", { tarea: "Regar", cada_dias: 7, rotacion: ["Ana", ewa.userId], proxima: HOY, motivo: "turno de invitada" });
  const turnoDe = async () => (await registrosDe("quehaceres")).find((x: any) => x.id === q.quehacer).data;
  assert.deepEqual((await turnoDe()).rotacion, [ana.userId, ewa.userId]);
  const g = await correr(ana, "registrar_gasto", { concepto: "Compra con Ewa", monto: "10.00", fecha: HOY, reparto: { entre: ["Ana", ewa.userId] }, motivo: "reparto con invitada" });
  assert.deepEqual(g.partes.map((p: any) => p.persona).sort(), ["Ana", "Ewa"].sort());
  // sin decir entre quiénes, el reparto es de quienes ya tienen acceso: nadie debe lo que no aceptó
  const igual = await correr(ana, "registrar_gasto", { concepto: "Sin nombrar", monto: "9.00", fecha: HOY, motivo: "reparto por omisión" });
  assert.ok(!igual.partes.some((p: any) => p.persona === "Ewa"));

  // alguien más sale del área: la invitada conserva su turno
  await dar(dani, "write");
  await quitar(dani);
  assert.deepEqual((await turnoDe()).rotacion, [ana.userId, ewa.userId]);

  // la invitación se cancela: sale de los turnos y la historia se queda
  await withActor(pool, ana, (tx) => tx.query("select app.cancel_invite($1, 'ya no viene')", [invitacion]));
  assert.deepEqual((await turnoDe()).rotacion, [ana.userId]);
  assert.ok(!(await resumen(ana, { campos: ["personas"] })).personas.some((p: any) => p.nombre === "Ewa"));
  const saldo = (await resumen(ana, { campos: ["saldos"] })).saldos.por_moneda.MXN.personas.find((p: any) => p.nombre === "Ewa");
  assert.equal(saldo.ya_no_esta, true);
  assert.equal(saldo.saldo, "-5.00");
  await assert.rejects(correr(ana, "registrar_gasto", { concepto: "Otra", monto: "10.00", reparto: { entre: ["Ana", ewa.userId] }, motivo: "x" }), falla("no_existe"));
  await assert.rejects(withActor(pool, ana, (tx) => applyChange(tx, { collectionId: cols.ausencias!, change: { kind: "create", data: { persona: ewa.userId, desde: HOY, hasta: HOY } }, reason: "x" })), falla("invalido", /debe ser una cuenta con acceso al área o con una invitación vigente/));
});

test("rechazar la invitación también libera sus turnos, y un lote ajeno no se deshace como resolución", async () => {
  await withActor(pool, ana, (tx) => tx.query("select app.invite_user($1, $2, 'ewa', 'member', 'write', '[]'::jsonb, 30, 'otra vez')", [personal, area]));
  const q = await correr(ana, "definir_quehacer", { tarea: "Barrer", cada_dias: 3, rotacion: [ewa.userId], proxima: HOY, motivo: "turno" });
  const invitacion = (await sql("select id from access_invites where invitee_id = $1 and declined_at is null and revoked_at is null", [ewa.userId]))[0].id;
  await withActor(pool, ewa, (tx) => tx.query("select app.respond_invitation($1, false)", [invitacion]));
  const fila = (await registrosDe("quehaceres")).find((x: any) => x.id === q.quehacer);
  assert.equal(fila.data.rotacion, null);
  assert.equal(fila.data.responsable_id, null);
  await assert.rejects(correr(ana, "deshacer_resolucion_miembro", { lote: ultimoLote, motivo: "x" }), falla("no_existe"));
});

test("precio, lugar y despensa del súper; un área sin poner al día sigue igual, sin precios", async () => {
  // precio y lugar de un renglón, y el total
  const sin0 = (await resumen(ana)).super.sin_precio;
  const antes = (await resumen(ana)).super;
  // «con_precio» es que el área puede guardarlo, no que haya renglones con precio
  assert.deepEqual([antes.con_precio, antes.renglones_con_precio], [true, 0]);
  await correr(ana, "anadir_al_super", { cosa: "Lenteja", cantidad: "2", precio: "45.50", motivo: "falta" });
  await correr(ana, "anadir_al_super", { cosa: "Pimienta", motivo: "falta" });
  await correr(ana, "cambiar_renglon", { producto: "Pimienta", lugar: "Mercado", precio: "12", motivo: "dónde" });
  let r = (await resumen(ana)).super;
  assert.deepEqual([r.con_precio, r.total_estimado, r.sin_precio, r.renglones_con_precio], [true, "57.50", sin0, 2]);
  assert.deepEqual(r.pendientes.find((p: any) => p.cosa === "Pimienta").lugar, "Mercado");
  await correr(ana, "cambiar_renglon", { producto: "Pimienta", precio: null, lugar: null, motivo: "quitar" });
  r = (await resumen(ana)).super;
  assert.deepEqual([r.total_estimado, r.sin_precio, r.renglones_con_precio], ["45.50", sin0 + 1, 1]);
  await assert.rejects(correr(ana, "cambiar_renglon", { producto: "Pimienta", motivo: "nada" }), falla("invalido"));

  // comprar suma a la despensa solo si el producto está ahí y la cantidad es de piezas
  await correr(ana, "ajustar_despensa", { producto: "Lenteja", cantidad: 1, minimo: 1, motivo: "hay" });
  const c = await correr(ana, "marcar_comprado", { producto: "Lenteja", motivo: "comprado" });
  assert.deepEqual([c.despensa.suma, c.despensa.cantidad], [2, 3]);
  // devolverlo resta lo que se sumó; si ya había menos, sin bajar de 0
  const dev = await correr(ana, "marcar_comprado", { producto: "Lenteja", comprado: false, motivo: "no" });
  assert.deepEqual([dev.despensa.suma, dev.despensa.cantidad], [-2, 1]);
  assert.equal((await correr(ana, "marcar_comprado", { producto: "Lenteja", comprado: false, motivo: "otra vez" })).despensa, null, "ya estaba devuelto");
  await correr(ana, "marcar_comprado", { producto: "Lenteja", motivo: "sí" });
  await correr(ana, "ajustar_despensa", { producto: "Lenteja", cantidad: 1, motivo: "se gastó" });
  assert.deepEqual((await correr(ana, "marcar_comprado", { producto: "Lenteja", comprado: false, motivo: "no" })).despensa.cantidad, 0);
  await correr(ana, "marcar_comprado", { producto: "Lenteja", motivo: "sí" });
  await correr(ana, "ajustar_despensa", { producto: "Pimienta", cantidad: 1, motivo: "hay" });
  assert.equal((await correr(ana, "marcar_comprado", { producto: "Pimienta", motivo: "sin cantidad" })).despensa, null, "sin cantidad no se adivina");

  // vaciar archiva, pero el historial y el último precio se conservan
  await correr(ana, "vaciar_comprados", { motivo: "limpiar" });
  await correr(ana, "anadir_al_super", { cosa: "Lenteja", motivo: "otra vez" });
  const v = (await resumen(ana)).super;
  assert.deepEqual(v.ultimos_precios.filter((x: any) => x.cosa === "Lenteja"), [{ cosa: "Lenteja", precio: "45.50" }]);

  // un área anterior (sin el campo) sigue funcionando, sin precios, hasta que se pone al día
  const vieja = (await sql("select id, version, schema from collections where id = $1", [cols.super]))[0];
  const { precio: _p, ...campos } = vieja.schema.campos;
  const admin = await base.admin();
  try {
    await admin.query("set session_replication_role = replica");
    await admin.query("update collections set schema = $2 where id = $1", [cols.super, { ...vieja.schema, campos, orden: vieja.schema.orden.filter((k: string) => k !== "precio") }]);
  } finally {
    await admin.end();
  }
  assert.equal((await resumen(ana)).super.con_precio, false);
  await correr(ana, "anadir_al_super", { cosa: "Té", motivo: "sin precio" });
  await assert.rejects(correr(ana, "anadir_al_super", { cosa: "Café", precio: "10", motivo: "con precio" }), falla("invalido", /actualizar_casa/));
  await assert.rejects(correr(beto, "actualizar_casa", { motivo: "no define" }), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  const puesta = await correr(ana, "actualizar_casa", { motivo: "poner al día" });
  assert.deepEqual(puesta.campos_anadidos, { super: ["precio"] });
  assert.deepEqual((await correr(ana, "actualizar_casa", { motivo: "otra vez" })).campos_anadidos, {});
  assert.equal((await resumen(ana)).super.con_precio, true);
  await correr(ana, "anadir_al_super", { cosa: "Café", precio: "10", motivo: "ahora sí" });
});

test("fotos del súper: un genérico, una marca, lo ya buscado no se repite, quitar, la despensa la comparte y un área sin el campo sigue igual", async () => {
  reiniciarTurnos();
  let salidas = 0;
  fuentes.descargar = (async () => {
    salidas++;
    return { estado: 200, tipo: "application/json", url: new URL("https://world.openfoodfacts.org/"), cuerpo: new TextEncoder().encode(JSON.stringify({ products: [{ product_name: "Leche entera", brands: "Lala", image_front_small_url: "https://images.openfoodfacts.org/leche-lala.jpg" }] })) };
  }) as typeof fuentes.descargar;
  const dato = async (cosa: string) => (await registrosDe("super")).find((r) => r.data.cosa === cosa && !r.archived).data;

  await correr(ana, "anadir_al_super", { cosa: "Jitomate", motivo: "falta" });
  assert.equal((await correr(ana, "buscar_foto", { producto: "Jitomate", motivo: "foto" })).foto, "generica");
  assert.deepEqual([(await dato("Jitomate")).imagen, (await dato("Jitomate")).foto_buscada], ["https://www.themealdb.com/images/ingredients/Tomatoes-Small.png", true]);
  assert.equal(salidas, 0, "un genérico no sale a la red");
  assert.equal((await correr(ana, "buscar_foto", { producto: "Jitomate", motivo: "otra vez" })).foto, "ya_buscada");
  // el trabajo de bajar la foto queda anotado por el disparador de siempre
  const [{ n }] = await sql("select count(*)::int as n from imagenes_de_registro where registro_id = $1", [(await registrosDe("super")).find((r) => r.data.cosa === "Jitomate").id]);
  assert.equal(n, 1);

  await correr(ana, "anadir_al_super", { cosa: "Leche Lala", motivo: "falta" });
  assert.equal((await correr(ana, "buscar_foto", { producto: "Leche Lala", motivo: "foto" })).foto, "marca");
  assert.equal((await dato("Leche Lala")).imagen, "https://images.openfoodfacts.org/leche-lala.jpg");
  assert.equal(salidas, 1);

  // lo que no se encuentra se anota y no se busca de nuevo; el mismo nombre en otro renglón lo aprovecha
  await correr(ana, "anadir_al_super", { cosa: "Fabuloso lavanda", motivo: "falta" });
  fuentes.descargar = (async () => { salidas++; return { estado: 200, tipo: "application/json", url: new URL("https://world.openfoodfacts.org/"), cuerpo: new TextEncoder().encode('{"products":[]}') }; }) as typeof fuentes.descargar;
  assert.equal((await correr(ana, "buscar_foto", { producto: "Fabuloso lavanda", motivo: "foto" })).foto, "ninguna");
  assert.deepEqual([(await dato("Fabuloso lavanda")).imagen ?? null, (await dato("Fabuloso lavanda")).foto_buscada], [null, true]);
  assert.equal((await correr(ana, "buscar_foto", { producto: "Fabuloso lavanda", motivo: "otra vez" })).foto, "ya_buscada");
  const antes = salidas;
  await correr(ana, "marcar_comprado", { producto: "Fabuloso lavanda", motivo: "listo" });
  await correr(ana, "vaciar_comprados", { motivo: "vaciar" });
  await correr(ana, "anadir_al_super", { cosa: "fabuloso lavanda", motivo: "otra vez" });
  assert.equal((await correr(ana, "buscar_foto", { producto: "fabuloso lavanda", motivo: "foto" })).foto, "reutilizada");
  assert.equal(salidas, antes, "no vuelve a salir a la red");

  // quitar la foto no se vuelve a buscar; la despensa usa la del renglón que se llama igual
  await correr(ana, "cambiar_renglon", { producto: "Jitomate", foto: null, motivo: "no es esa" });
  assert.deepEqual([(await dato("Jitomate")).imagen ?? null, (await dato("Jitomate")).foto_buscada], [null, true]);
  await correr(ana, "ajustar_despensa", { producto: "Leche Lala", cantidad: 1, minimo: 1, motivo: "hay" });
  const despensa = (await resumen(ana)).despensa.todos.find((x: any) => x.producto === "Leche Lala");
  assert.equal(despensa.foto_de.registro, (await registrosDe("super")).find((r) => r.data.cosa === "Leche Lala").id);
  assert.equal((await resumen(ana)).super.pendientes.find((p: any) => p.cosa === "Leche Lala").foto, true);

  // un área anterior (sin los campos) sigue funcionando sin fotos, y se pone al día
  const vieja = (await sql("select id, schema from collections where id = $1", [cols.super]))[0];
  const { imagen: _i, foto_buscada: _f, ...campos } = vieja.schema.campos;
  const admin = await base.admin();
  try {
    await admin.query("set session_replication_role = replica");
    await admin.query("update collections set schema = $2 where id = $1", [cols.super, { ...vieja.schema, campos, orden: vieja.schema.orden.filter((k: string) => k !== "imagen" && k !== "foto_buscada") }]);
  } finally {
    await admin.end();
  }
  await correr(ana, "anadir_al_super", { cosa: "Cebolla", motivo: "falta" });
  assert.equal((await correr(ana, "buscar_foto", { producto: "Cebolla", motivo: "foto" })).foto, "sin_campo");
  assert.equal((await resumen(ana)).super.con_foto, false);
  assert.deepEqual((await correr(ana, "actualizar_casa", { motivo: "poner al día" })).campos_anadidos, { super: ["imagen", "foto_buscada"] });
  assert.equal((await correr(ana, "buscar_foto", { producto: "Cebolla", motivo: "foto" })).foto, "generica");
});

test("armar: el resumen dice qué falta por armar (quehaceres, despensa, vencimientos)", async () => {
  const r = (await resumen(ana, { campos: ["armar"] })).armar;
  assert.deepEqual(Object.keys(r).sort(), ["con_cuarto", "despensa", "quehaceres", "vencimientos"]);
  assert.equal(r.despensa, true, "ya hay productos en la despensa");
});

test("pagos de la casa: «Pagado» guarda lo real, lo compara con el anterior y programa el siguiente; un área sin el campo no los guarda", async () => {
  const luz = await correr(ana, "registrar_vencimiento", { concepto: "Luz", fecha: PROXIMO, cada_meses: 2, costo: "450", pago: true, motivo: "recibo de la luz" });
  assert.equal((await registrosDe("vencimientos")).find((r) => r.id === luz.vencimiento).data.pago, true);
  let c = (await resumen(ana, { campos: ["cuidados"] })).cuidados;
  assert.deepEqual([c.con_pagos, c.pagos.map((p: any) => p.concepto)], [true, ["Luz"]]);

  const uno = await correr(ana, "cumplir_vencimiento", { vencimiento: "Luz", monto: "480.00", motivo: "pagué la luz" });
  assert.deepEqual([uno.pagado, uno.anterior, uno.diferencia, uno.siguiente], ["480.00", null, null, sumarMeses(PROXIMO, 2)]);
  const dos = await correr(ana, "cumplir_vencimiento", { vencimiento: "Luz", monto: "600.00", motivo: "el siguiente recibo" });
  assert.deepEqual([dos.pagado, dos.anterior, dos.diferencia], ["600.00", "480.00", "120.00"]);
  c = (await resumen(ana, { campos: ["cuidados"] })).cuidados;
  assert.deepEqual([c.pagos[0].ultimo_pago, c.pagos[0].pago_anterior], ["600.00", "480.00"]);
  const tres = await correr(ana, "cumplir_vencimiento", { vencimiento: "Luz", monto: "500", motivo: "bajó" });
  assert.equal(tres.diferencia, "-100.00");

  // un área anterior (sin los campos) sigue con sus vencimientos, sin pagos, hasta ponerla al día
  const vieja = (await sql("select id, schema from collections where id = $1", [cols.vencimientos]))[0];
  const { pago: _a, ultimo_pago: _b, pago_anterior: _c, ...campos } = vieja.schema.campos;
  const admin = await base.admin();
  try {
    await admin.query("set session_replication_role = replica");
    await admin.query("update collections set schema = $2 where id = $1", [cols.vencimientos, { ...vieja.schema, campos, orden: vieja.schema.orden.filter((k: string) => !["pago", "ultimo_pago", "pago_anterior"].includes(k)) }]);
  } finally {
    await admin.end();
  }
  assert.equal((await resumen(ana, { campos: ["cuidados"] })).cuidados.con_pagos, false);
  await correr(ana, "registrar_vencimiento", { concepto: "Agua", fecha: sumarDias(HOY, 3), motivo: "sin pago" });
  await assert.rejects(correr(ana, "registrar_vencimiento", { concepto: "Gas", fecha: HOY, pago: true, motivo: "con pago" }), falla("invalido", /actualizar_casa/));
  await assert.rejects(correr(ana, "cumplir_vencimiento", { vencimiento: "Agua", monto: "100", motivo: "con monto" }), falla("invalido", /actualizar_casa/));
  assert.equal((await correr(ana, "cumplir_vencimiento", { vencimiento: "Agua", motivo: "sin monto" })).ya_estaba, false, "sin monto funciona como siempre");
  assert.deepEqual((await correr(ana, "actualizar_casa", { motivo: "poner al día" })).campos_anadidos, { vencimientos: ["pago", "ultimo_pago", "pago_anterior"] });
});

test("garantías: se calcula cuándo vence y se ven aparte; sin el campo, un área anterior no las guarda", async () => {
  const g = await correr(ana, "registrar_vencimiento", { concepto: "Lavadora", compra_el: "2026-06-30", garantia_meses: 12, avisar_con_dias: 30, motivo: "garantía de la lavadora" });
  const fila = (await registrosDe("vencimientos")).find((r) => r.id === g.vencimiento).data;
  assert.deepEqual([fila.fecha, fila.tipo, fila.compra_el, fila.garantia_meses], ["2027-06-30", "Garantía", "2026-06-30", 12]);
  const c = (await resumen(ana, { campos: ["cuidados"] })).cuidados;
  assert.deepEqual([c.con_garantias, c.garantias.map((x: any) => [x.concepto, x.fecha, x.garantia_meses])], [true, [["Lavadora", "2027-06-30", 12]]]);
  await assert.rejects(correr(ana, "registrar_vencimiento", { concepto: "Estufa", compra_el: "2026-06-30", motivo: "falta el plazo" }), falla("invalido", /las dos/));
  await assert.rejects(correr(ana, "registrar_vencimiento", { concepto: "Estufa", motivo: "sin fecha" }), falla("invalido", /fecha/));
  // sin fecha de compra, una fecha normal sigue valiendo
  assert.ok((await correr(ana, "registrar_vencimiento", { concepto: "Seguro", fecha: sumarDias(HOY, 90), tipo: "Seguro", motivo: "como siempre" })).vencimiento);

  const vieja = (await sql("select id, schema from collections where id = $1", [cols.vencimientos]))[0];
  const { compra_el: _a, garantia_meses: _b, ...campos } = vieja.schema.campos;
  const admin = await base.admin();
  try {
    await admin.query("set session_replication_role = replica");
    await admin.query("update collections set schema = $2 where id = $1", [cols.vencimientos, { ...vieja.schema, campos, orden: vieja.schema.orden.filter((k: string) => k !== "compra_el" && k !== "garantia_meses") }]);
  } finally {
    await admin.end();
  }
  assert.equal((await resumen(ana, { campos: ["cuidados"] })).cuidados.con_garantias, false);
  await assert.rejects(correr(ana, "registrar_vencimiento", { concepto: "Horno", compra_el: "2026-06-30", garantia_meses: 6, motivo: "área vieja" }), falla("invalido", /actualizar_casa/));
  assert.deepEqual((await correr(ana, "actualizar_casa", { motivo: "poner al día" })).campos_anadidos, { vencimientos: ["compra_el", "garantia_meses"] });
});

test("cuarto de los quehaceres: un área anterior sigue igual, «actualizar_casa» lo añade una sola vez sin perder datos y el resumen lo trae", async () => {
  await correr(ana, "definir_quehacer", { tarea: "Tallar", cada_dias: 3, cuarto: "Sala", motivo: "con cuarto" });
  assert.equal((await resumen(ana, { campos: ["armar"] })).armar.con_cuarto, true);
  assert.deepEqual((await resumen(ana, { campos: ["quehaceres"] })).quehaceres.map((q: any) => [q.tarea, q.cuarto]).filter(([t]: string[]) => t === "Tallar"), [["Tallar", "Sala"]]);
  await assert.rejects(correr(ana, "definir_quehacer", { tarea: "Cocinar", cuarto: "Garaje", motivo: "no existe" }), /./);

  const vieja = (await sql("select id, schema from collections where id = $1", [cols.quehaceres]))[0];
  const { cuarto: _c, ...campos } = vieja.schema.campos;
  const admin = await base.admin();
  try {
    await admin.query("set session_replication_role = replica");
    await admin.query("update collections set schema = $2 where id = $1", [cols.quehaceres, { ...vieja.schema, campos, orden: vieja.schema.orden.filter((k: string) => k !== "cuarto") }]);
  } finally {
    await admin.end();
  }
  assert.equal((await resumen(ana, { campos: ["armar"] })).armar.con_cuarto, false);
  const antes = (await registrosDe("quehaceres")).map((r) => [r.id, r.data]);
  await correr(ana, "definir_quehacer", { tarea: "Sacudir", cada_dias: 7, motivo: "sin cuarto, como siempre" });
  await assert.rejects(correr(ana, "definir_quehacer", { tarea: "Trapear", cuarto: "Cocina", motivo: "área vieja" }), falla("invalido", /actualizar_casa/));
  assert.equal((await resumen(ana, { campos: ["quehaceres"] })).quehaceres.find((q: any) => q.tarea === "Sacudir").cuarto, null);

  assert.deepEqual((await correr(ana, "actualizar_casa", { motivo: "poner al día" })).campos_anadidos, { quehaceres: ["cuarto"] });
  assert.deepEqual((await correr(ana, "actualizar_casa", { motivo: "otra vez" })).campos_anadidos, {}, "una sola vez");
  const despues = new Map((await registrosDe("quehaceres")).map((r) => [r.id, r.data]));
  for (const [id, datos] of antes) assert.deepEqual(despues.get(id), datos, "no pierde ni cambia datos");
  await correr(ana, "definir_quehacer", { quehacer: "Sacudir", cuarto: "Recámara", motivo: "ahora sí" });
  assert.equal((await registrosDe("quehaceres")).find((r) => r.data.tarea === "Sacudir").data.cuarto, "Recámara");
});

test("«Pagado» con la fecha que se veía: dos a la vez o con la pantalla vieja avanzan una sola vez, y deshacer regresa fecha y pagos", async () => {
  await correr(ana, "registrar_vencimiento", { concepto: "Gas", fecha: PROXIMO, cada_meses: 1, pago: true, costo: "300", motivo: "el gas" });
  const fila = async () => (await registrosDe("vencimientos")).find((r) => r.data.concepto === "Gas").data;
  const [a, b] = await Promise.all([correr(ana, "cumplir_vencimiento", { vencimiento: "Gas", monto: "310", vence: PROXIMO, motivo: "ana paga" }), correr(beto, "cumplir_vencimiento", { vencimiento: "Gas", monto: "999", vence: PROXIMO, motivo: "beto paga" })]);
  assert.deepEqual([a.ya_estaba, b.ya_estaba].sort(), [false, true], "uno solo lo cumple");
  const perdedor = a.ya_estaba ? a : b;
  assert.deepEqual([perdedor.pagado, perdedor.anterior, perdedor.diferencia, perdedor.siguiente, perdedor.lote], [null, null, null, null, null]);
  const ganador = a.ya_estaba ? b : a;
  let g = await fila();
  assert.deepEqual([g.fecha, g.ultimo_pago, g.pago_anterior ?? null], [sumarMeses(PROXIMO, 1), Number(ganador.pagado) * 100, null], "un solo avance y un solo pago");
  // la pantalla vieja de otra persona, más tarde: tampoco escribe
  const tarde = await correr(ana, "cumplir_vencimiento", { vencimiento: "Gas", monto: "500", vence: PROXIMO, motivo: "pantalla vieja" });
  assert.equal(tarde.ya_estaba, true);
  assert.deepEqual([(await fila()).fecha, (await fila()).ultimo_pago], [g.fecha, g.ultimo_pago]);

  // con la fecha que de verdad toca, sí; y deshacer deja fecha, último y anterior como estaban
  const antes = await fila();
  const otro = await correr(ana, "cumplir_vencimiento", { vencimiento: "Gas", monto: "350", vence: antes.fecha, motivo: "el siguiente" });
  assert.equal(otro.ya_estaba, false);
  g = await fila();
  assert.deepEqual([g.ultimo_pago, g.pago_anterior], [35000, antes.ultimo_pago]);
  await withActor(pool, ana, (tx) => undoBatch(tx, otro.lote, "me equivoqué de monto"));
  g = await fila();
  assert.deepEqual([g.fecha, g.ultimo_pago, g.pago_anterior ?? null], [antes.fecha, antes.ultimo_pago, antes.pago_anterior ?? null]);

  // lo mismo con un mantenimiento sin monto
  await correr(ana, "registrar_vencimiento", { concepto: "Fumigar", fecha: PROXIMO, cada_meses: 6, tipo: "Mantenimiento", motivo: "fumigar" });
  const hecho = await correr(ana, "cumplir_vencimiento", { vencimiento: "Fumigar", vence: PROXIMO, motivo: "fumigado" });
  assert.deepEqual([hecho.ya_estaba, hecho.siguiente], [false, sumarMeses(PROXIMO, 6)]);
  assert.equal((await correr(beto, "cumplir_vencimiento", { vencimiento: "Fumigar", vence: PROXIMO, motivo: "otra vez" })).ya_estaba, true);
  await withActor(pool, ana, (tx) => undoBatch(tx, hecho.lote, "no era hoy"));
  assert.equal((await registrosDe("vencimientos")).find((r) => r.data.concepto === "Fumigar").data.fecha, PROXIMO);
});

test("el tablero «Hoy en casa»: ya no repite el panel; uno de fábrica sin editar se reemplaza al poner al día y uno editado se conserva", async () => {
  const [{ id: notas }] = await sql("select id from collections where area_id = $1 and key = 'notas'", [area]);
  const ids = { ...cols, notas };
  const actual = hoyEnCasa(ids).bloques.map((b: any) => b.id);
  assert.deepEqual(actual, ["quehaceres", "nota", "saldos", "turnos", "vence-otros", "caduca", "por-lugar"]);
  for (const repetido of ["toca", "super", "vence", "te-toca", "falta"]) assert.ok(!actual.includes(repetido), `${repetido} ya está en el panel`);
  const tablero = async () => (await sql("select id, version, definition from dashboards where area_id = $1 and name = 'Hoy en casa' and visible", [area]))[0];
  const ponerDefinicion = async (definition: unknown) => {
    const t = await tablero();
    await withActor(pool, ana, (tx) => updateDashboard(tx, { dashboardId: t.id, version: t.version, reason: "preparo la prueba", definition: definition as never }));
  };
  const ids_de = (d: any) => d.bloques.map((b: any) => b.id);

  // un área nueva ya trae el de ahora: poner al día no cambia nada
  assert.deepEqual(ids_de((await tablero()).definition), actual);
  let r = await correr(ana, "actualizar_casa", { motivo: "al día" });
  assert.deepEqual([r.tableros_cambiados, r.tableros_editados], [[], []]);

  // el de fábrica de antes, sin editar: se reemplaza
  for (const sin of SIN_QUEHACERES) {
    await ponerDefinicion(validateDashboard(hoyEnCasaAnterior(ids, sin) as never));
    assert.ok(ids_de((await tablero()).definition).includes("super"));
    r = await correr(ana, "actualizar_casa", { motivo: "poner al día" });
    assert.deepEqual([r.tableros_cambiados, r.tableros_editados], [["Hoy en casa"], []], sin);
    assert.deepEqual(ids_de((await tablero()).definition), actual);
  }

  // uno editado (el de antes con su título cambiado): se conserva
  const editado = hoyEnCasaAnterior(ids) as any;
  editado.bloques[0].opciones.titulo = "Mi título";
  await ponerDefinicion(validateDashboard(editado));
  const antes = (await tablero()).definition;
  r = await correr(ana, "actualizar_casa", { motivo: "poner al día" });
  assert.deepEqual([r.tableros_cambiados, r.tableros_editados], [[], ["Hoy en casa"]]);
  assert.deepEqual((await tablero()).definition, antes, "lo editado queda como está");
  assert.equal(await resumen(ana).then((x) => typeof x.hoy), "string");
});

test("menú de la semana: poner, quitar, permisos, conflicto, rango, zona horaria y un área sin la colección", async () => {
  const poner = (quien: Actor, e: object) => correr(quien, "poner_en_menu", { motivo: "planeo", ...e });
  const menuDe = async (extra: object = {}) => (await resumen(ana, { campos: ["menu"], ...extra }));

  const sopa = await poner(ana, { fecha: d(1), momento: "cena", nombre: "Sopa de lentejas", receta: "r-lentejas", porciones: 4 });
  await poner(ana, { fecha: d(1), nombre: "Sobras" });
  await poner(beto, { fecha: d(8), nombre: "Fuera del rango" });
  assert.equal(sopa.repetido, false);
  // repetir lo mismo no escribe otra vez
  assert.equal((await poner(ana, { fecha: d(1), momento: "cena", nombre: "sopa de lentejas" })).repetido, true);
  assert.equal((await registrosDe("menu")).length, 3);
  // ensayar no guarda
  await poner(ana, { fecha: d(2), nombre: "Ensayo", prueba: true });
  assert.equal((await registrosDe("menu")).length, 3);

  // siete días desde hoy: ordenado por día y momento; lo de fuera no sale
  const r = await menuDe();
  assert.equal(r.menu_disponible, true);
  assert.deepEqual(r.menu.map((m: any) => [m.fecha, m.momento, m.nombre, m.receta, m.porciones]), [[d(1), "comida", "Sobras", null, null], [d(1), "cena", "Sopa de lentejas", "r-lentejas", 4]]);
  assert.equal((await menuDe({ menu_dias: 9 })).menu.length, 3);
  // sin pedir «menu», el resumen de siempre no cambia
  assert.equal((await resumen(ana)).menu, undefined);

  // permisos: quien solo lee no escribe; quien no tiene acceso ni lo ve
  await assert.rejects(poner(carla, { fecha: d(2), nombre: "No puedo" }), falla("sin_permiso"));
  await assert.rejects(poner(dani, { fecha: d(2), nombre: "Ajena" }), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  await assert.rejects(poner(ana, { fecha: "mañana", nombre: "Mal día" }), (e) => e instanceof Error);
  await assert.rejects(correr(ana, "poner_en_menu", { fecha: d(2), nombre: "Sin motivo" }), (e) => e instanceof Error);

  // quitar: con la versión que se leyó; una vieja es conflicto; archiva y no borra
  const sobras = r.menu[0];
  await assert.rejects(correr(ana, "quitar_del_menu", { registro: sobras.registro, version: sobras.version + 5, motivo: "ya no" }), falla("conflicto"));
  await assert.rejects(correr(carla, "quitar_del_menu", { registro: sobras.registro, version: sobras.version, motivo: "ya no" }), falla("sin_permiso"));
  await correr(beto, "quitar_del_menu", { registro: sobras.registro, version: sobras.version, motivo: "ya no" });
  assert.deepEqual((await menuDe()).menu.map((m: any) => m.nombre), ["Sopa de lentejas"]);
  assert.equal((await registrosDe("menu")).filter((x) => x.archived).length, 1);
  await assert.rejects(correr(ana, "quitar_del_menu", { registro: sobras.registro, version: sobras.version, motivo: "otra vez" }), falla("no_existe"));

  // hoy en la zona de la cuenta, no en la del servidor
  const enZona = (zona: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zona }).format(new Date());
  for (const zona of ["Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
    await sql("update profiles set timezone = $2 where user_id = $1", [ana.userId, zona]);
    const hoy = enZona(zona);
    const alta = await poner(ana, { fecha: hoy, momento: "desayuno", nombre: `Hoy en ${zona}` });
    await poner(ana, { fecha: sumarDias(hoy, -1), momento: "desayuno", nombre: `Ayer en ${zona}` });
    const nombres = (await correr(ana, "resumen_casa", { campos: ["menu"] })).menu.map((m: any) => m.nombre);
    assert.ok(nombres.includes(`Hoy en ${zona}`) && !nombres.includes(`Ayer en ${zona}`), zona);
    await correr(ana, "quitar_del_menu", { registro: alta.registro, version: alta.version, motivo: "limpio" });
  }
  await sql("update profiles set timezone = 'UTC' where user_id = $1", [ana.userId]);

  // un área hecha antes: sin la colección todo lo demás sigue y el menú dice que no está
  const admin = await base.admin();
  try {
    await admin.query("set session_replication_role = replica");
    await admin.query("update collections set key = 'menu_anterior' where id = $1", [cols.menu]);
  } finally {
    await admin.end();
  }
  const sin = await menuDe();
  assert.deepEqual([sin.menu, sin.menu_disponible], [[], false]);
  assert.ok((await resumen(ana)).super);
  assert.ok(await correr(ana, "validar_casa", {}));
  for (const t of tableros) assert.ok(await runAction(pool, registro, ana, "casa.ver_tablero_casa", { tablero: t, hoy: HOY }));
  await assert.rejects(poner(ana, { fecha: d(1), nombre: "Sin colección" }), falla("invalido", /actualizar_casa/));
  await assert.rejects(correr(beto, "actualizar_casa", { motivo: "no define" }), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  const puesta = await correr(ana, "actualizar_casa", { motivo: "poner al día" });
  assert.deepEqual(puesta.creadas, ["menu"]);
  const nueva = (await sql("select id, owner_module, module_writes_only from collections where area_id = $1 and key = 'menu'", [area]))[0];
  assert.deepEqual([nueva.owner_module, nueva.module_writes_only], ["casa", true]);
  cols.menu = nueva.id;
  // repetirla no cambia nada
  const libro = (await sql("select count(*)::int as n from ledger where area_id = $1", [area]))[0].n;
  const otra = await correr(ana, "actualizar_casa", { motivo: "otra vez" });
  assert.deepEqual([otra.creadas, otra.campos_anadidos], [[], {}]);
  assert.equal((await sql("select count(*)::int as n from ledger where area_id = $1", [area]))[0].n, libro);
  assert.equal((await menuDe()).menu_disponible, true);
  await poner(ana, { fecha: d(2), nombre: "Ya sí" });
});

test("actualizar_casa automática: «Hoy en casa» de fábrica se reemplaza dos veces; el editado se respeta; quien solo escribe datos no puede", async () => {
  const nueva = (await runAction(pool, registro, ana, "casa.crear_casa", { espacio: personal, nombre: "Casa auto", motivo: "prueba" })) as any;
  const auto = (actor: Actor, entrada: object = {}) => runAction(pool, registro, actor, "casa.actualizar_casa", { area: nueva.area, motivo: "al actualizarse", automatico: true, ...entrada }) as Promise<any>;
  const fila = async () => (await sql("select id, version, factory_version from dashboards where area_id = $1 and name = 'Hoy en casa'", [nueva.area]))[0];
  const colecciones = Object.fromEntries((await sql("select key, id from collections where area_id = $1", [nueva.area])).map((c) => [c.key, c.id]));
  const anterior = JSON.stringify(hoyEnCasaAnterior(colecciones as never, SIN_QUEHACERES[0]));
  await sql("update dashboards set definition = $2 where id = $1", [(await fila()).id, anterior]);
  assert.deepEqual((await auto(ana)).tableros_cambiados, ["Hoy en casa"]);
  const f = await fila();
  assert.equal(f.factory_version, f.version);
  // la plantilla cambia otra vez: lo que dejó la puesta al día sigue sin editar
  await sql("update dashboards set definition = jsonb_set(definition, '{bloques}', (definition -> 'bloques') - 0) where id = $1", [f.id]);
  assert.deepEqual((await auto(ana)).tableros_cambiados, ["Hoy en casa"]);
  assert.deepEqual((await auto(ana)).tableros_cambiados, []);
  // editado: se respeta
  await sql("update dashboards set definition = jsonb_set(definition, '{bloques}', (definition -> 'bloques') - 0), version = version + 1 where id = $1", [f.id]);
  const e = await auto(ana);
  assert.deepEqual([e.tableros_cambiados, e.tableros_editados], [[], ["Hoy en casa"]]);
  assert.equal((await sql("select count(*)::int as n from dashboards where area_id = $1 and name like 'Hoy en casa%'", [nueva.area]))[0].n, 1);
  await assert.rejects(auto(beto), (err) => falla("sin_permiso")(err) || falla("no_existe")(err));
});
