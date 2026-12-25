import type { FieldDef } from "@nodo/core";
import type { ModuleCollection } from "@nodo/plugin-sdk";
import { SERVICIOS, UNIDADES } from "./energia-calculos.ts";
import { MAXIMO_DE_DIAS, MINIMO_DE_DIAS, TIERRAS, TIPOS_DE_CUIDADO, TIPOS_DE_PLANTA } from "./plantas-calculos.ts";

// Las colecciones de Casa. Las cuatro primeras son las de la plantilla genérica, con las mismas claves y campos, para que
// un área creada con la plantilla se convierta en área del módulo sin perder nada; las demás son nuevas. Una persona se
// guarda como su id (texto, oculto en los formularios): la base exige que tenga acceso al área (migración 0020).
// `propios` dice qué escribe solo la propia persona (migración 0026): cada quien anota lo suyo, con sesión o con llave, y
// quien define el área corrige lo de cualquiera, con su motivo en el libro. Una prueba compara estas reglas con las de la base.

export const MONEDAS = ["MXN", "USD"] as const;
export const MOMENTOS = ["desayuno", "comida", "cena"] as const;
export const FRECUENCIAS = ["Diario", "Semanal", "Quincenal", "Mensual", "Cuando haga falta"] as const;
/** Los cuartos de una casa que no ha elegido los suyos. */
export const CUARTOS = ["Cocina", "Baño", "Recámara", "Sala", "Comedor", "Lavandería", "Patio", "Toda la casa", "Otro"] as const;
/** Cómo se dibuja un cuarto: sale del tipo, no del nombre. */
export const TIPOS_DE_CUARTO = ["cocina", "bano", "recamara", "sala", "comedor", "sala_comedor", "lavado", "patio", "estudio", "cochera", "pasillo", "otro"] as const;
export const TIPOS_DE_COSA = ["Refrigerador", "Estufa", "Cafetera", "Licuadora", "Televisión", "Mesa", "Lavadora", "Cama", "Sillón", "Computadora", "Herramienta", "Bicicleta", "Otro"] as const;
export const ESTADOS_DE_COSA = ["Tengo", "Dada", "Vendida"] as const;
export const TIPOS_DE_PAPEL = ["Recibo", "Manual", "Garantía", "Otro"] as const;
/** Cada cuántos días toca lo que la plantilla llama «Diario», «Semanal»… */
export const DIAS_DE_FRECUENCIA: Record<string, number | null> = { Diario: 1, Semanal: 7, Quincenal: 15, Mensual: 30, "Cuando haga falta": null };

const texto = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, ...extra });
const persona = (etiqueta: string): FieldDef => ({ tipo: "texto", etiqueta, oculto: true });
const fecha = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "fecha", etiqueta, ...extra });
const entero = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "entero", etiqueta, ...extra });
const casilla = (etiqueta: string): FieldDef => ({ tipo: "booleano", etiqueta });
const moneda: FieldDef = { tipo: "texto", etiqueta: "Moneda", opciones: [...MONEDAS], requerido: true };
const dinero = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "dinero", etiqueta, moneda_en: "moneda", ...extra });

/** Los cuartos que eligió una casa: uno por registro. Se crea al definirlos por primera vez y solo la escriben las acciones de Casa. */
export const COLECCION_DE_CUARTOS: ModuleCollection = {
  nombre: "Cuartos",
  soloModulo: true,
  campos: {
    nombre: texto("Cuarto", { requerido: true }),
    tipo: texto("Dibujo", { opciones: [...TIPOS_DE_CUARTO], requerido: true }),
    orden: entero("Lugar", { minimo: 0, maximo: 99, requerido: true }),
  },
};

