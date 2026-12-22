import { pesosToCents } from "@nodo/core";
import { montoTexto, pesosEnteros } from "../lib/formato.ts";

// Lo que la página de Auto lee de «resumen_auto» y «ficha_auto» (modules/auto/src/resumen.ts). El dinero llega en pesos como texto
// («1450.50»); lo que no se pudo calcular llega null y, cuando se sabe, con su «porque». Nada se calcula aquí.

export const MOTORES = ["Gasolina", "Diésel", "Híbrido", "Híbrido enchufable", "Eléctrico"] as const;
export const TIPOS = ["Sedán", "SUV", "Hatchback", "Pickup", "Moto", "Van"] as const;
export const COLORES = ["Arena", "Blanco", "Plata", "Grafito", "Negro", "Rojo", "Naranja", "Azul", "Verde"] as const;
export const FONDOS = ["Crema", "Blanco", "Amarillo", "Verde claro", "Azul claro"] as const;
export const FRANJAS = ["Verde", "Vino", "Azul", "Amarillo", "Negro"] as const;
export const POSICIONES = ["Arriba", "Abajo", "Sin franja"] as const;
export const QUE_GASTOS = ["Lavado", "Estacionamiento", "Casetas", "Reparación", "Servicio", "Seguro", "Verificación", "Tenencia", "Multa", "Otro"] as const;
export const TIPOS_DE_TRAMITE = ["Seguro", "Verificación", "Tenencia", "Licencia", "Otro"] as const;
export type Energia = "Gasolina" | "Diésel" | "Carga en casa" | "Carga pública";

export const usaCombustible = (motor: string) => motor !== "Eléctrico";
export const usaElectricidad = (motor: string) => motor === "Eléctrico" || motor === "Híbrido enchufable";
export const esEnchufable = (motor: string) => motor === "Híbrido enchufable";
/** Lo que puede cargar cada motor, como lo exige el servidor. */
export const energiasDe = (motor: string): Energia[] => [
  ...(usaCombustible(motor) ? [motor === "Diésel" ? ("Diésel" as const) : ("Gasolina" as const)] : []),
  ...(usaElectricidad(motor) ? (["Carga en casa", "Carga pública"] as const) : []),
];
export const nombreDeEnergia = (e: string) => (e === "Carga en casa" ? "En casa" : e === "Carga pública" ? "Pública" : e);

export interface Placa {
  auto?: string;
  numero: string;
  franja: string | null;
  fondo: string | null;
  color_franja: string | null;
  posicion: string | null;
}

export interface Rinde {
  gasolina: { km: number; litros: number; km_por_l: number; por_km: string | null; intervalos: number } | null;
  bateria: { km: number; kwh: number; kwh_100km: number; por_km: string | null; estimado: boolean; intervalos: number } | null;
  reparto: { km_gasolina: number; km_bateria: number; estimado: boolean } | null;
  porque: string | null;
  ignorados: { fecha: string; porque: string }[];
}

export interface Mes {
  mes: string;
  km: number | null;
  km_desde: string | null;
  km_hasta: string | null;
  km_parcial: boolean;
  km_porque: string | null;
  costo: string;
  energia: string;
  por_km: string | null;
  energia_por_km: string | null;
  estimado: boolean;
  sin_costo: number;
  por_concepto: { concepto: string; total: string }[];
}

export interface PorHacer {
  tipo: "servicio" | "tramite";
  id: string;
  auto: string;
  auto_nombre: string;
  texto: string;
  fecha: string | null;
  dias: number | null;
  en_km: number | null;
  faltan_km: number | null;
  por: "km" | "fecha" | null;
  costo: string | null;
  quien: string | null;
  estimada: boolean;
  vencido: boolean;
}

export interface FilaDeAuto {
  auto: string;
  version: number;
  nombre: string;
  marca: string | null;
  modelo: string | null;
  variante: string | null;
  anio: number | null;
  tipo: string | null;
  motor: string;
  color: string | null;
  moneda: string;
  desde: string | null;
  con_foto: boolean;
  tanque_l: number | null;
  bateria_kwh: number | null;
  consumo_ref: number | null;
  tarifa_luz: string | null;
  placa: Placa | null;
  km_actual: number | null;
  km_actual_fecha: string | null;
  ultima_carga: { fecha: string; km: number; energia: string } | null;
  mes: Mes;
  rinde_mes: Rinde;
  rinde_total: Rinde;
  siguiente: PorHacer | null;
}

export interface Resumen {
  hoy: string;
  mes: string;
  moneda_principal: string;
  autos: FilaDeAuto[];
  lo_que_sigue: PorHacer[];
  mes_total: { moneda: string; costo: string; energia: string; km: number | null; por_km: string | null; por_auto: { auto: string; nombre: string; costo: string; km: number | null; por_km: string | null }[] }[];
  placas_visibles?: boolean;
}

