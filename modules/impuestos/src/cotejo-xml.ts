import { DomainError, ErrorDeXml, type NodoXml, extraerRecibo, isCalendarDate, leerXml } from "@nodo/core";

// Lee un comprobante (CFDI) que la persona bajó del SAT y saca SOLO lo que el cotejo guarda: folio fiscal, fecha, tipo, monto,
// gravado, exento, ISR retenido, uso del CFDI, forma de pago y un nombre corto del emisor. El RFC del receptor se compara en memoria
// con el del perfil y se descarta; la CURP, el número de seguro social y el nombre de la persona nunca salen de aquí. El XML solo
// demuestra que el comprobante existe: no dice si sigue vigente.

export type TipoDeComprobante = "N" | "I" | "E";
export interface ComprobanteLeido {
  uuid: string;
  fecha: string;
  tipo: TipoDeComprobante;
  /** Centavos: en una nómina, lo percibido (bruto); en una factura, el total. Siempre positivo. */
  monto: number;
  gravado: number | null;
  exento: number | null;
  isr_retenido: number | null;
  uso_cfdi: string | null;
  forma_pago: string | null;
  emisor: string | null;
  moneda: string;
}

/** Tope de un lote: la petición entera cabe en 1 MB. La web parte lo que pase de aquí en varios lotes. */
export const TOPES_DE_LOTE = { archivos: 100, bytes: 850_000 } as const;

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const hijo = (n: NodoXml | undefined, nombre: string): NodoXml | undefined => n?.hijos.find((h) => h.nombre === nombre);
const hijos = (n: NodoXml | undefined, nombre: string): NodoXml[] => n?.hijos.filter((h) => h.nombre === nombre) ?? [];
const invalido = (m: string) => new DomainError("invalido", m);

function centavos(valor: string | undefined): number | null {
  if (valor === undefined || valor.trim() === "") return null;
  const m = /^(\d{1,13})(?:\.(\d{1,6}))?$/.exec(valor.trim());
  if (!m) throw invalido("un importe del comprobante no es un número válido");
  const resto = (m[2] ?? "").slice(2);
  return Number(m[1]) * 100 + Number((m[2] ?? "").slice(0, 2).padEnd(2, "0")) + (resto !== "" && Number(resto[0]) >= 5 ? 1 : 0);
}

/** El motivo de un rechazo se escoge de una lista fija: nunca se copia texto del archivo, porque ahí puede ir cualquier cosa. */
function motivoDeXml(e: ErrorDeXml): string {
  const m = e.message;
  if (/DTD|entidad|«<!»/.test(m)) return "trae una declaración DTD o de entidades: no se admite";
  if (/pesa más de/.test(m)) return "pesa más de 1 MB: un comprobante no es tan grande";
  if (/vacío|ningún elemento/.test(m)) return "el archivo está vacío";
  if (/más de \d+ (elementos|atributos)|anida más|demasiado largo/.test(m)) return "es demasiado grande o complejo para un comprobante";
  return "no es un XML bien formado";
}
function motivoDeNomina(e: DomainError): string {
  const m = e.message;
  if (/no cuadra|suman|Total del comprobante|neto sería negativo/.test(m)) return "el recibo no cuadra: sus totales no coinciden con sus líneas";
  if (/complemento de nómina/.test(m)) return "no trae el complemento de nómina 1.2";
  if (/AAAA-MM-DD|periodo/.test(m)) return "al recibo le falta una fecha o es inválida";
  if (/importe|percepción|deducción|otro pago/.test(m)) return "el recibo trae un importe que no se entiende";
  return "no se pudo leer como recibo de nómina";
}

