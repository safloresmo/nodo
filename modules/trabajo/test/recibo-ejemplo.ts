// Un recibo semanal INVENTADO (RFC, CURP, nombres y UUID de mentira): sueldo, bono de comedor parcialmente exento, ISR, cuota del
// IMSS y fondo de ahorro del 10 % del sueldo. Los importes no son de ninguna ley ni de ninguna persona.

export const UUID_DE_MENTIRA = "00000000-0000-4000-8000-000000000001";

export function xmlDeEjemplo(cambios: { quitar?: string[]; reemplazar?: [string, string][]; uuid?: string | null } = {}): string {
  let xml = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:nomina12="http://www.sat.gob.mx/nomina12" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sat.gob.mx/cfd/4 http://www.sat.gob.mx/sitio_internet/cfd/4/cfdv40.xsd" Version="4.0" Serie="N" Folio="1" Fecha="2026-12-18T09:00:00" SubTotal="2500.00" Descuento="440.00" Moneda="MXN" Total="2060.00" TipoDeComprobante="N" Exportacion="01" MetodoPago="PUE" LugarExpedicion="00000">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="EMPRESA DE MENTIRA SA DE CV" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="XAXX010101000" Nombre="PERSONA DE MENTIRA" DomicilioFiscalReceptor="00000" RegimenFiscalReceptor="605" UsoCFDI="CN01"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111505" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago de nómina" ValorUnitario="2500.00" Importe="2500.00" Descuento="440.00" ObjetoImp="01"/></cfdi:Conceptos>
  <cfdi:Complemento>
    <nomina12:Nomina Version="1.2" TipoNomina="O" FechaPago="2026-12-18" FechaInicialPago="2026-12-07" FechaFinalPago="2026-12-13" NumDiasPagados="7" TotalPercepciones="2500.00" TotalDeducciones="440.00">
      <nomina12:Emisor RegistroPatronal="A0000000000"/>
      <nomina12:Receptor Curp="AAAA010101HDFAAA00" NumSeguridadSocial="00000000000" FechaInicioRelLaboral="2026-12-07" Antigüedad="P1W" TipoContrato="01" TipoRegimen="02" NumEmpleado="123" PeriodicidadPago="02" SalarioBaseCotApor="300.00" SalarioDiarioIntegrado="305.00" ClaveEntFed="CMX"/>
      <nomina12:Percepciones TotalSueldos="2500.00" TotalGravado="2100.00" TotalExento="400.00">
        <nomina12:Percepcion TipoPercepcion="001" Clave="P001" Concepto="Sueldo" ImporteGravado="2000.00" ImporteExento="0.00"/>
        <nomina12:Percepcion TipoPercepcion="030" Clave="P030" Concepto="Bono de comedor" ImporteGravado="100.00" ImporteExento="400.00"/>
      </nomina12:Percepciones>
      <nomina12:Deducciones TotalOtrasDeducciones="260.00" TotalImpuestosRetenidos="180.00">
        <nomina12:Deduccion TipoDeduccion="002" Clave="D002" Concepto="ISR" Importe="180.00"/>
        <nomina12:Deduccion TipoDeduccion="001" Clave="D001" Concepto="IMSS" Importe="60.00"/>
        <nomina12:Deduccion TipoDeduccion="004" Clave="D004" Concepto="Fondo de ahorro 10%" Importe="200.00"/>
      </nomina12:Deducciones>
      <nomina12:NodoQueNoExiste Algo="1"><nomina12:Otro/></nomina12:NodoQueNoExiste>
    </nomina12:Nomina>
    <tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="1.1" UUID="${cambios.uuid === undefined ? UUID_DE_MENTIRA : (cambios.uuid ?? "")}" FechaTimbrado="2026-12-18T09:00:05" RfcProvCertif="AAA010101AAA" SelloCFD="AAAA" NoCertificadoSAT="00000000000000000000" SelloSAT="AAAA"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;
  for (const [de, a] of cambios.reemplazar ?? []) {
    if (!xml.includes(de)) throw new Error(`el ejemplo no trae «${de}»`);
    xml = xml.replace(de, a);
  }
  for (const q of cambios.quitar ?? []) {
    if (!xml.includes(q)) throw new Error(`el ejemplo no trae «${q}»`);
    xml = xml.replace(q, "");
  }
  if (cambios.uuid === null) xml = xml.replace(/ UUID=""/, "");
  return xml;
}
