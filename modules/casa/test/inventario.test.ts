import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, applyChange, createCollection, createDashboard, createPool, undoBatch, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";
import { avisosCasa } from "../src/avisos.ts";

// El Inventario de Casa de punta a punta contra una base real: totales, garantía ligada sin duplicar, lo dado o vendido, papeles y
// búsqueda, permisos, la foto por el camino del ticket y lo que ningún tablero lee.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const cleo: Actor = { userId: randomUUID() };
const ajena: Actor = { userId: randomUUID() };
let area = "";
let espacio = "";
let cols: Record<string, string> = {};
const FOTO = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: object) => runAction(pool, registro, actor, `casa.${id}`, acciones.find((a) => a.id === `casa.${id}`)!.permiso === "leer" ? entrada : { motivo: "prueba", ...entrada }) as Promise<any>;
const sql = async <T = any>(texto: string, args: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, args)).rows;
  } finally {
    await admin.end();
  }
};
const poner = (actor: Actor, reg: string) => withActor(pool, actor, async (tx) => (await tx.query("select app.ticket_poner($1, 'image/jpeg', 1, 1, $2, 1000000) as r", [reg, FOTO])).rows[0].r as string);
const resumen = (actor = ana, hoy = "2026-12-22") => correr(actor, "resumen_inventario", { area, hoy });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  espacio = await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ajena, "ajena"], [beto, "beto"], [cleo, "cleo"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const hecha = await correr(ana, "crear_casa", { espacio });
  area = hecha.area;
  cols = hecha.colecciones;
  const admin = await base.admin();
  for (const [u, nivel] of [[beto, "write"], [cleo, "read"]] as const) {
    await admin.query("insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true)", [espacio, u.userId]);
    await admin.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, $4)", [area, espacio, u.userId, nivel]);
  }
  await admin.end();
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

let refri: any;
let licuadora: any;
let tele: any;

test("una Casa nueva ya trae el inventario vacío: sin cosas, sin cuartos y sin sorpresas", async () => {
  const r = await resumen();
  assert.equal(r.cosas, 0);
  assert.equal(r.total, "0.00");
  assert.deepEqual(r.cuartos, []);
  assert.deepEqual(r.lista, []);
});

test("añadir con lo mínimo (nombre y cuarto) y con todo; el total es lo que costó y lo sin precio no suma", async () => {
  refri = await correr(ana, "anadir_cosa", { area, nombre: "Refrigerador", cuarto: "Cocina", costo: "$16,000", compra_el: "2025-03-10", tienda: "Casa Hogar", serie: "RF-20-4060", garantia_meses: 24 });
  licuadora = await correr(beto, "anadir_cosa", { area, nombre: "Licuadora", cuarto: "Cocina", costo: "1000", compra_el: "2026-07-10", garantia_meses: 6 });
  tele = await correr(ana, "anadir_cosa", { area, nombre: "Televisión", cuarto: "Sala" });
  const r = await resumen();
  assert.equal(r.cosas, 3);
  assert.equal(r.total, "17000.00");
  assert.equal(r.sin_precio, 1);
  assert.deepEqual(r.cuartos.map((c: any) => [c.cuarto, c.cosas, c.total, c.sin_precio]), [["Cocina", 2, "17000.00", 0], ["Sala", 1, "0.00", 1]]);
  assert.match(r.nota_del_total, /no lo que vale hoy/);
  // la garantía es un vencimiento de Casa, una sola vez, con su fecha y su aviso
  const v = await sql("select data from records where id = $1", [refri.garantia]);
  assert.equal(v[0].data.fecha, "2027-03-10");
  assert.equal(v[0].data.tipo, "Garantía");
  assert.equal(v[0].data.aviso_dias, 30);
  assert.deepEqual(r.garantias_por_terminar.map((g: any) => g.nombre), ["Licuadora", "Refrigerador"]);
  assert.equal(r.garantias_por_terminar[0].dias, 19);
  // dinero en centavos enteros por dentro
  assert.equal((await sql("select data->>'costo' as c from records where id = $1", [refri.cosa]))[0].c, "1600000");
});

