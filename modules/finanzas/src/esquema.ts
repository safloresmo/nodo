import type { FieldDef } from "@nodo/core";
import type { ModuleCollection } from "@nodo/plugin-sdk";

// Las colecciones de Finanzas. Son del módulo: sus campos propios no cambian (la base lo impide) y
// se les pueden añadir campos. La moneda de cada dinero vive en el campo «moneda» del mismo registro.

export const CLASES_DE_CUENTA = ["efectivo", "corriente", "ahorro", "inversion", "retiro", "credito", "prestamo"] as const;
export const CLASES_DE_MOVIMIENTO = ["gasto", "ingreso", "reembolso", "traspaso", "pago_tarjeta", "compra_meses", "saldo_inicial", "ajuste"] as const;
export const MONEDAS = ["MXN", "USD"] as const;
export const TIPOS_DE_RETIRO = ["afore", "ppr", "otro"] as const;
export const ORIGENES_DE_APORTACION = ["propia", "obligatoria", "patronal", "gobierno"] as const;

const moneda: FieldDef = { tipo: "texto", etiqueta: "Moneda", opciones: [...MONEDAS] };
const dinero = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "dinero", etiqueta, moneda_en: "moneda", ...extra });
const texto = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, ...extra });
const relacion = (etiqueta: string, coleccion: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "relacion", etiqueta, coleccion, ...extra });

