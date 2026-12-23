import type { FieldDef } from "@nodo/core";
import type { ModuleCollection } from "@nodo/plugin-sdk";
import { DIVISIONES, MAX_PERSONAS } from "./amigos.ts";
import { FRECUENCIAS_DE_TANDA, MAX_LUGARES, ROLES_DE_TANDA } from "./tandas.ts";

// Las colecciones de Finanzas. Son del módulo: sus campos propios no cambian (la base lo impide) y
// se les pueden añadir campos. La moneda de cada dinero vive en el campo «moneda» del mismo registro.

export const CLASES_DE_CUENTA = ["efectivo", "corriente", "ahorro", "inversion", "retiro", "credito", "prestamo"] as const;
export const CLASES_DE_MOVIMIENTO = ["gasto", "ingreso", "reembolso", "traspaso", "pago_tarjeta", "compra_meses", "saldo_inicial", "ajuste"] as const;
export const MONEDAS = ["MXN", "USD"] as const;
export const TIPOS_DE_RETIRO = ["afore", "ppr", "otro"] as const;
export const REGIMENES_DE_SEMANAS = ["ley73", "ley97"] as const;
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
  // «Semanas cotizadas» (IMSS): a mano. Los periodos que la persona anota, lo que dice su constancia y las semanas que piden las reglas de cada año.
  // Nada guarda CURP ni número de seguro social. Las reglas son datos con fuente: con una llave solo se proponen.
  semanas_periodos: {
    nombre: "Periodos de semanas cotizadas",
    soloModulo: true,
    campos: {
      nombre: texto("Patrón o nombre corto", { requerido: true }),
      desde: { tipo: "fecha", etiqueta: "Desde", requerido: true },
      hasta: { tipo: "fecha", etiqueta: "Hasta (vacío: sigue abierto)" },
      nota: texto("Nota"),
    },
  },
  // un solo registro vivo: la constancia, lo descontado por desempleo, el régimen que eligió la persona y su año de nacimiento
  semanas_datos: {
    nombre: "Constancia y régimen de semanas",
    soloModulo: true,
    campos: {
      total: { tipo: "entero", etiqueta: "Semanas que dice la constancia", minimo: 0, maximo: 5000 },
      constancia_fecha: { tipo: "fecha", etiqueta: "Fecha de la constancia" },
      descontadas: { tipo: "entero", etiqueta: "Semanas descontadas por retiro de desempleo", minimo: 0, maximo: 5000 },
      reintegradas: { tipo: "entero", etiqueta: "Semanas reintegradas", minimo: 0, maximo: 5000 },
      regimen: texto("Régimen", { opciones: [...REGIMENES_DE_SEMANAS] }),
      nacimiento: { tipo: "entero", etiqueta: "Año de nacimiento", minimo: 1900, maximo: 2100 },
    },
  },
  // las semanas que pide el IMSS en cada ejercicio, como dato con fundamento y fuente. Nunca se pisan
  semanas_reglas: {
    nombre: "Semanas requeridas por ejercicio",
    soloModulo: true,
    campos: {
      regimen: texto("Régimen", { requerido: true, opciones: [...REGIMENES_DE_SEMANAS] }),
      desde_ejercicio: { tipo: "entero", etiqueta: "Rige desde el ejercicio", requerido: true, minimo: 1950, maximo: 2200 },
      hasta_ejercicio: { tipo: "entero", etiqueta: "Rige hasta el ejercicio (vacío: sin fin)", minimo: 1950, maximo: 2200 },
      semanas: { tipo: "entero", etiqueta: "Semanas que se piden", requerido: true, minimo: 1, maximo: 5000 },
      fundamento: texto("Fundamento (ley y artículo)"),
      fuente: texto("Fuente"),
      comprobada: { tipo: "fecha", etiqueta: "Comprobada el" },
      nota: texto("Nota"),
    },
  },
  // «Tandas»: la persona anota su tanda; Nodo solo lleva la cuenta. Los nombres no son cuentas de Nodo. El dinero que mueve va a la cuenta de la tanda
  // (clase «préstamo») como traspaso, nunca como gasto ni ingreso. Las reglas que no pueden fallar las repite la base (migración 0062).
  tandas: {
    nombre: "Tandas",
    soloModulo: true,
    campos: {
      nombre: texto("Nombre", { requerido: true }),
      rol: texto("Qué haces", { requerido: true, opciones: [...ROLES_DE_TANDA] }),
      aportacion: { tipo: "dinero", etiqueta: "Lo que pone cada número en cada turno", moneda: "MXN", requerido: true, minimo: 1 },
      frecuencia: texto("Cada cuánto", { requerido: true, opciones: [...FRECUENCIAS_DE_TANDA] }),
      primera_fecha: { tipo: "fecha", etiqueta: "Día del primer turno", requerido: true },
      // la cuenta de contraparte: su saldo es lo que la tanda te debe (a favor) o lo que le debes
      cuenta: relacion("Cuenta de la tanda", "cuentas", { requerido: true }),
      organiza: texto("Quien la organiza"),
      cuenta_pago: relacion("Cuenta de la que pones", "cuentas"),
      nota: texto("Nota"),
    },
  },
  // un número de la tanda: quien lo tiene (un nombre escrito, no una cuenta de Nodo) y cuándo le toca. Alguien puede tener dos
  tanda_lugares: {
    nombre: "Números de las tandas",
    soloModulo: true,
    campos: {
      tanda: relacion("Tanda", "tandas", { requerido: true }),
      nombre: texto("Nombre", { requerido: true }),
      numero: { tipo: "entero", etiqueta: "Número de turno", requerido: true, minimo: 1, maximo: MAX_LUGARES },
      tuyo: { tipo: "booleano", etiqueta: "Es tuyo" },
      entregado: { tipo: "fecha", etiqueta: "Entregado el" },
      entregado_monto: { tipo: "dinero", etiqueta: "Lo que se entregó", moneda: "MXN", minimo: 1 },
      // el lote con que se anotó la entrega: con él se deshace
      entrega_operacion: texto("Lote de la entrega"),
    },
  },
  // lo que un número puso en un turno; varios pagos de un mismo turno suman, sin pasar de la aportación
  tanda_pagos: {
    nombre: "Pagos de las tandas",
    soloModulo: true,
    campos: {
      tanda: relacion("Tanda", "tandas", { requerido: true }),
      lugar: relacion("Número", "tanda_lugares", { requerido: true }),
      turno: { tipo: "entero", etiqueta: "Turno que se paga", requerido: true, minimo: 1, maximo: MAX_LUGARES },
      fecha: { tipo: "fecha", etiqueta: "Día en que pagó", requerido: true },
      monto: { tipo: "dinero", etiqueta: "Monto", moneda: "MXN", requerido: true, minimo: 1 },
      // el lote con que se anotó el pago (y su movimiento, si lo hubo): con él se deshace
      lote: texto("Lote del pago"),
    },
  },
  // «Cuentas entre amigos»: un viaje, una cena o un depa con gente que no tiene cuenta en Nodo. Los nombres son texto de quien lo anota. El dinero de tus
  // cuentas solo se mueve por lo que anotas en tus movimientos y va contra la cuenta del grupo (clase «préstamo»); ver amigos.ts. Reglas en la migración 0063.
  grupos: {
    nombre: "Cuentas entre amigos",
    soloModulo: true,
    campos: {
      nombre: texto("Nombre", { requerido: true }),
      desde: { tipo: "fecha", etiqueta: "Desde" },
      hasta: { tipo: "fecha", etiqueta: "Hasta" },
      nota: texto("Nota"),
      cuenta: relacion("Cuenta del grupo", "cuentas", { requerido: true }),
    },
  },
  grupo_personas: {
    nombre: "Personas de las cuentas entre amigos",
    soloModulo: true,
    campos: {
      grupo: relacion("Grupo", "grupos", { requerido: true }),
      nombre: texto("Nombre", { requerido: true }),
      numero: { tipo: "entero", etiqueta: "Número", requerido: true, minimo: 1, maximo: MAX_PERSONAS },
      tuyo: { tipo: "booleano", etiqueta: "Eres tú" },
    },
  },
  grupo_gastos: {
    nombre: "Gastos de las cuentas entre amigos",
    soloModulo: true,
    campos: {
      grupo: relacion("Grupo", "grupos", { requerido: true }),
      concepto: texto("Qué fue", { requerido: true }),
      monto: { tipo: "dinero", etiqueta: "Cuánto", moneda: "MXN", requerido: true, minimo: 1 },
      fecha: { tipo: "fecha", etiqueta: "Cuándo", requerido: true },
      pago: relacion("Quién pagó", "grupo_personas", { requerido: true }),
      division: texto("Cómo se divide", { requerido: true, opciones: [...DIVISIONES] }),
      // lo que no se pidió en un gasto por consumo (lo compartido y la propina), para mostrarlo
      compartido: { tipo: "dinero", etiqueta: "Lo compartido", moneda: "MXN", minimo: 0 },
      anotado: { tipo: "booleano", etiqueta: "Anotado en tus movimientos" },
      categoria: relacion("Categoría", "categorias"),
      cuenta_pago: relacion("Cuenta de la que pagaste", "cuentas"),
      // el lote de lo que se anotó y los movimientos que escribió (texto: así deshacer no depende del orden)
      lote: texto("Lote"),
      mov_gasto: texto("Movimiento de tu parte"),
      mov_banco: texto("Movimiento de tu cuenta"),
      mov_grupo: texto("Movimiento de la cuenta del grupo"),
    },
  },
  grupo_partes: {
    nombre: "Partes de las cuentas entre amigos",
    soloModulo: true,
    campos: {
      grupo: relacion("Grupo", "grupos", { requerido: true }),
      gasto: relacion("Gasto", "grupo_gastos", { requerido: true }),
      persona: relacion("Persona", "grupo_personas", { requerido: true }),
      monto: { tipo: "dinero", etiqueta: "Le toca", moneda: "MXN", requerido: true, minimo: 0 },
      unidades: { tipo: "entero", etiqueta: "Partes", minimo: 1, maximo: 100 },
      pedido: { tipo: "dinero", etiqueta: "Lo que pidió", moneda: "MXN", minimo: 0 },
    },
  },
  grupo_pagos: {
    nombre: "Pagos de las cuentas entre amigos",
    soloModulo: true,
    campos: {
      grupo: relacion("Grupo", "grupos", { requerido: true }),
      de: relacion("Quién paga", "grupo_personas", { requerido: true }),
      a: relacion("A quién", "grupo_personas", { requerido: true }),
      monto: { tipo: "dinero", etiqueta: "Monto", moneda: "MXN", requerido: true, minimo: 1 },
      fecha: { tipo: "fecha", etiqueta: "Día", requerido: true },
      anotado: { tipo: "booleano", etiqueta: "Anotado en tus movimientos" },
      // lo que de verdad pasó por tus cuentas: nunca más de lo que la cuenta del grupo llevaba
      movido: { tipo: "dinero", etiqueta: "Lo que se movió en tus cuentas", moneda: "MXN", minimo: 0 },
      cuenta_pago: relacion("Cuenta", "cuentas"),
      lote: texto("Lote"),
      mov_banco: texto("Movimiento de tu cuenta"),
      mov_grupo: texto("Movimiento de la cuenta del grupo"),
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