test("la regla de la base: cuarto, tipo y estado que no existen, y costo mal formado, se rechazan por cualquier vía", async () => {
  const crudo = (data: object) => withActor(pool, ana, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, app.user_id())", [espacio, area, cols.cosas, JSON.stringify(data)]));
  await assert.rejects(crudo({ nombre: "x", cuarto: "Azotea" }), /el cuarto «Azotea» no existe/);
  await assert.rejects(crudo({ nombre: "x", tipo: "Cohete" }), /el tipo «Cohete» no existe/);
  await assert.rejects(crudo({ nombre: "x", estado: "Rota" }), /el estado «Rota» no existe/);
  await assert.rejects(crudo({ nombre: "x", costo: 12.5 }), /centavos enteros/);
  await assert.rejects(crudo({ nombre: "x", costo: -1 }), /centavos enteros/);
  await assert.rejects(crudo({ nombre: "x", garantia: refri.garantia }), /ya es de otra cosa/);
});

test("ligar una garantía que ya existía no la duplica, no cambia el vencimiento, y no se liga a dos cosas", async () => {
  const antes = await correr(ana, "registrar_vencimiento", { area, concepto: "Garantía de la estufa", compra_el: "2022-05-01", garantia_meses: 36 });
  const estufa = await correr(ana, "anadir_cosa", { area, nombre: "Estufa", cuarto: "Cocina", costo: "8000", compra_el: "2022-05-01" });
  const propuestas = (await resumen()).ligas_propuestas;
  assert.deepEqual(propuestas.map((p: any) => [p.nombre, p.vencimiento]), [["Estufa", antes.vencimiento]], "solo propone");
  const nVenc = async () => Number((await sql("select count(*) as n from records where collection_id = $1 and not archived", [cols.vencimientos]))[0].n);
  const hay = await nVenc();
  const datosAntes = (await sql("select version, data from records where id = $1", [antes.vencimiento]))[0];
  await correr(ana, "ligar_garantia", { area, cosa: estufa.cosa, version: estufa.version, vencimiento: antes.vencimiento });
  assert.equal(await nVenc(), hay, "no se creó otro vencimiento");
  assert.deepEqual((await sql("select version, data from records where id = $1", [antes.vencimiento]))[0], datosAntes, "el vencimiento quedó intacto");
  assert.deepEqual((await resumen()).ligas_propuestas, []);
  const ficha = await correr(ana, "ver_cosa", { area, cosa: "Estufa", hoy: "2026-12-22" });
  assert.equal(ficha.garantia.estado, "vencida");
  assert.equal(ficha.garantia.hasta, "2025-05-01");
  assert.equal(ficha.garantia.meses, 36);
  await assert.rejects(correr(ana, "ligar_garantia", { area, cosa: "Televisión", version: tele.version, vencimiento: antes.vencimiento }), falla("repetido"));
  await assert.rejects(correr(ana, "ligar_garantia", { area, cosa: "Televisión", version: tele.version, vencimiento: randomUUID() }), falla("no_existe"));
});