export const colecciones: Record<string, ModuleCollection> = {
  cuentas: {
    nombre: "Cuentas",
    campos: {
      nombre: texto("Nombre", { requerido: true }),
      clase: texto("Clase", { requerido: true, opciones: [...CLASES_DE_CUENTA] }),
      moneda: { ...moneda, requerido: true },
      banco: texto("Banco"),
      // el logotipo: el id de una marca del catálogo o un dominio; «ninguna» lo apaga. Vacío: se propone por el nombre
      marca: texto("Marca del logotipo"),
      terminaciones: { tipo: "lista", etiqueta: "Terminaciones de tarjeta" },
      dia_corte: { tipo: "entero", etiqueta: "Día de corte", minimo: 1, maximo: 31 },
      dia_pago: { tipo: "entero", etiqueta: "Día de pago", minimo: 1, maximo: 31 },
      limite: dinero("Límite de crédito", { minimo: 0 }),
      tasa: { tipo: "numero", etiqueta: "Tasa anual (%)", minimo: 0 },
      rendimiento: { tipo: "numero", etiqueta: "Rendimiento anual (%)" },
      nota: texto("Nota"),
      // traídos de «yo», sin lógica todavía: rendimiento de cuentas y datos de tarjetas y préstamos
      retencion: { tipo: "numero", etiqueta: "Retención (%)", minimo: 0 },
      base_dias: { tipo: "entero", etiqueta: "Base de días", minimo: 1 },
      tope: dinero("Tope con tasa", { minimo: 0 }),
      tasa_excedente: { tipo: "numero", etiqueta: "Tasa del excedente (%)", minimo: 0 },
      tasa_hasta: { tipo: "fecha", etiqueta: "Tasa vigente hasta" },
      tope_deposito: { tipo: "booleano", etiqueta: "El tope es de depósito" },
      capitaliza: texto("Capitaliza", { opciones: ["diario", "mensual"] }),
      saldo_al: { tipo: "fecha", etiqueta: "Saldo confirmado al" },
      red: texto("Red"),
      acreedor: texto("Acreedor"),
      principal: dinero("Monto original", { minimo: 0 }),
      pago_minimo: dinero("Pago mínimo", { minimo: 0 }),
      tope_personal: dinero("Tope personal", { minimo: 0 }),
      msi_futuros: dinero("Meses sin intereses por venir", { minimo: 0 }),
      // la cuenta de donde se paga esta tarjeta o préstamo: las proyecciones la usan para saber de dónde sale
      paga_con: relacion("Se paga desde", "cuentas"),
      // solo en cuentas de clase «retiro»: la institución es el «banco» de la cuenta
      retiro_tipo: texto("Tipo de cuenta de retiro", { opciones: [...TIPOS_DE_RETIRO] }),
      regimen: relacion("Régimen fiscal del plan", "regimenes_de_retiro"),
      retiro_desde: { tipo: "fecha", etiqueta: "Se puede retirar sin penalización desde" },
    },
  },
  movimientos: {
    nombre: "Movimientos",
    soloModulo: true,
    campos: {
      fecha: { tipo: "fecha", etiqueta: "Fecha", requerido: true },
      cuenta: relacion("Cuenta", "cuentas", { requerido: true }),
      importe: dinero("Importe", { requerido: true }),
      moneda: { ...moneda, requerido: true },
      concepto: texto("Concepto", { requerido: true }),
      clase: texto("Clase", { requerido: true, opciones: [...CLASES_DE_MOVIMIENTO] }),
      categoria: relacion("Categoría", "categorias"),
      operacion: texto("Operación"),
      meses: { tipo: "entero", etiqueta: "Meses", minimo: 2, maximo: 60 },
      tipo_cambio: { tipo: "numero", etiqueta: "Tipo de cambio", minimo: 0 },
      etiqueta: texto("Etiqueta"),
      procedencia: texto("Procedencia"),
      origen: texto("Origen", { opciones: ["manual", "telefono", "recurrente", "yo"] }),
      nota: texto("Nota"),
      cfdi: texto("CFDI"),
      bruto: dinero("Bruto"),
      retencion: dinero("Retención"),
      imss: dinero("IMSS"),
      unico: { tipo: "booleano", etiqueta: "Ingreso único" },
      // el ingreso recurrente que este depósito cumplió y lo que se esperaba de él: la diferencia sale de ahí
      fuente: relacion("Ingreso recurrente", "ingresos_recurrentes"),
      esperado: dinero("Lo esperado", { minimo: 0 }),
      // el interés real de un periodo (lo escribe «registrar_rendimiento»): bruto menos retención es el importe
      periodo_desde: { tipo: "fecha", etiqueta: "Periodo desde" },
      periodo_hasta: { tipo: "fecha", etiqueta: "Periodo hasta" },
    },
  },
  cuotas: {
    nombre: "Cuotas",
    soloModulo: true,
    campos: {
      cuenta: relacion("Tarjeta o préstamo", "cuentas", { requerido: true }),
      fecha: { tipo: "fecha", etiqueta: "Fecha de pago", requerido: true },
      monto: dinero("Monto", { requerido: true, minimo: 1 }),
      moneda: { ...moneda, requerido: true },
      numero: { tipo: "entero", etiqueta: "Número", minimo: 1 },
      operacion: texto("Operación"),
      concepto: texto("Concepto"),
    },
  },
  categorias: {
    nombre: "Categorías",
    campos: {
      nombre: texto("Nombre", { requerido: true }),
      clave: texto("Clave"),
      grupo: texto("Grupo"),
      tipo: texto("Tipo", { opciones: ["gasto", "ingreso"] }),
      tope_mensual: { tipo: "dinero", etiqueta: "Tope mensual", moneda: "MXN", minimo: 0 },
      necesidad: { tipo: "booleano", etiqueta: "Es necesidad" },
      oculta: { tipo: "booleano", etiqueta: "Oculta" },
      orden: { tipo: "entero", etiqueta: "Orden" },
    },
  },
  recurrentes: {
    nombre: "Cargos fijos",
    campos: {
      nombre: texto("Nombre", { requerido: true }),
      monto: dinero("Monto", { minimo: 1 }),
      moneda,
      frecuencia: texto("Frecuencia", { opciones: ["quincenal", "mensual", "anual", "semanal"] }),
      dia: { tipo: "entero", etiqueta: "Día", minimo: 1, maximo: 31 },
      siguiente_fecha: { tipo: "fecha", etiqueta: "Siguiente fecha", requerido: true },
      cuenta: relacion("Cuenta", "cuentas"),
      categoria: relacion("Categoría", "categorias"),
      estado: texto("Estado", { opciones: ["activo", "pausado", "cancelado"] }),
      como_cancelar: texto("Cómo cancelar"),
      marca: texto("Marca del logotipo"),
      termina: { tipo: "fecha", etiqueta: "Termina el" },
    },
  },
  metas: {
    nombre: "Metas",
    campos: {
      nombre: texto("Nombre", { requerido: true }),
      objetivo: dinero("Objetivo", { minimo: 1 }),
      moneda: { ...moneda, requerido: true },
      limite: { tipo: "fecha", etiqueta: "Fecha límite" },
      cuenta: relacion("Cuenta", "cuentas"),
    },
  },
  aportes: {
    nombre: "Aportes a metas",
    campos: {
      meta: relacion("Meta", "metas", { requerido: true }),
      fecha: { tipo: "fecha", etiqueta: "Fecha", requerido: true },
      monto: dinero("Monto (con signo)", { requerido: true }),
      moneda: { ...moneda, requerido: true },
    },
  },
  por_confirmar: {
    nombre: "Por confirmar",
    campos: {
      concepto: texto("Comercio", { requerido: true }),
      fecha: { tipo: "fecha", etiqueta: "Fecha" },
      monto: dinero("Monto", { minimo: 1 }),
      moneda,
      terminacion: texto("Terminación de la tarjeta"),
      origen: texto("Origen"),
      nota: texto("Nota"),
    },
  },
  tipos_de_cambio: {
    nombre: "Tipos de cambio",
    campos: {
      fecha: { tipo: "fecha", etiqueta: "Fecha", requerido: true },
      moneda: { ...moneda, requerido: true },
      pesos: { tipo: "numero", etiqueta: "Pesos por unidad", minimo: 0 },
      fuente: texto("Fuente"),
    },
  },
  ingresos_recurrentes: {
    nombre: "Ingresos recurrentes",
    campos: {
      nombre: texto("Nombre", { requerido: true }),
      clase: texto("Clase", { opciones: ["sueldo", "bono", "aguinaldo", "otro"] }),
      monto: dinero("Lo que se espera por pago (neto)", { minimo: 1 }),
      moneda,
      frecuencia: texto("Frecuencia", { opciones: ["quincenal", "mensual", "anual", "semanal"] }),
      dia: { tipo: "entero", etiqueta: "Día", minimo: 1, maximo: 31 },
      siguiente_fecha: { tipo: "fecha", etiqueta: "Siguiente fecha", requerido: true },
      cuenta: relacion("Cuenta donde cae", "cuentas"),
      categoria: relacion("Categoría", "categorias"),
      // «estimado»: monto aproximado; entra a las proyecciones como activo. Cada «registrar_ingreso» (salvo anual) lo ajusta al promedio de sus últimos 4 depósitos reales, si hay al menos 2
      estado: texto("Estado", { opciones: ["activo", "estimado", "pausado", "cancelado"] }),
      bruto: dinero("Bruto por pago", { minimo: 0 }),
      retencion: dinero("ISR por pago", { minimo: 0 }),
      imss: dinero("IMSS por pago", { minimo: 0 }),
      nota: texto("Nota"),
    },
  },
  valuaciones: {
    nombre: "Valores de inversiones",
    campos: {
      cuenta: relacion("Inversión", "cuentas", { requerido: true }),
      fecha: { tipo: "fecha", etiqueta: "Al", requerido: true },
      valor: dinero("Valor", { requerido: true, minimo: 0 }),
      moneda: { ...moneda, requerido: true },
      nota: texto("Nota"),
      // el desglose opcional de una Afore (retiro, vivienda, voluntarias…): sin él, el valor es el de toda la cuenta
      subcuenta: texto("Subcuenta"),
    },
  },
  // las condiciones de rendimiento de una cuenta, con su vigencia: cambiar una tasa añade una condición, nunca edita la anterior
  condiciones: {
    nombre: "Condiciones de rendimiento",
    soloModulo: true,
    campos: {
      cuenta: relacion("Cuenta", "cuentas", { requerido: true }),
      desde: { tipo: "fecha", etiqueta: "Vigente desde", requerido: true },
      // «centavos:porcentaje» de menor a mayor; «2000000:10» es hasta $20,000.00 al 10 %; «:3», sin tope al 3 %
      tramos: { tipo: "lista", etiqueta: "Tramos (hasta:tasa)", requerido: true },
      base_dias: { tipo: "entero", etiqueta: "Base de días", requerido: true, minimo: 360, maximo: 365 },
      tope_aportacion: dinero("Tope de aportación", { minimo: 1 }),
      retiene: { tipo: "booleano", etiqueta: "Retiene impuesto" },
      exento_hasta: dinero("Capital sin retención", { minimo: 1 }),
      moneda: { ...moneda, requerido: true },
      nota: texto("Nota"),
    },
  },
  // la tasa anual de retención sobre el capital, con su vigencia (la fija la Ley de Ingresos de cada año)
  retenciones: {
    nombre: "Retención de intereses",
    soloModulo: true,
    campos: {
      desde: { tipo: "fecha", etiqueta: "Vigente desde", requerido: true },
      tasa: { tipo: "numero", etiqueta: "Tasa anual sobre el capital (%)", requerido: true, minimo: 0, maximo: 100 },
      nota: texto("Nota"),
    },
  },
  // la lista editable de regímenes fiscales de los planes de retiro («art. 151», «art. 185»): texto del dueño, sin nada cargado
  regimenes_de_retiro: {
    nombre: "Regímenes de retiro",
    campos: {
      nombre: texto("Régimen", { requerido: true }),
      nota: texto("Nota"),
    },
  },
  // lo que se aportó a una cuenta de retiro y de dónde vino. Una propia es además un traspaso real (misma operación)
  aportaciones_retiro: {
    nombre: "Aportaciones de retiro",
    soloModulo: true,
    campos: {
      cuenta: relacion("Cuenta de retiro", "cuentas", { requerido: true }),
      fecha: { tipo: "fecha", etiqueta: "Fecha", requerido: true },
      monto: dinero("Monto", { requerido: true, minimo: 1 }),
      moneda: { ...moneda, requerido: true },
      origen: texto("Origen", { requerido: true, opciones: [...ORIGENES_DE_APORTACION] }),
      deducible: { tipo: "booleano", etiqueta: "Deducible" },
      ejercicio: { tipo: "entero", etiqueta: "Ejercicio fiscal", requerido: true, minimo: 2000, maximo: 2100 },
      sale_de: relacion("Sale de", "cuentas"),
      operacion: texto("Operación"),
      nota: texto("Nota"),
    },
  },
  // el límite deducible de un régimen, con su vigencia por ejercicio: el menor de los que se definan. Nunca se pisa
  topes_de_retiro: {
    nombre: "Topes de retiro",
    soloModulo: true,
    campos: {
      regimen: relacion("Régimen", "regimenes_de_retiro", { requerido: true }),
      desde_ejercicio: { tipo: "entero", etiqueta: "Rige desde el ejercicio", requerido: true, minimo: 2000, maximo: 2100 },
      porcentaje: { tipo: "numero", etiqueta: "% de los ingresos", minimo: 0, maximo: 100 },
      monto: { tipo: "dinero", etiqueta: "Monto fijo", moneda: "MXN", minimo: 1 },
      umas: { tipo: "numero", etiqueta: "Número de UMA anuales", minimo: 0 },
      fundamento: texto("Fundamento (ley y artículo)"),
      fuente: texto("Fuente"),
      nota: texto("Nota"),
    },
  },
  // el valor anual de la UMA de cada ejercicio, como dato
  umas: {
    nombre: "UMA por ejercicio",
    soloModulo: true,
    campos: {
      ejercicio: { tipo: "entero", etiqueta: "Ejercicio", requerido: true, minimo: 2000, maximo: 2100 },
      valor_anual: { tipo: "dinero", etiqueta: "Valor anual", moneda: "MXN", requerido: true, minimo: 1 },
      fuente: texto("Fuente"),
      nota: texto("Nota"),
    },
  },
  // el plan para el dinero del área: un solo registro vivo. Solo lo escribe «elegir_plan»
  plan: {
    nombre: "Plan",
    soloModulo: true,
    campos: {
      gasto: texto("Plan de gasto", { opciones: ["50_30_20", "70_20_10", "80_20", "a_tu_medida", "paga_primero", "base_cero", "sobres"] }),
      pct_1: { tipo: "entero", etiqueta: "Primera parte (%)", minimo: 0, maximo: 100 },
      pct_2: { tipo: "entero", etiqueta: "Segunda parte (%)", minimo: 0, maximo: 100 },
      pct_3: { tipo: "entero", etiqueta: "Tercera parte (%)", minimo: 0, maximo: 100 },
      apartar_pct: { tipo: "numero", etiqueta: "Apartar de cada ingreso (%)", minimo: 0, maximo: 100 },
      apartar_monto: { tipo: "dinero", etiqueta: "Apartar de cada ingreso (monto fijo)", moneda: "MXN", minimo: 1 },
      estrategia_deudas: texto("Estrategia de deudas", { opciones: ["bola_de_nieve", "avalancha"] }),
      pago_extra: { tipo: "dinero", etiqueta: "Pago extra mensual a deudas", moneda: "MXN", minimo: 1 },
    },
  },
};
