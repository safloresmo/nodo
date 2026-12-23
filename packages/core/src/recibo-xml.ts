import { DomainError } from "./errors.ts";
import { PERIODICIDAD_SAT, periodoDeClaveSat } from "./periodicidad-sat.ts";
import { ErrorDeXml, type NodoXml, leerXml } from "./xml.ts";

type ClaseDeConcepto = "percepcion" | "deduccion" | "otro_pago";

// Lee un recibo de nómina timbrado (CFDI con el complemento de nómina 1.2) y saca lo que Nodo guarda. Los nombres de nodos y atributos
// son los del esquema oficial del SAT: TimbreFiscalDigital/@UUID, Nomina/@FechaPago, Percepciones/Percepcion/
// @TipoPercepcion, etc. Lo que el recibo no trae y es opcional se dice en «avisos»; un nodo que no se conoce se ignora; lo que
// no cuadra (los totales contra sus líneas) se rechaza, porque lo que se guarda tiene que cuadrar. No se guarda la CURP, el RFC ni
// el número de seguro social: Nodo no los necesita.

export interface LineaImportada {
  clase: ClaseDeConcepto;
  tipo: string;
  clave: string | null;
  concepto: string;
  gravado: number | null;
  exento: number | null;
  importe: number;
}
export interface ReciboImportado {
  folio_fiscal: string | null;
  tipo_nomina: "ordinaria" | "extraordinaria";
  fecha_pago: string;
  periodo_desde: string;
  periodo_hasta: string;
  dias_pagados: number | null;
  periodicidad: string | null;
  salario_base_cotizacion: number | null;
  salario_diario_integrado: number | null;
  moneda: string;
  total_percepciones: number;
  total_deducciones: number;
  total_otros_pagos: number;
  neto: number;
  lineas: LineaImportada[];
  avisos: string[];
}

const invalido = (m: string) => new DomainError("invalido", m);
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const hijo = (n: NodoXml | undefined, nombre: string): NodoXml | undefined => n?.hijos.find((h) => h.nombre === nombre);
const hijos = (n: NodoXml | undefined, nombre: string): NodoXml[] => n?.hijos.filter((h) => h.nombre === nombre) ?? [];

/** Pesos con hasta seis decimales (como el esquema) a centavos; lo que sobra de dos decimales se redondea y se avisa. */
function aCentavos(valor: string | undefined, donde: string, avisos: string[]): number | null {
  if (valor === undefined || valor.trim() === "") return null;
  const v = valor.trim();
  const m = /^(\d{1,13})(?:\.(\d{1,6}))?$/.exec(v);
  if (!m) throw invalido(`«${donde}» no es un importe válido: «${v.slice(0, 40)}»`);
  const fraccion = m[2] ?? "";
  let c = Number(m[1]) * 100 + Number(fraccion.slice(0, 2).padEnd(2, "0"));
  const resto = fraccion.slice(2);
  if (/[1-9]/.test(resto)) {
    if (Number(resto[0]) >= 5) c += 1;
    avisos.push(`«${donde}» traía más de dos decimales (${v}): se redondeó al centavo`);
  }
  return c;
}

