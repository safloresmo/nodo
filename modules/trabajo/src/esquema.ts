import type { FieldDef } from "@nodo/core";
import type { ModuleCollection } from "@nodo/plugin-sdk";
import type { TipoDeRegla } from "./calculos.ts";

// Las colecciones de Trabajo, en dos partes que se activan por separado: «turnos» (empleos, tarifas, reglas de horas extra,
// horarios, turnos, cobros, días libres y festivos) y «tareas» (proyectos y tareas). Las reglas que la base impone están en
// la migración 0021. Un turno guarda su entrada y su salida como instantes UTC y su `fecha` es el día local en que empieza.

export const MONEDAS = ["MXN", "USD"] as const;
export const PERIODOS = ["Semanal", "Catorcenal", "Quincenal", "Mensual"] as const;
export const ESTADOS_DE_TURNO = ["Programado", "Trabajado", "Cancelado"] as const;
export const TIPOS_DE_AUSENCIA = ["Vacaciones", "Descanso", "Día libre", "Permiso", "Incapacidad", "Otro"] as const;
export const TIPOS_DE_DIA = ["Día completo", "Medio día", "Por horas"] as const;
/** Los seis colores del calendario, en orden: cada tipo de día conserva el suyo en todos los meses. */
export const CATEGORIAS_DE_CALENDARIO = ["Día completo", "Medio día", "Por horas", "Vacaciones", "Descanso o festivo", "Permiso o incapacidad"] as const;
export const ESTADOS_DE_AUSENCIA = ["Solicitada", "Aprobada", "Tomada", "Rechazada"] as const;
export const TIPOS_DE_FESTIVO = ["Obligatorio por ley", "De la empresa", "Puente"] as const;
export const ESTADOS_DE_TAREA = ["Por hacer", "En curso", "En revisión", "Hecha"] as const;
export const ESTADOS_DE_PROYECTO = ["Planeado", "En curso", "En pausa", "Terminado"] as const;
export const PRIORIDADES = ["Alta", "Media", "Baja"] as const;
export const TIPOS_DE_REGLA: Record<string, TipoDeRegla> = {
  "Horas extra de la semana": "semana",
  "Horas extra del día": "dia",
  "Recargo por día de la semana": "dia_semana",
  "Recargo por día festivo": "festivo",
  "Recargo nocturno": "noche",
};

const texto = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, ...extra });
const fecha = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "fecha", etiqueta, ...extra });
const entero = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "entero", etiqueta, ...extra });
const numero = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "numero", etiqueta, ...extra });
const casilla = (etiqueta: string): FieldDef => ({ tipo: "booleano", etiqueta });
const opcion = (etiqueta: string, opciones: readonly string[], extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, opciones: [...opciones], ...extra });
const moneda: FieldDef = opcion("Moneda", MONEDAS, { requerido: true });
const dinero = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "dinero", etiqueta, moneda_en: "moneda", ...extra });
const empleo = (extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "relacion", etiqueta: "Empleo", coleccion: "empleos", ...extra });