test("corregir la garantía de una cosa cambia el vencimiento ligado y no crea otro; por fecha también", async () => {
  const antes = Number((await sql("select count(*) as n from records where collection_id = $1 and not archived", [cols.vencimientos]))[0].n);
  const l = await correr(ana, "ver_cosa", { area, cosa: "Licuadora", hoy: "2026-12-22" });
  await correr(ana, "cambiar_cosa", { area, cosa: "Licuadora", version: l.cosa.version, garantia_meses: 7 });
  assert.equal((await correr(ana, "ver_cosa", { area, cosa: "Licuadora", hoy: "2026-12-22" })).garantia.hasta, "2027-02-10");
  const l2 = await correr(ana, "ver_cosa", { area, cosa: "Licuadora", hoy: "2026-12-22" });
  await correr(ana, "cambiar_cosa", { area, cosa: "Licuadora", version: l2.cosa.version, garantia_hasta: "2027-02-01" });
  const l3 = await correr(ana, "ver_cosa", { area, cosa: "Licuadora", hoy: "2026-12-22" });
  assert.equal(l3.garantia.hasta, "2027-02-01");
  assert.equal(Number((await sql("select count(*) as n from records where collection_id = $1 and not archived", [cols.vencimientos]))[0].n), antes);
  await assert.rejects(correr(ana, "cambiar_cosa", { area, cosa: "Licuadora", version: l3.cosa.version, garantia_hasta: "2027-02-01", garantia_meses: 3 }), falla("invalido"));
  // una garantía por meses sin fecha de compra no se adivina
  await assert.rejects(correr(ana, "anadir_cosa", { area, nombre: "Sin fecha", cuarto: "Sala", garantia_meses: 12 }), falla("invalido"));
  await correr(ana, "anadir_cosa", { area, nombre: "Plancha", cuarto: "Lavandería", garantia_hasta: "2027-06-30" });
});

test("el aviso de una garantía sale una vez, del vencimiento ligado: ligarla o crearla desde la cosa no lo duplica", async () => {
  const avisos = (hoy: string) => withActor(pool, ana, (tx) => avisosCasa.hoy({ tx, userId: ana.userId, area, hoy })).then((l) => l.filter((p) => p.tipo === "casa_vence"));
  const dia = await avisos("2027-03-09");
  assert.deepEqual(dia.filter((p) => p.clave === `casa:vence:${refri.garantia}:2027-03-10`).length, 1, "la garantía del refrigerador avisa una vez");
  assert.equal(dia.filter((p) => /Garantía: Refrigerador/.test(p.texto)).length, 1);
  assert.equal((await avisos("2027-03-09")).length, dia.length, "pedirlo otra vez no suma avisos");
  // la estufa, ligada a una garantía que ya existía: un solo aviso, el del vencimiento de siempre
  const estufa = (await avisos("2025-04-30")).filter((p) => /estufa/i.test(p.texto));
  assert.equal(estufa.length, 1);
});

test("dar o vender una cosa no la borra: sale del total y queda en lo que salió; se puede devolver", async () => {
  const antes = await resumen();
  const t = antes.lista.find((c: any) => c.nombre === "Televisión");
  const r = await correr(ana, "sacar_cosa", { area, cosa: t.cosa, version: t.version, como: "vendida", precio: "500" });
  assert.equal(r.estado, "Vendida");
  const durante = await resumen();
  assert.equal(durante.cosas, antes.cosas - 1);
  assert.deepEqual(durante.salieron.map((c: any) => [c.nombre, c.estado, c.vendida_en]), [["Televisión", "Vendida", "500.00"]]);
  assert.ok(durante.cuartos.every((c: any) => c.cuarto !== "Sala"), "Sala ya no tiene cosas ni quehaceres");
  await assert.rejects(correr(ana, "sacar_cosa", { area, cosa: t.cosa, version: r.version, como: "dada", precio: "5" }), falla("invalido"));
  await correr(ana, "sacar_cosa", { area, cosa: t.cosa, version: r.version, como: "la_tengo" });
  const despues = await resumen();
  assert.equal(despues.cosas, antes.cosas);
  assert.deepEqual(despues.salieron, []);
});

