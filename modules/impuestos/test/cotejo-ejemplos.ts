// Comprobantes INVENTADOS para probar el cotejo: RFC, nombres y folios de mentira, importes redondos.

export const RFC_DE_MENTIRA = "XAXX010101000";
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const timbre = (u: string | null) => `<tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="1.1" ${u ? `UUID="${u}"` : ""} FechaTimbrado="2026-01-01T00:00:00"/>`;

/** Un recibo de nómina: sueldo gravado, algo exento si se pide, y el ISR retenido. Los importes van en pesos. */
export function xmlDeNomina(o: { uuid?: string | null; fecha: string; gravado: number; exento?: number; isr: number; rfc?: string; moneda?: string }): string {
  const exento = o.exento ?? 0;
  const bruto = o.gravado + exento;
  const f = (n: number) => n.toFixed(2);
  return `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:nomina12="http://www.sat.gob.mx/nomina12" Version="4.0" Fecha="${o.fecha}T09:00:00" SubTotal="${f(bruto)}" Descuento="${f(o.isr)}" Moneda="${o.moneda ?? "MXN"}" Total="${f(bruto - o.isr)}" TipoDeComprobante="N">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="EMPRESA DE MENTIRA SA DE CV"/>
  <cfdi:Receptor Rfc="${o.rfc ?? RFC_DE_MENTIRA}" Nombre="PERSONA DE MENTIRA" UsoCFDI="CN01"/>
  <cfdi:Complemento>
    <nomina12:Nomina Version="1.2" TipoNomina="O" FechaPago="${o.fecha}" FechaInicialPago="${o.fecha}" FechaFinalPago="${o.fecha}" NumDiasPagados="15" TotalPercepciones="${f(bruto)}" TotalDeducciones="${f(o.isr)}">
      <nomina12:Receptor Curp="ZZZZ990101HDFZZZ99" NumSeguridadSocial="98765432109" PeriodicidadPago="04"/>
      <nomina12:Percepciones TotalSueldos="${f(bruto)}" TotalGravado="${f(o.gravado)}" TotalExento="${f(exento)}">
        <nomina12:Percepcion TipoPercepcion="001" Clave="P1" Concepto="Sueldo" ImporteGravado="${f(o.gravado)}" ImporteExento="${f(exento)}"/>
      </nomina12:Percepciones>
      <nomina12:Deducciones TotalImpuestosRetenidos="${f(o.isr)}">
        <nomina12:Deduccion TipoDeduccion="002" Clave="D2" Concepto="ISR" Importe="${f(o.isr)}"/>
      </nomina12:Deducciones>
    </nomina12:Nomina>
    ${timbre(o.uuid === undefined ? uuid(1) : o.uuid)}
  </cfdi:Complemento>
</cfdi:Comprobante>`;
}

/** Una factura recibida (I) o una nota de crédito (E). */
export function xmlDeFactura(o: { uuid?: string; fecha: string; total: number; tipo?: "I" | "E"; uso?: string; forma?: string; emisor?: string; rfc?: string }): string {
  const f = (n: number) => n.toFixed(2);
  return `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Fecha="${o.fecha}T12:00:00" SubTotal="${f(o.total)}" Moneda="MXN" Total="${f(o.total)}" TipoDeComprobante="${o.tipo ?? "I"}" FormaPago="${o.forma ?? "04"}">
  <cfdi:Emisor Rfc="BBB010101BBB" Nombre="${o.emisor ?? "CLINICA DE MENTIRA"}"/>
  <cfdi:Receptor Rfc="${o.rfc ?? RFC_DE_MENTIRA}" Nombre="PERSONA DE MENTIRA" UsoCFDI="${o.uso ?? "D01"}"/>
  <cfdi:Conceptos><cfdi:Concepto Cantidad="1" Descripcion="Servicio" ValorUnitario="${f(o.total)}" Importe="${f(o.total)}"><cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="${f(o.total)}" Impuesto="002" TipoFactor="Exento"/></cfdi:Traslados></cfdi:Impuestos></cfdi:Concepto></cfdi:Conceptos>
  <cfdi:Complemento>${timbre(o.uuid ?? uuid(500))}</cfdi:Complemento>
</cfdi:Comprobante>`;
}
