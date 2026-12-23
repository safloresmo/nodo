import { COLORES_DE_MEDICINA, FORMAS_DE_BOTIQUIN, FORMAS_DE_MEDICINA, LUGARES_DEL_BOTIQUIN, TIPOS_DE_BOTIQUIN, UNIDADES_DE_BOTIQUIN, type FieldDef } from "@nodo/core";
import type { ModuleCollection } from "@nodo/plugin-sdk";

// Las colecciones de Salud. Son del módulo: sus campos propios no cambian (la base lo impide) y se les pueden añadir
// campos; en «habitos», añadir una casilla es añadir un hábito. Unidades métricas siempre (kg, cm, kcal, g, m, min).
// Los rangos de aquí los repite la base (migración 0018) por cualquier vía de escritura. Las claves de colección y de
// campo parten de la plantilla de Salud (pesajes, entrenos, habitos, agenda) para que un área de hoy se pueda traer.

export const ORIGENES = ["manual", "withings", "apple_salud", "hevy", "fatsecret", "yo", "otro"] as const;
/** Los orígenes que traen sus registros de un servicio: llevan huella, para que traerlos otra vez no los duplique. */
export const ORIGENES_DE_SERVICIO = ["withings", "apple_salud", "hevy", "fatsecret"] as const;
export const TIPOS_DE_ENTRENO = ["Fuerza", "Cardio", "Correr", "Caminata", "Ciclismo", "Natación", "Movilidad", "Yoga", "Deporte", "Otro"] as const;
export const TIPOS_DE_SERIE = ["normal", "calentamiento", "fallo", "descenso"] as const;
export const GRUPOS = ["Piernas", "Pecho", "Espalda", "Brazos", "Hombros", "Core", "Otros"] as const;
export const MOMENTOS = ["Desayuno", "Comida", "Cena", "Colación", "Día"] as const;
export const TIPOS_DE_AGENDA = ["Cita médica", "Estudio", "Vacuna", "Medicamento"] as const;
export const TIPOS_DE_GASTO = ["Consulta", "Estudio", "Medicina", "Vacuna", "Dentista", "Lentes", "Otro"] as const;
/** Cada tipo de meta y su unidad; la base impone el rango de cada una. */
export const TIPOS_DE_META = { peso: "kg", calorias: "kcal", proteina: "g", carbohidratos: "g", grasa: "g", fuerza_semana: "días de fuerza por semana", pasos: "pasos por día", sueno_horas: "horas por noche" } as const;

const texto = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, ...extra });
const numero = (etiqueta: string, minimo: number, maximo: number, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "numero", etiqueta, minimo, maximo, ...extra });
const entero = (etiqueta: string, minimo: number, maximo: number, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "entero", etiqueta, minimo, maximo, ...extra });
const casilla = (etiqueta: string): FieldDef => ({ tipo: "booleano", etiqueta });
const fecha = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "fecha", etiqueta, ...extra });
const relacion = (etiqueta: string, coleccion: string): FieldDef => ({ tipo: "relacion", etiqueta, coleccion, requerido: true });
const origen = (): FieldDef => texto("Origen", { opciones: [...ORIGENES] });

