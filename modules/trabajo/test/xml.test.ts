import assert from "node:assert/strict";
import { test } from "node:test";
import { extraerRecibo } from "../src/importar-xml.ts";
import { ErrorDeXml, TOPES_DE_XML, leerXml } from "../src/xml.ts";
import { UUID_DE_MENTIRA, xmlDeEjemplo } from "./recibo-ejemplo.ts";

// El lector de XML a la defensiva y el importador del recibo: lo que se confirmó del esquema del SAT, con un
// recibo inventado, y XML malformado y hostil que nunca debe colgar, abrir archivos, ir a la red ni explotar.

const falla = (re: RegExp) => (e: unknown) => e instanceof Error && re.test(e.message);

test("el recibo de ejemplo se lee completo: periodo, folio, salarios, percepciones con gravado y exento, deducciones y neto", () => {
  const r = extraerRecibo(xmlDeEjemplo());
  assert.deepEqual([r.folio_fiscal, r.tipo_nomina, r.fecha_pago, r.periodo_desde, r.periodo_hasta, r.dias_pagados, r.periodicidad, r.moneda], [UUID_DE_MENTIRA, "ordinaria", "2026-12-18", "2026-12-07", "2026-12-13", 7, "02", "MXN"]);
  assert.deepEqual([r.salario_base_cotizacion, r.salario_diario_integrado], [30000, 30500]);
  assert.deepEqual([r.total_percepciones, r.total_deducciones, r.total_otros_pagos, r.neto], [250000, 44000, 0, 206000]);
  assert.deepEqual(r.lineas.map((l) => [l.clase, l.tipo, l.concepto, l.gravado, l.exento, l.importe]), [
    ["percepcion", "001", "Sueldo", 200000, 0, 200000],
    ["percepcion", "030", "Bono de comedor", 10000, 40000, 50000],
    ["deduccion", "002", "ISR", null, null, 18000],
    ["deduccion", "001", "IMSS", null, null, 6000],
    ["deduccion", "004", "Fondo de ahorro 10%", null, null, 20000],
  ]);
  // no guarda datos personales
  assert.doesNotMatch(JSON.stringify(r), /XAXX|AAAA010101|PERSONA|EMPRESA|A0000000000/);
  // el nodo desconocido se ignora sin avisar de él; lo opcional que sí trae no genera avisos
  assert.deepEqual(r.avisos, []);
});

test("lo opcional que falta se dice y no rompe: sin timbre, sin salarios, sin días, sin periodicidad", () => {
  const xml = xmlDeEjemplo({ quitar: [' SalarioBaseCotApor="300.00"', ' SalarioDiarioIntegrado="305.00"', ' NumDiasPagados="7"', ' PeriodicidadPago="02"'], uuid: null });
  const r = extraerRecibo(xml);
  assert.equal(r.folio_fiscal, null);
  assert.deepEqual([r.dias_pagados, r.periodicidad, r.salario_base_cotizacion, r.salario_diario_integrado], [null, null, null, null]);
  assert.equal(r.avisos.length, 5);
  assert.ok(r.avisos.some((a) => /UUID/.test(a)) && r.avisos.some((a) => /SalarioBaseCotApor/.test(a)) && r.avisos.some((a) => /NumDiasPagados/.test(a)));
});

test("sin TotalPercepciones ni TotalDeducciones se suman de sus líneas; si no cuadran con ellas, se rechaza", () => {
  const sin = extraerRecibo(xmlDeEjemplo({ quitar: [' TotalPercepciones="2500.00" TotalDeducciones="440.00"'] }));
  assert.equal(sin.neto, 206000);
  assert.throws(() => extraerRecibo(xmlDeEjemplo({ reemplazar: [['TotalDeducciones="440.00"', 'TotalDeducciones="400.00"']] })), falla(/TotalDeducciones dice 400/));
  assert.throws(() => extraerRecibo(xmlDeEjemplo({ reemplazar: [['Total="2060.00"', 'Total="2000.00"']] })), falla(/Total del comprobante/));
  // un total gravado o exento que no coincide solo avisa
  assert.ok(extraerRecibo(xmlDeEjemplo({ reemplazar: [['TotalExento="400.00"', 'TotalExento="300.00"']] })).avisos.some((a) => /TotalExento/.test(a)));
});

