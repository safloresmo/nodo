import assert from "node:assert/strict";
import { test } from "node:test";
import { type Carga, type Comprobante, type DeduccionNodo, type Entrada, type NotaDeCotejo, type ReciboNodo, arreglosEntre, compararCotejo, pendientesDelCotejo } from "../src/cotejo.ts";
import { TOPES_DE_LOTE, leerComprobante, leerLote } from "../src/cotejo-xml.ts";
import { RFC_DE_MENTIRA, uuid, xmlDeFactura, xmlDeNomina } from "./cotejo-ejemplos.ts";

const E = 2098;
const HOY = "2098-12-22";
const recibo = (n: number, fecha: string, ganado: number, retenido: number, extra: Partial<ReciboNodo> = {}): ReciboNodo => ({ id: `r${n}`, version: 1, fecha, folio: null, ganado, retenido, moneda: "MXN", empleo: "Oficina", ...extra });
const comp = (n: number, fecha: string, monto: number, isr: number, extra: Partial<Comprobante> = {}): Comprobante => ({ uuid: uuid(n), fecha, tipo: "N", monto, gravado: monto, exento: 0, isr_retenido: isr, uso_cfdi: "CN01", forma_pago: null, emisor: "Empresa", moneda: "MXN", ...extra });
const carga = (corte: string, via: Carga["via"] = "xml", extra: Partial<Carga> = {}): Carga => ({ ejercicio: E, via, corte, recibos: null, ganado: null, retenido: null, traido: HOY, ...extra });
const entrada = (p: Partial<Entrada>): Entrada => ({ ejercicio: E, hoy: HOY, recibos: [], comprobantes: [], cargas: [carga("2098-12-21")], deducciones: [], notas: [], ...p });
const estados = (e: Partial<Entrada>) => compararCotejo(entrada(e)).recibos.map((i) => [i.recibo ?? i.folio_sat, i.estado]);

test("por folio fiscal: cuadra, y si el monto cambia, no dicen lo mismo", () => {
  const v = compararCotejo(entrada({ recibos: [recibo(1, "2098-04-15", 2250000, 400000, { folio: uuid(1) }), recibo(2, "2098-04-30", 2250000, 400000, { folio: uuid(2) })], comprobantes: [comp(1, "2098-04-15", 2250000, 400000), comp(2, "2098-04-30", 2250000, 300000)] }));
  assert.deepEqual(v.recibos.map((i) => i.estado), ["cuadra", "no_dicen_lo_mismo"]);
  assert.equal(v.recibos[1]!.diferencia, 100000);
  assert.deepEqual(v.recibos[1]!.difiere, ["retenido"]);
  assert.equal(v.titular, "sat_retuvo_menos");
  assert.equal(v.diferencia_retenido, 100000);
  assert.equal(v.cuadran.recibos, 1);
});

test("sin folio: por fecha y montos, solo si el candidato es único", () => {
  assert.deepEqual(estados({ recibos: [recibo(1, "2098-05-15", 100000, 10000)], comprobantes: [comp(1, "2098-05-15", 100000, 10000)] }), [["r1", "cuadra"]]);
  // lo mismo de ganado y distinto de retenido, único ese día: se emparejan y se dice que no coinciden
  assert.deepEqual(estados({ recibos: [recibo(1, "2098-05-15", 100000, 10000)], comprobantes: [comp(1, "2098-05-15", 100000, 5000)] }), [["r1", "no_dicen_lo_mismo"]]);
  // todo distinto el mismo día: no se adivina que sean el mismo
  assert.deepEqual(estados({ recibos: [recibo(1, "2098-05-15", 100000, 10000)], comprobantes: [comp(1, "2098-05-15", 90000, 5000)] }).map((x) => x[1]), ["falta_en_sat", "falta_en_nodo"]);
});