export const colecciones: Record<string, ModuleCollection> = {
  super: {
    nombre: "Súper",
    propios: { soloPropio: ["comprado_por"] },
    campos: {
      cosa: texto("Producto", { requerido: true }),
      cantidad: texto("Cantidad"),
      lugar: texto("Dónde", { opciones: ["Súper", "Mercado", "Tianguis", "Farmacia", "Otro"], opciones_propias: true }),
      comprado: casilla("Comprado"),
      // quién lo pidió es quien lo creó (el libro lo dice); estos dos dicen quién lo compró y cuándo
      comprado_por: persona("Comprado por"),
      comprado_el: fecha("Comprado el"),
      nota: texto("Nota"),
      imagen: { tipo: "imagen", etiqueta: "Foto" },
      foto_buscada: { tipo: "booleano", etiqueta: "Foto buscada", oculto: true },
      en_despensa: entero("Sumado a la despensa", { minimo: 1, oculto: true }),
      precio: { tipo: "dinero", etiqueta: "Precio (el total del renglón)", moneda: "MXN" },
    },
  },
  quehaceres: {
    nombre: "Quehaceres",
    // el turno lo pasa quien lo tiene; quién lo hizo por última vez lo fija la acción de hacerlo
    propios: { cedible: ["responsable_id"], soloPropio: ["ultimo_por"] },
    campos: {
      tarea: texto("Quehacer", { requerido: true }),
      // el nombre en texto libre de la plantilla genérica; el módulo usa «responsable_id»
      responsable: texto("Responsable (texto libre)", { oculto: true }),
      frecuencia: texto("Frecuencia", { opciones: [...FRECUENCIAS] }),
      proxima: fecha("Toca el"),
      hecho: casilla("Hecho"),
      cada_dias: entero("Cada cuántos días", { minimo: 1, maximo: 365 }),
      responsable_id: persona("A quién le toca"),
      rotacion: { tipo: "lista", etiqueta: "Entre quiénes rota", oculto: true },
      ultima_vez: fecha("Última vez"),
      ultimo_por: persona("Lo hizo por última vez"),
      pausada: casilla("Pausado"),
      // uno de los cuartos de la casa (la base lo revisa contra su lista, migración 0082)
      cuarto: texto("Cuarto"),
      // el aparato del Inventario al que le toca este mantenimiento (el id de la cosa)
      cosa: { tipo: "texto", etiqueta: "Cosa del inventario", oculto: true },
    },
  },
  vencimientos: {
    nombre: "Vencimientos",
    campos: {
      concepto: texto("Qué vence", { requerido: true }),
      fecha: fecha("Fecha", { requerido: true }),
      tipo: texto("Tipo", { opciones: ["Mantenimiento", "Servicio", "Seguro", "Garantía", "Contrato", "Trámite"] }),
      costo: { tipo: "dinero", etiqueta: "Costo estimado", moneda: "MXN" },
      hecho: casilla("Hecho"),
      cada_meses: entero("Se repite cada (meses)", { minimo: 1, maximo: 120 }),
      aviso_dias: entero("Avisar con (días)", { minimo: 0, maximo: 365 }),
      hecho_el: fecha("Se hizo el"),
      pago: casilla("Es un pago de la casa"),
      ultimo_pago: { tipo: "dinero", etiqueta: "Lo que se pagó la última vez", moneda: "MXN" },
      compra_el: fecha("Fecha de compra"),
      garantia_meses: entero("Meses de garantía", { minimo: 1, maximo: 240 }),
      pago_anterior: { tipo: "dinero", etiqueta: "Lo que se pagó antes", moneda: "MXN" },
      // luz, agua o gas: con él, cada pago guarda su consumo y el panel «Energía» lo compara. Los demás pagos no lo llevan.
      servicio: texto("Servicio", { opciones: [...SERVICIOS] }),
      unidad: texto("Unidad del consumo", { opciones: [...UNIDADES] }),
    },
  },
  despensa: {
    nombre: "Despensa",
    campos: {
      producto: texto("Producto", { requerido: true }),
      cantidad: entero("Cantidad", { minimo: 0 }),
      minimo: entero("Mínimo para avisar", { minimo: 0 }),
      lugar: texto("Dónde está", { opciones: ["Alacena", "Refri", "Congelador", "Limpieza", "Baño", "Otro"] }),
      caduca: fecha("Caduca"),
    },
  },
  gastos: {
    nombre: "Gastos compartidos",
    soloModulo: true,
    propios: { soloCreador: true, soloPropio: ["pago"] },
    campos: {
      fecha: fecha("Fecha", { requerido: true }),
      concepto: texto("Concepto", { requerido: true }),
      monto: dinero("Monto", { requerido: true, minimo: 1 }),
      moneda,
      pago: persona("Pagó"),
      nota: texto("Nota"),
    },
  },
  partes: {
    nombre: "Reparto de gastos",
    soloModulo: true,
    propios: { soloCreador: true, relacionPropia: ["gasto"] },
    campos: {
      gasto: { tipo: "relacion", etiqueta: "Gasto", coleccion: "gastos", requerido: true },
      persona: persona("De quién es la parte"),
      monto: dinero("Parte", { requerido: true, minimo: 1 }),
      moneda,
    },
  },
  liquidaciones: {
    nombre: "Liquidaciones",
    soloModulo: true,
    propios: { soloCreador: true, alMenosUno: [["de", "a"]] },
    campos: {
      fecha: fecha("Fecha", { requerido: true }),
      de: persona("Quién pagó"),
      a: persona("Quién recibió"),
      monto: dinero("Monto", { requerido: true, minimo: 1 }),
      moneda,
      nota: texto("Nota"),
    },
  },
  hechos: {
    nombre: "Quehaceres hechos",
    soloModulo: true,
    propios: { filaDe: "persona" },
    campos: {
      quehacer: { tipo: "relacion", etiqueta: "Quehacer", coleccion: "quehaceres", requerido: true },
      persona: persona("Quién lo hizo"),
      fecha: fecha("Fecha", { requerido: true }),
      para: persona("A quién le tocaba"),
    },
  },
  ausencias: {
    nombre: "Ausencias",
    soloModulo: true,
    propios: { filaDe: "persona" },
    campos: {
      persona: persona("Quién no está"),
      desde: fecha("Desde", { requerido: true }),
      hasta: fecha("Hasta", { requerido: true }),
      motivo: texto("Motivo"),
    },
  },
  // cada pago de la casa: un vencimiento es uno solo y se repite, así que lo que se pagó cada vez se guarda aparte (migración 0079)
  // («pagos» ya la traen las casas que vienen de otra aplicación, con otra forma)
  pagos_hechos: {
    nombre: "Pagos de la casa",
    campos: {
      concepto: texto("Concepto", { requerido: true }),
      fecha: fecha("Fecha", { requerido: true }),
      monto: dinero("Monto", { requerido: true, minimo: 1 }),
      moneda,
      vencimiento: { tipo: "relacion", etiqueta: "Pago que se cumplió", coleccion: "vencimientos" },
      servicio: texto("Servicio", { opciones: [...SERVICIOS] }),
      consumo: { tipo: "numero", etiqueta: "Consumo", minimo: 0 },
      unidad: texto("Unidad del consumo", { opciones: [...UNIDADES] }),
    },
  },
  // el menú no es de las Casas anteriores: «actualizar_casa» lo crea. La receta es el id de una del Recetario (compartido, no es relación).
  menu: {
    nombre: "Menú de la semana",
    soloModulo: true,
    campos: {
      fecha: fecha("Día", { requerido: true }),
      momento: texto("Momento", { opciones: [...MOMENTOS], requerido: true }),
      nombre: texto("Qué se cocina", { requerido: true }),
      receta: texto("Receta del Recetario", { oculto: true }),
      porciones: entero("Porciones", { minimo: 1, maximo: 100 }),
    },
  },
  // Inventario (migración 0065): lo que hay en la casa. Son de Casa y solo las escriben sus acciones. Los papeles llevan su foto
  // por el camino de la foto del ticket; la garantía de una cosa es un vencimiento de siempre, ligado, nunca copiado.
  cosas: {
    nombre: "Inventario",
    soloModulo: true,
    campos: {
      nombre: texto("Qué es", { requerido: true }),
      cuarto: texto("Cuarto"),
      tipo: texto("Tipo", { opciones: [...TIPOS_DE_COSA] }),
      costo: { tipo: "dinero", etiqueta: "Lo que costó", moneda: "MXN" },
      compra_el: fecha("Comprada el"),
      tienda: texto("Tienda"),
      modelo: texto("Modelo"),
      serie: texto("Número de serie"),
      garantia: { tipo: "relacion", etiqueta: "Garantía (vencimiento)", coleccion: "vencimientos" },
      estado: texto("Estado", { opciones: [...ESTADOS_DE_COSA] }),
      salio_el: fecha("Salió el"),
      vendida_en: { tipo: "dinero", etiqueta: "Vendida en", moneda: "MXN" },
      deseado: { tipo: "texto", etiqueta: "Deseado de donde vino", oculto: true },
      nota: texto("Nota"),
    },
  },
  papeles: {
    nombre: "Papeles de las cosas",
    soloModulo: true,
    campos: {
      cosa: { tipo: "relacion", etiqueta: "Cosa", coleccion: "cosas", requerido: true },
      tipo: texto("Papel", { opciones: [...TIPOS_DE_PAPEL], requerido: true }),
      fecha: fecha("Fecha del papel"),
      texto: texto("Lo que dice"),
      enlace: texto("Enlace"),
    },
  },
  arreglos: {
    nombre: "Mantenimiento de las cosas",
    soloModulo: true,
    campos: {
      cosa: { tipo: "relacion", etiqueta: "Cosa", coleccion: "cosas", requerido: true },
      fecha: fecha("Se hizo el", { requerido: true }),
      que: texto("Qué se hizo", { requerido: true }),
      costo: { tipo: "dinero", etiqueta: "Costó", moneda: "MXN" },
      quehacer: { tipo: "relacion", etiqueta: "Quehacer", coleccion: "quehaceres" },
    },
  },
  // Plantas (migración 0083): cada una vive en un cuarto de la casa. «cada_dias» es el intervalo de hoy (parte de una sugerencia por tipo
  // y se ajusta con lo que dice la tierra); «cada_dias_inicial» guarda de dónde partió. Solo las escriben las acciones de Casa.
  plantas: {
    nombre: "Plantas",
    soloModulo: true,
    campos: {
      nombre: texto("Planta", { requerido: true }),
      tipo: texto("Tipo", { opciones: [...TIPOS_DE_PLANTA], requerido: true }),
      cuarto: texto("Cuarto"),
      cada_dias: entero("Se riega cada (días)", { minimo: MINIMO_DE_DIAS, maximo: MAXIMO_DE_DIAS, requerido: true }),
      cada_dias_inicial: entero("Días con que empezó", { minimo: MINIMO_DE_DIAS, maximo: MAXIMO_DE_DIAS }),
      ultimo_riego: fecha("Último riego"),
      proximo_riego: fecha("Toca regarla"),
      tierra_ultima: texto("Cómo estaba la tierra", { opciones: [...TIERRAS] }),
      abono_cada_dias: entero("Se abona cada (días)", { minimo: 7, maximo: 365 }),
      nota: texto("Nota"),
    },
  },
  // lo que se le hace a una planta: cada riego, abono, trasplante o foto es un renglón (la foto de un renglón usa el camino de la foto del ticket)
  cuidados_plantas: {
    nombre: "Cuidados de las plantas",
    soloModulo: true,
    propios: { filaDe: "persona" },
    campos: {
      planta: { tipo: "relacion", etiqueta: "Planta", coleccion: "plantas", requerido: true },
      tipo: texto("Qué se hizo", { opciones: [...TIPOS_DE_CUIDADO], requerido: true }),
      fecha: fecha("Fecha", { requerido: true }),
      tierra: texto("Cómo estaba la tierra", { opciones: [...TIERRAS] }),
      persona: persona("Quién lo hizo"),
      nota: texto("Nota"),
    },
  },
  // «Voy a salir»: quién se va, hasta cuándo y quién riega mientras tanto (una persona con acceso al área)
  lecturas: {
    nombre: "Lecturas de la casa",
    soloModulo: true,
    campos: {
      clave: texto("Clave", { requerido: true }),
      tipo: texto("Tipo", { opciones: ["temperatura", "humedad", "energia", "solar"], requerido: true }),
      cuarto: texto("Cuarto"),
      valor: { tipo: "numero", etiqueta: "Valor", requerido: true },
      unidad: texto("Unidad", { requerido: true }),
      momento: texto("Momento", { requerido: true }),
    },
  },
  salidas_plantas: {
    nombre: "Salidas (quién riega)",
    soloModulo: true,
    propios: { filaDe: "persona" },
    campos: {
      persona: persona("Quién sale"),
      desde: fecha("Desde", { requerido: true }),
      hasta: fecha("Hasta", { requerido: true }),
      riega: persona("Quién riega"),
    },
  },
};