export const coleccionesDeTurnos: Record<string, ModuleCollection> = {
  empleos: {
    nombre: "Empleos",
    campos: {
      nombre: texto("Empleo o lugar", { requerido: true }),
      lugar: texto("Dónde"),
      moneda,
      periodo_pago: opcion("Cada cuánto te pagan", PERIODOS),
      ancla_pago: fecha("Un día en que empieza un periodo de pago"),
      dias_para_pago: entero("Días entre el cierre del periodo y el pago", { minimo: 0, maximo: 45 }),
      ingreso: fecha("Fecha de ingreso"),
      vacaciones_dias: entero("Vacaciones por año si no son las de la ley", { minimo: 0, maximo: 60 }),
      aguinaldo_dias: entero("Aguinaldo: días al año si te dan más de los 15 de la ley", { minimo: 0, maximo: 120 }),
      prima_vacacional: numero("Prima vacacional: porcentaje si te dan más del 25 % de la ley", { minimo: 0, maximo: 100 }),
      jornada_horas: numero("Horas de un día completo (por omisión 7.5, o sea 7 h 30 min)", { minimo: 1, maximo: 24 }),
      medio_dia_horas: numero("Hasta cuántas horas cuenta como medio día (por omisión 4)", { minimo: 0.5, maximo: 12 }),
      hasta: fecha("Dejé de trabajar aquí el"),
      sueldo_periodo: dinero("Sueldo bruto por periodo (lo que dice tu contrato por cada pago, p. ej. 7 días × sueldo diario en pago semanal)", { minimo: 0 }),
      bono_por_dia: dinero("Bono por día trabajado (p. ej. vales de alimentos por día presencial)", { minimo: 0 }),
      fondo_cuenta: texto("Cuenta de Finanzas que representa su fondo de ahorro (id)"),
      nota: texto("Nota"),
    },
  },
  tarifas: {
    nombre: "Tarifas por hora",
    campos: {
      empleo: empleo({ requerido: true }),
      desde: fecha("Desde", { requerido: true }),
      hasta: fecha("Hasta"),
      por_hora: dinero("Por hora", { requerido: true, minimo: 1 }),
      moneda,
      nota: texto("Nota"),
    },
  },
  reglas: {
    nombre: "Horas extra y recargos",
    campos: {
      empleo: empleo({ requerido: true }),
      nombre: texto("Regla", { requerido: true }),
      tipo: opcion("Qué regla es", Object.keys(TIPOS_DE_REGLA), { requerido: true }),
      desde_horas: numero("Desde la hora (de la semana o del día)", { minimo: 0, maximo: 168 }),
      hasta_horas: numero("Hasta la hora", { minimo: 0, maximo: 168 }),
      multiplicador: numero("Se paga a (veces la tarifa; 2 es doble)", { minimo: 1, maximo: 10 }),
      recargo: numero("Recargo (%)", { minimo: 0, maximo: 300 }),
      dias: { tipo: "lista", etiqueta: "Días de la semana" },
      desde_hora: texto("De las (HH:MM)"),
      hasta_hora: texto("A las (HH:MM)"),
      vigente_desde: fecha("Rige desde"),
      vigente_hasta: fecha("Rige hasta"),
    },
  },
  horarios: {
    nombre: "Horarios",
    campos: {
      empleo: empleo({ requerido: true }),
      nombre: texto("Horario", { requerido: true }),
      dias: { tipo: "lista", etiqueta: "Días", requerido: true },
      entrada: texto("Entrada (HH:MM)", { requerido: true }),
      salida: texto("Salida (HH:MM)", { requerido: true }),
      descanso_min: entero("Descanso sin pago (minutos)", { minimo: 0, maximo: 720 }),
      desde: fecha("Lo tengo desde"),
      hasta: fecha("Lo tengo hasta"),
    },
  },
  turnos: {
    nombre: "Turnos",
    campos: {
      empleo: empleo({ requerido: true }),
      fecha: fecha("Día en que empieza", { requerido: true }),
      entrada: texto("Entrada (instante UTC)", { requerido: true }),
      salida: texto("Salida (instante UTC)"),
      descanso_min: entero("Descanso sin pago (minutos)", { minimo: 0, maximo: 720 }),
      estado: opcion("Estado", ESTADOS_DE_TURNO, { requerido: true }),
      tipo_dia: opcion("Tipo de día (si no lo dices, sale de las horas)", TIPOS_DE_DIA),
      propinas: dinero("Propinas (en tu mano)", { minimo: 0 }),
      bono: dinero("Bono u otro ingreso que paga el empleo", { minimo: 0 }),
      moneda,
      hora_estimada: casilla("Las horas de entrada y salida son estimadas"),
      origen: opcion("Cómo se registró", ["manual", "ficha", "horario", "importado"]),
      nota: texto("Nota"),
    },
  },
  pagos: {
    nombre: "Pagos recibidos",
    soloModulo: true,
    campos: {
      empleo: empleo({ requerido: true }),
      fecha: fecha("Lo recibí el", { requerido: true }),
      monto: dinero("Lo que recibí", { requerido: true, minimo: 1 }),
      descuentos: dinero("Lo que me descontaron (impuestos, cuotas)", { minimo: 0 }),
      moneda,
      periodo_desde: fecha("Periodo que cubre: desde"),
      periodo_hasta: fecha("Periodo que cubre: hasta"),
      nota: texto("Nota"),
    },
  },
  ausencias: {
    nombre: "Días libres y vacaciones",
    campos: {
      empleo: empleo(),
      tipo: opcion("Tipo", TIPOS_DE_AUSENCIA, { requerido: true }),
      desde: fecha("Desde", { requerido: true }),
      hasta: fecha("Hasta", { requerido: true }),
      dias: entero("Días (si no son todos los del rango)", { minimo: 1, maximo: 366 }),
      goce: casilla("Con goce de sueldo"),
      estado: opcion("Estado", ESTADOS_DE_AUSENCIA),
      notas: texto("Notas"),
    },
  },
  festivos: {
    nombre: "Días festivos",
    campos: {
      empleo: empleo(),
      fecha: fecha("Fecha", { requerido: true }),
      nombre: texto("Nombre", { requerido: true }),
      tipo: opcion("Tipo", TIPOS_DE_FESTIVO),
      medio_dia: casilla("Solo medio día"),
    },
  },
};