test("dos recibos iguales el mismo día no se emparejan sin folio: no se adivina", () => {
  const v = compararCotejo(entrada({ recibos: [recibo(1, "2098-06-15", 100000, 10000), recibo(2, "2098-06-15", 100000, 10000)], comprobantes: [comp(1, "2098-06-15", 100000, 10000), comp(2, "2098-06-15", 100000, 10000)] }));
  assert.deepEqual(v.recibos.map((i) => i.estado), ["sin_emparejar", "sin_emparejar"]);
  assert.equal(v.recibos[0]!.candidatos, 2);
  // con su folio sí se emparejan
  const con = compararCotejo(entrada({ recibos: [recibo(1, "2098-06-15", 100000, 10000, { folio: uuid(2) }), recibo(2, "2098-06-15", 100000, 10000, { folio: uuid(1) })], comprobantes: [comp(1, "2098-06-15", 100000, 10000), comp(2, "2098-06-15", 100000, 10000)] }));
  assert.deepEqual(con.recibos.map((i) => i.estado), ["cuadra", "cuadra"]);
  // uno en Nodo y dos iguales en el SAT: tampoco
  assert.deepEqual(estados({ recibos: [recibo(1, "2098-06-15", 100000, 10000)], comprobantes: [comp(1, "2098-06-15", 100000, 10000), comp(2, "2098-06-15", 100000, 10000)] }).map((x) => x[1]), ["sin_emparejar"]);
});

test("folio repetido: el SAT lo cuenta una vez y un folio repetido en Nodo solo empareja al primero", () => {
  const v = compararCotejo(entrada({ recibos: [recibo(1, "2098-07-15", 100000, 10000, { folio: uuid(1) }), recibo(2, "2098-07-20", 80000, 8000, { folio: uuid(1) })], comprobantes: [comp(1, "2098-07-15", 100000, 10000), comp(1, "2098-07-15", 100000, 10000)] }));
  assert.deepEqual(v.recibos.map((i) => [i.recibo, i.estado]), [["r1", "cuadra"], ["r2", "falta_en_sat"]]);
  assert.match(v.avisos.join(" "), /mismo folio fiscal/);
  assert.equal(v.sat?.recibos, 1);
});

test("recibo corregido por el patrón: el folio ya no es el mismo y el cotejo lo dice sin adivinar", () => {
  const v = compararCotejo(entrada({ recibos: [recibo(1, "2098-04-15", 2250000, 400000, { folio: uuid(7) })], comprobantes: [comp(9, "2098-04-15", 2250000, 300000)] }));
  assert.equal(v.recibos[0]!.estado, "no_dicen_lo_mismo");
  assert.deepEqual(v.recibos[0]!.difiere, ["retenido", "folio"]);
});

test("aguinaldo y quincena el mismo día: cada uno con el suyo", () => {
  const v = compararCotejo(entrada({ recibos: [recibo(1, "2098-12-15", 2250000, 400000), recibo(2, "2098-12-15", 500000, 100000)], comprobantes: [comp(1, "2098-12-15", 500000, 100000), comp(2, "2098-12-15", 2250000, 400000)] }));
  assert.deepEqual(v.recibos.map((i) => [i.ganado_sat, i.estado]), [[500000, "cuadra"], [2250000, "cuadra"]].sort());
  assert.equal(v.titular, "cuadra");
});

test("un recibo posterior al corte del SAT no es «falta»: todavía no aparece; uno futuro, aún no te lo pagan", () => {
  const v = compararCotejo(entrada({ cargas: [carga("2098-12-01")], recibos: [recibo(1, "2098-11-30", 100000, 10000), recibo(2, "2098-12-10", 100000, 10000), recibo(3, "2098-12-31", 100000, 10000)], comprobantes: [comp(9, "2098-01-15", 1, 0)] }));
  const por = Object.fromEntries(v.recibos.filter((i) => i.recibo).map((i) => [i.recibo, [i.estado, i.motivo]]));
  assert.deepEqual(por.r1, ["falta_en_sat", null]);
  assert.deepEqual(por.r2, ["aun", "despues_del_corte"]);
  assert.deepEqual(por.r3, ["aun", "futuro"]);
});

