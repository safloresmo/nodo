import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, undoBatch, withActor } from "@nodo/db";
import { runAction } from "@nodo/plugin-sdk";
import { aInstante } from "../src/calculos.ts";
import { tableroDeNomina } from "../src/tableros.ts";
import { type Mundo, Z, d, falla, ingresoDeFinanzas, preparar, registro } from "./ayuda.ts";
import { UUID_DE_MENTIRA, xmlDeEjemplo } from "./recibo-ejemplo.ts";

// La nómina con Postgres real y cifras inventadas: el recibo semanal de ejemplo (sueldo, bono de comedor parcialmente exento,
// ISR, cuota del IMSS y fondo de ahorro del 10 %), todo o nada, repetidos, corregir y deshacer, el XML, lo que suman las lecturas,
// el enlace con Finanzas y la periodicidad. Nodo no calcula impuestos: las cifras salen de lo que dice el recibo.

let m: Mundo;
let agente: Actor;
const MOTIVO = "prueba";
const AHORA = aInstante(d(10), "12:00", Z); // el jueves de la semana siguiente
// el ejercicio de las cuentas es el año de la FECHA DE PAGO: los pagos de las pruebas van en fechas fijas dentro del año de AHORA (y
// del anterior), así que no cambian si la prueba corre cerca del 1 de enero; el cruce de año tiene su propio caso, con fechas fijas
const ANIO = Number(d(10).slice(0, 4));
const PREV = ANIO - 1;
const PAGO = `${ANIO}-03-01`;
const nada = () => m.sql("select (select count(*)::int from records where area_id = $1) as r, (select count(*)::int from ledger where area_id = $1) as l", [m.area]).then((x) => x[0]);

/** El XML de ejemplo en un periodo del año anterior, para que no choque con los recibos de las fechas de hoy. */
const xmlViejo = (extra: Parameters<typeof xmlDeEjemplo>[0] = {}) => xmlDeEjemplo({ ...extra, reemplazar: [['FechaPago="2026-12-18"', `FechaPago="${PREV}-06-13"`], ['FechaInicialPago="2026-12-07"', `FechaInicialPago="${PREV}-06-02"`], ['FechaFinalPago="2026-12-13"', `FechaFinalPago="${PREV}-06-08"`], ...(extra.reemplazar ?? [])] });

