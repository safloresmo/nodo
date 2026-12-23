import type { FieldDef } from "@nodo/core";
import type { ModuleCollection } from "@nodo/plugin-sdk";

// Las colecciones de Impuestos. Nada de la ley vive aquí: los regímenes, los topes, la tarifa y la UMA son datos con vigencia por
// ejercicio que se cargan con las acciones del módulo. `deducciones`, `recibos`, `declaraciones` y `constancias` conservan (`notas` es la de cada área: no se toca)
// las claves del área genérica «Impuestos», para que una área hecha con ella se convierta sin perder nada; los campos que la
// genérica no tenía son `alta`, no `requerido`: lo que ya existe no los trae.

export const CLASES_DE_PARAMETRO = ["uma", "tope_global", "tope_de_tipo", "regimen", "tarifa", "regla_anual"] as const;
/** Lo que el SAT publica cada año y no se hereda: fechas (corrección de recibos, devolución automática) y montos (a partir de cuánto se declara, de cuánto pide e.firma). */
export const REGLAS_ANUALES = ["correccion_de_recibos", "devolucion_automatica", "limite_para_declarar", "limite_para_efirma"] as const;
/** Sobre qué se mide el porcentaje de un tope: todo lo ganado (con lo exento), lo acumulable del año o lo acumulable del año anterior. */
export const SOBRE_DE_TOPE = ["total", "acumulable", "acumulable_anterior"] as const;
export const ESTADOS_DE_DECLARACION = ["presentada", "en_revision", "depositada", "con_problema"] as const;
/** Cómo se calcula el impuesto de un régimen: entrando a la tarifa anual con lo demás, con una tasa fija, o con una tabla propia. */
export const METODOS = ["tarifa_anual", "tasa_fija", "tabla_marginal", "tabla_sobre_total"] as const;
export const TIPOS_DE_FUENTE = ["nomina", "procedencia", "categoria"] as const;
export const TIPOS_DE_PAGO = ["pago_provisional", "retencion", "otro"] as const;
export const ORIGENES_DE_TIPO = ["aportaciones_retiro"] as const;
export const SI_NO = ["sí", "no"] as const;
export type ClaseDeParametro = (typeof CLASES_DE_PARAMETRO)[number];
export type Metodo = (typeof METODOS)[number];

/** Solo nombres para ofrecer al definir el perfil: no son datos ni se cargan solos, y no dicen nada de cómo se calcula cada uno. */
export const REGIMENES_SUGERIDOS = ["Sueldos y salarios", "RESICO", "Actividad empresarial y profesional", "Plataformas tecnológicas", "Arrendamiento", "Intereses", "Otro"] as const;

const texto = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, ...extra });
const opcion = (etiqueta: string, opciones: readonly string[], extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, opciones: [...opciones], ...extra });
const fecha = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "fecha", etiqueta, ...extra });
const dinero = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "dinero", etiqueta, moneda: "MXN", ...extra });
const ejercicio = (etiqueta = "Ejercicio", extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "entero", etiqueta, minimo: 2000, maximo: 2100, ...extra });
const porcentaje = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "numero", etiqueta, minimo: 0, maximo: 100, ...extra });
const relacion = (etiqueta: string, coleccion: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "relacion", etiqueta, coleccion, ...extra });