test("otra moneda no se compara y se avisa; una nota de crédito resta y no se juzga", () => {
  const v = compararCotejo(entrada({ recibos: [recibo(1, "2098-03-15", 100000, 0, { moneda: "USD" })], comprobantes: [comp(1, "2098-03-15", 100000, 0, { moneda: "USD" }), comp(2, "2098-03-10", 50000, 0, { tipo: "E", uso_cfdi: "D01", moneda: "MXN" })] }));
  assert.equal(v.recibos.length, 0);
  assert.match(v.avisos.join(" "), /otra moneda/);
  assert.deepEqual(v.facturas.map((f) => [f.estado, f.monto]), [["nota_de_credito", -50000]]);
});

test("solo los totales del visor: compara totales, no recibo por recibo", () => {
  const v = compararCotejo(entrada({ cargas: [carga("2098-12-21", "totales", { recibos: 24, ganado: 52425000, retenido: 9250000 })], recibos: [recibo(1, "2098-04-15", 52425000, 9750000)].concat(Array.from({ length: 24 }, (_, i) => recibo(10 + i, "2098-01-10", 0, 0)).slice(0, 23)) }));
  assert.equal(v.recibos.length, 0);
  assert.equal(v.titular, "sat_retuvo_menos");
  assert.equal(v.diferencia_retenido, 500000);
  assert.match(v.avisos.join(" "), /solo los totales/);
});

test("sin nada traído, no hay datos", () => {
  const v = compararCotejo(entrada({ cargas: [] }));
  assert.equal(v.hay_datos, false);
  assert.equal(v.titular, "sin_datos");
  assert.equal(pendientesDelCotejo(v).firmeza, "sin_cotejo");
});

const ded = (n: number, concepto: string, monto: number, fecha: string, comprobante: string | null = null): DeduccionNodo => ({ id: `d${n}`, concepto, monto, fecha, comprobante });
test("facturas: cuadra, sin clasificar, efectivo, falta en Nodo y falta en el SAT", () => {
  const v = compararCotejo(
    entrada({
      comprobantes: [
        comp(10, "2098-02-10", 2000000, 0, { tipo: "I", uso_cfdi: "D01", forma_pago: "04", emisor: "Dentista" }),
        comp(11, "2098-03-10", 400000, 0, { tipo: "I", uso_cfdi: "G03", forma_pago: "04", emisor: "Laboratorio" }),
        comp(12, "2098-05-09", 300000, 0, { tipo: "I", uso_cfdi: "D01", forma_pago: "01", emisor: "Consultorio" }),
        comp(13, "2098-06-09", 100000, 0, { tipo: "I", uso_cfdi: "D02", forma_pago: "03", emisor: "Optica" }),
      ],
      deducciones: [ded(1, "Dentista", 2000000, "2098-02-10", `folio ${uuid(10)}`), ded(2, "Algo sin factura", 70000, "2098-07-01")],
    }),
  );
  const por = Object.fromEntries(v.facturas.map((f) => [f.concepto, f.estado]));
  assert.equal(por.Dentista, "cuadra");
  assert.equal(por["Factura de Laboratorio"], "sin_clasificar");
  assert.equal(por["Factura de Consultorio"], "efectivo");
  assert.equal(por["Factura de Optica"], "falta_en_nodo");
  assert.equal(por["Algo sin factura"], "falta_en_sat");
  assert.match(v.facturas.find((f) => f.estado === "efectivo")!.fundamento!, /151, fracción I/);
  assert.doesNotMatch(v.facturas.map((f) => f.explica).join(" "), /vigente en el SAT/);
});