/** El recibo semanal de ejemplo: lo que paga el periodo [desde, desde + 6]. */
const semanal = (desde: string, extra: Record<string, unknown> = {}) => ({
  periodo_desde: desde,
  periodo_hasta: d(0) > desde ? aInstante(desde, "00:00", Z).slice(0, 0) + sumar(desde, 6) : sumar(desde, 6),
  fecha_pago: PAGO,
  dias_pagados: 7,
  periodicidad: "02",
  percepciones: [
    { tipo: "001", concepto: "Sueldo", gravado: "2000.00", exento: "0.00" },
    { tipo: "030", concepto: "Bono de comedor", gravado: "150.00", exento: "350.00" },
  ],
  deducciones: [
    { tipo: "002", concepto: "ISR", importe: "180.00" },
    { tipo: "001", concepto: "IMSS", importe: "60.00" },
    { tipo: "004", concepto: "Fondo de ahorro 10%", importe: "200.00", grupo: "ahorro" },
  ],
  motivo: MOTIVO,
  ...extra,
});
const sumar = (fecha: string, n: number) => new Date(Date.parse(`${fecha}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

before(async () => {
  m = await preparar();
  await m.correr(m.ana, "definir_empleo", { nombre: "Restaurante", moneda: "MXN", periodo_pago: "Semanal", dias_para_pago: 5, ingreso: d(-21), motivo: MOTIVO });
  await m.confirmada(m.ana, "definir_tarifa", { por_hora: "100.00", motivo: MOTIVO });
  agente = await withActor(m.pool, m.ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'agente', 'llave', $2, 'nodo_xxxxx') returning id", [m.ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [k, m.area, m.espacio]);
    return { userId: m.ana.userId, keyId: k as string };
  });
});
after(() => m?.cerrar());

test("el área trae el catálogo del SAT como datos editables, con sus claves oficiales y nombres llanos", async () => {
  const tipos = await m.registrosDe("tipos_de_concepto");
  const de = (clase: string, clave: string) => tipos.find((t) => t.data.clase === clase && t.data.clave === clave)?.data;
  assert.equal(tipos.length, 79);
  assert.deepEqual([de("percepcion", "001").nombre, de("percepcion", "001").oficial], ["Sueldo", "Sueldos, Salarios Rayas y Jornales"]);
  assert.deepEqual([de("deduccion", "002").nombre, de("deduccion", "002").grupo, de("deduccion", "001").grupo], ["ISR retenido", "isr", "seguridad_social"]);
  assert.equal(de("otro_pago", "002").nombre, "Subsidio para el empleo");
  // editable: se añade un tipo y un nombre llano se cambia; la base no deja repetir una clave
  const nuevo = await withActor(m.pool, m.ana, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, app.user_id()) returning id", [m.espacio, m.area, m.cols.tipos_de_concepto, JSON.stringify({ clase: "deduccion", clave: "024", nombre: "Ajuste de aguinaldo" })]));
  assert.ok(nuevo.rows[0].id);
  await assert.rejects(withActor(m.pool, m.ana, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, app.user_id())", [m.espacio, m.area, m.cols.tipos_de_concepto, JSON.stringify({ clase: "deduccion", clave: "024", nombre: "Otra vez" })])), /ya hay un tipo/);
});

test("el recibo semanal de ejemplo: percepciones con gravado y exento, ISR, IMSS y fondo de ahorro; los totales salen de las líneas", async () => {
  const r = await m.correr(m.ana, "registrar_recibo", semanal(d(-21), { neto: "2060.00" }));
  assert.deepEqual([r.bruto, r.descuentos, r.isr_retenido, r.seguridad_social, r.ahorro, r.otros_pagos, r.neto, r.conceptos, r.repetido], ["2500.00", "440.00", "180.00", "60.00", "200.00", "0.00", "2060.00", 5, false]);
  assert.deepEqual(r.avisos, []);
  const [rec] = await m.registrosDe("recibos");
  assert.deepEqual([rec.data.total_percepciones, rec.data.total_deducciones, rec.data.total_otros_pagos, rec.data.neto, rec.data.origen, rec.data.tipo_nomina, rec.data.moneda], [250000, 44000, 0, 206000, "capturado", "ordinaria", "MXN"]);
  const lineas = await m.registrosDe("conceptos");
  assert.equal(lineas.length, 5);
  const comedor = lineas.find((l) => l.data.tipo === "030")!.data;
  assert.deepEqual([comedor.gravado, comedor.exento, comedor.importe, comedor.clase], [15000, 35000, 50000, "percepcion"]);
  assert.equal(lineas.find((l) => l.data.concepto === "Fondo de ahorro 10%")!.data.grupo, "ahorro");
  // el grupo del ISR y del IMSS salen del catálogo
  assert.equal(lineas.find((l) => l.data.tipo === "002" && l.data.clase === "deduccion")!.data.grupo, "isr");
  // todo en un lote y con un renglón de libro por cada registro
  const lote = (await m.sql("select distinct batch from ledger where target_id = any($1)", [[rec.id, ...lineas.map((l) => l.id)]]))[0].batch;
  assert.equal(lote, r.lote);
});

test("todo o nada: un recibo que no cuadra o una línea mala no deja nada, ni a medias", async () => {
  const antes = await nada();
  await assert.rejects(m.correr(m.ana, "registrar_recibo", semanal(d(-14), { neto: "2000.00" })), falla("invalido", /neto que mandas/));
  await assert.rejects(m.correr(m.ana, "registrar_recibo", semanal(d(-14), { percepciones: [{ tipo: "001", gravado: "100.00", exento: "50.00", importe: "200.00" }] })), falla("invalido", /gravado más lo exento/));
  await assert.rejects(m.correr(m.ana, "registrar_recibo", semanal(d(-14), { deducciones: [{ tipo: "002", importe: "9999.00" }] })), falla("invalido", /neto no puede ser negativo/));
  await assert.rejects(m.correr(m.ana, "registrar_recibo", semanal(d(-14), { percepciones: [], deducciones: [], otros_pagos: [] })), falla("invalido", /al menos una/));
  await assert.rejects(m.correr(m.ana, "registrar_recibo", semanal(d(-14), { deducciones: [{ tipo: "002", importe: "-5" }] })), falla("invalido"));
  await assert.rejects(m.correr(m.ana, "registrar_recibo", semanal(d(-14), { periodo_hasta: d(-30) })), falla("invalido", /termina antes/));
  // una línea con un tipo que no está en el catálogo se guarda y se avisa
  const raro = await m.correr(m.ana, "registrar_recibo", { ...semanal(d(-14)), prueba: true, deducciones: [{ tipo: "999", concepto: "Algo raro", importe: "10.00" }] });
  assert.ok(raro.avisos.some((a: string) => /«999» no está en tu catálogo/.test(a)));
  assert.deepEqual(await nada(), antes);
});

test("sin repetidos: el mismo periodo, el mismo folio fiscal, y la misma huella no escribe dos veces", async () => {
  await assert.rejects(m.correr(m.ana, "registrar_recibo", semanal(d(-21))), falla("invalido", /ya está registrado/));
  const con = await m.correr(m.ana, "registrar_recibo", semanal(d(-14), { folio_fiscal: UUID_DE_MENTIRA.toUpperCase(), huella: "h-1" }));
  assert.equal((await m.registrosDe("recibos")).find((r) => r.id === con.recibo)!.data.folio_fiscal, UUID_DE_MENTIRA);
  // otro periodo con el mismo folio: es el mismo comprobante
  await assert.rejects(m.correr(m.ana, "registrar_recibo", semanal(d(-7), { folio_fiscal: UUID_DE_MENTIRA })), falla("invalido", /ya está registrado/));
  // reintentar con la misma huella responde el recibo que ya estaba y no escribe nada; sin huella, el periodo repetido dice cuál es
  const antes = await nada();
  const otra = await m.correr(m.ana, "registrar_recibo", semanal(d(-14), { huella: "h-1" }));
  assert.deepEqual([otra.repetido, otra.recibo, otra.neto], [true, con.recibo, "2060.00"]);
  assert.deepEqual(await nada(), antes);
  await assert.rejects(m.correr(m.ana, "registrar_recibo", semanal(d(-14))), falla("invalido", new RegExp(con.recibo)));
  // una nómina extraordinaria del mismo periodo sí cabe (un aguinaldo)
  const extra = await m.correr(m.ana, "registrar_recibo", { ...semanal(d(-14)), tipo_nomina: "extraordinaria", percepciones: [{ tipo: "002", concepto: "Aguinaldo", gravado: "500.00", exento: "500.00" }], deducciones: [], periodicidad: undefined });
  assert.equal(extra.neto, "1000.00");
  await m.correr(m.ana, "corregir_recibo", { recibo: extra.recibo, anular: true, motivo: MOTIVO });
  await m.correr(m.ana, "corregir_recibo", { recibo: con.recibo, anular: true, motivo: MOTIVO });
  assert.equal((await m.registrosDe("recibos")).filter((r) => !r.archived).length, 1);
  assert.equal((await m.registrosDe("conceptos")).filter((c) => !c.archived).length, 5, "las líneas de lo anulado también se archivan");
});

test("corregir un recibo: reemplaza las líneas de una clase, recalcula, avisa del conflicto y se deshace por su lote", async () => {
  const r = await m.correr(m.ana, "registrar_recibo", semanal(d(-14)));
  const antes = await m.registrosDe("conceptos");
  await assert.rejects(m.correr(m.ana, "corregir_recibo", { recibo: r.recibo, version: 99, nota: "x", motivo: MOTIVO }), falla("conflicto"));
  await assert.rejects(m.correr(m.ana, "corregir_recibo", { recibo: r.recibo, motivo: MOTIVO }), falla("invalido", /nada que cambiar/));
  const c = await m.correr(m.ana, "corregir_recibo", { recibo: r.recibo, version: r.version, deducciones: [{ tipo: "002", importe: "190.00" }, { tipo: "001", importe: "60.00" }, { tipo: "004", importe: "200.00", grupo: "ahorro" }], nota: "el ISR venía mal", motivo: MOTIVO });
  assert.deepEqual([c.bruto, c.descuentos, c.isr_retenido, c.neto, c.conceptos], ["2500.00", "450.00", "190.00", "2050.00", 5]);
  const [fila] = (await m.registrosDe("recibos")).filter((x) => x.id === r.recibo);
  assert.deepEqual([fila.data.total_deducciones, fila.data.neto, fila.data.nota], [45000, 205000, "el ISR venía mal"]);
  // las líneas de percepción no se tocaron; las de deducción viejas están archivadas
  const ahora = await m.registrosDe("conceptos");
  assert.deepEqual(ahora.filter((l) => l.data.recibo === r.recibo && !l.archived && l.data.clase === "percepcion").map((l) => l.version), [1, 1]);
  assert.equal(ahora.filter((l) => l.data.recibo === r.recibo && l.archived).length, 3);
  // un cambio de periodo no puede chocar con otro recibo
  await assert.rejects(m.correr(m.ana, "corregir_recibo", { recibo: r.recibo, periodo_desde: d(-21), periodo_hasta: sumar(d(-21), 6), motivo: MOTIVO }), falla("invalido", /ya está registrado/));
  // deshacer: «deshacer_carga» del lote regresa lo de antes
  await withActor(m.pool, m.ana, (tx) => undoBatch(tx, c.lote, MOTIVO));
  const vuelve = (await m.registrosDe("recibos")).find((x) => x.id === r.recibo)!;
  assert.deepEqual([vuelve.data.total_deducciones, vuelve.data.neto, vuelve.data.nota ?? null], [44000, 206000, null]);
  assert.equal((await m.registrosDe("conceptos")).filter((l) => l.data.recibo === r.recibo && !l.archived).length, 5);
  assert.equal(antes.filter((l) => l.data.recibo === r.recibo).length, 5);
  // lo registrado antes de corregirlo ya no se deshace solo: primero lo más reciente
  await assert.rejects(withActor(m.pool, m.ana, (tx) => undoBatch(tx, r.lote, MOTIVO)), falla("conflicto"));
  // y registrar un recibo se deshace entero, sin dejar nada vivo
  const otro = await m.correr(m.ana, "registrar_recibo", semanal(d(-28)));
  await withActor(m.pool, m.ana, (tx) => undoBatch(tx, otro.lote, MOTIVO));
  assert.equal((await m.registrosDe("recibos")).filter((x) => x.id === otro.recibo && !x.archived).length, 0);
  assert.equal((await m.registrosDe("conceptos")).filter((l) => l.data.recibo === otro.recibo && !l.archived).length, 0);
  await m.correr(m.ana, "corregir_recibo", { recibo: r.recibo, anular: true, motivo: MOTIVO });
});

test("importar el XML: lo lee, lo ensaya, no repite el folio y rechaza lo hostil o lo que no cuadra sin escribir nada", async () => {
  const xml = xmlViejo();
  const antes = await nada();
  const ensayo = await m.correr(m.ana, "importar_recibo_xml", { xml, prueba: true, motivo: MOTIVO });
  // el XML de ejemplo trae «Fondo de ahorro 10%» sin el grupo «ahorro»: lo único que dice es que quizá es el fondo
  assert.deepEqual([ensayo.prueba, ensayo.neto, ensayo.periodo_desde, ensayo.avisos.length], [true, "2060.00", `${PREV}-06-02`, 1]);
  assert.match(ensayo.avisos[0], /«Fondo de ahorro 10%» parece el fondo de ahorro pero no está en el grupo «ahorro»/);
  assert.deepEqual(await nada(), antes);
  const r = await m.correr(m.ana, "importar_recibo_xml", { xml, motivo: MOTIVO });
  assert.deepEqual([r.bruto, r.descuentos, r.isr_retenido, r.seguridad_social, r.neto, r.conceptos], ["2500.00", "440.00", "180.00", "60.00", "2060.00", 5]);
  const rec = (await m.registrosDe("recibos")).find((x) => x.id === r.recibo)!.data;
  assert.deepEqual([rec.origen, rec.folio_fiscal, rec.salario_base_cotizacion, rec.salario_diario_integrado, rec.dias_pagados, rec.periodicidad, rec.fecha_pago], ["importado", UUID_DE_MENTIRA, 30000, 30500, 7, "02", `${PREV}-06-13`]);
  // el mismo comprobante otra vez, o el mismo periodo con otro folio, no se registra
  await assert.rejects(m.correr(m.ana, "importar_recibo_xml", { xml, motivo: MOTIVO }), falla("invalido", /ya está registrado/));
  await assert.rejects(m.correr(m.ana, "importar_recibo_xml", { xml: xmlViejo({ uuid: "00000000-0000-4000-8000-000000000002" }), motivo: MOTIVO }), falla("invalido", /ya está registrado/));
  // lo malo no escribe nada
  const despues = await nada();
  const malos = ['<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a v="&x;"/>', "<cfdi:Comprobante", xmlViejo({ reemplazar: [['TotalDeducciones="440.00"', 'TotalDeducciones="441.00"']] }), "x".repeat(40), xmlViejo({ reemplazar: [['Moneda="MXN"', 'Moneda="USD"']] })];
  for (const x of malos) await assert.rejects(m.correr(m.ana, "importar_recibo_xml", { xml: x, motivo: MOTIVO }), falla("invalido"), x.slice(0, 40));
  await assert.rejects(m.correr(m.ana, "importar_recibo_xml", { xml: "x".repeat(1_000_001), motivo: MOTIVO }), (e: any) => e?.code === "invalido" || /1000000|demasiado|max/i.test(String(e?.message)));
  assert.deepEqual(await nada(), despues);
});

test("un agente con llave de datos registra, corrige y deshace; quien solo lee ve las cuentas pero no escribe", async () => {
  const hecho = await runAction(m.pool, registro, agente, "trabajo.registrar_recibo", { area: m.area, ...semanal(d(-35)), motivo: "lo registra el agente" }) as any;
  assert.equal(hecho.neto, "2060.00");
  // sus propias reglas de la base valen también con la vía genérica: dos conceptos que no suman no se escriben
  await assert.rejects(withActor(m.pool, agente, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, app.user_id())", [m.espacio, m.area, m.cols.conceptos, JSON.stringify({ recibo: hecho.recibo, clase: "deduccion", tipo: "002", concepto: "De más", importe: 100, moneda: "MXN" })])), /los conceptos del recibo suman/);
  await withActor(m.pool, agente, (tx) => undoBatch(tx, hecho.lote, "lo deshace el agente"));
  assert.equal((await m.registrosDe("recibos")).filter((r) => r.id === hecho.recibo && !r.archived).length, 0);
  const lector = await withActor(m.pool, m.ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'lector', 'llave', $2, 'nodo_xxxxx') returning id", [m.ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'read')", [k, m.area, m.espacio]);
    return { userId: m.ana.userId, keyId: k as string };
  });
  assert.ok(await runAction(m.pool, registro, lector, "trabajo.nomina", { area: m.area }));
  await assert.rejects(runAction(m.pool, registro, lector, "trabajo.registrar_recibo", { area: m.area, ...semanal(d(-35)) }), falla("sin_permiso"));
});

test("la lectura «nomina»: bruto, gravado, exento, ISR, seguridad social, ahorro, por periodo, promedios, por año y contra los turnos", async () => {
  // un recibo del año anterior (otro ejercicio; el XML de antes también es de ese año) y otro más de este año
  await m.correr(m.ana, "registrar_recibo", semanal(`${PREV}-06-16`, { fecha_pago: `${PREV}-06-27`, percepciones: [{ tipo: "001", gravado: "1000.00" }], deducciones: [{ tipo: "002", importe: "70.00" }] }));
  await m.correr(m.ana, "registrar_recibo", semanal(d(-7), { fecha_pago: `${ANIO}-03-08` }));
  // tres turnos de 8 h a 100.00 en el periodo del primer recibo de este año: 2,400.00 estimados contra 2,500.00 del recibo
  for (const dia of [0, 1, 2]) await m.confirmada(m.ana, "registrar_turno", { fecha: sumar(d(-21), dia), entrada: "08:00", salida: "16:00", motivo: MOTIVO });
  const n = await m.correr(m.ana, "nomina", { ahora: AHORA, detalle: true });
  assert.equal(n.estimado, true);
  assert.match(n.aviso, /no es asesoría fiscal/);
  const e = n.empleos[0];
  assert.equal(e.anio, ANIO);
  const delAnio = e.por_periodo;
  const aca = e.acumulado;
  assert.equal(aca.recibos, delAnio.length);
  // dos recibos este año, cada uno: 2,500.00 de bruto, 2,150.00 gravado, 350.00 exento, 180.00 de ISR, 60.00 de IMSS, 200.00 de ahorro
  assert.deepEqual([aca.recibos, aca.bruto, aca.gravado, aca.exento, aca.isr_retenido, aca.seguridad_social, aca.ahorro, aca.otros_descuentos, aca.descuentos, aca.neto], [2, "5000.00", "4300.00", "700.00", "360.00", "120.00", "400.00", "0.00", "880.00", "4120.00"]);
  assert.deepEqual(e.promedios.por_recibo, { bruto: "2500.00", descuentos: "440.00", neto: "2060.00", isr_retenido: "180.00" });
  assert.equal(e.promedios.isr_pct_del_bruto, 7.2);
  // el acumulado de cada año, para Impuestos
  assert.deepEqual(e.por_anio.map((a: any) => [a.anio, a.recibos, a.isr_retenido]), [[ANIO, 2, "360.00"], [PREV, 2, "250.00"]]);
  assert.deepEqual(e.anios, [ANIO, PREV]);
  // un año pedido
  const viejo = (await m.correr(m.ana, "nomina", { anio: PREV, ahora: AHORA })).empleos[0];
  assert.deepEqual([viejo.acumulado.bruto, viejo.acumulado.isr_retenido, viejo.por_periodo.length], ["3500.00", "250.00", 2]);
  // el más reciente va primero y trae sus conceptos con «detalle»
  assert.ok(delAnio[0].fecha_pago > delAnio[1].fecha_pago);
  assert.equal(delAnio[0].conceptos.length, 5);
  assert.equal(e.ultimo.fecha_pago, delAnio[0].fecha_pago);
  // contra los turnos del periodo: horas, lo estimado y la diferencia
  const turnos = delAnio.find((r: any) => r.periodo_desde === d(-21)).contra_turnos;
  assert.deepEqual([turnos.turnos, turnos.horas, turnos.ganado_estimado, turnos.diferencia, turnos.estimado], [3, 24, "2400.00", "100.00", true]);
  assert.equal(delAnio.find((r: any) => r.periodo_desde === d(-7)).contra_turnos, null, "sin turnos en el periodo no se inventa nada");
  // periodicidad: semanal es la clave 02 del SAT
  assert.deepEqual(e.periodicidad, { tipo: "Semanal", clave_sat: "02", supuesta: false });
});

test("periodicidad: el próximo pago y los recibos que faltan (periodos ya pagados sin recibo)", async () => {
  const e = (await m.correr(m.ana, "nomina", { ahora: AHORA })).empleos[0];
  // hoy es d(10); el empleo entró en d(-21) y hay recibos de los periodos que empiezan en d(-21) y d(-7)
  assert.deepEqual(e.faltan.map((f: any) => [f.desde, f.hasta, f.paga_el]), [[d(-14), d(-8), d(-3)]]);
  assert.equal(e.faltan_desde, d(-21));
  assert.deepEqual([e.proximo_pago.fecha, e.proximo_pago.periodo_desde, e.proximo_pago.en_dias, e.proximo_pago.estimado], [d(11), d(0), 1, true]);
  // sin periodo de pago se supone semanal y se avisa (en otra área, con un empleo sin periodo ni ingreso)
  const aparte = (await runAction(m.pool, registro, m.ana, "trabajo.crear_trabajo", { espacio: m.espacio, nombre: "Sin periodo", partes: ["turnos", "nomina"], motivo: MOTIVO })) as any;
  await runAction(m.pool, registro, m.ana, "trabajo.definir_empleo", { area: aparte.area, nombre: "Otro", moneda: "MXN", motivo: MOTIVO });
  const otro = ((await runAction(m.pool, registro, m.ana, "trabajo.nomina", { area: aparte.area, ahora: AHORA })) as any).empleos[0];
  assert.equal(otro.periodicidad.supuesta, true);
  assert.ok(otro.avisos.some((a: string) => /cada cuánto te pagan/.test(a)));
  assert.ok(otro.avisos.some((a: string) => /fecha de ingreso/.test(a)));
  assert.deepEqual(otro.faltan, []);
  assert.equal(otro.ultimo, null);
  // el recibo que falta, registrado, deja de faltar
  await m.correr(m.ana, "registrar_recibo", semanal(d(-14), { fecha_pago: `${ANIO}-03-04` }));
  assert.deepEqual((await m.correr(m.ana, "nomina", { ahora: AHORA })).empleos[0].faltan, []);
});

test("ligar el recibo al ingreso de Finanzas: por la huella, avisa si no cuadra, no se liga dos veces y no se escribe en Finanzas", async () => {
  const [r] = (await m.registrosDe("recibos")).filter((x) => !x.archived && x.data.periodo_desde === d(-21));
  const receta = await m.correr(m.ana, "registrar_recibo", { ...semanal(d(-28)), para_finanzas: { area: m.area, cuenta: "Nómina" }, prueba: true });
  assert.deepEqual([receta.para_finanzas.accion, receta.para_finanzas.entrada.monto, receta.para_finanzas.entrada.clase, receta.para_finanzas.entrada.cuenta, receta.para_finanzas.faltan], ["finanzas.registrar_movimiento", "2060.00", "ingreso", "Nómina", ["motivo"]]);
  assert.match(receta.para_finanzas.entrada.huella, /^trabajo\|recibo\|/);
  // no hay ingreso aún: lo dice
  const fin = await ingresoDeFinanzas(m, 206000, { fecha: r.data.fecha_pago }, `trabajo|recibo|${r.id}`);
  const antesFinanzas = (await m.sql("select count(*)::int as n from ledger where area_id = $1", [fin.area]))[0].n;
  const ligado = await m.correr(m.ana, "ligar_recibo", { recibo: r.id, finanzas: fin.area, motivo: MOTIVO });
  assert.deepEqual([ligado.movimiento, ligado.neto, ligado.importe, ligado.diferencia, ligado.cuadra, ligado.avisos], [fin.id, "2060.00", "2060.00", "0.00", true, []]);
  assert.equal((await m.registrosDe("recibos")).find((x) => x.id === r.id)!.data.ingreso_finanzas, fin.id);
  assert.equal((await m.sql("select count(*)::int as n from ledger where area_id = $1", [fin.area]))[0].n, antesFinanzas, "no se tocó Finanzas");
  // la lectura dice si el depósito cuadra
  const leido = (await m.correr(m.ana, "nomina", { ahora: AHORA })).empleos[0].por_periodo.find((x: any) => x.recibo === r.id);
  assert.deepEqual(leido.finanzas, { movimiento: fin.id, importe: "2060.00", diferencia: "0.00", cuadra: true });
  // el mismo ingreso no se liga a otro recibo
  const otro = (await m.registrosDe("recibos")).find((x) => !x.archived && x.id !== r.id)!;
  await assert.rejects(m.correr(m.ana, "ligar_recibo", { recibo: otro.id, finanzas: fin.area, movimiento: fin.id, motivo: MOTIVO }), falla("invalido", /ya está ligado/));
  // un ingreso que no cuadra se liga y lo dice
  const corto = await ingresoDeFinanzas(m, 190000, { fecha: sumar(otro.data.fecha_pago, 12) });
  const dicho = await m.correr(m.ana, "ligar_recibo", { recibo: otro.id, finanzas: corto.area, movimiento: corto.id, motivo: MOTIVO });
  assert.deepEqual([dicho.cuadra, dicho.diferencia], [false, "-160.00"]);
  assert.ok(dicho.avisos.length === 2 && /difieren/.test(dicho.avisos[0]) && /días después/.test(dicho.avisos[1]), JSON.stringify(dicho.avisos));
  // lo que no es un ingreso, o no existe, no se liga
  const gasto = await ingresoDeFinanzas(m, -500, { clase: "gasto" });
  await assert.rejects(m.correr(m.ana, "ligar_recibo", { recibo: otro.id, finanzas: gasto.area, movimiento: gasto.id, motivo: MOTIVO }), falla("invalido", /no un ingreso/));
  await assert.rejects(m.correr(m.ana, "ligar_recibo", { recibo: otro.id, finanzas: fin.area, movimiento: randomUUID(), motivo: MOTIVO }), falla("no_existe"));
  await assert.rejects(m.correr(m.ana, "ligar_recibo", { recibo: r.id, finanzas: corto.area, motivo: MOTIVO }), falla("no_existe", /huella/));
  // quitar el enlace deja intacto el ingreso
  await m.correr(m.ana, "ligar_recibo", { recibo: r.id, finanzas: fin.area, quitar: true, motivo: MOTIVO });
  assert.equal((await m.registrosDe("recibos")).find((x) => x.id === r.id)!.data.ingreso_finanzas ?? null, null);
  assert.equal((await m.sql("select archived from records where id = $1", [fin.id]))[0].archived, false);
});

test("la parte de nómina se activa después, exige turnos y el tablero se pone al día sin pisar lo editado", async () => {
  const solo = (await runAction(m.pool, registro, m.ana, "trabajo.crear_trabajo", { espacio: m.espacio, nombre: "Solo turnos", partes: ["turnos"], motivo: MOTIVO })) as any;
  const nomina = (id: string, e: object = {}) => runAction(m.pool, registro, m.ana, `trabajo.${id}`, { area: solo.area, ...e }) as Promise<any>;
  await assert.rejects(nomina("nomina"), falla("invalido", /parte de nómina/));
  await assert.rejects(runAction(m.pool, registro, m.ana, "trabajo.crear_trabajo", { espacio: m.espacio, nombre: "Sin turnos", partes: ["nomina"], motivo: MOTIVO }), falla("invalido", /parte de turnos/));
  const a = await nomina("activar_parte", { parte: "nomina", motivo: MOTIVO });
  assert.deepEqual([a.ya_activa, Object.keys(a.colecciones).sort(), a.tableros.length], [false, ["conceptos", "entregas_de_fondo", "fondos_de_ahorro", "recibos", "tipos_de_concepto"], 1]);
  assert.equal((await nomina("activar_parte", { parte: "nomina", motivo: MOTIVO })).ya_activa, true);
  assert.equal((await m.sql("select count(*)::int as n from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.key = 'tipos_de_concepto'", [solo.area]))[0].n, 79);
  assert.deepEqual((await m.sql("select name from dashboards where area_id = $1", [solo.area])).map((t) => t.name).sort(), ["Calendario", "Horas y pago", "Hoy", "Nómina"]);

  // «actualizar_trabajo»: sin cambios no hace nada; si falta el tablero lo añade; si lo editaron, deja el suyo
  const igual = () => nomina("actualizar_trabajo", { motivo: MOTIVO });
  assert.deepEqual(await igual(), { creadas: [], campos_anadidos: {}, tableros_cambiados: [], tableros_editados: [] });
  await m.sql("delete from dashboards where area_id = $1 and name = 'Nómina'", [solo.area]);
  assert.deepEqual((await igual()).tableros_cambiados, ["Nómina"]);
  assert.deepEqual(await igual(), { creadas: [], campos_anadidos: {}, tableros_cambiados: [], tableros_editados: [] });
  await m.sql("update dashboards set definition = jsonb_set(definition, '{bloques}', (definition -> 'bloques') - 8) where area_id = $1 and name = 'Nómina'", [solo.area]);
  assert.deepEqual(await igual(), { creadas: [], campos_anadidos: {}, tableros_cambiados: [], tableros_editados: ["Nómina"] });
  assert.equal((await m.sql("select count(*)::int as n from dashboards where area_id = $1 and name like 'Nómina%'", [solo.area]))[0].n, 1);
  // una colección a la que le falta un campo del módulo lo recupera sin tocar los datos
  const admin = await m.base.admin();
  try {
    await admin.query("begin");
    await admin.query("set local session_replication_role = replica");
    await admin.query("update collections set schema = jsonb_set(schema, '{campos}', (schema -> 'campos') - 'nota') where area_id = $1 and key = 'recibos'", [solo.area]);
    await admin.query("commit");
  } finally {
    await admin.end();
  }
  assert.deepEqual((await igual()).campos_anadidos, { recibos: ["nota"] });
  // un tablero con el mismo nombre pero ajeno no se pisa: el nuevo va aparte
  await m.sql("delete from dashboards where area_id = $1 and name = 'Nómina'", [solo.area]);
  await m.sql("insert into dashboards (workspace_id, area_id, name, definition) values ($1, $2, 'Nómina', '{\"bloques\":[]}')", [m.espacio, solo.area]).catch(() => null);
  const aparte = await igual();
  assert.ok(aparte.tableros_cambiados.length === 1 && /^Nómina/.test(aparte.tableros_cambiados[0]));
  // un área sin nómina no gana la parte al actualizarse
  const turnos = (await runAction(m.pool, registro, m.ana, "trabajo.crear_trabajo", { espacio: m.espacio, nombre: "Turnos otra", motivo: MOTIVO })) as any;
  assert.deepEqual(await runAction(m.pool, registro, m.ana, "trabajo.actualizar_trabajo", { area: turnos.area, motivo: MOTIVO }), { creadas: [], campos_anadidos: {}, tableros_cambiados: [], tableros_editados: [] });
});

test("el tablero «Nómina»: sin recibos dice cómo empezar y no pone ceros; con recibos lleva lo último, su composición y el ISR del año", async () => {
  const vacia = (await runAction(m.pool, registro, m.ana, "trabajo.crear_trabajo", { espacio: m.espacio, nombre: "Nueva", partes: ["turnos", "nomina"], motivo: MOTIVO })) as any;
  const vista = async (area: string, tablero: string) => (await runAction(m.pool, registro, m.ana, "trabajo.ver_tablero_trabajo", { tablero, ahora: AHORA })) as any;
  const tabla = async (area: string) => (await m.sql("select id from dashboards where area_id = $1 and name = 'Nómina'", [area]))[0].id as string;
  const v0 = await vista(vacia.area, await tabla(vacia.area));
  assert.deepEqual(Object.entries(v0.datos).filter(([, x]: any) => x.estado !== "ok"), []);
  assert.equal(v0.datos["neto-ultimo"].valor, null, "sin recibos la cifra no es cero");
  assert.match(JSON.stringify(v0.definicion), /Aún no hay recibos: captura uno, sube su XML/);
  assert.equal(v0.datos["isr-anual"].valor, null);
  assert.equal(v0.datos.faltan.valor, null);
  assert.deepEqual([v0.datos.percepciones.partes, v0.datos.deducciones.partes], [[], []]);

  const v = await vista(m.area, await tabla(m.area));
  assert.deepEqual(Object.entries(v.datos).filter(([, x]: any) => x.estado !== "ok"), []);
  assert.equal(v.datos["neto-ultimo"].valor, 206000);
  assert.deepEqual(v.datos["ultimo-tira"].cifras.map((c: any) => c.valor), [250000, 44000, 0]);
  assert.deepEqual(v.datos.percepciones.partes.map((f: any) => [f.etiqueta, f.valor]), [["Sueldo", 200000], ["Bono de comedor", 50000]]);
  assert.deepEqual(v.datos.deducciones.partes.map((f: any) => [f.etiqueta, f.valor]), [["Fondo de ahorro 10%", 20000], ["ISR", 18000], ["IMSS", 6000]]);
  // el ISR del año: lo que dicen los recibos pagados este año (18,000 centavos cada uno)
  const delAnio = (await m.registrosDe("recibos")).filter((r) => !r.archived && Number(r.data.fecha_pago.slice(0, 4)) === ANIO).length;
  assert.equal(v.datos["isr-anual"].valor, 18000 * delAnio);
  assert.equal(v.datos.faltan.valor, 0);
  assert.equal(v.datos["proximo-pago"].filas.length, 1);
  assert.ok(v.datos["neto-periodos"].puntos.length >= 3);
});

test("un recibo que cruza el año cuenta en el año de su FECHA DE PAGO, no en el del periodo: semana de diciembre pagada en enero (fechas fijas)", async () => {
  // fechas fijas y lejanas: no dependen del reloj ni chocan con los recibos de las otras pruebas
  const cruce = await m.correr(m.ana, "registrar_recibo", semanal("2041-12-30", { periodo_hasta: "2042-01-05", fecha_pago: "2042-01-10", periodicidad: "02" }));
  const lee = (anio?: number) => m.correr(m.ana, "nomina", { ahora: aInstante("2042-02-03", "12:00", Z), ...(anio ? { anio } : {}) }).then((r) => r.empleos[0]);
  const de2042 = await lee(2042);
  assert.deepEqual([de2042.acumulado.recibos, de2042.acumulado.bruto, de2042.acumulado.isr_retenido, de2042.por_periodo.map((r: any) => r.recibo)], [1, "2500.00", "180.00", [cruce.recibo]]);
  // el periodo empezó en 2041, pero ese año no lo cuenta
  const de2041 = await lee(2041);
  assert.deepEqual([de2041.acumulado.recibos, de2041.acumulado.isr_retenido, de2041.por_periodo], [0, "0.00", []]);
  // por omisión, el año de «hoy» (2042) y el acumulado por año lo trae en su ejercicio
  const sinAnio = await lee();
  assert.equal(sinAnio.anio, 2042);
  assert.deepEqual(sinAnio.por_anio.map((a: any) => [a.anio, a.isr_retenido]).filter(([a]: any) => a >= 2041), [[2042, "180.00"]]);
  // y el contrario: un periodo que termina el 31 de diciembre y se paga el 2 de enero tampoco cae en el año del periodo
  await m.correr(m.ana, "registrar_recibo", semanal("2043-12-25", { periodo_hasta: "2043-12-31", fecha_pago: "2044-01-02" }));
  assert.deepEqual((await lee(2043)).acumulado.recibos, 0);
  assert.deepEqual((await lee(2044)).acumulado.recibos, 1);
  // un recibo con el periodo y el pago en diciembre sí cuenta en ese año
  await m.correr(m.ana, "registrar_recibo", semanal("2045-12-18", { periodo_hasta: "2045-12-24", fecha_pago: "2045-12-29" }));
  assert.deepEqual((await lee(2045)).acumulado.recibos, 1);
});

test("actualizar_trabajo automática: reemplaza dos veces sin copia «con recibos», respeta lo editado y lo archivado, y no la hace quien solo escribe datos", async () => {
  const hecha = (await runAction(m.pool, registro, m.ana, "trabajo.crear_trabajo", { espacio: m.espacio, nombre: "Automática", partes: ["turnos", "nomina"], motivo: MOTIVO })) as any;
  const auto = (actor: Actor = m.ana) => runAction(m.pool, registro, actor, "trabajo.actualizar_trabajo", { area: hecha.area, motivo: MOTIVO, automatico: true }) as Promise<any>;
  const tablero = async () => (await m.sql("select id, version, factory_version, visible, name from dashboards where area_id = $1 and name in ('Nómina', 'Mío')", [hecha.area]))[0];
  const cuantos = async () => (await m.sql("select count(*)::int as n from dashboards where area_id = $1", [hecha.area]))[0].n as number;
  const total = await cuantos();
  const viejo = JSON.stringify(tableroDeNomina(false));
  // el de antes del fondo, sin editar: se reemplaza y queda de fábrica; otra puesta al día lo vuelve a reemplazar
  await m.sql("update dashboards set definition = $2 where id = $1", [(await tablero()).id, viejo]);
  assert.deepEqual((await auto()).tableros_cambiados, ["Nómina"]);
  const t = await tablero();
  assert.equal(t.factory_version, t.version);
  await m.sql("update dashboards set definition = jsonb_set(definition, '{bloques}', (definition -> 'bloques') - 8) where id = $1", [t.id]);
  assert.deepEqual((await auto()).tableros_cambiados, ["Nómina"]);
  assert.equal(await cuantos(), total);
  // editado: se respeta sin copia
  await m.sql("update dashboards set definition = jsonb_set(definition, '{bloques}', (definition -> 'bloques') - 8), version = version + 1 where id = $1", [t.id]);
  assert.deepEqual(await auto(), { creadas: [], campos_anadidos: {}, tableros_cambiados: [], tableros_editados: ["Nómina"] });
  assert.equal(await cuantos(), total);
  // archivado y renombrado: no vuelve
  await m.sql("update dashboards set definition = '{\"bloques\":[]}', visible = false, name = 'Mío', version = version + 1 where id = $1", [t.id]);
  assert.deepEqual((await auto()).tableros_cambiados, []);
  assert.equal(await cuantos(), total);
  // sin «automatico» vuelve a crearse
  assert.deepEqual(((await runAction(m.pool, registro, m.ana, "trabajo.actualizar_trabajo", { area: hecha.area, motivo: MOTIVO })) as any).tableros_cambiados, ["Nómina"]);
  await assert.rejects(runAction(m.pool, registro, agente, "trabajo.actualizar_trabajo", { area: m.area, motivo: MOTIVO, automatico: true }), falla("sin_permiso"));
});