export function leerComprobante(texto: unknown, rfcDelPerfil: string | null): ComprobanteLeido {
  let raiz: NodoXml;
  try {
    raiz = leerXml(texto);
  } catch (e) {
    if (e instanceof ErrorDeXml) throw invalido(motivoDeXml(e));
    throw e;
  }
  if (raiz.nombre !== "Comprobante") throw invalido("el archivo no es un comprobante fiscal (CFDI)");
  const receptor = hijo(raiz, "Receptor");
  const rfc = receptor?.atributos.Rfc?.trim().toUpperCase() ?? "";
  if (rfcDelPerfil && rfc !== rfcDelPerfil.trim().toUpperCase()) throw invalido("el comprobante no es del RFC de tu perfil: no se guardó");
  const tipo = raiz.atributos.TipoDeComprobante;
  if (tipo !== "N" && tipo !== "I" && tipo !== "E") throw invalido("solo se leen recibos de nómina, facturas y notas de crédito (tipos N, I y E)");
  const complemento = hijo(raiz, "Complemento");
  const timbre = hijo(complemento, "TimbreFiscalDigital")?.atributos.UUID;
  if (!timbre || !UUID.test(timbre)) throw invalido("el comprobante no trae el folio fiscal (UUID) de su timbre: sin él no se puede comparar");
  const uuid = timbre.toLowerCase();
  const corto = (v: string | undefined) => (v && v.trim() ? v.trim().slice(0, 40) : null);
  const emisor = corto(hijo(raiz, "Emisor")?.atributos.Nombre);
  const forma_pago = corto(raiz.atributos.FormaPago);
  const uso_cfdi = corto(receptor?.atributos.UsoCFDI);

  if (tipo === "N") {
    let r: ReturnType<typeof extraerRecibo>;
    try {
      r = extraerRecibo(texto);
    } catch (e) {
      throw e instanceof DomainError ? invalido(motivoDeNomina(e)) : e;
    }
    const isr = r.lineas.filter((l) => l.clase === "deduccion" && l.tipo === "002").reduce((a, l) => a + l.importe, 0);
    return { uuid, fecha: r.fecha_pago, tipo, monto: r.total_percepciones, gravado: r.lineas.reduce((a, l) => a + (l.gravado ?? 0), 0), exento: r.lineas.reduce((a, l) => a + (l.exento ?? 0), 0), isr_retenido: isr, uso_cfdi, forma_pago, emisor, moneda: r.moneda };
  }

  const fecha = (raiz.atributos.Fecha ?? "").slice(0, 10);
  if (!isCalendarDate(fecha)) throw invalido("el comprobante no trae una fecha válida");
  const monto = centavos(raiz.atributos.Total);
  if (monto === null) throw invalido("el comprobante no trae su total");
  let gravado = 0;
  let exento = 0;
  let conImpuestos = false;
  for (const c of hijos(hijo(raiz, "Conceptos"), "Concepto")) {
    for (const t of hijos(hijo(hijo(c, "Impuestos"), "Traslados"), "Traslado")) {
      conImpuestos = true;
      const base = centavos(t.atributos.Base) ?? 0;
      if (t.atributos.TipoFactor === "Exento") exento += base;
      else gravado += base;
    }
  }
  const retenciones = hijos(hijo(hijo(raiz, "Impuestos"), "Retenciones"), "Retencion").filter((x) => x.atributos.Impuesto === "001");
  return {
    uuid,
    fecha,
    tipo,
    monto,
    gravado: conImpuestos ? gravado : null,
    exento: conImpuestos ? exento : null,
    isr_retenido: retenciones.length ? retenciones.reduce((a, x) => a + (centavos(x.atributos.Importe) ?? 0), 0) : null,
    uso_cfdi,
    forma_pago,
    emisor,
    moneda: raiz.atributos.Moneda?.trim() || "MXN",
  };
}

export interface ArchivoDelLote {
  nombre: string;
  xml: string;
}
export interface RechazoDelLote {
  archivo: string;
  motivo: string;
}

/**
 * Lee un lote: lo que sirve y, de lo demás, qué archivo y por qué (sin repetir su contenido). Un archivo malo no tira a los otros.
 * Pasado el tope de archivos o de tamaño, el lote entero se rechaza antes de leer nada.
 */
export function leerLote(archivos: ArchivoDelLote[], rfcDelPerfil: string | null): { leidos: ComprobanteLeido[]; rechazados: RechazoDelLote[] } {
  if (archivos.length > TOPES_DE_LOTE.archivos) throw invalido(`un lote lleva a lo más ${TOPES_DE_LOTE.archivos} archivos: manda los demás en otro`);
  const bytes = archivos.reduce((a, f) => a + new TextEncoder().encode(f.xml).length, 0);
  if (bytes > TOPES_DE_LOTE.bytes) throw invalido(`el lote pesa más de ${Math.floor(TOPES_DE_LOTE.bytes / 1000)} KB: manda menos archivos a la vez`);
  const leidos: ComprobanteLeido[] = [];
  const rechazados: RechazoDelLote[] = [];
  for (const f of archivos) {
    const nombre = f.nombre.replace(/[\u0000-\u001f]/g, "").slice(0, 80) || "sin nombre";
    try {
      leidos.push(leerComprobante(f.xml, rfcDelPerfil));
    } catch (e) {
      rechazados.push({ archivo: nombre, motivo: e instanceof DomainError ? e.message : "no se pudo leer este archivo" });
    }
  }
  return { leidos, rechazados };
}
