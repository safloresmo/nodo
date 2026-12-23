import { diasEntre } from "@nodo/core";

// Lo que se calcula de un viaje, sin base. Dinero en centavos; las monedas distintas no se suman.

export interface Viaje {
  id: string;
  destino: string;
  pais: string | null;
  salida: string | null;
  regreso: string | null;
  estado: string;
  tipo_destino: string | null;
  moneda: string;
  presupuesto: number | null;
  nota: string | null;
}
export interface Parada {
  id: string;
  viaje: string;
  dia: string;
  hora: string | null;
  que: string;
  lugar: string | null;
  tipo: string;
  clave: string | null;
  costo: number | null;
  enlace: string | null;
  moneda: string;
}
export interface Cosa {
  id: string;
  viaje: string;
  cosa: string;
  categoria: string;
  cantidad: number;
  empacado: boolean;
}
export interface Gasto {
  id: string;
  viaje: string;
  concepto: string;
  categoria: string;
  monto: number;
  moneda: string;
  fecha: string;
}
export interface Vigencia {
  tipo: "pasaporte" | "visa";
  nombre: string;
  vence: string;
}

export type Fase = "sonado" | "por_venir" | "en_curso" | "pasado";

/** Dónde está un viaje: sin fechas es soñado; «Hecho» o con el regreso ya pasado es pasado; entre la salida y el regreso, en curso. */
export function faseDe(v: Pick<Viaje, "estado" | "salida" | "regreso">, hoy: string): Fase {
  if (v.estado === "Hecho") return "pasado";
  if (!v.salida) return v.estado === "En curso" ? "en_curso" : "sonado";
  const fin = v.regreso ?? v.salida;
  if (hoy > fin) return "pasado";
  return hoy >= v.salida || v.estado === "En curso" ? "en_curso" : "por_venir";
}

export const diasParaSalir = (v: Pick<Viaje, "salida">, hoy: string): number | null => (v.salida ? diasEntre(hoy, v.salida) : null);
/** Días que dura el viaje, contando el de salida y el de regreso. */
export const diasDelViaje = (v: Pick<Viaje, "salida" | "regreso">): number | null => (v.salida && v.regreso && v.regreso >= v.salida ? diasEntre(v.salida, v.regreso) + 1 : null);

export function sumarMeses(fecha: string, meses: number): string {
  const [a, m, d] = fecha.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(a, m - 1 + meses, 1));
  const fin = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, fin));
  return t.toISOString().slice(0, 10);
}

export interface Presupuesto {
  moneda: string;
  presupuesto: number | null;
  gastado: number;
  queda: number | null;
  por_categoria: { categoria: string; monto: number }[];
  otras_monedas: { moneda: string; monto: number }[];
}

/** Lo gastado en la moneda del viaje contra su presupuesto; lo que está en otra moneda se dice aparte y no se suma. */
export function presupuestoDe(v: Viaje, gastos: Gasto[]): Presupuesto {
  const propios = gastos.filter((g) => g.viaje === v.id);
  const en = propios.filter((g) => g.moneda === v.moneda);
  const por = new Map<string, number>();
  for (const g of en) por.set(g.categoria, (por.get(g.categoria) ?? 0) + g.monto);
  const otras = new Map<string, number>();
  for (const g of propios.filter((x) => x.moneda !== v.moneda)) otras.set(g.moneda, (otras.get(g.moneda) ?? 0) + g.monto);
  const gastado = en.reduce((s, g) => s + g.monto, 0);
  return {
    moneda: v.moneda,
    presupuesto: v.presupuesto,
    gastado,
    queda: v.presupuesto === null ? null : v.presupuesto - gastado,
    por_categoria: [...por].map(([categoria, monto]) => ({ categoria, monto })).sort((a, b) => b.monto - a.monto),
    otras_monedas: [...otras].map(([moneda, monto]) => ({ moneda, monto })),
  };
}

export const maletaDe = (v: Pick<Viaje, "id">, cosas: Cosa[]): { total: number; empacado: number; falta: number } => {
  const mias = cosas.filter((c) => c.viaje === v.id);
  const empacado = mias.filter((c) => c.empacado).length;
  return { total: mias.length, empacado, falta: mias.length - empacado };
};

const NECESITAN_RESERVA = ["vuelo", "autobús", "tren", "hospedaje"];
/** Paradas de transporte u hospedaje que aún no tienen clave de reserva (lo que falta reservar o anotar). */
export const sinReserva = (v: Pick<Viaje, "id">, paradas: Parada[]): Parada[] => paradas.filter((p) => p.viaje === v.id && NECESITAN_RESERVA.includes(p.tipo) && !p.clave);

