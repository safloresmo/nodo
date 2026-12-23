import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, undoBatch, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type Example, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones, guiaViajes, modulo } from "../src/index.ts";
import { avisosViajes } from "../src/avisos.ts";

// Viajes con Postgres real: permisos por nivel, área ajena, compartir, ensayo, dinero en centavos sin mezclar monedas, el cruce con
// Documentos (solo los de la propia persona) y las reglas de la base por cualquier vía de escritura. Cifras inventadas y redondas.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const ajena: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";
let cols: Record<string, string> = {};
let tableros: string[] = [];
let lector: Actor;
let escritor: Actor;
let ids: Example;

const motivo = "preparo la prueba";
const HOY = "2027-02-01";
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const correr = (actor: Actor, id: string, entrada: unknown = {}) => runAction(pool, registro, actor, id.includes(".") ? id : `viajes.${id}`, id.includes(".") ? entrada : { area, ...(entrada as object) }) as Promise<any>;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const resumen = (extra: object = {}, actor: Actor = ana) => correr(actor, "resumen_viajes", { hoy: HOY, ...extra });
const viaje = (r: any, destino: string) => r.viajes.find((v: any) => v.destino === destino);
const estado = () => sql("select (select count(*) from ledger where area_id = $1) as libro, (select count(*) from records where area_id = $1) as registros, (select coalesce(sum(version), 0) from records where area_id = $1) as v", [area]);
const documento = (actor: Actor, tipo: string, vence: string, nombre = tipo) => withActor(pool, actor, (tx) => tx.query("insert into documents (user_id, kind, name, expires_on) values (app.user_id(), $1, $2, $3)", [tipo, nombre, vence]));

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    await tx.query("select app.register_user($1, 'ajena', 'Ajena')", [ajena.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const nueva = await correr(ana, "viajes.crear_viajes", { espacio, nombre: "Viajes", motivo });
  area = nueva.area;
  cols = nueva.colecciones;
  tableros = nueva.tableros;
  const llave = (nivel: "read" | "write") =>
    withActor(pool, ana, async (tx) => {
      const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, nivel, randomUUID()])).rows[0].id;
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
      return { userId: ana.userId, keyId: k as string };
    });
  lector = await llave("read");
  escritor = await llave("write");
  await correr(ana, "definir_viaje", { destino: "Lisboa", pais: "Portugal", salida: "2027-02-10", regreso: "2027-02-15", tipo_destino: "Pueblo", moneda: "MXN", presupuesto: "12000.00", motivo });
  ids = { espacio, area, coleccion: cols.viajes!, registro: randomUUID(), version: 1, renglon: randomUUID(), lote: randomUUID(), tablero: tableros[0]!, invitacion: randomUUID() };
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("el contrato: descripción, ejemplo válido, motivo, ensayo y marcas para llaves", () => {
  for (const a of acciones) {
    assert.ok(a.descripcion.trim().length > 20, a.id);
    assert.ok(["leer", "datos", "definicion"].includes(a.permiso), a.id);
    assert.ok(a.entrada.safeParse(a.ejemplo(ids)).success, `el ejemplo de ${a.id} no pasa su entrada`);
    assert.ok(a.area || a.espacio, a.id);
    assert.match(a.id, /^viajes\./);
  }
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    const { motivo: m, ...sin } = a.ejemplo(ids) as { motivo?: string };
    assert.ok(m, a.id);
    assert.equal(a.entrada.safeParse(sin).success, false, `${a.id} escribe sin motivo`);
    assert.equal(a.entrada.safeParse({ ...sin, motivo: "  " }).success, false, a.id);
  }
  assert.deepEqual(acciones.filter((a) => a.agentes === false).map((a) => a.id).sort(), ["viajes.actualizar_viajes", "viajes.crear_viajes"]);
  assert.deepEqual(acciones.filter((a) => a.permiso === "leer").map((a) => a.id).sort(), ["viajes.ficha_viaje", "viajes.resumen_viajes"]);
  for (const a of acciones.filter((x) => x.permiso === "datos")) assert.ok(a.prueba === true && "prueba" in (a.entrada as any).shape, `${a.id} debe admitir «prueba»`);
  assert.deepEqual(acciones.filter((a) => a.confirmar).map((a) => a.id), []);
  assert.deepEqual(modulo.acciones, acciones);
  assert.ok(guiaViajes.includes("Documentos") && guiaViajes.includes("Finanzas"));
});