export interface FichaDeCarga {
  carga: string;
  version: number;
  fecha: string;
  energia: string;
  cantidad: number | null;
  costo: string | null;
  costo_estimado: boolean;
  kwh_estimados: boolean;
  km: number | null;
  lleno: boolean;
  bateria_ini: number | null;
  bateria_fin: number | null;
  lugar: string | null;
  minutos: number | null;
  falto: boolean;
  km_bateria: number | null;
  nota: string | null;
  rinde: { km: number; km_por_l: number | null; kwh_100km: number | null; por_km: string | null } | null;
}

export interface FichaDeTramite {
  tramite: string;
  version: number;
  tipo: string;
  nombre: string | null;
  estado: string;
  vence: string | null;
  dias: number | null;
  costo: string | null;
  quien: string | null;
  nota: string | null;
  cumplido_el: string | null;
  anterior: { cumplido_el: string; costo: string | null } | null;
}

export interface FichaDeServicio {
  servicio: string;
  version: number;
  que: string;
  cada_km: number | null;
  cada_meses: number | null;
  ultimo_fecha: string | null;
  ultimo_km: number | null;
  activo: boolean;
  nota: string | null;
  siguiente: { por: "km" | "fecha"; en_km: number | null; faltan_km: number | null; fecha: string | null; dias: number | null; estimada: boolean; vencido: boolean } | null;
  porque: string | null;
}

export interface Ficha {
  hoy: string;
  auto: FilaDeAuto;
  mes_pasado: Mes;
  servicios: FichaDeServicio[];
  tramites: FichaDeTramite[];
  cargas: FichaDeCarga[];
  gastos: { gasto: string; version: number; fecha: string; que: string; costo: string; km: number | null; nota: string | null }[];
}

/** Lo que responde «anotar_carga»: también con «prueba», para mostrar el resultado antes de guardar. */
export interface RespuestaDeCarga {
  carga: string;
  repetido: boolean;
  costo: string | null;
  costo_estimado: boolean;
  kwh_estimados: boolean;
  moneda: string;
  rinde: { km: number; km_por_l: number | null; kwh_100km: number | null; por_km: string | null } | null;
  porque: string | null;
  alcance: { km: number; por_km: string | null } | null;
  gasto_sugerido: { concepto: string; monto: string; moneda: string; fecha: string; huella: string } | null;
  avisos: string[];
}

// ---------- cómo se dicen las cosas ----------

const aCentavos = (texto: string) => pesosToCents(texto) ?? 0;

/** «$1,500» sin centavos si no los hay y es una cifra grande; «$2.00» o «$1,450.50» si los tiene. Tapado con «ocultar datos». */
export function dineroCorto(texto: string | null | undefined, moneda = "MXN"): string {
  if (texto == null) return "";
  const c = aCentavos(texto);
  if (c % 100 === 0 && Math.abs(c) >= 10000) return moneda === "MXN" ? pesosEnteros(c) : `${pesosEnteros(c)} ${moneda}`;
  return montoTexto(texto, moneda);
}
export const kilometros = (km: number) => km.toLocaleString("es-MX");
export const decimales = (n: number, max = 1) => n.toLocaleString("es-MX", { maximumFractionDigits: max });
/** Rendimientos con un decimal: «15», «13.6». */
export const dec = (n: number) => decimales(n, 1);

/** «en 9 días», «mañana», «hace 3 días». */
export const dentroDe = (dias: number) => (dias === 0 ? "hoy" : dias === 1 ? "mañana" : dias === -1 ? "ayer" : dias < 0 ? `hace ${-dias} días` : `en ${dias} días`);

/** Cuándo toca algo de «Lo que sigue», con lo que el servidor sabe: la fecha si la hay (y no es una estimación) o los kilómetros que faltan. */
export function cuandoToca(s: Pick<PorHacer, "tipo" | "por" | "dias" | "estimada" | "faltan_km">): string {
  if (s.dias !== null && (s.tipo === "tramite" || s.por === "fecha" || !s.estimada)) return dentroDe(s.dias);
  if (s.faltan_km !== null) return s.faltan_km <= 0 ? "ya toca" : `faltan ${kilometros(s.faltan_km)} km`;
  return "sin fecha";
}

export const nombreDelMes = (mes: string) => new Intl.DateTimeFormat("es-MX", { month: "long", timeZone: "UTC" }).format(new Date(`${mes}-01T00:00:00Z`));
export const mayuscula = (t: string) => t.charAt(0).toLocaleUpperCase("es-MX") + t.slice(1);

