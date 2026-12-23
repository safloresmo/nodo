import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesImpuestos } from "@nodo/impuestos";
import { acciones as accionesNucleo } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones as accionesTrabajo } from "@nodo/trabajo";
import { RFC_DE_MENTIRA, uuid, xmlDeFactura, xmlDeNomina } from "../../../modules/impuestos/test/cotejo-ejemplos.ts";

// El cotejo con el SAT con Postgres real: lee los recibos de Trabajo, guarda solo lo permitido, no repite folios, corrige con la
// acción de Trabajo y no deja ver nada a otra persona. XML INVENTADOS; ejercicio y fechas fijos.

const registro = createRegistry([...accionesNucleo, ...accionesTrabajo, ...accionesImpuestos]);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const otra: Actor = { userId: randomUUID() };
let espacio = "";
let trab = "";
let imp = { area: "", cols: {} as Record<string, string> };

const EJ = 2098;
const HOY = "2098-12-22";
const motivo = "preparo la prueba";
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const imps = (id: string, entrada: object = {}, actor = ana) => correr(actor, `impuestos.${id}`, { area: imp.area, ...entrada });
const vista = () => imps("cotejo", { ejercicio: EJ, hoy: HOY });
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  espacio = await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'otra', 'Otra')", [otra.userId]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  trab = (await correr(ana, "trabajo.crear_trabajo", { espacio, nombre: "Trabajo", partes: ["turnos", "nomina"], motivo })).area;
  await correr(ana, "trabajo.definir_empleo", { area: trab, nombre: "Oficina", moneda: "MXN", periodo_pago: "Quincenal", motivo });
  const recibo = (pago: string, isr: string, extra: object = {}) =>
    correr(ana, "trabajo.registrar_recibo", { area: trab, empleo: "Oficina", periodo_desde: pago, periodo_hasta: pago, fecha_pago: pago, percepciones: [{ tipo: "001", concepto: "Sueldo", gravado: "20000.00", exento: "0.00" }], deducciones: [{ tipo: "002", concepto: "ISR", importe: isr }], motivo, ...extra });
  await recibo(`${EJ}-04-15`, "4000.00", { folio_fiscal: uuid(1) });
  await recibo(`${EJ}-05-15`, "3000.00");
  await recibo(`${EJ}-11-30`, "4000.00");
  const i = await correr(ana, "impuestos.crear_impuestos", { espacio, motivo });
  imp = { area: i.area, cols: i.colecciones };
  await imps("definir_perfil", { desde_ejercicio: EJ - 1, regimenes: ["Sueldos y salarios"], presenta_anual: true, rfc: RFC_DE_MENTIRA, motivo });
  await imps("asignar_fuente", { tipo: "nomina", regimen: "Sueldos y salarios", motivo });
  await imps("fijar_parametros", {
    ejercicio: EJ,
    uma_anual: "40000.00",
    tarifa: [{ limite_inferior: "0.01", cuota_fija: "0", porcentaje: 10 }, { limite_inferior: "100000.00", cuota_fija: "10000.00", porcentaje: 20 }],
    regimenes: [{ regimen: "Sueldos y salarios", metodo: "tarifa_anual" }],
    fundamento: "Regla inventada para la prueba",
    fuente: "Prueba",
    comprobado_el: `${EJ}-01-02`,
    motivo,
  });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

const traer = (archivos: { nombre: string; xml: string }[], extra: object = {}) => imps("traer_cotejo_xml", { archivos, hoy: HOY, corte: `${EJ}-12-21`, motivo, ...extra });

test("sin nada traído el cotejo está vacío y sin comparar", async () => {
  const v = await vista();
  assert.equal(v.al_dia, true);
  assert.equal(v.hay_datos, false);
  assert.equal(v.titular, "sin_datos");
  assert.equal(v.area_trabajo, trab);
});

