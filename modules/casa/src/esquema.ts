import type { FieldDef } from "@nodo/core";
import type { ModuleCollection } from "@nodo/plugin-sdk";

// Las colecciones de Casa. Las cuatro primeras son las de la plantilla genérica, con las mismas claves y campos, para que
// un área creada con la plantilla se convierta en área del módulo sin perder nada; las demás son nuevas. Una persona se
// guarda como su id (texto, oculto en los formularios): la base exige que tenga acceso al área (migración 0020).
// `propios` dice qué escribe solo la propia persona (migración 0026): cada quien anota lo suyo, con sesión o con llave, y
// quien define el área corrige lo de cualquiera, con su motivo en el libro. Una prueba compara estas reglas con las de la base.

export const MONEDAS = ["MXN", "USD"] as const;
export const MOMENTOS = ["desayuno", "comida", "cena"] as const;
export const FRECUENCIAS = ["Diario", "Semanal", "Quincenal", "Mensual", "Cuando haga falta"] as const;
export const CUARTOS = ["Cocina", "Baño", "Recámara", "Sala", "Comedor", "Lavandería", "Patio", "Toda la casa", "Otro"] as const;
/** Cada cuántos días toca lo que la plantilla llama «Diario», «Semanal»… */
export const DIAS_DE_FRECUENCIA: Record<string, number | null> = { Diario: 1, Semanal: 7, Quincenal: 15, Mensual: 30, "Cuando haga falta": null };

const texto = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, ...extra });
const persona = (etiqueta: string): FieldDef => ({ tipo: "texto", etiqueta, oculto: true });
const fecha = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "fecha", etiqueta, ...extra });
const entero = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "entero", etiqueta, ...extra });
const casilla = (etiqueta: string): FieldDef => ({ tipo: "booleano", etiqueta });
const moneda: FieldDef = { tipo: "texto", etiqueta: "Moneda", opciones: [...MONEDAS], requerido: true };
const dinero = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "dinero", etiqueta, moneda_en: "moneda", ...extra });

export const colecciones: Record<string, ModuleCollection> = {
  super: {
    nombre: "Súper",
    propios: { soloPropio: ["comprado_por"] },
    campos: {
      cosa: texto("Producto", { requerido: true }),
      cantidad: texto("Cantidad"),
      lugar: texto("Dónde", { opciones: ["Súper", "Mercado", "Tianguis", "Farmacia", "Otro"] }),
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
      cuarto: texto("Cuarto", { opciones: [...CUARTOS] }),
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
};

/**
 * Las anotaciones de personas que llegaron de otra aplicación. No se crea en áreas nuevas ni da de alta a nadie: si el área ya
 * la tiene, Casa la adopta y la deja sin escritura genérica, para emparejar cada anotación con una cuenta o archivarla.
 */
export const MIEMBROS: ModuleCollection = { nombre: "Personas de la casa", soloModulo: true, campos: { persona: persona("Cuenta de la persona") } };

/** Las colecciones donde, con una llave, solo escriben las acciones de Casa (con sesión valen las reglas de persona de la base). */
export const SOLO_MODULO = Object.entries(colecciones).filter(([, c]) => c.soloModulo).map(([k]) => k);
/** Colecciones que un área puede no tener (las Casas anteriores): todo lo que lee Casa debe seguir sin ellas. */
export const OPCIONALES = ["menu"];
export const CLAVES = Object.keys(colecciones).filter((k) => !OPCIONALES.includes(k));
/** Las reglas de persona de cada colección, tal como las guarda la base (`collections.own_rules`). */
export const PROPIOS = Object.fromEntries(Object.entries(colecciones).map(([k, c]) => [k, c.propios ?? {}]));
/** Las de la plantilla genérica: una conversión las encuentra ya hechas. */
export const DE_PLANTILLA = ["super", "quehaceres", "vencimientos", "despensa"];