test("otros pagos (el subsidio) suman al neto y la nómina extraordinaria se distingue", () => {
  const conSubsidio = xmlDeEjemplo({
    reemplazar: [
      ['TotalDeducciones="440.00">', 'TotalDeducciones="440.00" TotalOtrosPagos="50.00">'],
      ['SubTotal="2500.00"', 'SubTotal="2550.00"'],
      ['Total="2060.00"', 'Total="2110.00"'],
      ['TipoNomina="O"', 'TipoNomina="E"'],
      ["</nomina12:Deducciones>", '</nomina12:Deducciones><nomina12:OtrosPagos><nomina12:OtroPago TipoOtroPago="002" Clave="O002" Concepto="Subsidio para el empleo" Importe="50.00"><nomina12:SubsidioAlEmpleo SubsidioCausado="50.00"/></nomina12:OtroPago></nomina12:OtrosPagos>'],
    ],
  });
  const r = extraerRecibo(conSubsidio);
  assert.deepEqual([r.total_otros_pagos, r.neto, r.tipo_nomina], [5000, 211000, "extraordinaria"]);
  assert.deepEqual(r.lineas.at(-1), { clase: "otro_pago", tipo: "002", clave: "O002", concepto: "Subsidio para el empleo", gravado: null, exento: null, importe: 5000 });
});

test("no es un recibo: otro XML, otra versión del complemento, fechas o importes malos", () => {
  assert.throws(() => extraerRecibo('<a xmlns="x"><b/></a>'), falla(/no es un comprobante/));
  assert.throws(() => extraerRecibo('<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0"/>'), falla(/no trae el complemento de nómina/));
  assert.throws(() => extraerRecibo(xmlDeEjemplo({ reemplazar: [['Version="1.2"', 'Version="1.1"']] })), falla(/solo se lee el complemento de nómina 1.2/));
  assert.throws(() => extraerRecibo(xmlDeEjemplo({ reemplazar: [['FechaPago="2026-12-18"', 'FechaPago="18/12/2026"']] })), falla(/FechaPago/));
  assert.throws(() => extraerRecibo(xmlDeEjemplo({ reemplazar: [['Importe="180.00"', 'Importe="1,8"']] })), falla(/importe válido/));
  assert.throws(() => extraerRecibo(xmlDeEjemplo({ reemplazar: [['FechaFinalPago="2026-12-13"', 'FechaFinalPago="2026-12-01"']] })), falla(/termina antes de empezar/));
  assert.throws(() => extraerRecibo(xmlDeEjemplo({ reemplazar: [['UUID="00000000-0000-4000-8000-000000000001"', 'UUID="no-es-uuid"']] })), falla(/UUID/));
  // más decimales de los del centavo: se redondea y se avisa
  const r = extraerRecibo(xmlDeEjemplo({ reemplazar: [['Importe="180.00"', 'Importe="180.004"'], ['TotalDeducciones="440.00"', 'TotalDeducciones="440.00"']] }));
  assert.equal(r.total_deducciones, 44000);
  assert.ok(r.avisos.some((a) => /redondeó/.test(a)));
});

test("XML hostil: DTD, entidades, bombas, demasiado grande o profundo: se rechaza sin resolver nada", () => {
  const xxe = '<?xml version="1.0"?><!DOCTYPE c [<!ENTITY x SYSTEM "file:///etc/passwd">]><cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="&x;"/>';
  assert.throws(() => leerXml(xxe), falla(/DTD o entidades/));
  assert.throws(() => leerXml('<!DOCTYPE a [<!ENTITY b "bbbb"><!ENTITY c "&b;&b;&b;">]><a v="&c;"/>'), ErrorDeXml);
  // una entidad que no es de las cinco ni numérica no se expande aunque no haya DTD
  assert.throws(() => leerXml('<a v="&lol;"/>'), falla(/entidad/));
  assert.throws(() => leerXml('<a v="&#0;"/>'), falla(/fuera de rango/));
  assert.throws(() => leerXml('<a v="&#xD800;"/>'), falla(/fuera de rango/));
  assert.equal(leerXml('<a v="&amp;&lt;&gt;&quot;&apos;&#65;&#x42;"/>').atributos.v, "&<>\"'AB");
  // red y archivos: un esquema o una instrucción de proceso no se siguen; son texto
  assert.doesNotThrow(() => leerXml('<?xml-stylesheet href="http://127.0.0.1:1/x.xsl"?><a xsi:schemaLocation="http://127.0.0.1:1/x.xsd" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"/>'));
  // tamaño, profundidad y número de elementos
  assert.throws(() => leerXml(`<a v="${"x".repeat(TOPES_DE_XML.bytes)}"/>`), falla(/pesa más de/));
  assert.throws(() => leerXml("<a>".repeat(TOPES_DE_XML.profundidad + 1) + "</a>".repeat(TOPES_DE_XML.profundidad + 1)), falla(/anida más de/));
  assert.throws(() => leerXml(`<a>${"<b/>".repeat(TOPES_DE_XML.nodos + 1)}</a>`), falla(/más de \d+ elementos/));
  assert.throws(() => leerXml(`<a ${Array.from({ length: TOPES_DE_XML.atributos + 1 }, (_, i) => `k${i}="1"`).join(" ")}/>`), falla(/atributos/));
  assert.throws(() => leerXml(`<a v="${"x".repeat(TOPES_DE_XML.valor + 1)}"/>`), falla(/demasiado largo/));
});

