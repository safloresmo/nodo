import { dineroCorto } from "../auto/datos.ts";
import { diaMes } from "../lib/formato.ts";

// Lo que la página de Viajes lee de «resumen_viajes» y «ficha_viaje» (modules/viajes/src/resumen.ts). El dinero llega en pesos como texto
// («1450.50»); nada se calcula aquí salvo lo que se dibuja.

export const ESTADOS = ["Soñado", "Planeando", "Reservado", "En curso", "Hecho"] as const;
export const DESTINOS = ["Playa", "Ciudad", "Montaña", "Pueblo", "Bosque", "Nieve"] as const;
export const TIPOS_DE_PARADA = ["vuelo", "autobús", "tren", "auto", "hospedaje", "comida", "actividad", "otro"] as const;
export const CATEGORIAS_DE_EQUIPAJE = ["Ropa", "Documentos", "Aseo", "Electrónica", "Salud", "Otro"] as const;
export const CATEGORIAS_DE_GASTO = ["Transporte", "Hospedaje", "Comida", "Actividades", "Compras", "Otro"] as const;
export type Fase = "sonado" | "por_venir" | "en_curso" | "pasado";

export interface Presupuesto {
  moneda: string;
  presupuesto: string | null;
  gastado: string;
  queda: string | null;
  por_categoria: { categoria: string; monto: string }[];
  otras_monedas: { moneda: string; monto: string }[];
}
export interface Pendiente {
  tipo: "documento" | "reserva" | "maleta" | "fechas";
  texto: string;
  enlace?: string;
}
export interface FilaDeViaje {
  id: string;
  version: number;
  destino: string;
  pais: string | null;
  tipo_destino: string | null;
  estado: string;
  fase: Fase;
  salida: string | null;
  regreso: string | null;
  dias_para_salir: number | null;
  dias_de_viaje: number | null;
  moneda: string;
  presupuesto: Presupuesto;
  paradas: number;
  sigue: { dia: string; hora: string | null; que: string } | null;
  hoy_en_itinerario: { id: string; hora: string | null; que: string; lugar: string | null; tipo: string }[];
  maleta: { total: number; empacado: number; falta: number };
  falta: Pendiente[];
}
export interface Resumen {
  hoy: string;
  proximo: string | null;
  viajes: FilaDeViaje[];
  documentos_revisados: boolean;
}
export interface Parada {
  id: string;
  version: number;
  dia: string;
  hora: string | null;
  que: string;
  lugar: string | null;
  tipo: string;
  clave: string | null;
  costo: string | null;
  enlace: string | null;
  moneda: string;
}
export interface Cosa {
  id: string;
  version: number;
  cosa: string;
  categoria: string;
  cantidad: number;
  empacado: boolean;
}
export interface Gasto {
  id: string;
  version: number;
  concepto: string;
  categoria: string;
  monto: string;
  moneda: string;
  fecha: string;
}
export interface Ficha {
  hoy: string;
  viaje: FilaDeViaje;
  nota: string | null;
  paradas: Parada[];
  equipaje: Cosa[];
  gastos: Gasto[];
}

export { dineroCorto };

export const rangoDeFechas = (v: Pick<FilaDeViaje, "salida" | "regreso">): string =>
  v.salida ? (v.regreso && v.regreso !== v.salida ? `${diaMes(v.salida)} al ${diaMes(v.regreso)}` : diaMes(v.salida)) : "Sin fechas";

/** «Sale mañana», «Faltan 12 días», «Vas en el día 2 de 6», «Hace 3 semanas»: lo que más importa de dónde está el viaje. */
export function cuando(v: FilaDeViaje, hoy: string): string {
  const d = v.dias_para_salir;
  if (v.fase === "sonado") return "Sin fechas";
  if (v.fase === "por_venir" && d !== null) return d === 0 ? "Sale hoy" : d === 1 ? "Sale mañana" : `Faltan ${d} días`;
  if (v.fase === "en_curso" && v.salida) {
    const n = Math.max(1, Math.round((Date.parse(`${hoy}T00:00:00Z`) - Date.parse(`${v.salida}T00:00:00Z`)) / 86_400_000) + 1);
    return v.dias_de_viaje ? `Día ${Math.min(n, v.dias_de_viaje)} de ${v.dias_de_viaje}` : `Día ${n}`;
  }
  const fin = v.regreso ?? v.salida;
  if (!fin) return "Hecho";
  const atras = Math.round((Date.parse(`${hoy}T00:00:00Z`) - Date.parse(`${fin}T00:00:00Z`)) / 86_400_000);
  return atras < 7 ? `Hace ${atras} ${atras === 1 ? "día" : "días"}` : atras < 60 ? `Hace ${Math.round(atras / 7)} semanas` : `Hace ${Math.round(atras / 30)} meses`;
}

export const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
export const horaCorta = (h: string | null) => h ?? "";