test("un lote con archivos buenos y malos: guarda lo bueno, dice lo malo y no guarda datos personales", async () => {
  const r = await traer([
    { nombre: "abril.xml", xml: xmlDeNomina({ uuid: uuid(1), fecha: `${EJ}-04-15`, gravado: 20000, isr: 3000 }) },
    { nombre: "mayo.xml", xml: xmlDeNomina({ uuid: uuid(2), fecha: `${EJ}-05-15`, gravado: 20000, isr: 3000 }) },
    { nombre: "otra-persona.xml", xml: xmlDeNomina({ uuid: uuid(3), fecha: `${EJ}-06-15`, gravado: 20000, isr: 3000, rfc: "ZZZ010101ZZZ" }) },
    { nombre: "dentista.xml", xml: xmlDeFactura({ uuid: uuid(10), fecha: `${EJ}-02-10`, total: 3000, forma: "01", emisor: "Consultorio" }) },
    { nombre: "basura.xml", xml: "no es xml" },
  ]);
  assert.equal(r.guardados, 3);
  assert.deepEqual(r.rechazados.map((x: any) => x.archivo), ["otra-persona.xml", "basura.xml"]);
  assert.deepEqual(r.ejercicios, [EJ]);
  const guardado = JSON.stringify(await sql("select data from records where collection_id = $1", [imp.cols.cotejo_comprobantes]));
  for (const prohibido of [RFC_DE_MENTIRA, "ZZZ010101ZZZ", "ZZZZ990101HDFZZZ99", "98765432109", "PERSONA DE MENTIRA"]) assert.ok(!guardado.includes(prohibido), prohibido);
  // otra vez: nada se guarda dos veces y el lote no inventa trabajo
  const otraVez = await traer([{ nombre: "abril.xml", xml: xmlDeNomina({ uuid: uuid(1), fecha: `${EJ}-04-15`, gravado: 20000, isr: 3000 }) }]);
  assert.equal(otraVez.guardados, 0);
  assert.equal(otraVez.repetidos, 1);
  assert.equal((await sql("select count(*)::int as n from records where collection_id = $1 and not archived", [imp.cols.cotejo_comprobantes]))[0].n, 3);
  assert.equal((await sql("select count(*)::int as n from records where collection_id = $1 and not archived", [imp.cols.cotejo_cargas]))[0].n, 1);
});

test("la base rechaza un folio repetido y un monto con decimales aunque no pase por la acción", async () => {
  const dato = { uuid: uuid(1), fecha: `${EJ}-04-15`, tipo: "N", monto: 1, ejercicio: EJ };
  const col = imp.cols.cotejo_comprobantes;
  const admin = await base.admin();
  try {
    const area = (await admin.query("select area_id, workspace_id from collections where id = $1", [col])).rows[0];
    const mete = (d: object) => admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5)", [area.workspace_id, area.area_id, col, JSON.stringify(d), ana.userId]);
    await assert.rejects(mete(dato), /ya está guardado/);
    await assert.rejects(mete({ ...dato, uuid: uuid(77), monto: 10.5 }), /entero de centavos/);
    await assert.rejects(mete({ ...dato, uuid: "no-es-uuid" }), /UUID/);
  } finally {
    await admin.end();
  }
});

test("el cotejo compara recibo por recibo, enseña el efecto en el saldo y deja lista la corrección", async () => {
  const v = await vista();
  const por = (f: string) => v.recibos.find((i: any) => i.fecha === `${EJ}-${f}`);
  assert.equal(por("04-15").estado, "no_dicen_lo_mismo"); // por folio: Nodo 4,000, SAT 3,000
  assert.equal(por("05-15").estado, "cuadra"); // sin folio, por fecha y montos
  assert.equal(por("11-30").estado, "falta_en_sat");
  assert.equal(v.titular, "faltan_en_archivos");
  // lo retenido según Nodo hasta el corte (11,000) menos lo del SAT (6,000)
  assert.equal(v.diferencia_retenido, "5000.00");
  const r = por("04-15");
  assert.equal(r.isr_nodo, "4000.00");
  assert.equal(r.isr_sat, "3000.00");
  assert.notEqual(r.efecto?.antes?.neto, r.efecto?.despues?.neto, "el efecto en el saldo se calcula sin escribir");
  assert.equal(r.correccion.deducciones.find((d: any) => d.tipo === "002").importe, "3000.00");
  assert.equal(v.facturas.find((f: any) => f.uuid === uuid(10)).estado, "efectivo");
  assert.match(v.reglas.map((x: any) => x.fuente).join(" "), /artículo 151, fracción I/);
});

test("«Comparar el recibo»: se corrige con la acción de Trabajo, con versión, y se puede deshacer", async () => {
  const antes = (await vista()).recibos.find((i: any) => i.fecha === `${EJ}-04-15`);
  const { correccion } = antes;
  const hecho = await correr(ana, "trabajo.corregir_recibo", { area: trab, recibo: correccion.recibo, version: correccion.version, deducciones: correccion.deducciones, motivo: "desde el cotejo" });
  assert.equal((await vista()).recibos.find((i: any) => i.fecha === `${EJ}-04-15`).estado, "cuadra");
  // con otra versión no pisa
  await assert.rejects(correr(ana, "trabajo.corregir_recibo", { area: trab, recibo: correccion.recibo, version: correccion.version, deducciones: correccion.deducciones, motivo }), falla("conflicto"));
  await imps("anotar_cotejo", { ejercicio: EJ, clave: `r:${correccion.recibo}`, estado: "arreglado", detalle: "Corregiste tu recibo", hoy: HOY, motivo });
  assert.equal((await vista()).arreglados[0].detalle, "Corregiste tu recibo");
  await correr(ana, "nucleo.deshacer_carga", { lote: hecho.lote, motivo });
  const despues = await vista();
  assert.equal(despues.recibos.find((i: any) => i.fecha === `${EJ}-04-15`).estado, "no_dicen_lo_mismo");
  assert.deepEqual(despues.arreglados, [], "lo que vuelve a no cuadrar ya no se presume arreglado");
});