test("«ya lo pedí» y «entendido» valen mientras el renglón siga igual; lo entendido no pesa en los pendientes", () => {
  const base = { recibos: [recibo(1, "2098-05-15", 100000, 10000)], comprobantes: [comp(9, "2098-01-15", 1, 0)] };
  const nota = (estado: NotaDeCotejo["estado"], sobre: string): NotaDeCotejo => ({ id: "n", version: 1, clave: "r:r1", estado, sobre, fecha: "2098-12-20", etiqueta: null, detalle: null, monto: null });
  assert.deepEqual(compararCotejo(entrada({ ...base, notas: [nota("pedido", "falta_en_sat")] })).recibos.find((i) => i.recibo === "r1")!.nota, { estado: "pedido", fecha: "2098-12-20" });
  assert.equal(compararCotejo(entrada({ ...base, notas: [nota("pedido", "no_dicen_lo_mismo")] })).recibos.find((i) => i.recibo === "r1")!.nota, null);
  const entendida = compararCotejo(entrada({ ...base, notas: [nota("entendido", "falta_en_sat")] }));
  assert.equal(pendientesDelCotejo(entendida).pendientes.filter((p) => p.clave.startsWith("r:")).length, 0);
  const confirmada: NotaDeCotejo = { ...nota("confirmado", "falta_en_sat"), id: "c" };
  const pedida = pendientesDelCotejo(compararCotejo(entrada({ ...base, notas: [confirmada, nota("pedido", "falta_en_sat")] })));
  assert.equal(pedida.pendientes.find((p) => p.clave === "r:r1")!.tipo, "esperando");
});

test("lo que se arregló sale de comparar antes y después", () => {
  const rs = [recibo(1, "2098-04-15", 100000, 10000, { folio: uuid(1) }), recibo(2, "2098-04-30", 100000, 10000, { folio: uuid(2) })];
  const antes = compararCotejo(entrada({ recibos: rs, comprobantes: [comp(1, "2098-04-15", 100000, 5000)] }));
  const despues = compararCotejo(entrada({ recibos: rs, comprobantes: [comp(1, "2098-04-15", 100000, 10000), comp(2, "2098-04-30", 100000, 10000)] }));
  assert.deepEqual(arreglosEntre(antes, despues).map((a) => [a.clave, a.detalle]), [["r:r1", "Ya cuadra"], ["r:r2", "Ya aparece"]]);
  assert.deepEqual(arreglosEntre(despues, despues), []);
});

// ---------- con XML solo se sabe qué archivos se trajeron ----------

const cuatro = [recibo(1, "2098-03-15", 100000, 10000), recibo(2, "2098-04-15", 100000, 10000), recibo(3, "2098-05-15", 100000, 10000), recibo(4, "2098-06-15", 100000, 10000)];
const dos = [comp(1, "2098-03-15", 100000, 10000), comp(2, "2098-04-15", 100000, 10000)];
const confirmado = (clave: string): NotaDeCotejo => ({ id: `n${clave}`, version: 1, clave, estado: "confirmado", sobre: "falta_en_sat", fecha: "2098-12-20", etiqueta: null, detalle: null, monto: null });

test("con XML, lo que no está entre los archivos no se da por ausente del SAT: se busca primero en el visor", () => {
  const v = compararCotejo(entrada({ recibos: cuatro, comprobantes: dos }));
  assert.equal(v.titular, "faltan_en_archivos");
  assert.equal(v.diferencia_retenido, 20000);
  const faltan = v.recibos.filter((i) => i.estado === "falta_en_sat");
  assert.equal(faltan.length, 2);
  assert.ok(faltan.every((i) => !i.confirmado));
  const p = pendientesDelCotejo(v);
  assert.deepEqual(p.pendientes.map((x) => x.tipo), ["traer", "traer"]);
  assert.match(p.pendientes[0]!.detalle, /traer su XML o buscarlo en el visor/);
  assert.equal(p.firmeza, "con_dudas");
});