test("quitar una cosa anotada por error: la archiva con sus papeles y arreglos, suelta lo ligado sin borrarlo y se deshace", async () => {
  const c = await correr(ana, "anadir_cosa", { area, nombre: "Bicicleta de prueba", cuarto: "Patio", costo: "2000", compra_el: "2026-01-10", garantia_meses: 12 });
  assert.equal((await correr(ana, "ver_cosa", { area, cosa: c.cosa })).cosa.dibujo, "Bicicleta");
  assert.equal((await sql("select data->>'tipo' as t from records where id = $1", [c.cosa]))[0].t, "Bicicleta", "el tipo se elige por la palabra del nombre");
  const q = await correr(ana, "definir_quehacer", { area, tarea: "Engrasar la cadena", cada_dias: 90, proxima: "2027-03-01" });
  await correr(ana, "ligar_quehacer", { area, cosa: c.cosa, quehacer: q.quehacer });
  const papel = await correr(ana, "anadir_papel", { area, cosa: c.cosa, tipo: "Recibo", texto: "bicicleta" });
  await correr(ana, "anotar_arreglo", { area, cosa: c.cosa, que: "Cambiar llanta", costo: "100" });
  const antes = (await resumen()).cosas;
  const r = await correr(beto, "quitar_cosa", { area, cosa: c.cosa, version: c.version });
  assert.deepEqual([r.papeles, r.arreglos, r.quehaceres_sueltos], [1, 1, 1]);
  assert.equal((await resumen()).cosas, antes - 1);
  const vivo = async (id: string) => (await sql("select archived from records where id = $1", [id]))[0].archived === false;
  assert.equal(await vivo(c.cosa), false);
  assert.equal(await vivo(papel.papel), false);
  assert.equal(await vivo(c.garantia), true, "la garantía no se borra");
  assert.equal(await vivo(q.quehacer), true, "ni el quehacer");
  assert.equal((await sql("select data->>'cosa' as c from records where id = $1", [q.quehacer]))[0].c, null);
  await assert.rejects(correr(cleo, "quitar_cosa", { area, cosa: c.cosa, version: c.version }), falla("sin_permiso"));
  await withActor(pool, ana, (tx) => undoBatch(tx, r.lote, "se deshace"));
  assert.equal(await vivo(c.cosa), true);
  assert.equal(await vivo(papel.papel), true);
  assert.equal((await resumen()).cosas, antes);
});

test("papeles: cada uno es su registro, se buscan por lo que dicen, y el mantenimiento suma a lo gastado", async () => {
  const c = await correr(ana, "ver_cosa", { area, cosa: "Refrigerador", hoy: "2026-12-22" });
  const recibo = await correr(ana, "anadir_papel", { area, cosa: c.cosa.cosa, tipo: "Recibo", fecha: "2025-03-10", texto: "Refrigerador de acero RF 20, Casa Hogar" });
  await correr(beto, "anadir_papel", { area, cosa: c.cosa.cosa, tipo: "Manual", enlace: "https://marca.example/manual" });
  await assert.rejects(correr(ana, "anadir_papel", { area, cosa: c.cosa.cosa, tipo: "Manual", enlace: "javascript:alert(1)" }), (e) => e instanceof DomainError || e instanceof Error);
  const q = await correr(ana, "definir_quehacer", { area, tarea: "Cambiar el filtro de agua", cada_dias: 180, proxima: "2027-03-15" });
  await correr(ana, "anotar_arreglo", { area, cosa: c.cosa.cosa, que: "Cambiar el filtro de agua", costo: "500", fecha: "2026-09-15", quehacer: "Cambiar el filtro de agua" });
  await correr(ana, "ligar_quehacer", { area, cosa: c.cosa.cosa, quehacer: q.quehacer });
  const f = await correr(ana, "ver_cosa", { area, cosa: c.cosa.cosa, hoy: "2026-12-22" });
  assert.deepEqual(f.papeles.map((x: any) => x.tipo).sort(), ["Manual", "Recibo"]);
  assert.equal(f.gastado.total, "16500.00");
  assert.equal(f.gastado.arreglos, "500.00");
  assert.equal(f.uso.texto, "1 año y 9 meses");
  assert.equal(f.por_mes, "785.71");
  assert.deepEqual(f.mantenimiento.map((m: any) => [m.que, m.costo, m.sigue]), [["Cambiar el filtro de agua", "500.00", "2027-03-15"]]);
  assert.equal(f.cosa.serie_termina_en, "4060");
  assert.equal(f.compartida, true, "la Casa tiene más de una persona con acceso");
  const hallazgos = (await correr(ana, "buscar_inventario", { area, texto: "ACERO" })).hallazgos;
  assert.deepEqual(hallazgos.map((h: any) => [h.tipo, h.titulo]), [["papel", "Recibo de Refrigerador"]]);
  assert.equal((await correr(ana, "buscar_inventario", { area, texto: "manual" })).hallazgos.length, 1);
  assert.deepEqual((await correr(ana, "buscar_inventario", { area, texto: "nada de nada" })).hallazgos, []);
  const r = await resumen();
  assert.ok(!r.por_completar.sin_recibo.some((x: any) => x.nombre === "Refrigerador"));
  assert.ok(r.por_completar.sin_recibo.some((x: any) => x.nombre === "Licuadora"));
  await correr(ana, "quitar_papel", { area, papel: recibo.papel, version: recibo.version });
  assert.equal((await correr(ana, "ver_cosa", { area, cosa: c.cosa.cosa })).papeles.length, 1);
});