export const coleccionesDeTareas: Record<string, ModuleCollection> = {
  proyectos: {
    nombre: "Proyectos",
    campos: {
      nombre: texto("Proyecto", { requerido: true }),
      cliente: texto("Cliente o equipo"),
      estado: opcion("Estado", ESTADOS_DE_PROYECTO, { requerido: true }),
      entrega: fecha("Entrega"),
    },
  },
  tareas: {
    nombre: "Tareas",
    campos: {
      tarea: texto("Tarea", { requerido: true }),
      proyecto: { tipo: "relacion", etiqueta: "Proyecto", coleccion: "proyectos" },
      estado: opcion("Estado", ESTADOS_DE_TAREA, { requerido: true }),
      prioridad: opcion("Prioridad", PRIORIDADES),
      vence: fecha("Vence"),
      nota: texto("Nota"),
    },
  },
};


export const CLASES_DE_CONCEPTO = ["percepcion", "deduccion", "otro_pago"] as const;
/** Cómo se agrupan los conceptos al sumar: lo que dice el recibo no cambia, esto solo ordena las cuentas. */
export const GRUPOS_DE_CONCEPTO = ["isr", "seguridad_social", "ahorro", "retiro", "vivienda", "prestamo", "otros"] as const;
export const ORIGENES_DE_RECIBO = ["capturado", "importado"] as const;
export const TIPOS_DE_NOMINA = ["ordinaria", "extraordinaria"] as const;

// La nómina: lo que dice cada recibo, tal cual. Nodo no calcula impuestos ni cuotas: guarda y suma lo que el recibo trae. Los
// conceptos de un recibo suman sus totales y el neto es percepciones más otros pagos menos deducciones (migración 0033).
export const coleccionesDeNomina: Record<string, ModuleCollection> = {
  tipos_de_concepto: {
    nombre: "Tipos de concepto",
    campos: {
      clase: opcion("Es una", CLASES_DE_CONCEPTO, { requerido: true }),
      clave: texto("Clave del catálogo del SAT", { requerido: true }),
      nombre: texto("Nombre en palabras llanas", { requerido: true }),
      oficial: texto("Nombre oficial del catálogo"),
      grupo: opcion("Cómo se suma", GRUPOS_DE_CONCEPTO),
    },
  },
  recibos: {
    nombre: "Recibos de nómina",
    campos: {
      empleo: empleo({ requerido: true }),
      periodo_desde: fecha("Periodo que paga: desde", { requerido: true }),
      periodo_hasta: fecha("Periodo que paga: hasta", { requerido: true }),
      fecha_pago: fecha("Fecha de pago", { requerido: true }),
      dias_pagados: numero("Días pagados", { minimo: 0.001, maximo: 400 }),
      total_percepciones: dinero("Total de percepciones (bruto)", { requerido: true, minimo: 0 }),
      total_deducciones: dinero("Total de deducciones", { minimo: 0 }),
      total_otros_pagos: dinero("Total de otros pagos", { minimo: 0 }),
      neto: dinero("Neto", { requerido: true, minimo: 0 }),
      moneda,
      folio_fiscal: texto("Folio fiscal (UUID del timbre), si el recibo lo trae"),
      tipo_nomina: opcion("Nómina", TIPOS_DE_NOMINA, { requerido: true }),
      origen: opcion("Cómo se registró", ORIGENES_DE_RECIBO, { requerido: true }),
      periodicidad: texto("Periodicidad de pago (clave del SAT)"),
      salario_base_cotizacion: dinero("Salario base de cotización", { minimo: 0 }),
      salario_diario_integrado: dinero("Salario diario integrado", { minimo: 0 }),
      ingreso_finanzas: texto("El ingreso de Finanzas que es su depósito (id del movimiento)"),
      nota: texto("Nota"),
    },
  },
  conceptos: {
    nombre: "Conceptos de recibo",
    campos: {
      recibo: { tipo: "relacion", etiqueta: "Recibo", coleccion: "recibos", requerido: true },
      clase: opcion("Es una", CLASES_DE_CONCEPTO, { requerido: true }),
      tipo: texto("Tipo (clave del catálogo)", { requerido: true }),
      clave: texto("Clave del empleador"),
      concepto: texto("Concepto", { requerido: true }),
      grupo: opcion("Cómo se suma", GRUPOS_DE_CONCEPTO),
      gravado: dinero("Importe gravado", { minimo: 0 }),
      exento: dinero("Importe exento", { minimo: 0 }),
      importe: dinero("Importe", { requerido: true, minimo: 0 }),
      moneda,
    },
  },
};