/**
 * Las anotaciones de personas que llegaron de otra aplicación. No se crea en áreas nuevas ni da de alta a nadie: si el área ya
 * la tiene, Casa la adopta y la deja sin escritura genérica, para emparejar cada anotación con una cuenta o archivarla.
 */
export const MIEMBROS: ModuleCollection = { nombre: "Personas de la casa", soloModulo: true, campos: { persona: persona("Cuenta de la persona") } };

/** Las colecciones donde, con una llave, solo escriben las acciones de Casa (con sesión valen las reglas de persona de la base). */
export const SOLO_MODULO = Object.entries(colecciones).filter(([, c]) => c.soloModulo).map(([k]) => k);
/** Colecciones que un área puede no tener (las Casas anteriores): todo lo que lee Casa debe seguir sin ellas. */
export const OPCIONALES = ["pagos_hechos", "menu", "cosas", "papeles", "arreglos", "plantas", "cuidados_plantas", "salidas_plantas", "lecturas"];
export const CLAVES = Object.keys(colecciones).filter((k) => !OPCIONALES.includes(k));
/** Las reglas de persona de cada colección, tal como las guarda la base (`collections.own_rules`). */
export const PROPIOS = Object.fromEntries(Object.entries(colecciones).map(([k, c]) => [k, c.propios ?? {}]));
/** Las de la plantilla genérica: una conversión las encuentra ya hechas. */
export const DE_PLANTILLA = ["super", "quehaceres", "vencimientos", "despensa"];