/** Las dos letras del dibujo cuando no hay logotipo: iniciales del nombre. */
export const iniciales = (nombre: string) => {
  const p = nombre.split(/\s+/).filter((x) => /[\p{L}\p{N}]/u.test(x));
  return ((p[0]?.[0] ?? "?") + (p.length > 1 ? p[1]![0]! : (p[0]?.[1] ?? ""))).toLocaleUpperCase("es-MX");
};

/** Lo que dice la tarjeta del auto: su versión y el año («Confort 2.0, 2021»), o su marca y modelo. */
export const subtitulo = (a: Pick<FilaDeAuto, "marca" | "modelo" | "variante" | "anio">) =>
  [[a.variante ?? ([a.marca, a.modelo].filter(Boolean).join(" ") || null), a.anio].filter((x) => x != null && x !== "").join(", ")].filter(Boolean)[0] ?? "";

// ---------- los colores: datos, no estilos ----------
// Cada tono va como texto sin «#» y se arma al usarlo; el árbol de estilos no lleva colores escritos a mano (tests/colores.test.ts).

const H = "#";
export const tono = (hex: string) => H + hex;

export const PINTURAS: Record<string, { c: string; sobre: string }> = {
  Arena: { c: "C8B595", sobre: "1f2226" },
  Blanco: { c: "ECEDEE", sobre: "1f2226" },
  Plata: { c: "A9AFB6", sobre: "1f2226" },
  Grafito: { c: "4A4F56", sobre: "ffffff" },
  Negro: { c: "1E2125", sobre: "ffffff" },
  Rojo: { c: "A32A2F", sobre: "ffffff" },
  Naranja: { c: "D9663A", sobre: "1f2226" },
  Azul: { c: "2F5D8C", sobre: "ffffff" },
  Verde: { c: "4F6B57", sobre: "ffffff" },
};
export const pinturaDe = (color: string | null | undefined) => PINTURAS[color ?? ""] ?? PINTURAS.Plata!;

export const FONDOS_DE_PLACA: Record<string, { c: string; letras: string; sobre: string }> = {
  Crema: { c: "EFE6D2", letras: "22302A", sobre: "1f2226" },
  Blanco: { c: "F6F7F8", letras: "1F2D4A", sobre: "1f2226" },
  Amarillo: { c: "F0C64B", letras: "1f2226", sobre: "1f2226" },
  "Verde claro": { c: "CFE0D2", letras: "1F3A2E", sobre: "1f2226" },
  "Azul claro": { c: "CFDDEC", letras: "1F2D4A", sobre: "1f2226" },
};
export const COLORES_DE_FRANJA: Record<string, { c: string; texto: string }> = {
  Verde: { c: "2F5B4A", texto: "ffffff" },
  Vino: { c: "7B2D3B", texto: "ffffff" },
  Azul: { c: "274C77", texto: "ffffff" },
  Amarillo: { c: "E9B23C", texto: "1f2226" },
  Negro: { c: "22262B", texto: "ffffff" },
};

export const dibujoDeTipo = (tipo: string | null | undefined) => ({ Sedán: "sedan", SUV: "suv", Hatchback: "hatchback", Pickup: "pickup", Moto: "moto", Van: "van" })[tipo ?? ""] ?? "sedan";

/** Los colores del dibujo de la barra del reparto de kilómetros y de las categorías: variables de diseño, no tonos. */
export const COLOR_DE_CONCEPTO: Record<string, string> = {
  Gasolina: "var(--cat-3)",
  Diésel: "var(--cat-3)",
  "Carga en casa": "var(--cat-1)",
  "Carga pública": "var(--cat-4)",
};
export const colorDeConcepto = (concepto: string, i: number) => COLOR_DE_CONCEPTO[concepto] ?? `var(--cat-${[5, 2, 6, 3, 1, 4][i % 6]})`;

/** «31 de diciembre». */
export const diaYMes = (fecha: string) => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${fecha}T00:00:00Z`));

/**
 * El ancho, de 12 columnas, de cada pieza de una fila de tarjetas: de tres en tres y lo que sobra reparte la última fila para que no
 * quede un hueco (con cuatro, dos y dos).
 */
export function anchosDeFila(n: number): number[] {
  if (n <= 0) return [];
  if (n === 4) return [6, 6, 6, 6];
  const salida: number[] = [];
  const completas = Math.floor(n / 3);
  for (let i = 0; i < completas * 3; i++) salida.push(4);
  const resto = n % 3;
  if (resto === 1) salida.push(12);
  if (resto === 2) salida.push(6, 6);
  return salida;
}