test("permisos: quien solo lee ve todo y no escribe; quien no tiene la Casa no ve ni sabe que existe", async () => {
  const c = await correr(ana, "ver_cosa", { area, cosa: "Refrigerador" });
  assert.equal((await resumen(cleo)).cosas, (await resumen(ana)).cosas);
  assert.equal((await correr(cleo, "ver_cosa", { area, cosa: "Refrigerador" })).cosa.serie, "RF-20-4060", "la serie la ve quien ve la Casa");
  for (const [id, e] of [["anadir_cosa", { nombre: "X", cuarto: "Sala" }], ["cambiar_cosa", { cosa: c.cosa.cosa, version: c.cosa.version, nota: "x" }], ["anadir_papel", { cosa: c.cosa.cosa, tipo: "Recibo" }]] as const) {
    await assert.rejects(correr(cleo, id, { area, ...e }), falla("sin_permiso"), id);
    await assert.rejects(correr(ajena, id, { area, ...e }), (er) => falla("sin_permiso")(er) || falla("no_existe")(er), id);
  }
  await assert.rejects(resumen(ajena), (er) => falla("sin_permiso")(er) || falla("no_existe")(er));
  await assert.rejects(correr(ajena, "exportar_inventario", { area }), (er) => falla("sin_permiso")(er) || falla("no_existe")(er));
});

test("la foto de una cosa y de un papel va por el camino del ticket: la pone quien escribe, la ve quien lee, ninguna llave, ningún extraño", async () => {
  const c = await correr(ana, "ver_cosa", { area, cosa: "Refrigerador" });
  const papel = c.papeles[0].papel;
  assert.equal(await poner(ana, c.cosa.cosa), "ok");
  assert.equal(await poner(beto, papel), "ok");
  assert.equal(await poner(cleo, c.cosa.cosa), "sin_permiso");
  assert.equal(await poner(ajena, c.cosa.cosa), "no_existe");
  // una llave de agente nunca sube ni baja fotos
  const llave = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'k', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'define')", [k, area, espacio]);
    return { userId: ana.userId, keyId: k as string };
  });
  await assert.rejects(poner(llave, c.cosa.cosa), /sin actor/);
  const ver = (a: Actor, reg: string) => withActor(pool, a, async (tx) => (await tx.query("select * from app.ticket_de($1)", [reg])).rows);
  assert.equal((await ver(cleo, c.cosa.cosa)).length, 1);
  assert.equal((await ver(ajena, c.cosa.cosa)).length, 0, "un extraño no recibe ni un byte");
  assert.equal((await ver(ajena, papel)).length, 0);
  // los datos de la lista saben qué tiene foto
  const lista = (await resumen()).lista;
  assert.equal(lista.find((x: any) => x.nombre === "Refrigerador").con_foto, true);
  assert.equal(lista.find((x: any) => x.nombre === "Licuadora").con_foto, false);
  // una cosa dada de baja (archivada) o una colección ajena no admiten foto
  const toma = (await correr(ana, "anadir_al_super", { area, cosa: "Pan" })).registro;
  assert.equal(await poner(ana, toma), "no_existe");
  // sin cuarto de la persona: el espacio de fotos ya cuenta esta
  assert.equal((await withActor(pool, ana, (tx) => tx.query("select count(*)::int as n from app.fotos_de_persona()"))).rows[0].n, 1);
});