test("XML malformado: cada caso falla con ErrorDeXml y sin colgarse", () => {
  const malos = ["", "   ", "texto", "<a>", "<a></b>", "</a>", "<a><b></a></b>", "<a b=1/>", '<a b="1/>', '<a b="1" b="2"/>', '<a b="1"c="2"/>', "<a/><b/>", "<a/>texto", "<a><!-- sin cerrar</a>", "<a><![CDATA[x</a>", "<?xml sin cerrar", "<1a/>", '<a b="<"/>', "<a", "<a b", "<a b=", '<a b="x"', "<", "<!", "<!-->", "<a/ >"];
  for (const m of malos) assert.throws(() => leerXml(m), ErrorDeXml, JSON.stringify(m));
  for (const raro of [null, undefined, 5, {}, ["<a/>"]]) assert.throws(() => leerXml(raro), ErrorDeXml);
  // por la vía del importador se vuelve un error de dominio con el mismo mensaje
  assert.throws(() => extraerRecibo("<a>"), (e: unknown) => e instanceof Error && (e as { code?: string }).code === "invalido" && /no se pudo leer el XML/.test(e.message));
});

test("un XML grande pero válido y adversarial con muchos atributos y comentarios se lee rápido", () => {
  const t0 = Date.now();
  const cuerpo = Array.from({ length: 5000 }, (_, i) => `<!-- ${i} --><x a="${i}" b="&amp;"/>`).join("");
  const nodo = leerXml(`<r>${cuerpo}</r>`);
  assert.equal(nodo.hijos.length, 5000);
  // y un valor con muchas comillas y símbolos no hace trabajar de más a las expresiones regulares
  leerXml(`<a v='${'"&amp;'.repeat(500)}'/>`);
  assert.ok(Date.now() - t0 < 2000);
});

test("los nombres con acento del complemento (Antigüedad, Año) y los espacios de nombres se leen", () => {
  const n = leerXml('<c:r xmlns:c="urn:uno" xmlns="urn:dos"><s Antigüedad="P1W"/><c:t Año="2026"/></c:r>');
  assert.deepEqual([n.nombre, n.ns, n.hijos[0]!.nombre, n.hijos[0]!.ns, n.hijos[0]!.atributos.Antigüedad, n.hijos[1]!.ns, n.hijos[1]!.atributos.Año], ["r", "urn:uno", "s", "urn:dos", "P1W", "urn:uno", "2026"]);
});

test("mutaciones al azar de un recibo válido (borrar, repetir, cambiar caracteres): solo se lee o se rechaza con un error propio", () => {
  const base = xmlDeEjemplo();
  let semilla = 7;
  const azar = (n: number) => ((semilla = (semilla * 1103515245 + 12345) & 0x7fffffff) % n);
  const raros = ["<", ">", "&", '"', "'", "/", "=", "\u0000", "<!", "]]>", "&#x110000;", "<![CDATA["];
  for (let i = 0; i < 400; i++) {
    let t = base;
    for (let k = 0; k < 1 + azar(4); k++) {
      const p = azar(t.length);
      const modo = azar(3);
      t = modo === 0 ? t.slice(0, p) + t.slice(p + 1 + azar(40)) : modo === 1 ? t.slice(0, p) + raros[azar(raros.length)] + t.slice(p) : t.slice(0, p) + t.slice(p, p + 30) + t.slice(p);
    }
    try {
      extraerRecibo(t);
    } catch (e) {
      assert.ok(e instanceof Error && (e as { code?: string }).code === "invalido", `la mutación ${i} falló con un error que no es del dominio: ${String(e)}`);
    }
  }
});