test("«Tampoco está en el visor» lo confirma: solo entonces el titular dice que al SAT le faltan", () => {
  const v = compararCotejo(entrada({ recibos: cuatro, comprobantes: dos, notas: [confirmado("r:r3")] }));
  assert.equal(v.recibos.find((i) => i.recibo === "r3")!.confirmado, true);
  assert.equal(v.recibos.find((i) => i.recibo === "r4")!.confirmado, false);
  assert.equal(v.titular, "faltan_en_archivos", "queda uno sin confirmar");
  const todos = compararCotejo(entrada({ recibos: cuatro, comprobantes: dos, notas: [confirmado("r:r3"), confirmado("r:r4")] }));
  assert.equal(todos.titular, "sat_retuvo_menos");
  assert.match(pendientesDelCotejo(todos).pendientes[0]!.detalle, /confirmado: no está en el visor/);
  // una nota de otra cosa no confirma nada
  const otra = { ...confirmado("r:r3"), sobre: "no_dicen_lo_mismo" };
  assert.equal(compararCotejo(entrada({ recibos: cuatro, comprobantes: dos, notas: [otra] })).recibos.find((i) => i.recibo === "r3")!.confirmado, false);
});

test("con los totales escritos a mano, el visor sí lo dice: el titular es el de siempre", () => {
  const v = compararCotejo(entrada({ cargas: [carga("2098-12-21", "totales", { recibos: 2, ganado: 200000, retenido: 20000 })], recibos: cuatro }));
  assert.equal(v.titular, "sat_retuvo_menos");
  assert.equal(v.diferencia_retenido, 20000);
});

test("con totales a mano y XML del mismo corte, si los totales cuadran con Nodo un recibo sin XML no es un pendiente", () => {
  const e = { cargas: [carga("2098-12-21"), carga("2098-12-21", "totales", { recibos: 4, ganado: 400000, retenido: 40000 })], recibos: cuatro, comprobantes: dos };
  const v = compararCotejo(entrada(e));
  assert.deepEqual(v.recibos.map((i) => [i.estado, i.sin_xml]), [["cuadra", false], ["cuadra", false], ["cuadra", true], ["cuadra", true]]);
  assert.equal(v.titular, "cuadra");
  assert.deepEqual(pendientesDelCotejo(v), { firmeza: "firme", pendientes: [] });
  // si los totales no cuadran con Nodo, los que faltan siguen siendo pendientes
  const mal = compararCotejo(entrada({ ...e, cargas: [carga("2098-12-21"), carga("2098-12-21", "totales", { recibos: 4, ganado: 400000, retenido: 30000 })] }));
  assert.equal(mal.recibos.filter((i) => i.estado === "falta_en_sat").length, 2);
  assert.equal(mal.titular, "sat_retuvo_menos");
});

// ---------- lectura de los XML ----------

test("lee nómina y facturas y guarda solo lo permitido", () => {
  const n = leerComprobante(xmlDeNomina({ fecha: "2098-04-15", gravado: 20000, exento: 2500, isr: 4000 }), RFC_DE_MENTIRA);
  assert.deepEqual(n, { uuid: uuid(1), fecha: "2098-04-15", tipo: "N", monto: 2250000, gravado: 2000000, exento: 250000, isr_retenido: 400000, uso_cfdi: "CN01", forma_pago: null, emisor: "EMPRESA DE MENTIRA SA DE CV", moneda: "MXN" });
  const f = leerComprobante(xmlDeFactura({ fecha: "2098-05-09", total: 3000, forma: "01" }), null);
  assert.equal(f.tipo, "I");
  assert.equal(f.forma_pago, "01");
  assert.equal(f.exento, 300000);
  assert.equal(leerComprobante(xmlDeFactura({ fecha: "2098-05-09", total: 3000, tipo: "E" }), null).tipo, "E");
  const guardado = JSON.stringify([n, f]);
  for (const prohibido of [RFC_DE_MENTIRA, "ZZZZ990101HDFZZZ99", "98765432109", "PERSONA DE MENTIRA"]) assert.ok(!guardado.includes(prohibido), prohibido);
});

