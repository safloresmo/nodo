import type { FieldDef } from "@nodo/core";
import type { ModuleCollection } from "@nodo/plugin-sdk";

// Lo que guarda el cotejo con el SAT. Solo datos que Nodo necesita para comparar: folio, fecha, tipo, montos, uso del CFDI, forma de
// pago y un nombre corto del emisor. Nunca el archivo, ni el RFC del receptor, ni la CURP, el NSS o el nombre de la persona.

export const TIPOS_DE_COMPROBANTE = ["N", "I", "E"] as const;
export const VIAS_DE_CARGA = ["xml", "totales"] as const;
export const ESTADOS_DE_NOTA = ["pedido", "entendido", "arreglado", "confirmado"] as const;

const texto = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, ...extra });
const opcion = (etiqueta: string, opciones: readonly string[], extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, opciones: [...opciones], ...extra });
const dinero = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "dinero", etiqueta, moneda: "MXN", minimo: 0, ...extra });
const ejercicio: FieldDef = { tipo: "entero", etiqueta: "Ejercicio", requerido: true, minimo: 2000, maximo: 2100 };

export const coleccionesCotejo: Record<string, ModuleCollection> = {
  cotejo_comprobantes: {
    nombre: "Comprobantes traídos del SAT",
    soloModulo: true,
    campos: {
      uuid: texto("Folio fiscal", { requerido: true }),
      fecha: { tipo: "fecha", etiqueta: "Fecha", requerido: true },
      tipo: opcion("Tipo", TIPOS_DE_COMPROBANTE, { requerido: true }),
      monto: dinero("Monto (en nómina, lo percibido)", { requerido: true }),
      gravado: dinero("Gravado"),
      exento: dinero("Exento"),
      isr_retenido: dinero("ISR retenido"),
      uso_cfdi: texto("Uso del CFDI"),
      forma_pago: texto("Forma de pago"),
      emisor: texto("Emisor (nombre corto)"),
      moneda: texto("Moneda"),
      ejercicio,
    },
  },
  cotejo_cargas: {
    nombre: "Cargas del cotejo",
    soloModulo: true,
    campos: {
      ejercicio,
      via: opcion("Cómo se trajo", VIAS_DE_CARGA, { requerido: true }),
      corte: { tipo: "fecha", etiqueta: "Fecha de corte del SAT", requerido: true },
      recibos: { tipo: "entero", etiqueta: "Recibos que dice el SAT", minimo: 0, maximo: 100000 },
      ganado: dinero("Lo ganado que dice el SAT"),
      retenido: dinero("Lo retenido que dice el SAT"),
      traido: { tipo: "fecha", etiqueta: "Traído el", requerido: true },
    },
  },
  cotejo_notas: {
    nombre: "Notas del cotejo",
    soloModulo: true,
    campos: {
      ejercicio,
      clave: texto("Renglón", { requerido: true }),
      estado: opcion("Qué se hizo", ESTADOS_DE_NOTA, { requerido: true }),
      en_estado: texto("Estado del renglón cuando se anotó"),
      fecha: { tipo: "fecha", etiqueta: "Fecha", requerido: true },
      etiqueta: texto("De qué renglón"),
      detalle: texto("Cómo quedó"),
      monto: dinero("Monto"),
    },
  },
};
export const CLAVES_DE_COTEJO = Object.keys(coleccionesCotejo);