// El fondo de ahorro de nómina (migración 0036): su configuración con vigencia, como las tarifas, y lo que se recibió al entregarse.
// Nada fijo: ni el porcentaje ni que la empresa iguale. Son de la parte de nómina, pero un área anterior puede no tenerlas todavía y
// la nómina sigue funcionando sin ellas hasta que se ponga al día con «actualizar_trabajo».
export const coleccionesDeFondo: Record<string, ModuleCollection> = {
  fondos_de_ahorro: {
    nombre: "Fondo de ahorro",
    campos: {
      empleo: empleo({ requerido: true }),
      desde: fecha("Rige desde", { requerido: true }),
      hasta: fecha("Rige hasta"),
      porcentaje_trabajador: numero("Lo que aportas (% de la base)", { minimo: 0, maximo: 100 }),
      empresa_iguala: casilla("La empresa iguala lo que aportas"),
      porcentaje_empresa: numero("Lo que pone la empresa (% de la misma base), si no iguala", { minimo: 0, maximo: 100 }),
      base: texto("Base del porcentaje (por ahora, texto libre: sueldo)"),
      tope_anual: dinero("Lo más que se estima de la empresa en un año", { minimo: 0 }),
      moneda,
      entrega_mes: entero("Mes en que se entrega (1 a 12)", { minimo: 1, maximo: 12 }),
      entrega_dia: entero("Día en que se entrega", { minimo: 1, maximo: 31 }),
      nota: texto("Nota"),
    },
  },
  entregas_de_fondo: {
    nombre: "Entregas del fondo de ahorro",
    campos: {
      empleo: empleo({ requerido: true }),
      fecha: fecha("Día en que lo recibiste", { requerido: true }),
      monto: dinero("Lo que recibiste", { requerido: true, minimo: 1 }),
      moneda,
      ingreso_finanzas: texto("El ingreso de Finanzas que es ese depósito (id del movimiento)"),
      cuenta_destino: texto("Cuenta de Finanzas a la que entró"),
      nota: texto("Nota"),
    },
  },
};

export const CLASES_DE_PARAMETRO = ["Salario mínimo general", "UMA"] as const;
export const PATRONES = ["Empresa", "Persona"] as const;

// «Lo que te toca»: las cifras que cambian por año (salario mínimo y UMA) como datos con su fuente, que una persona aprueba, y los datos
// del reparto de utilidades de cada empleo y año. Van con la parte de turnos (cuelgan de los empleos) pero no cuentan para saber si el
// área la tiene: un área anterior sigue igual hasta que se ponga al día con «actualizar_trabajo».
export const coleccionesDeToca: Record<string, ModuleCollection> = {
  parametros_laborales: {
    nombre: "Salario mínimo y UMA",
    soloModulo: true,
    campos: {
      ejercicio: entero("Año", { requerido: true, minimo: 2000, maximo: 2200 }),
      clase: opcion("Qué valor es", CLASES_DE_PARAMETRO, { requerido: true }),
      monto: dinero("Valor por día", { requerido: true, minimo: 1 }),
      moneda,
      fundamento: texto("Ley o decreto, tal como lo dice la fuente"),
      fuente: texto("Dónde se consultó"),
      comprobado_el: fecha("Cuándo se consultó"),
      nota: texto("Nota"),
    },
  },
  reparto_utilidades: {
    nombre: "Reparto de utilidades",
    soloModulo: true,
    campos: {
      empleo: empleo({ requerido: true }),
      ejercicio: entero("Año de las utilidades", { requerido: true, minimo: 2000, maximo: 2200 }),
      a_repartir: dinero("Lo que se reparte entre todos (el 10 % de la utilidad)", { minimo: 0 }),
      dias_todos: entero("Días trabajados por todos", { minimo: 1, maximo: 1_000_000_000 }),
      sueldos_todos: dinero("Sueldos de todos", { minimo: 1 }),
      mis_dias: entero("Tus días trabajados", { minimo: 0, maximo: 366 }),
      mi_sueldo: dinero("Tu sueldo del año, sin aguinaldo ni extras", { minimo: 0 }),
      confianza: casilla("Soy personal de confianza"),
      sindicalizado_max_diario: dinero("Salario diario del sindicalizado que más gana", { minimo: 1 }),
      promedio_3_anios: dinero("Promedio de tu reparto de los últimos 3 años", { minimo: 0 }),
      patron: opcion("Tu patrón es", PATRONES),
      moneda,
      nota: texto("Nota"),
    },
  },
};

export type Parte = "turnos" | "tareas" | "nomina";
export const PARTES: Record<Parte, Record<string, ModuleCollection>> = { turnos: { ...coleccionesDeTurnos, ...coleccionesDeToca }, tareas: coleccionesDeTareas, nomina: { ...coleccionesDeNomina, ...coleccionesDeFondo } };
export const colecciones: Record<string, ModuleCollection> = { ...coleccionesDeTurnos, ...coleccionesDeToca, ...coleccionesDeTareas, ...coleccionesDeNomina, ...coleccionesDeFondo };
/** Las colecciones donde, con una llave, solo escriben las acciones de Trabajo. */
export const SOLO_MODULO = Object.entries(colecciones).filter(([, c]) => c.soloModulo).map(([k]) => k);