test("«ya lo pedí» y «entendido» quedan con su fecha, y traer lo que faltaba deja lo que se arregló", async () => {
  const falta = (await vista()).recibos.find((i: any) => i.estado === "falta_en_sat");
  const ensayo = await imps("anotar_cotejo", { ejercicio: EJ, clave: falta.clave, estado: "pedido", hoy: HOY, motivo, prueba: true });
  assert.equal(ensayo.prueba, true);
  assert.equal((await vista()).recibos.find((i: any) => i.clave === falta.clave).nota, null, "el ensayo no guarda nada");
  await imps("anotar_cotejo", { ejercicio: EJ, clave: falta.clave, estado: "pedido", hoy: HOY, motivo });
  assert.deepEqual((await vista()).recibos.find((i: any) => i.clave === falta.clave).nota, { estado: "pedido", fecha: HOY });
  await imps("anotar_cotejo", { ejercicio: EJ, clave: falta.clave, estado: "entendido", hoy: HOY, motivo });
  assert.equal((await vista()).recibos.find((i: any) => i.clave === falta.clave).nota.estado, "entendido");
  assert.equal((await sql("select count(*)::int as n from records where collection_id = $1 and not archived and data->>'clave' = $2", [imp.cols.cotejo_notas, falta.clave]))[0].n, 1);
  // el patrón timbró el recibo: al traerlo, lo que faltaba queda como arreglado con su fecha
  const r = await traer([{ nombre: "noviembre.xml", xml: xmlDeNomina({ uuid: uuid(4), fecha: `${EJ}-11-30`, gravado: 20000, isr: 4000 }) }]);
  assert.equal(r.guardados, 1);
  assert.equal(r.arreglados, 1);
  const v = await vista();
  assert.equal(v.recibos.find((i: any) => i.clave === falta.clave).estado, "cuadra");
  assert.ok(v.arreglados.some((a: any) => a.clave === falta.clave && a.detalle === "Ya aparece" && a.fecha === HOY));
  // deshacer el lote deshace lo traído
  await imps("deshacer_impuestos", { lote: r.lote, motivo });
  assert.equal((await vista()).recibos.find((i: any) => i.clave === falta.clave).estado, "falta_en_sat");
});

test("con XML, «falta» pide primero buscarlo en el visor; «Tampoco está en el visor» queda con su fecha y la Declaración lo suma", async () => {
  // un recibo nuevo, sin ninguna nota
  await correr(ana, "trabajo.registrar_recibo", { area: trab, empleo: "Oficina", periodo_desde: `${EJ}-08-15`, periodo_hasta: `${EJ}-08-15`, fecha_pago: `${EJ}-08-15`, percepciones: [{ tipo: "001", concepto: "Sueldo", gravado: "20000.00", exento: "0.00" }], deducciones: [{ tipo: "002", concepto: "ISR", importe: "1000.00" }], motivo });
  const antes = await vista();
  const f = antes.recibos.find((i: any) => i.estado === "falta_en_sat" && i.fecha === `${EJ}-08-15`);
  assert.equal(f.confirmado, false);
  assert.equal(antes.titular, "faltan_en_archivos");
  const sinCotejo = await imps("declaracion", { ejercicio: EJ - 7, hoy: HOY });
  assert.equal(sinCotejo.cotejo.firmeza, "sin_cotejo");
  assert.ok(!sinCotejo.revisar.some((x: any) => x.clave.startsWith("cotejo:")), "«sin cotejo» es una sugerencia, no un pendiente");
  const antesDecl = await imps("declaracion", { ejercicio: EJ, hoy: HOY });
  assert.equal(antesDecl.cotejo.firmeza, "con_dudas");
  assert.ok(antesDecl.revisar.some((x: any) => x.clave === `cotejo:${f.clave}` && /traer su XML o buscarlo en el visor/.test(x.detalle)));
  const hecho = await imps("anotar_cotejo", { ejercicio: EJ, clave: f.clave, estado: "confirmado", hoy: HOY, motivo });
  const despues = await vista();
  assert.equal(despues.recibos.find((i: any) => i.clave === f.clave).confirmado, true);
  assert.ok((await imps("declaracion", { ejercicio: EJ, hoy: HOY })).revisar.some((x: any) => /confirmado: no está en el visor/.test(x.detalle)));
  // repetirlo no duplica la nota, y se puede deshacer
  await imps("anotar_cotejo", { ejercicio: EJ, clave: f.clave, estado: "confirmado", hoy: HOY, motivo });
  assert.equal((await sql("select count(*)::int as n from records where collection_id = $1 and not archived and data->>'estado' = 'confirmado'", [imp.cols.cotejo_notas]))[0].n, 1);
  await imps("deshacer_impuestos", { lote: hecho.lote, motivo });
  assert.equal((await vista()).recibos.find((i: any) => i.clave === f.clave).confirmado, false);
  // solo un recibo que falta se confirma
  const cuadra = despues.recibos.find((i: any) => i.estado === "cuadra");
  await assert.rejects(imps("anotar_cotejo", { ejercicio: EJ, clave: cuadra.clave, estado: "confirmado", hoy: HOY, motivo }), falla("invalido"));
});

