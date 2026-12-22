import type { FieldDef } from "@nodo/core";
import type { ModuleCollection } from "@nodo/plugin-sdk";
import { ENERGIAS, MOTORES } from "./calculos.ts";

export { ENERGIAS, MOTORES };

// Las colecciones de Auto. Los colores van por nombre (Arena, Crema, Verde): la web les pone el tono. La placa es un dato personal
// y vive en su propia colección, para que leer los autos (una tarjeta, un widget, una lista) nunca la traiga.

export const MONEDAS = ["MXN", "USD"] as const;
export const TIPOS = ["Sedán", "SUV", "Hatchback", "Pickup", "Moto", "Van"] as const;
export const COLORES = ["Arena", "Blanco", "Plata", "Grafito", "Negro", "Rojo", "Naranja", "Azul", "Verde"] as const;
export const FONDOS_DE_PLACA = ["Crema", "Blanco", "Amarillo", "Verde claro", "Azul claro"] as const;
export const FRANJAS = ["Verde", "Vino", "Azul", "Amarillo", "Negro"] as const;
export const POSICIONES = ["Arriba", "Abajo", "Sin franja"] as const;
export const QUE_GASTOS = ["Lavado", "Estacionamiento", "Casetas", "Reparación", "Servicio", "Seguro", "Verificación", "Tenencia", "Multa", "Otro"] as const;
export const TIPOS_DE_TRAMITE = ["Seguro", "Verificación", "Tenencia", "Licencia", "Otro"] as const;
export const ESTADOS_DE_TRAMITE = ["Pendiente", "Pagado", "No le toca"] as const;

const texto = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, ...extra });
const opcion = (etiqueta: string, opciones: readonly string[], extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "texto", etiqueta, opciones: [...opciones], ...extra });
const fecha = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "fecha", etiqueta, ...extra });
const dinero = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "dinero", etiqueta, moneda_en: "moneda", ...extra });
const numero = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "numero", etiqueta, ...extra });
const entero = (etiqueta: string, extra: Partial<FieldDef> = {}): FieldDef => ({ tipo: "entero", etiqueta, ...extra });
const casilla = (etiqueta: string): FieldDef => ({ tipo: "booleano", etiqueta });
const delAuto: FieldDef = { tipo: "relacion", etiqueta: "Auto", coleccion: "autos", requerido: true };

export const colecciones: Record<string, ModuleCollection> = {
  autos: {
    nombre: "Autos",
    campos: {
      nombre: texto("Nombre o apodo", { requerido: true }),
      marca: texto("Marca"),
      modelo: texto("Modelo"),
      variante: texto("Versión"),
      anio: entero("Año", { minimo: 1950, maximo: 2100 }),
      tipo: opcion("Tipo", TIPOS),
      motor: opcion("Motor", MOTORES, { requerido: true }),
      color: opcion("Color", COLORES),
      foto: { tipo: "imagen", etiqueta: "Foto" },
      tanque_l: numero("Tanque (L)", { minimo: 1, maximo: 500 }),
      bateria_kwh: numero("Batería (kWh)", { minimo: 1, maximo: 500 }),
      consumo_ref: numero("Gasto de referencia (kWh cada 100 km)", { minimo: 1, maximo: 100 }),
      tarifa_luz: dinero("Tarifa de luz en casa (por kWh)", { minimo: 1 }),
      desde: fecha("Lo tengo desde"),
      moneda: opcion("Moneda", MONEDAS, { requerido: true }),
      nota: texto("Nota"),
    },
  },
  placas: {
    nombre: "Placas",
    campos: {
      auto: delAuto,
      numero: texto("Número de placa", { requerido: true }),
      franja: texto("Texto de la franja"),
      fondo: opcion("Fondo de la placa", FONDOS_DE_PLACA),
      color_franja: opcion("Color de la franja", FRANJAS),
      posicion: opcion("Franja", POSICIONES),
    },
  },
  cargas: {
    nombre: "Cargas",
    campos: {
      auto: delAuto,
      fecha: fecha("Fecha", { requerido: true }),
      energia: opcion("Energía", ENERGIAS, { requerido: true }),
      cantidad: numero("Litros o kWh", { minimo: 0 }),
      costo: dinero("Costo total", { minimo: 0 }),
      km: entero("Kilómetros del tablero", { minimo: 0 }),
      lleno: casilla("Tanque lleno"),
      bateria_ini: entero("Batería al empezar (%)", { minimo: 0, maximo: 100 }),
      bateria_fin: entero("Batería al terminar (%)", { minimo: 0, maximo: 100 }),
      lugar: texto("Lugar"),
      minutos: entero("Minutos", { minimo: 1, maximo: 1440 }),
      falto: casilla("Me faltó anotar una carga antes"),
      km_bateria: numero("Km con batería desde la carga anterior", { minimo: 0 }),
      nota: texto("Nota"),
      moneda: opcion("Moneda", MONEDAS, { requerido: true }),
    },
  },
  gastos: {
    nombre: "Gastos del auto",
    campos: {
      auto: delAuto,
      fecha: fecha("Fecha", { requerido: true }),
      que: opcion("Qué", QUE_GASTOS, { requerido: true }),
      costo: dinero("Costo", { requerido: true, minimo: 1 }),
      km: entero("Kilómetros del tablero", { minimo: 0 }),
      nota: texto("Nota"),
      moneda: opcion("Moneda", MONEDAS, { requerido: true }),
      servicio: { tipo: "relacion", etiqueta: "Servicio", coleccion: "servicios" },
      tramite: { tipo: "relacion", etiqueta: "Trámite", coleccion: "tramites" },
    },
  },
  servicios: {
    nombre: "Servicios",
    campos: {
      auto: delAuto,
      que: texto("Qué", { requerido: true }),
      cada_km: entero("Cada cuántos km", { minimo: 1 }),
      cada_meses: entero("Cada cuántos meses", { minimo: 1, maximo: 240 }),
      ultimo_fecha: fecha("Último, fecha"),
      ultimo_km: entero("Último, km", { minimo: 0 }),
      activo: casilla("Activo"),
      nota: texto("Nota"),
    },
  },
  tramites: {
    nombre: "Trámites",
    campos: {
      auto: delAuto,
      tipo: opcion("Tipo", TIPOS_DE_TRAMITE, { requerido: true }),
      nombre: texto("Nombre (si es otro)"),
      vence: fecha("Vence el"),
      costo: dinero("Costo", { minimo: 0 }),
      quien: texto("Quién (aseguradora o dependencia)"),
      nota: texto("Nota"),
      estado: opcion("Estado", ESTADOS_DE_TRAMITE, { requerido: true }),
      cumplido_el: fecha("Cumplido el"),
      moneda: opcion("Moneda", MONEDAS, { requerido: true }),
    },
  },
};

export const CLAVES = Object.keys(colecciones);