test("crear_viajes: cuatro colecciones del módulo y dos tableros válidos", async () => {
  assert.deepEqual(Object.keys(cols).sort(), ["equipaje", "gastos", "itinerario", "viajes"]);
  assert.equal(tableros.length, 2);
  const filas = await sql("select key, owner_module from collections where area_id = $1 and key <> 'notas'", [area]);
  assert.ok(filas.length === 4 && filas.every((f) => f.owner_module === "viajes"));
});

test("permisos por nivel: la lectura lee y no escribe; crear y poner al día son de personas; el área ajena no existe", async () => {
  const antes = await estado();
  assert.ok((await correr(lector, "resumen_viajes", { hoy: HOY })).viajes.length === 1);
  for (const a of acciones.filter((x) => x.permiso !== "leer")) {
    await assert.rejects(correr(lector, a.id, a.ejemplo(ids)), falla("sin_permiso"), a.id);
    await assert.rejects(correr(ajena, a.id, a.ejemplo(ids)), (e) => falla("sin_permiso")(e) || falla("no_existe")(e), a.id);
  }
  await assert.rejects(correr(ajena, "resumen_viajes", {}), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  for (const id of ["viajes.crear_viajes", "viajes.actualizar_viajes"]) await assert.rejects(correr(escritor, id, acciones.find((a) => a.id === id)!.ejemplo(ids)), (e) => falla("sin_permiso")(e) || /persona|llave/i.test((e as Error).message), id);
  assert.deepEqual(await estado(), antes);
  assert.ok((await correr(escritor, "anotar_gasto", { viaje: "Lisboa", concepto: "Café", monto: "10.00", fecha: "2027-02-10", motivo })).gasto);
});

test("compartir: quien solo lee ve el área sin escribir, quien escribe anota, y los documentos son de cada quien", async () => {
  await sql("with m as (insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true) on conflict do nothing) insert into area_grants (area_id, workspace_id, user_id, level) values ($3, $1, $2, 'read')", [espacio, beto.userId, area]);
  await documento(ana, "pasaporte", "2027-02-12", "Pasaporte de Ana");
  const deBeto = await resumen({}, beto);
  assert.equal(viaje(deBeto, "Lisboa").destino, "Lisboa");
  assert.deepEqual(viaje(deBeto, "Lisboa").falta.filter((f: any) => f.tipo === "documento"), [], "el pasaporte de Ana no le dice nada a Beto");
  assert.equal(JSON.stringify(deBeto).includes("Pasaporte de Ana"), false);
  await assert.rejects(correr(beto, "anotar_gasto", { viaje: "Lisboa", concepto: "Taxi", monto: "50.00", motivo }), falla("sin_permiso"));
  await sql("update area_grants set level = 'write' where area_id = $1 and user_id = $2", [area, beto.userId]);
  assert.ok((await correr(beto, "anotar_gasto", { viaje: "Lisboa", concepto: "Taxi", monto: "50.00", fecha: "2027-02-11", motivo })).gasto);
  await documento(beto, "visa", "2027-02-14", "Visa de Beto");
  const ambos = JSON.stringify([await resumen({}, beto), await resumen({}, ana)]);
  assert.ok(ambos.includes("Tu visa vence el 14 de febrero de 2027") && ambos.includes("Tu pasaporte vence el 12 de febrero de 2027"));
  const deAna = viaje(await resumen({}, ana), "Lisboa").falta.filter((f: any) => f.tipo === "documento");
  assert.deepEqual(deAna.map((f: any) => f.texto.slice(0, 12)), ["Tu pasaporte"], "Ana no ve la visa de Beto");
  assert.equal(deAna[0].enlace, "/documentos");
});

test("el cruce con Documentos: antes del regreso, menos de 6 meses, vigente, y una llave nunca los lee", async () => {
  await sql("delete from documents");
  await documento(ana, "pasaporte", "2027-08-10");
  const menos = viaje(await resumen(), "Lisboa").falta.find((f: any) => f.tipo === "documento");
  assert.match(menos.texto, /menos de 6 meses/);
  assert.match(menos.texto, /Hay países que piden 6 meses/);
  assert.equal(/requisito|obligatorio/i.test(menos.texto), false, "no afirma requisitos de ningún país");
  await sql("delete from documents");
  await documento(ana, "pasaporte", "2028-06-01");
  assert.deepEqual(viaje(await resumen(), "Lisboa").falta.filter((f: any) => f.tipo === "documento"), []);
  await sql("delete from documents");
  await documento(ana, "pasaporte", "2027-02-12");
  assert.match(viaje(await resumen(), "Lisboa").falta.find((f: any) => f.tipo === "documento").texto, /antes de que regreses/);
  const conLlave = await resumen({}, lector);
  assert.equal(conLlave.documentos_revisados, false);
  assert.deepEqual(viaje(conLlave, "Lisboa").falta.filter((f: any) => f.tipo === "documento"), []);
  assert.equal(JSON.stringify(conLlave).includes("pasaporte"), false);
  await sql("delete from documents");
});

test("definir_viaje: sin fechas es soñado, no se duplica, el regreso no va antes, y el ensayo no deja nada", async () => {
  const antes = await estado();
  const e = await correr(ana, "definir_viaje", { destino: "Japón", motivo, prueba: true });
  assert.equal(e.prueba, true);
  assert.deepEqual(await estado(), antes);
  const j = await correr(ana, "definir_viaje", { destino: "Japón", motivo });
  assert.equal(j.creado, true);
  assert.equal((await sql("select data from records where id = $1", [j.viaje]))[0].data.estado, "Soñado");
  const otra = await correr(ana, "definir_viaje", { destino: "japon", motivo });
  assert.deepEqual([otra.repetido, otra.viaje], [true, j.viaje]);
  const r = await resumen();
  assert.deepEqual([viaje(r, "Japón").fase, viaje(r, "Japón").dias_para_salir], ["sonado", null]);
  await assert.rejects(correr(ana, "definir_viaje", { destino: "Mal", salida: "2027-03-10", regreso: "2027-03-01", motivo }), falla("invalido", /regreso/));
  await assert.rejects(correr(ana, "definir_viaje", { viaje: "Japón", presupuesto: "abc", motivo }), falla("invalido"));
  const c = await correr(ana, "definir_viaje", { viaje: "Japón", salida: "2027-04-01", regreso: "2027-04-09", motivo });
  assert.deepEqual(c.cambios.sort(), ["regreso", "salida"]);
  assert.equal(viaje(await resumen(), "Japón").dias_de_viaje, 9);
  await correr(ana, "archivar_viaje", { viaje: "Japón", motivo });
});

test("el itinerario: la parada dentro de las fechas, sin repetirse, y lo de hoy sale en el resumen", async () => {
  const p = await correr(ana, "anotar_itinerario", { viaje: "Lisboa", dia: "2027-02-10", hora: "09:30", que: "Vuelo a Lisboa", tipo: "vuelo", motivo });
  assert.equal(p.creado, true);
  const otra = await correr(ana, "anotar_itinerario", { viaje: "Lisboa", dia: "2027-02-10", hora: "09:30", que: "vuelo a lisboa", motivo });
  assert.deepEqual([otra.repetido, otra.parada], [true, p.parada]);
  await assert.rejects(correr(ana, "anotar_itinerario", { viaje: "Lisboa", dia: "2027-03-01", que: "Fuera", motivo }), falla("invalido", /fuera del viaje/));
  await assert.rejects(correr(ana, "anotar_itinerario", { viaje: "Lisboa", dia: "2027-02-11", hora: "9am", que: "Mal", motivo }), falla("invalido"));
  await assert.rejects(correr(ana, "anotar_itinerario", { viaje: "Lisboa", dia: "2027-02-11", que: "Enlace", enlace: "http://x.mx", motivo }), falla("invalido"));
  const sinClave = viaje(await resumen(), "Lisboa").falta.find((f: any) => f.tipo === "reserva");
  assert.match(sinClave.texto, /Vuelo a Lisboa/);
  await correr(ana, "anotar_itinerario", { viaje: "Lisboa", parada: p.parada, clave: "ABC123", costo: "3500.00", motivo });
  assert.equal(viaje(await resumen(), "Lisboa").falta.some((f: any) => f.tipo === "reserva"), false);
  assert.deepEqual(viaje(await resumen({ hoy: "2027-02-10" }), "Lisboa").hoy_en_itinerario.map((x: any) => [x.hora, x.que]), [["09:30", "Vuelo a Lisboa"]]);
  assert.equal(viaje(await resumen({ hoy: "2027-02-10" }), "Lisboa").fase, "en_curso");
});

test("la maleta: la lista sugerida es corta, fija y no se repite; marcar llena la maleta", async () => {
  const a = await correr(ana, "anadir_equipaje", { viaje: "Lisboa", sugerida: true, motivo });
  assert.ok(a.anadidas.length >= 8 && a.anadidas.length <= 14, `${a.anadidas.length} cosas`);
  const camisetas = (await sql("select data from records where collection_id = $1 and data ->> 'cosa' = 'Camisetas'", [cols.equipaje]))[0].data;
  assert.equal(camisetas.cantidad, 6, "seis días de viaje, seis camisetas");
  assert.ok(await sql("select 1 from records where collection_id = $1 and data ->> 'cosa' = 'Zapatos cómodos'", [cols.equipaje]), "es de pueblo");
  const otra = await correr(ana, "anadir_equipaje", { viaje: "Lisboa", sugerida: true, cosas: [{ cosa: "Libro", categoria: "Otro" }], motivo });
  assert.deepEqual(otra.anadidas.map((x: any) => x.nombre), ["Libro"]);
  assert.equal(otra.ya_estaban.length, a.anadidas.length);
  await assert.rejects(correr(ana, "anadir_equipaje", { viaje: "Lisboa", motivo }), falla("invalido"));
  const m0 = viaje(await resumen(), "Lisboa").maleta;
  assert.deepEqual([m0.empacado, m0.falta], [0, m0.total]);
  await correr(ana, "marcar_equipaje", { viaje: "Lisboa", cosas: ["Libro", "Camisetas"], motivo });
  assert.equal(viaje(await resumen(), "Lisboa").maleta.empacado, 2);
  const todas = await correr(ana, "marcar_equipaje", { viaje: "Lisboa", todas: true, motivo });
  assert.equal(todas.sin_cambio, 2);
  assert.equal(viaje(await resumen(), "Lisboa").maleta.falta, 0);
  await assert.rejects(correr(ana, "marcar_equipaje", { viaje: "Lisboa", cosas: ["no existe"], motivo }), falla("no_existe"));
});

test("el presupuesto: centavos exactos, por categoría, y las monedas distintas no se suman", async () => {
  const g = await correr(ana, "anotar_gasto", { viaje: "Lisboa", concepto: "Hotel", categoria: "Hospedaje", monto: "4500.50", fecha: "2027-02-10", motivo });
  assert.deepEqual([g.monto, g.moneda, g.repetido], ["4500.50", "MXN", false]);
  assert.equal(g.gasto_sugerido.huella, `viajes|gasto|${g.gasto}`);
  await correr(ana, "anotar_gasto", { viaje: "Lisboa", concepto: "Souvenir", categoria: "Compras", monto: "20.00", moneda: "USD", fecha: "2027-02-12", motivo });
  const p = viaje(await resumen(), "Lisboa").presupuesto;
  assert.deepEqual([p.presupuesto, p.gastado, p.queda], ["12000.00", "4560.50", "7439.50"], "10 + 50 + 4500.50 pesos; los dólares aparte");
  assert.deepEqual(p.por_categoria, [{ categoria: "Hospedaje", monto: "4500.50" }, { categoria: "Otro", monto: "60.00" }]);
  assert.deepEqual(p.otras_monedas, [{ moneda: "USD", monto: "20.00" }]);
  await assert.rejects(correr(ana, "anotar_gasto", { viaje: "Lisboa", concepto: "Nada", monto: "0", motivo }), falla("invalido"));
  await assert.rejects(correr(ana, "anotar_gasto", { viaje: "Lisboa", concepto: "Raro", monto: "doce", motivo }), falla("invalido"));
  await assert.rejects(correr(ana, "definir_viaje", { viaje: "Lisboa", moneda: "USD", motivo }), falla("invalido", /moneda no cambia/));
});

test("las reglas de la base valen para cualquier vía de escritura", async () => {
  const escribe = (clave: string, data: object) => sql("insert into records (collection_id, area_id, workspace_id, data, created_by) select $1, $2, workspace_id, $3::jsonb, $4 from areas where id = $2", [cols[clave], area, JSON.stringify(data), ana.userId]);
  const v = (await sql("select id from records where collection_id = $1 and not archived limit 1", [cols.viajes]))[0].id;
  await assert.rejects(escribe("gastos", { viaje: v, concepto: "x", categoria: "Otro", monto: 12.5, moneda: "MXN", fecha: HOY }), /entero de centavos/);
  await assert.rejects(escribe("gastos", { viaje: v, concepto: "x", categoria: "Otro", monto: 100, moneda: "EUR", fecha: HOY }), /no existe/);
  await assert.rejects(escribe("gastos", { viaje: v, concepto: "x", categoria: "Lujo", monto: 100, moneda: "MXN", fecha: HOY }), /no existe/);
  await assert.rejects(escribe("itinerario", { viaje: v, dia: "2027-03-30", que: "x", tipo: "otro", moneda: "MXN" }), /después de que termina/);
  await assert.rejects(escribe("itinerario", { viaje: v, dia: "2027-02-11", que: "x", tipo: "teletransporte", moneda: "MXN" }), /no existe/);
  await assert.rejects(escribe("equipaje", { viaje: v, cosa: "x", categoria: "Otro", cantidad: 0, empacado: false }), /al menos 1/);
  await assert.rejects(escribe("viajes", { destino: "x", estado: "Perdido", moneda: "MXN" }), /no existe/);
  await assert.rejects(escribe("viajes", { destino: "x", estado: "Planeando", moneda: "MXN", salida: "2027-05-02", regreso: "2027-05-01" }), /antes de la salida/);
  await assert.rejects(sql("update records set archived = true where id = $1", [v]), /aún tiene paradas/);
});

test("el aviso del día: la salida a los 7 días, un día y hoy; la parada de hoy con su hora; nunca la clave de reserva ni el dinero", async () => {
  const hoyDe = (hoy: string, completo = false) => withActor(pool, ana, (tx) => avisosViajes.hoy({ tx, userId: ana.userId, area, hoy, completo }));
  const claves = async (hoy: string) => (await hoyDe(hoy)).map((p) => [p.tipo, p.texto, p.detalle]);
  assert.deepEqual(await claves("2027-02-03"), [["viajes_salida", "Viaje a Lisboa", "Sale en 7 días"]]);
  assert.deepEqual(await claves("2027-02-09"), [["viajes_salida", "Viaje a Lisboa", "Sale mañana"]]);
  assert.deepEqual(await claves("2027-02-05"), []);
  const dia = await hoyDe("2027-02-10");
  assert.deepEqual(dia.map((p) => [p.tipo, p.texto, p.hora]), [["viajes_salida", "Viaje a Lisboa", undefined], ["viajes_parada", "Vuelo a Lisboa", "09:30"]]);
  assert.equal(JSON.stringify(dia).includes("ABC123"), false);
  assert.equal(/\$|3500/.test(JSON.stringify(dia)), false);
  await documento(ana, "pasaporte", "2027-02-12");
  assert.ok((await hoyDe("2027-02-05", true)).some((p) => p.tipo === "viajes_documento" && p.urgencia === "info" && p.ir === "/documentos"));
  assert.equal((await hoyDe("2027-02-05")).some((p) => p.tipo === "viajes_documento"), false, "el aviso al teléfono no trae documentos");
  await sql("delete from documents");
  assert.deepEqual(await claves("2027-02-20"), [], "un viaje pasado no avisa");
});

test("estados del resumen: sin viajes, pasado, en curso y soñado sin fechas, en su orden", async () => {
  const nueva = await correr(ana, "viajes.crear_viajes", { espacio, nombre: "Otros", motivo });
  const vacio = await runAction(pool, registro, ana, "viajes.resumen_viajes", { area: nueva.area, hoy: HOY }) as any;
  assert.deepEqual([vacio.viajes, vacio.proximo], [[], null]);
  await correr(ana, "definir_viaje", { destino: "Cancún", salida: "2026-12-01", regreso: "2026-12-05", estado: "Hecho", motivo });
  await correr(ana, "definir_viaje", { destino: "Islandia", motivo });
  await correr(ana, "definir_viaje", { destino: "Bacalar", salida: "2027-01-30", regreso: "2027-02-03", tipo_destino: "Playa", motivo });
  const r = await resumen();
  assert.deepEqual(r.viajes.map((x: any) => [x.destino, x.fase]), [["Bacalar", "en_curso"], ["Lisboa", "por_venir"], ["Islandia", "sonado"], ["Cancún", "pasado"]]);
  assert.equal(r.proximo, viaje(r, "Bacalar").id);
});

test("archivar_viaje deja todo en un lote que deshacer_carga devuelve entero", async () => {
  const antes = (await resumen()).viajes.length;
  const a = await correr(ana, "archivar_viaje", { viaje: "Lisboa", motivo });
  assert.ok(a.archivados > 5);
  assert.equal((await resumen()).viajes.length, antes - 1);
  await withActor(pool, ana, (tx) => undoBatch(tx, a.lote, "lo devuelvo"));
  const r = await resumen();
  assert.equal(r.viajes.length, antes);
  assert.ok(viaje(r, "Lisboa").maleta.total > 5);
});

test("ficha_viaje: paradas por día, maleta y gastos en pesos, y el área ajena no la ve", async () => {
  const f = await correr(ana, "ficha_viaje", { viaje: "Lisboa", hoy: HOY });
  assert.equal(f.viaje.destino, "Lisboa");
  assert.deepEqual(f.paradas.map((p: any) => [p.dia, p.que, p.costo]), [["2027-02-10", "Vuelo a Lisboa", "3500.00"]]);
  assert.ok(f.equipaje.length > 5 && typeof f.equipaje[0].cantidad === "number");
  assert.deepEqual(f.gastos.map((g: any) => g.monto).sort(), ["10.00", "20.00", "4500.50", "50.00"]);
  assert.equal((await correr(lector, "ficha_viaje", { viaje: "Lisboa", hoy: HOY })).viaje.falta.some((x: any) => x.tipo === "documento"), false);
  await assert.rejects(correr(ajena, "ficha_viaje", { viaje: "Lisboa" }), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
});