export const colecciones: Record<string, ModuleCollection> = {
  // la lista editable de regímenes, con los nombres que usa su dueño; nada viene cargado
  regimenes: {
    nombre: "Regímenes",
    campos: { nombre: texto("Régimen", { requerido: true }), nota: texto("Nota") },
  },
  // desde qué ejercicio rige cada perfil: el de un ejercicio es el más reciente que ya empezó. Se añade, no se pisa
  perfil_fiscal: {
    nombre: "Perfil fiscal",
    soloModulo: true,
    campos: {
      desde_ejercicio: ejercicio("Rige desde el ejercicio", { requerido: true }),
      regimenes: { tipo: "lista", etiqueta: "Regímenes", requerido: true },
      rfc: texto("RFC"),
      presenta_anual: opcion("¿Presenta declaración anual?", SI_NO),
      area_finanzas: texto("Área de Finanzas de donde se leen los ingresos"),
      area_trabajo: texto("Área de Trabajo de donde se leen los recibos de nómina"),
      nota: texto("Nota"),
    },
  },
  tipos_de_deduccion: {
    nombre: "Tipos de deducción",
    campos: {
      nombre: texto("Tipo", { requerido: true }),
      entra_al_tope: { tipo: "booleano", etiqueta: "Entra al tope global de deducciones personales" },
      desde_finanzas: opcion("Recibe de Finanzas", ORIGENES_DE_TIPO),
      nota: texto("Nota"),
    },
  },
  // una regla por ejercicio y alcance: la UMA, el tope global, el tope de un tipo de deducción, cómo calcula un régimen o la
  // tarifa anual (sus filas, en `tramos`). Se añaden, nunca se pisan; cada una dice su fundamento y su fuente
  parametros: {
    nombre: "Parámetros del ejercicio",
    soloModulo: true,
    campos: {
      ejercicio: ejercicio("Ejercicio", { requerido: true }),
      clase: opcion("Qué fija", CLASES_DE_PARAMETRO, { requerido: true }),
      regimen: relacion("Régimen", "regimenes"),
      tipo: relacion("Tipo de deducción", "tipos_de_deduccion"),
      metodo: opcion("Cómo se calcula", METODOS),
      porcentaje: porcentaje("Porcentaje"),
      monto: dinero("Monto", { minimo: 1 }),
      umas: { tipo: "numero", etiqueta: "Número de UMA anuales", minimo: 0 },
      sobre: opcion("Sobre qué se mide el porcentaje", SOBRE_DE_TOPE),
      regla: opcion("Qué regla anual es", REGLAS_ANUALES),
      fecha: fecha("Fecha de la regla"),
      fundamento: texto("Fundamento (ley y artículo)"),
      fuente: texto("Fuente"),
      comprobado_el: fecha("Comprobado el"),
      nota: texto("Nota"),
    },
  },
  tramos: {
    nombre: "Tramos",
    soloModulo: true,
    campos: {
      parametro: relacion("Parámetro", "parametros", { requerido: true }),
      orden: { tipo: "entero", etiqueta: "Orden", requerido: true, minimo: 1, maximo: 200 },
      limite_inferior: dinero("Límite inferior", { requerido: true, minimo: 0 }),
      cuota_fija: dinero("Cuota fija", { requerido: true, minimo: 0 }),
      porcentaje: porcentaje("Porcentaje", { requerido: true }),
    },
  },
  // a qué régimen va cada fuente de ingreso: la nómina de Trabajo, o los ingresos de Finanzas con cierta procedencia o categoría
  fuentes: {
    nombre: "Fuentes de ingreso",
    soloModulo: true,
    campos: {
      tipo: opcion("De dónde viene", TIPOS_DE_FUENTE, { requerido: true }),
      valor: texto("La procedencia, la categoría o el empleo"),
      regimen: relacion("Régimen", "regimenes", { requerido: true }),
      nota: texto("Nota"),
    },
  },
  deducciones: {
    nombre: "Deducciones",
    soloModulo: true,
    campos: {
      concepto: texto("Concepto", { requerido: true }),
      monto: dinero("Monto", { requerido: true, minimo: 1 }),
      fecha: fecha("Fecha", { requerido: true }),
      tipo: relacion("Tipo", "tipos_de_deduccion"),
      ejercicio: ejercicio("Ejercicio"),
      comprobante: texto("Comprobante (enlace o texto)"),
      entra_al_tope: { tipo: "booleano", etiqueta: "Entra al tope global" },
      regimen: relacion("Régimen (si es de un régimen y no personal)", "regimenes"),
      nota: texto("Nota"),
    },
  },
  pagos: {
    nombre: "Pagos y retenciones",
    soloModulo: true,
    campos: {
      tipo: opcion("Qué es", TIPOS_DE_PAGO, { requerido: true }),
      ejercicio: ejercicio("Ejercicio", { requerido: true }),
      fecha: fecha("Fecha", { requerido: true }),
      monto: dinero("Monto", { requerido: true, minimo: 1 }),
      regimen: relacion("Régimen", "regimenes"),
      concepto: texto("Concepto"),
      nota: texto("Nota"),
    },
  },
  recibos: {
    nombre: "Recibos",
    campos: {
      concepto: texto("Concepto", { alta: true }),
      fecha: fecha("Fecha"),
      ejercicio: ejercicio("Ejercicio"),
      monto: dinero("Monto", { minimo: 0 }),
      enlace: { tipo: "enlace", etiqueta: "Enlace" },
      referencia: texto("Folio o referencia"),
      nota: texto("Nota"),
    },
  },
  constancias: {
    nombre: "Constancias",
    campos: {
      emisor: texto("Quién la emite", { alta: true }),
      tipo: texto("Qué dice (sueldos, intereses, aportaciones…)"),
      ejercicio: ejercicio("Ejercicio"),
      ingresos: dinero("Ingresos que dice", { minimo: 0 }),
      retenido: dinero("Impuesto retenido que dice", { minimo: 0 }),
      enlace: { tipo: "enlace", etiqueta: "Enlace" },
      nota: texto("Nota"),
    },
  },
  declaraciones: {
    nombre: "Declaraciones",
    campos: {
      ejercicio: ejercicio("Ejercicio", { alta: true }),
      tipo: texto("Tipo (anual, provisional, complementaria…)"),
      presentada: fecha("Presentada el"),
      saldo: dinero("Saldo que calculó el SAT (positivo a cargo, negativo a favor)"),
      acuse: { tipo: "enlace", etiqueta: "Acuse" },
      nota: texto("Nota"),
      estado: opcion("Cómo va", ESTADOS_DE_DECLARACION),
      deposito: fecha("Depositada el"),
      nodo_saldo: dinero("Saldo que calculó Nodo al presentarla"),
      nodo_acumulable: dinero("Ingresos acumulables según Nodo", { minimo: 0 }),
      nodo_deducciones: dinero("Deducciones personales según Nodo", { minimo: 0 }),
      nodo_tarifa: dinero("ISR conforme a la tarifa según Nodo", { minimo: 0 }),
      nodo_retenido: dinero("ISR retenido según Nodo", { minimo: 0 }),
      sat_acumulable: dinero("Ingresos acumulables según el SAT", { minimo: 0 }),
      sat_deducciones: dinero("Deducciones personales según el SAT", { minimo: 0 }),
      sat_tarifa: dinero("ISR conforme a la tarifa según el SAT", { minimo: 0 }),
      sat_retenido: dinero("ISR retenido según el SAT", { minimo: 0 }),
    },
  },
};

export const CLAVES = Object.keys(colecciones);