test("los totales del visor se escriben a mano y «traer otra vez» actualiza sin borrar lo anterior", async () => {
  const uno = await imps("traer_cotejo_totales", { ejercicio: EJ, recibos: 2, ganado: "40000.00", retenido: "6000.00", corte: `${EJ}-12-01`, hoy: HOY, motivo });
  assert.equal(uno.actualizada, false);
  const dos = await imps("traer_cotejo_totales", { ejercicio: EJ, recibos: 3, ganado: "60000.00", retenido: "10000.00", corte: `${EJ}-12-01`, hoy: HOY, motivo });
  assert.equal(dos.actualizada, true);
  assert.equal(dos.carga, uno.carga);
  assert.equal((await sql("select count(*)::int as n from records where collection_id = $1 and not archived and data->>'via' = 'totales'", [imp.cols.cotejo_cargas]))[0].n, 1);
  assert.ok((await sql("select count(*)::int as n from ledger where target_id = $1", [uno.carga]))[0].n >= 2, "lo anterior queda en el libro");
  assert.equal((await vista()).sat.de, "totales");
  await assert.rejects(imps("traer_cotejo_totales", { ejercicio: EJ, recibos: 1, ganado: "1.00", retenido: "0", corte: `${EJ + 1}-01-01`, hoy: HOY, motivo }), falla("invalido"));
});

test("otra persona no ve nada: ni la pantalla, ni las colecciones, ni puede traer o anotar", async () => {
  await assert.rejects(imps("cotejo", { ejercicio: EJ }, otra), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  await assert.rejects(imps("traer_cotejo_xml", { archivos: [{ nombre: "a.xml", xml: "<a/>" }], motivo }, otra), (e) => falla("sin_permiso")(e) || falla("no_existe")(e));
  await withActor(pool, otra, async (tx) => {
    for (const k of ["cotejo_comprobantes", "cotejo_cargas", "cotejo_notas"]) assert.equal((await tx.query("select count(*)::int as n from records where collection_id = $1", [imp.cols[k]])).rows[0].n, 0, k);
  });
});

test("un área anterior sin las colecciones del cotejo sigue funcionando y se pone al día", async () => {
  const vieja = (await correr(ana, "impuestos.crear_impuestos", { espacio, nombre: "Impuestos viejo", motivo })) as any;
  const admin = await base.admin();
  try {
    await admin.query("set session_replication_role = replica");
    await admin.query("delete from dashboards where area_id = $1 and name = 'Cotejo'", [vieja.area]);
    await admin.query("delete from collections where area_id = $1 and key like 'cotejo\\_%'", [vieja.area]);
  } finally {
    await admin.end();
  }
  const dela = (id: string, e: object = {}) => correr(ana, `impuestos.${id}`, { area: vieja.area, ...e });
  assert.equal((await dela("cotejo", { ejercicio: EJ, hoy: HOY })).al_dia, false);
  assert.ok((await dela("estimado_anual", { ejercicio: EJ })).faltan.length > 0, "lo demás sigue funcionando");
  await assert.rejects(dela("traer_cotejo_totales", { ejercicio: EJ, recibos: 1, ganado: "1.00", retenido: "0", corte: `${EJ}-01-02`, hoy: HOY, motivo }), (e) => e instanceof DomainError && /ponerse al día/.test(e.message));
  const puesta = await dela("actualizar_impuestos", { motivo });
  assert.ok(puesta.anadidos.includes("Cotejo"));
  assert.equal((await dela("cotejo", { ejercicio: EJ, hoy: HOY })).al_dia, true);
  assert.deepEqual((await dela("actualizar_impuestos", { motivo })).anadidos, [], "repetirlo no cambia nada");
});