test("ningún tablero (enlace, widget o tablero compartido) lee cosas, papeles ni mantenimiento", async () => {
  const definicion = validateDashboard({ bloques: [{ id: "cosas", tipo: "lista", ancho: 12, opciones: { titulo: "Todo", coleccion: cols.cosas, campos: ["nombre", "serie"], limite: 20 } }, { id: "papeles", tipo: "lista", ancho: 12, opciones: { titulo: "Papeles", coleccion: cols.papeles, campos: ["texto"], limite: 20 } }] } as never);
  const t = await withActor(pool, ana, (tx) => createDashboard(tx, { areaId: area, name: "Mío", definition: definicion, reason: "prueba" }));
  const r = await runAction(pool, registro, cleo, "casa.ver_tablero_casa", { tablero: t.id });
  const texto = JSON.stringify(r);
  assert.ok(!texto.includes("RF-20-4060"), "la serie no sale en un tablero");
  assert.ok(!texto.includes("Casa Hogar"), "ni lo que dice un papel");
});

test("descargar la lista: CSV con BOM, sin fórmulas, con lo dado y lo vendido", async () => {
  const c = await correr(ana, "anadir_cosa", { area, nombre: "=HIPERVINCULO(\"x\")", cuarto: "Otro", costo: "10", tienda: "+52 tienda, \"la buena\"" });
  const r = await correr(ana, "exportar_inventario", { area });
  assert.ok(r.csv.startsWith("\uFEFFCosa,Cuarto,Tipo,Costo,Moneda"));
  assert.match(r.archivo, /^inventario-\d{4}-\d{2}-\d{2}\.csv$/);
  const lineas = r.csv.split("\r\n");
  assert.ok(lineas.some((l: string) => l.startsWith("\"'=HIPERVINCULO")), "una fórmula lleva comilla");
  assert.ok(lineas.some((l: string) => l.includes("\"'+52 tienda, \"\"la buena\"\"\"")), "y el texto con comillas y comas se escapa");
  assert.ok(r.csv.includes("Refrigerador,Cocina,Refrigerador,16000.00,MXN,2025-03-10,Casa Hogar,,RF-20-4060,2027-03-10,No,500.00,Tengo"), "el recibo se quitó, el filtro cuenta");
  assert.equal(r.cosas, (await resumen()).cosas + 0);
  await correr(ana, "sacar_cosa", { area, cosa: c.cosa, version: c.version, como: "dada" });
  assert.ok((await correr(ana, "exportar_inventario", { area })).csv.includes(",Dada,"));
});