/**
 * El pasaporte o la visa frente al viaje: si vencen antes del regreso, o dejan menos de 6 meses de vigencia al regresar. Sin fechas no hay nada
 * que comparar. No afirma lo que pide ningún país: solo dice que hay países que piden 6 meses.
 */
const LARGA = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const fechaLarga = (iso: string) => LARGA.format(new Date(`${iso}T00:00:00Z`));

export function avisosDeDocumentos(v: Pick<Viaje, "salida" | "regreso"> & { pais?: string | null }, docs: Vigencia[]): { tipo: string; nombre: string; vence: string; cuando: "antes_del_regreso" | "menos_de_6_meses"; texto: string }[] {
  const fin = v.regreso ?? v.salida;
  // un viaje dentro de México no pide pasaporte ni visa
  if (!fin || /^m[eé]xico$/i.test(v.pais?.trim() ?? "")) return [];
  const salida: ReturnType<typeof avisosDeDocumentos> = [];
  for (const d of docs) {
    const rotulo = d.tipo === "visa" ? "Tu visa" : "Tu pasaporte";
    if (d.vence < fin) salida.push({ tipo: d.tipo, nombre: d.nombre, vence: d.vence, cuando: "antes_del_regreso", texto: `${rotulo} vence el ${fechaLarga(d.vence)}, antes de que regreses.` });
    else if (d.vence < sumarMeses(fin, 6)) salida.push({ tipo: d.tipo, nombre: d.nombre, vence: d.vence, cuando: "menos_de_6_meses", texto: `${rotulo} vence el ${fechaLarga(d.vence)}, con menos de 6 meses de vigencia al regresar. Hay países que piden 6 meses: revísalo.` });
  }
  return salida;
}

export interface CosaSugerida {
  cosa: string;
  categoria: string;
  cantidad: number;
}

const POR_DESTINO: Record<string, [string, string, number][]> = {
  Playa: [["Traje de baño", "Ropa", 2], ["Sandalias", "Ropa", 1], ["Toalla de playa", "Aseo", 1], ["Bloqueador solar", "Salud", 1], ["Gorra", "Ropa", 1]],
  Ciudad: [["Zapatos cómodos", "Ropa", 1], ["Mochila chica", "Otro", 1], ["Paraguas", "Otro", 1]],
  Montaña: [["Botas", "Ropa", 1], ["Chamarra", "Ropa", 1], ["Botella de agua", "Otro", 1], ["Bloqueador solar", "Salud", 1]],
  Pueblo: [["Zapatos cómodos", "Ropa", 1], ["Chamarra ligera", "Ropa", 1]],
  Bosque: [["Botas", "Ropa", 1], ["Repelente", "Salud", 1], ["Impermeable", "Ropa", 1], ["Linterna", "Electrónica", 1]],
  Nieve: [["Abrigo", "Ropa", 1], ["Guantes", "Ropa", 1], ["Gorro", "Ropa", 1], ["Ropa térmica", "Ropa", 2], ["Calcetines gruesos", "Ropa", 3]],
};

/** La lista de partida: fija y corta, según los días y cómo es el destino. La persona la edita; no es una promesa de lo que hace falta. */
export function listaSugerida(dias: number | null, destino: string | null): CosaSugerida[] {
  const d = Math.max(1, Math.min(dias ?? 3, 30));
  const lista: [string, string, number][] = [
    ["Pasaporte o identificación", "Documentos", 1],
    ["Cargador del teléfono", "Electrónica", 1],
    ["Cepillo y pasta de dientes", "Aseo", 1],
    ["Medicinas personales", "Salud", 1],
    ["Ropa interior", "Ropa", Math.min(d + 1, 8)],
    ["Calcetines", "Ropa", Math.min(d + 1, 8)],
    ["Camisetas", "Ropa", Math.min(d, 8)],
    ["Pantalones", "Ropa", Math.min(Math.ceil(d / 3) + 1, 4)],
    ...(destino ? POR_DESTINO[destino] ?? [] : []),
    ...(d >= 8 ? [["Bolsa para ropa sucia", "Ropa", 1] as [string, string, number]] : []),
  ];
  const vistas = new Set<string>();
  return lista.filter(([c]) => !vistas.has(c) && vistas.add(c)).map(([cosa, categoria, cantidad]) => ({ cosa, categoria, cantidad }));
}
