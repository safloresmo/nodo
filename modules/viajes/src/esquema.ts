import type { FieldDef } from "@nodo/core";
import type { ModuleCollection } from "@nodo/plugin-sdk";

// Las colecciones de Viajes. Dinero en centavos enteros; cada viaje, parada y gasto lleva su moneda y monedas distintas nunca se suman.

export const MONEDAS = ["MXN", "USD"] as const;
export const ESTADOS = ["Soñado", "Planeando", "Reservado", "En curso", "Hecho"] as const;
export const DESTINOS = ["Playa", "Ciudad", "Montaña", "Pueblo", "Bosque", "Nieve"] as const;
export const TIPOS_DE_PARADA = ["vuelo", "autobús", "tren", "auto", "hospedaje", "comida", "actividad", "otro"] as const;
export const CATEGORIAS_DE_EQUIPAJE = ["Ropa", "Documentos", "Aseo", "Electrónica", "Salud", "Otro"] as const;
export const CATEGORIAS_DE_GASTO = ["Transporte", "Hospedaje", "Comida", "Actividades", "Compras", "Otro"] as const;

const texto = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, ...extra });
const opcion = (etiqueta: string, opciones: readonly string[], extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, opciones: [...opciones], ...extra });
const fecha = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "fecha", etiqueta, ...extra });
const dinero = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "dinero", etiqueta, moneda_en: "moneda", ...extra });
const del: FieldDef = { tipo: "relacion", etiqueta: "Viaje", coleccion: "viajes", requerido: true };

export const colecciones: Record<string, ModuleCollection> = {
  viajes: {
    nombre: "Viajes",
    campos: {
      destino: texto("Destino", { requerido: true }),
      pais: texto("País o ciudad"),
      salida: fecha("Salida"),
      regreso: fecha("Regreso"),
      estado: opcion("Estado", ESTADOS, { requerido: true }),
      tipo_destino: opcion("Cómo es el destino", DESTINOS),
      moneda: opcion("Moneda", MONEDAS, { requerido: true }),
      presupuesto: dinero("Presupuesto", { minimo: 0 }),
      nota: texto("Nota"),
    },
  },
  itinerario: {
    nombre: "Itinerario",
    campos: {
      viaje: del,
      dia: fecha("Día", { requerido: true }),
      hora: texto("Hora"),
      que: texto("Qué", { requerido: true }),
      lugar: texto("Lugar"),
      tipo: opcion("Tipo", TIPOS_DE_PARADA, { requerido: true }),
      clave: texto("Clave de reserva"),
      costo: dinero("Costo previsto", { minimo: 0 }),
      enlace: { tipo: "enlace", etiqueta: "Enlace" },
      moneda: opcion("Moneda", MONEDAS, { requerido: true }),
    },
  },
  equipaje: {
    nombre: "Equipaje",
    campos: {
      viaje: del,
      cosa: texto("Cosa", { requerido: true }),
      categoria: opcion("Categoría", CATEGORIAS_DE_EQUIPAJE, { requerido: true }),
      cantidad: { tipo: "entero", etiqueta: "Cantidad", minimo: 1, maximo: 99 },
      empacado: { tipo: "booleano", etiqueta: "Empacado" },
    },
  },
  gastos: {
    nombre: "Gastos del viaje",
    campos: {
      viaje: del,
      concepto: texto("Concepto", { requerido: true }),
      categoria: opcion("Categoría", CATEGORIAS_DE_GASTO, { requerido: true }),
      monto: dinero("Monto", { requerido: true, minimo: 1 }),
      moneda: opcion("Moneda", MONEDAS, { requerido: true }),
      fecha: fecha("Fecha", { requerido: true }),
    },
  },
};

export const CLAVES = Object.keys(colecciones);