export function extraerRecibo(texto: unknown): ReciboImportado {
  let raiz: NodoXml;
  try {
    raiz = leerXml(texto);
  } catch (e) {
    if (e instanceof ErrorDeXml) throw invalido(`no se pudo leer el XML: ${e.message}`);
    throw e;
  }
  const avisos: string[] = [];
  if (raiz.nombre !== "Comprobante") throw invalido(`el XML no es un comprobante fiscal (CFDI): su elemento raíz es «${raiz.nombre}»`);
  const version = raiz.atributos.Version;
  if (version !== "4.0" && version !== "3.3") avisos.push(`la versión del comprobante (${version ?? "sin versión"}) no es la 4.0 que se confirmó: se leyó igual`);
  if (raiz.atributos.TipoDeComprobante !== undefined && raiz.atributos.TipoDeComprobante !== "N") avisos.push(`el comprobante es de tipo «${raiz.atributos.TipoDeComprobante}» y no «N» (nómina)`);
  const complemento = hijo(raiz, "Complemento");
  const nomina = hijo(complemento, "Nomina");
  if (!nomina) throw invalido("el comprobante no trae el complemento de nómina (nodo «Nomina» dentro de «Complemento»)");
  if (nomina.atributos.Version !== "1.2") throw invalido(`solo se lee el complemento de nómina 1.2; este es ${nomina.atributos.Version ? `el ${nomina.atributos.Version}` : "de una versión que no dice"}`);

  const timbre = hijo(complemento, "TimbreFiscalDigital");
  let folio: string | null = null;
  if (timbre?.atributos.UUID) {
    if (!UUID.test(timbre.atributos.UUID)) throw invalido("el UUID del timbre no tiene la forma de un UUID");
    folio = timbre.atributos.UUID.toLowerCase();
  } else avisos.push("el recibo no trae el timbre fiscal (UUID): sin él, un mismo recibo capturado dos veces solo se detecta por su empleo y periodo");

  const fecha = (atributo: string): string => {
    const v = nomina.atributos[atributo];
    if (!v || !FECHA.test(v)) throw invalido(`el recibo no trae «${atributo}» como AAAA-MM-DD`);
    return v;
  };
  const diasTexto = nomina.atributos.NumDiasPagados;
  const dias = diasTexto !== undefined && /^\d{1,4}(\.\d{1,3})?$/.test(diasTexto) && Number(diasTexto) > 0 ? Number(diasTexto) : null;
  if (dias === null) avisos.push("el recibo no trae los días pagados (NumDiasPagados) o no se entienden: se guardan sin ellos");

  const lineas: LineaImportada[] = [];
  const nombreDe = (n: NodoXml, atributo: string) => n.atributos[atributo]?.trim() ?? "";
  const texto2 = (v: string | undefined, defecto: string) => (v && v.trim() ? v.trim().slice(0, 200) : defecto);
  for (const p of hijos(hijo(nomina, "Percepciones"), "Percepcion")) {
    const tipo = nombreDe(p, "TipoPercepcion");
    if (!tipo) {
      avisos.push("una percepción no trae TipoPercepcion: se omitió");
      continue;
    }
    const gravado = aCentavos(p.atributos.ImporteGravado, `ImporteGravado de la percepción ${tipo}`, avisos);
    const exento = aCentavos(p.atributos.ImporteExento, `ImporteExento de la percepción ${tipo}`, avisos);
    if (gravado === null && exento === null) throw invalido(`la percepción ${tipo} no trae ImporteGravado ni ImporteExento`);
    if (gravado === null || exento === null) avisos.push(`la percepción ${tipo} no trae ${gravado === null ? "ImporteGravado" : "ImporteExento"}: se tomó como cero`);
    lineas.push({ clase: "percepcion", tipo, clave: p.atributos.Clave?.trim() || null, concepto: texto2(p.atributos.Concepto, tipo), gravado: gravado ?? 0, exento: exento ?? 0, importe: (gravado ?? 0) + (exento ?? 0) });
  }
  const sencillas = (grupo: string, nodo: string, clase: ClaseDeConcepto, atributoTipo: string) => {
    for (const d of hijos(hijo(nomina, grupo), nodo)) {
      const tipo = nombreDe(d, atributoTipo);
      const importe = aCentavos(d.atributos.Importe, `Importe de ${nodo} ${tipo}`, avisos);
      if (!tipo || importe === null) {
        avisos.push(`un nodo ${nodo} sin ${tipo ? "Importe" : atributoTipo} se omitió`);
        continue;
      }
      lineas.push({ clase, tipo, clave: d.atributos.Clave?.trim() || null, concepto: texto2(d.atributos.Concepto, tipo), gravado: null, exento: null, importe });
    }
  };
  sencillas("Deducciones", "Deduccion", "deduccion", "TipoDeduccion");
  sencillas("OtrosPagos", "OtroPago", "otro_pago", "TipoOtroPago");
  if (!lineas.length) throw invalido("el recibo no trae ninguna percepción, deducción ni otro pago");

  const suma = (clase: ClaseDeConcepto) => lineas.filter((l) => l.clase === clase).reduce((a, l) => a + l.importe, 0);
  const calculado = { total_percepciones: suma("percepcion"), total_deducciones: suma("deduccion"), total_otros_pagos: suma("otro_pago") };

  // los totales que el recibo declara deben ser la suma de sus líneas; si no lo trae (es condicional), se suma
  const percepciones = hijo(nomina, "Percepciones");
  const deducciones = hijo(nomina, "Deducciones");
  const declaradoPercepciones = aCentavos(nomina.atributos.TotalPercepciones, "TotalPercepciones", avisos) ?? sumaOpcional([percepciones?.atributos.TotalSueldos, percepciones?.atributos.TotalSeparacionIndemnizacion, percepciones?.atributos.TotalJubilacionPensionRetiro], "los totales de percepciones", avisos);
  const declaradoDeducciones = aCentavos(nomina.atributos.TotalDeducciones, "TotalDeducciones", avisos) ?? sumaOpcional([deducciones?.atributos.TotalOtrasDeducciones, deducciones?.atributos.TotalImpuestosRetenidos], "los totales de deducciones", avisos);
  const declaradoOtros = aCentavos(nomina.atributos.TotalOtrosPagos, "TotalOtrosPagos", avisos);
  const cuadra = (nombre: string, declarado: number | null, real: number) => {
    if (declarado === null) {
      if (real > 0) avisos.push(`el recibo no trae ${nombre}: se sumó de sus líneas`);
    } else if (declarado !== real) throw invalido(`${nombre} dice ${declarado / 100} y sus líneas suman ${real / 100}: el recibo no cuadra, revísalo`);
  };
  cuadra("TotalPercepciones", declaradoPercepciones, calculado.total_percepciones);
  cuadra("TotalDeducciones", declaradoDeducciones, calculado.total_deducciones);
  cuadra("TotalOtrosPagos", declaradoOtros, calculado.total_otros_pagos);
  const gravadoDeclarado = aCentavos(percepciones?.atributos.TotalGravado, "TotalGravado", avisos);
  const exentoDeclarado = aCentavos(percepciones?.atributos.TotalExento, "TotalExento", avisos);
  if (gravadoDeclarado !== null && gravadoDeclarado !== lineas.reduce((a, l) => a + (l.gravado ?? 0), 0)) avisos.push("TotalGravado no coincide con la suma de lo gravado de las percepciones");
  if (exentoDeclarado !== null && exentoDeclarado !== lineas.reduce((a, l) => a + (l.exento ?? 0), 0)) avisos.push("TotalExento no coincide con la suma de lo exento de las percepciones");

  const neto = calculado.total_percepciones + calculado.total_otros_pagos - calculado.total_deducciones;
  const totalDelComprobante = aCentavos(raiz.atributos.Total, "Total del comprobante", avisos);
  if (totalDelComprobante !== null && totalDelComprobante !== neto) throw invalido(`el Total del comprobante dice ${totalDelComprobante / 100} y percepciones más otros pagos menos deducciones dan ${neto / 100}`);
  if (neto < 0) throw invalido("las deducciones pasan de lo que se percibió: el neto sería negativo");

  const receptor = hijo(nomina, "Receptor");
  const periodicidad = receptor?.atributos.PeriodicidadPago?.trim() || null;
  if (periodicidad === null) avisos.push("el recibo no trae la periodicidad de pago (PeriodicidadPago)");
  else if (periodoDeClaveSat(periodicidad) === null && !Object.values(PERIODICIDAD_SAT).includes(periodicidad)) avisos.push(`la periodicidad de pago «${periodicidad}» no es de las que Trabajo conoce (semanal, catorcenal, quincenal, mensual)`);
  const sbc = aCentavos(receptor?.atributos.SalarioBaseCotApor, "SalarioBaseCotApor", avisos);
  const sdi = aCentavos(receptor?.atributos.SalarioDiarioIntegrado, "SalarioDiarioIntegrado", avisos);
  if (sbc === null) avisos.push("el recibo no trae el salario base de cotización (SalarioBaseCotApor): es opcional");
  if (sdi === null) avisos.push("el recibo no trae el salario diario integrado (SalarioDiarioIntegrado): es opcional");

  const tipoNomina = nomina.atributos.TipoNomina === "E" ? "extraordinaria" : "ordinaria";
  if (nomina.atributos.TipoNomina !== "O" && nomina.atributos.TipoNomina !== "E") avisos.push("el recibo no dice si la nómina es ordinaria (O) o extraordinaria (E): se tomó como ordinaria");

  const desde = fecha("FechaInicialPago");
  const hasta = fecha("FechaFinalPago");
  if (hasta < desde) throw invalido("el periodo del recibo termina antes de empezar (FechaInicialPago y FechaFinalPago)");
  return {
    folio_fiscal: folio,
    tipo_nomina: tipoNomina,
    fecha_pago: fecha("FechaPago"),
    periodo_desde: desde,
    periodo_hasta: hasta,
    dias_pagados: dias,
    periodicidad,
    salario_base_cotizacion: sbc,
    salario_diario_integrado: sdi,
    moneda: raiz.atributos.Moneda?.trim() || "MXN",
    ...calculado,
    neto,
    lineas,
    avisos,
  };
}

function sumaOpcional(valores: (string | undefined)[], donde: string, avisos: string[]): number | null {
  const presentes = valores.filter((v): v is string => v !== undefined);
  if (!presentes.length) return null;
  return presentes.reduce((a, v) => a + (aCentavos(v, donde, avisos) ?? 0), 0);
}