test("de Por comprar: lo comprado se trae una vez, con sus datos, sin tocar el deseo; lo no comprado no", async () => {
  const wsDeseados = await sql("insert into areas (workspace_id, module, name) values ($1, 'deseados', 'Por comprar') returning id", [espacio]);
  const areaD = wsDeseados[0].id as string;
  const col = await withActor(pool, ana, (tx) => createCollection(tx, { areaId: areaD, key: "deseados", name: "Por comprar", schema: { campos: { cosa: { tipo: "texto", etiqueta: "Cosa" }, precio: { tipo: "dinero", etiqueta: "Precio", moneda: "MXN" }, precio_pagado: { tipo: "dinero", etiqueta: "Pagado", moneda: "MXN" }, tienda: { tipo: "texto", etiqueta: "Tienda" }, estado: { tipo: "texto", etiqueta: "Estado" }, comprado: { tipo: "booleano", etiqueta: "Comprado" }, comprado_el: { tipo: "fecha", etiqueta: "Comprado el" } }, orden: ["cosa", "precio", "precio_pagado", "tienda", "estado", "comprado", "comprado_el"] }, reason: "prueba", ownerModule: "deseados" } as never));
  const nuevo = (data: object) => sql("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5) returning id", [espacio, areaD, col.id, JSON.stringify(data), ana.userId]).then((r) => r[0].id as string);
  const comprado = await nuevo({ cosa: "Audífonos", precio: 120_000, precio_pagado: 99_900, tienda: "Tienda Uno", estado: "Comprado", comprado: true, comprado_el: "2026-11-20" });
  await nuevo({ cosa: "Bocina", precio: 50_000, estado: "Deseado", comprado: false });
  const lista = (await correr(ana, "deseados_por_traer", { area })).deseados;
  assert.deepEqual(lista.map((d: any) => [d.cosa, d.costo, d.comprado_el, d.tienda]), [["Audífonos", "999.00", "2026-11-20", "Tienda Uno"]]);
  assert.deepEqual((await correr(ajena, "deseados_por_traer", { area }).catch(() => ({ deseados: [] }))).deseados, []);
  const hecho = await correr(ana, "traer_deseado", { area, deseado: comprado, cuarto: "Estudio".replace("Estudio", "Sala") });
  const ficha = await correr(ana, "ver_cosa", { area, cosa: hecho.cosa });
  assert.deepEqual([ficha.cosa.nombre, ficha.cosa.costo, ficha.cosa.compra_el, ficha.cosa.tienda, ficha.cosa.de_deseados], ["Audífonos", "999.00", "2026-11-20", "Tienda Uno", true]);
  assert.deepEqual((await correr(ana, "deseados_por_traer", { area })).deseados, []);
  await assert.rejects(correr(ana, "traer_deseado", { area, deseado: comprado, cuarto: "Sala" }), falla("no_existe"));
  assert.equal((await sql("select data->>'estado' as e from records where id = $1", [comprado]))[0].e, "Comprado", "Por comprar no se tocó");
});

test("un área hecha antes: todo lo demás sigue, el inventario dice que falta ponerla al día, y «actualizar_casa» crea lo que falta", async () => {
  const admin = await base.admin();
  try {
    await admin.query("set session_replication_role = replica");
    for (const k of ["cosas", "papeles", "arreglos"]) await admin.query("update collections set key = $2 where area_id = $1 and key = $3", [area, `${k}_anterior`, k]);
    await admin.query("update collections set schema = jsonb_set(schema, '{campos}', (schema->'campos') - 'cosa') where id = $1", [cols.quehaceres]);
  } finally {
    await admin.end();
  }
  await assert.rejects(resumen(), (e) => falla("invalido")(e) && /actualizar_casa/.test((e as Error).message));
  assert.ok(await correr(ana, "resumen_casa", { area }));
  await assert.rejects(correr(beto, "actualizar_casa", { area }), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  const puesta = await correr(ana, "actualizar_casa", { area });
  assert.deepEqual(puesta.creadas, ["cosas", "papeles", "arreglos"]);
  assert.deepEqual(puesta.campos_anadidos.quehaceres, ["cosa"]);
  assert.equal((await resumen()).cosas, 0, "las colecciones nuevas empiezan vacías: lo de antes quedó donde estaba");
  assert.deepEqual((await correr(ana, "actualizar_casa", { area })).creadas, []);
});