export const colecciones: Record<string, ModuleCollection> = {
  pesajes: {
    nombre: "Peso y medidas",
    campos: {
      fecha: fecha("Fecha", { requerido: true }),
      kilos: numero("Peso (kg)", 20, 400, { requerido: true }),
      // el instante de la medida, en UTC: con él, dos pesajes del mismo día no chocan y la tendencia toma el de la mañana
      medido_en: texto("Instante de la medida (UTC)"),
      cintura: numero("Cintura (cm)", 30, 250),
      cadera: numero("Cadera (cm)", 30, 250),
      pecho: numero("Pecho (cm)", 30, 250),
      brazo: numero("Brazo (cm)", 10, 100),
      muslo: numero("Muslo (cm)", 20, 150),
      grasa: numero("Grasa corporal (%)", 1, 80),
      grasa_kg: numero("Masa grasa (kg)", 0.5, 300),
      musculo: numero("Masa muscular (kg)", 5, 200),
      agua: numero("Agua corporal (kg)", 5, 300),
      hueso: numero("Masa ósea (kg)", 0.5, 20),
      origen: origen(),
      nota: texto("Nota"),
    },
  },
  entrenos: {
    nombre: "Entrenamientos",
    campos: {
      fecha: fecha("Fecha", { requerido: true }),
      actividad: texto("Actividad", { requerido: true }),
      tipo: texto("Tipo", { opciones: [...TIPOS_DE_ENTRENO] }),
      inicio: texto("Empezó (UTC)"),
      minutos: entero("Minutos", 1, 1440),
      esfuerzo: entero("Esfuerzo (1 a 10)", 1, 10),
      km: numero("Distancia (km)", 0, 1000),
      kcal: numero("Energía (kcal)", 0, 20000),
      origen: origen(),
      nota: texto("Nota"),
    },
  },
  ejercicios: {
    nombre: "Ejercicios de un entrenamiento",
    campos: {
      entreno: relacion("Entrenamiento", "entrenos"),
      orden: entero("Lugar en el entrenamiento", 1, 200, { requerido: true }),
      nombre: texto("Ejercicio", { requerido: true }),
      // el id del ejercicio en el servicio (Hevy): une «Sentadilla» y «Squat» como el mismo
      plantilla: texto("Id del ejercicio en el servicio"),
      grupo: texto("Grupo muscular", { opciones: [...GRUPOS] }),
      // lo que trae un historial que guardó el ejercicio ya sumado, sin sus series sueltas: cuenta mientras no haya series
      resumen_series: entero("Series (resumen del historial)", 0, 1000),
      resumen_volumen_kg: numero("Kilos movidos (resumen del historial)", 0, 10000000),
      resumen_mejor_peso_kg: numero("Mejor peso, kg (resumen del historial)", 0, 1000),
      resumen_mejor_reps: entero("Repeticiones de la mejor serie (resumen del historial)", 0, 1000),
      nota: texto("Nota"),
    },
  },
  series: {
    nombre: "Series",
    campos: {
      ejercicio: relacion("Ejercicio", "ejercicios"),
      orden: entero("Lugar en el ejercicio", 1, 200, { requerido: true }),
      tipo: texto("Tipo", { opciones: [...TIPOS_DE_SERIE] }),
      peso_kg: numero("Peso (kg)", 0, 1000),
      repeticiones: entero("Repeticiones", 0, 1000),
      rpe: numero("Esfuerzo percibido (RPE, 1 a 10)", 1, 10),
      duracion_seg: entero("Duración (s)", 0, 86400),
      distancia_m: numero("Distancia (m)", 0, 1000000),
    },
  },
  comidas: {
    nombre: "Alimentación",
    campos: {
      fecha: fecha("Fecha", { requerido: true }),
      // «Día» es el total del día que trae un servicio; manda sobre las comidas sueltas del mismo día
      momento: texto("Momento", { opciones: [...MOMENTOS] }),
      descripcion: texto("Qué comí"),
      calorias: numero("Calorías (kcal)", 0, 20000),
      proteina: numero("Proteína (g)", 0, 2000),
      carbohidratos: numero("Carbohidratos (g)", 0, 2000),
      grasa: numero("Grasa (g)", 0, 2000),
      // el día en curso de un servicio: no entra a los promedios
      parcial: casilla("Día sin terminar"),
      origen: origen(),
    },
  },
  metricas: {
    nombre: "Medidas del reloj",
    campos: {
      fecha: fecha("Fecha", { requerido: true }),
      pasos: entero("Pasos", 0, 200000),
      sueno_min: entero("Sueño (min)", 0, 1440),
      pulso_reposo: numero("Pulso en reposo (lpm)", 25, 220),
      hrv: numero("HRV (ms)", 1, 500),
      energia_activa: numero("Energía activa (kcal)", 0, 20000),
      vo2max: numero("VO₂ máx (ml/kg/min)", 10, 90),
      parcial: casilla("Día sin terminar"),
      // un sueño de menos de 4 horas casi siempre es un reloj mal puesto, y no entra a los promedios si nadie lo confirma
      confirmado: casilla("Confirmo estos datos"),
      origen: origen(),
    },
  },
  habitos: {
    nombre: "Hábitos",
    campos: {
      dia: fecha("Día", { requerido: true }),
      agua: casilla("Tomé agua"),
      sueno: casilla("Dormí bien"),
      movimiento: casilla("Me moví"),
      comida: casilla("Comí bien"),
      nota: texto("Nota del día"),
    },
  },
  agenda: {
    nombre: "Citas y medicamentos",
    campos: {
      fecha: fecha("Fecha", { requerido: true }),
      que: texto("Qué", { requerido: true }),
      tipo: texto("Tipo", { opciones: [...TIPOS_DE_AGENDA] }),
      hora: texto("Hora (HH:MM)"),
      detalle: texto("Dosis, lugar o indicaciones"),
      hecho: casilla("Hecho"),
      // un medicamento o un chequeo que se repite: al marcarlo hecho se agenda el siguiente
      cada_dias: entero("Se repite cada (días)", 1, 366),
    },
  },
  metas: {
    nombre: "Metas",
    campos: {
      tipo: texto("Qué", { requerido: true, opciones: Object.keys(TIPOS_DE_META) }),
      valor: { tipo: "numero", etiqueta: "Meta", requerido: true },
      // de dónde se parte (el peso con el que empezaste); sin él, se toma el primer pesaje desde «desde»
      inicio: { tipo: "numero", etiqueta: "Punto de partida" },
      desde: fecha("Rige desde"),
      hasta: fecha("Fecha límite"),
      nota: texto("Nota"),
      // «Tu meta de comida»: lo que la persona eligió, y cómo quedó la propuesta de la semana en que esta meta empezó a regir
      ritmo: numero("Ritmo elegido (kg por semana)", -0.7, 0.5),
      minimo: entero("Calorías mínimas", 1500, 10000),
      cambio_max: entero("Cambio máximo por semana (kcal)", 50, 200),
      decision: texto("Qué se decidió", { opciones: ["aceptada", "igual", "otra"] }),
      semana: fecha("Semana de la decisión (el lunes)"),
      antes: numero("Meta anterior", 500, 10000),
    },
  },
  // lo que cuesta la salud (migración 0079): solo lo que la persona anota
  gastos_de_salud: {
    nombre: "Gastos de salud",
    campos: {
      fecha: fecha("Fecha", { requerido: true }),
      concepto: texto("Qué fue", { requerido: true }),
      tipo: texto("Tipo", { opciones: [...TIPOS_DE_GASTO] }),
      monto: { tipo: "dinero", etiqueta: "Monto", moneda_en: "moneda", requerido: true, minimo: 1 },
      moneda: texto("Moneda", { opciones: ["MXN", "USD"], requerido: true }),
      nota: texto("Nota"),
    },
  },
  // «Medicinas»: lo que la persona anota de lo que toma. Las reglas que no pueden fallar las repite la base (migración 0060).
  medicinas: {
    nombre: "Medicinas",
    campos: {
      nombre: texto("Nombre", { requerido: true }),
      forma: texto("Forma", { opciones: [...FORMAS_DE_MEDICINA] }),
      color: texto("Color", { opciones: [...COLORES_DE_MEDICINA] }),
      trae: numero("Piezas que trae la caja", 0.5, 1000),
      quedan: numero("Piezas que quedan", 0, 1000),
      por_toma: numero("Piezas por toma", 0.5, 20),
      // «HH:MM|momento», de 1 a 6; las tomas de un día salen de aquí
      horarios: { tipo: "lista", etiqueta: "Horarios (HH:MM|momento)" },
      // sin él, todos los días; con él, solo esos días de la semana
      dias: { tipo: "lista", etiqueta: "Días de la semana" },
      desde: fecha("Desde"),
      hasta: fecha("Hasta"),
      avisar_dias: entero("Avisar para surtir cuando queden (días)", 0, 60),
      nota: texto("Nota"),
      activa: casilla("Activa"),
      // el renglón de la agenda que pasó a Medicinas: mientras exista, la agenda ya no avisa de él
      de_agenda: texto("Renglón de la agenda de donde vino"),
    },
  },
  tomas: {
    nombre: "Tomas",
    soloModulo: true,
    campos: {
      medicina: relacion("Medicina", "medicinas"),
      fecha: fecha("Fecha", { requerido: true }),
      hora: texto("Hora programada (HH:MM)", { requerido: true }),
      tomada_en: texto("Instante en que se tomó (UTC)"),
      cantidad: numero("Cantidad", 0, 20),
      // lo que de verdad bajó de «quedan»: menos que la cantidad si ya quedaba poco
      descontada: numero("Descontada de lo que quedaba", 0, 20),
      omitida: casilla("La omití"),
    },
  },
  // «Botiquín»: lo que la persona anota que tiene en casa y cuándo caduca. Las reglas que no pueden fallar las repite la base (migración 0076).
  botiquin: {
    nombre: "Botiquín",
    campos: {
      nombre: texto("Nombre", { requerido: true }),
      tipo: texto("Tipo", { opciones: [...TIPOS_DE_BOTIQUIN], requerido: true }),
      para_que: texto("Para qué (lo que tú escribes)"),
      forma: texto("Forma", { opciones: [...FORMAS_DE_BOTIQUIN] }),
      cantidad: numero("Cantidad", 0, 1000),
      unidad: texto("Unidad", { opciones: [...UNIDADES_DE_BOTIQUIN] }),
      minimo: numero("Mínimo para reponer", 0, 1000),
      // AAAA-MM: vence al fin de ese mes
      caducidad: texto("Caduca (AAAA-MM)"),
      abierto_el: fecha("Abierto el"),
      lugar: texto("Lugar", { opciones: [...LUGARES_DEL_BOTIQUIN] }),
      nota: texto("Nota"),
      // si es una medicina que ya tomas, la cantidad es la de Medicinas y no se lleva dos veces
      medicina: { tipo: "relacion", etiqueta: "Medicina que ya tomas", coleccion: "medicinas" },
    },
  },
};