test("un lote con un archivo malo guarda los buenos y dice cuál falló y por qué, sin repetir su contenido", () => {
  const entidad = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY SECRETO SYSTEM "file:///etc/passwd">]><cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" TipoDeComprobante="I">&SECRETO;</cfdi:Comprobante>`;
  const enorme = `<a>${"<b/>".repeat(30_000)}</a>`;
  const { leidos, rechazados } = leerLote(
    [
      { nombre: "bueno.xml", xml: xmlDeNomina({ fecha: "2098-04-15", gravado: 20000, isr: 4000 }) },
      { nombre: "entidad.xml", xml: entidad },
      { nombre: "enorme.xml", xml: enorme },
      { nombre: "otra-persona.xml", xml: xmlDeFactura({ fecha: "2098-05-09", total: 3000, rfc: "ZZZ010101ZZZ" }) },
      { nombre: "pago.xml", xml: xmlDeFactura({ fecha: "2098-05-09", total: 3000 }).replace('TipoDeComprobante="I"', 'TipoDeComprobante="P"') },
      { nombre: "sin-folio.xml", xml: xmlDeNomina({ fecha: "2098-04-15", gravado: 20000, isr: 4000, uuid: null }) },
      { nombre: "basura.xml", xml: "esto no es xml" },
      { nombre: "hostil.xml", xml: xmlDeNomina({ fecha: "2098-04-15", gravado: 20000, isr: 4000 }).replace('Version="1.2"', 'Version="SECRETO-HOSTIL"') },
      { nombre: "no-cuadra.xml", xml: xmlDeNomina({ fecha: "2098-04-15", gravado: 20000, isr: 4000 }).replace('TotalPercepciones="20000.00"', 'TotalPercepciones="777.77"') },
    ],
    RFC_DE_MENTIRA,
  );
  assert.equal(leidos.length, 1);
  assert.deepEqual(rechazados.map((r) => r.archivo), ["entidad.xml", "enorme.xml", "otra-persona.xml", "pago.xml", "sin-folio.xml", "basura.xml", "hostil.xml", "no-cuadra.xml"]);
  const mensajes = rechazados.map((r) => r.motivo).join(" | ");
  assert.match(mensajes, /declaración DTD o de entidades/);
  assert.match(mensajes, /demasiado grande o complejo/);
  assert.throws(() => leerComprobante(`<a>${"x".repeat(1_100_000)}</a>`, null), /pesa más de 1 MB/);
  assert.match(mensajes, /no es del RFC de tu perfil/);
  assert.ok(!/SECRETO|passwd|ZZZ010101ZZZ|777/.test(mensajes), mensajes);
  assert.match(mensajes, /no trae el complemento de nómina 1.2/);
  assert.match(mensajes, /el recibo no cuadra/);
  assert.ok(rechazados.every((r) => r.motivo.length <= 160));
});

test("el RFC del receptor solo se compara si el perfil lo trae", () => {
  const otra = xmlDeFactura({ fecha: "2098-05-09", total: 3000, rfc: "ZZZ010101ZZZ" });
  assert.equal(leerComprobante(otra, null).tipo, "I");
  assert.throws(() => leerComprobante(otra, RFC_DE_MENTIRA), /no es del RFC de tu perfil/);
  assert.equal(leerComprobante(otra, "zzz010101zzz").tipo, "I");
});

test("un lote pasado de archivos o de tamaño se rechaza entero antes de leer nada", () => {
  const uno = { nombre: "a.xml", xml: "<a/>" };
  assert.throws(() => leerLote(Array.from({ length: TOPES_DE_LOTE.archivos + 1 }, () => uno), null), /a lo más 100 archivos/);
  assert.throws(() => leerLote(Array.from({ length: 10 }, () => ({ nombre: "g.xml", xml: "x".repeat(90_000) })), null), /pesa más de/);
});
