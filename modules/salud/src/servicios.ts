import type { RegistroExterno } from "@nodo/plugin-sdk";

// Lo que Withings y FatSecret traerán a Salud, descrito como funciones puras de su respuesta a registros con huella. Falta
// el transporte: los dos se autorizan con OAuth del propio servicio, y hasta que ese
// flujo exista no hay conexión que las llame. Cuando exista, cada una se registra como `sincronizadores["withings.pesajes"]`
// y `["fatsecret.comidas"]` en el módulo, igual que `hevy.entrenos`, y su conector declara la sincronización.
//
// El contrato, igual para todos: cada registro lleva un id externo estable (la huella de la conexión sale de él), la
// colección del área donde cae, su `origen`, y `huellasAnteriores` con la huella que tenía en «yo» (`withings|<id>`,
// `fatsecret|<fecha>`) para que lo ya importado no se duplique. Un dato que la base rechazaría por incoherente (la
// composición corporal que pesa más que el cuerpo, macros que no cuadran con las calorías) se trae sin el campo dudoso en
// vez de romper la corrida entera.

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const r2 = (n: number): number => Math.round(n * 100) / 100;
const rango = (v: number | null, minimo: number, maximo: number): number | null => (v !== null && v >= minimo && v <= maximo ? v : null);

export interface GrupoDeWithings {
  grpid: number | string;
  /** Segundos Unix. */
  date: number;
  timezone?: string;
  /** 1: medida ambigua (otra persona usó la báscula): no es de quien conectó. */
  attrib?: number;
  measures?: { type: number; value: number; unit: number }[];
}
// el tipo de Withings y el campo de «pesajes»: el valor es value × 10^unit
const TIPOS_DE_WITHINGS: Record<number, string> = { 1: "kilos", 6: "grasa", 8: "grasa_kg", 76: "musculo", 77: "agua", 88: "hueso" };

/** Un grupo de medidas de Withings a un pesaje; sin peso no hay pesaje. La fecha es la del día vivido en la zona que dice la medida. */
export function convertirGrupoDeWithings(g: GrupoDeWithings, zonaPorOmision: string): RegistroExterno | null {
  if (g.attrib === 1 || !Number.isFinite(g.date)) return null;
  let zona = zonaPorOmision;
  try {
    if (g.timezone) {
      new Intl.DateTimeFormat("en", { timeZone: g.timezone });
      zona = g.timezone;
    }
  } catch {
    // una zona que no existe: se usa la de la persona
  }
  const v: Record<string, number> = {};
  for (const m of g.measures ?? []) if (TIPOS_DE_WITHINGS[m.type]) v[TIPOS_DE_WITHINGS[m.type]!] = r2(m.value * 10 ** m.unit);
  const kilos = rango(num(v.kilos), 20, 400);
  if (kilos === null) return null;
  const instante = new Date(g.date * 1000);
  // la composición solo si cabe en el cuerpo, como lo exige la base
  const parte = (k: string, minimo: number, maximo: number) => rango(num(v[k]), minimo, maximo);
  let composicion = { grasa: parte("grasa", 1, 80), grasa_kg: parte("grasa_kg", 0.5, 300), musculo: parte("musculo", 5, 200), agua: parte("agua", 5, 300), hueso: parte("hueso", 0.5, 20) };
  if ((composicion.grasa_kg ?? 0) + (composicion.musculo ?? 0) + (composicion.hueso ?? 0) > kilos * 1.02 || (composicion.agua ?? 0) > kilos) composicion = { grasa: composicion.grasa, grasa_kg: null, musculo: null, agua: null, hueso: null };
  if (composicion.grasa_kg !== null && composicion.grasa !== null && Math.abs(composicion.grasa_kg - (kilos * composicion.grasa) / 100) > Math.max(1, kilos * 0.03)) composicion.grasa_kg = null;
  return {
    id: String(g.grpid),
    coleccion: "pesajes",
    huellasAnteriores: [`withings|${g.grpid}`],
    igualA: ["fecha", "medido_en", "origen"],
    datos: { fecha: new Intl.DateTimeFormat("en-CA", { timeZone: zona }).format(instante), medido_en: instante.toISOString().replace(/\.\d{3}Z$/, "Z"), kilos, ...composicion, origen: "withings" },
  };
}

export interface DiaDeFatSecret {
  /** Días desde 1970-01-01. */
  date_int: number | string;
  calories?: unknown;
  protein?: unknown;
  carbohydrate?: unknown;
  fat?: unknown;
}
const comoNumero = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? r2(n) : null;
};

/** Un día del diario de FatSecret al total del día en «comidas»; el día en curso va como parcial. */
export function convertirDiaDeFatSecret(d: DiaDeFatSecret, hoy: string): RegistroExterno | null {
  const dias = Number(d.date_int);
  if (!Number.isInteger(dias) || dias <= 0) return null;
  const fecha = new Date(dias * 86_400_000).toISOString().slice(0, 10);
  let macros = { calorias: rango(comoNumero(d.calories), 0, 20000), proteina: rango(comoNumero(d.protein), 0, 2000), carbohidratos: rango(comoNumero(d.carbohydrate), 0, 2000), grasa: rango(comoNumero(d.fat), 0, 2000) };
  // las calorías que no cuadran con los macros (como las exige la base) se traen sin los macros
  if (macros.calorias !== null && macros.proteina !== null && macros.carbohidratos !== null && macros.grasa !== null) {
    const e = 4 * macros.proteina + 4 * macros.carbohidratos + 9 * macros.grasa;
    if (macros.calorias < e * 0.6 - 60 || macros.calorias > e * 1.5 + 60) macros = { ...macros, proteina: null, carbohidratos: null, grasa: null };
  }
  return { id: fecha, coleccion: "comidas", huellasAnteriores: [`fatsecret|${fecha}`], igualA: ["fecha", "momento", "origen"], datos: { fecha, momento: "Día", ...macros, parcial: fecha === hoy, origen: "fatsecret" } };
}

export interface DiaDeActividadDeWithings {
  /** «AAAA-MM-DD», en la zona de la persona. */
  date?: unknown;
  steps?: unknown;
  /** Calorías activas (kcal). */
  calories?: unknown;
}
export interface ResumenDeSuenoDeWithings {
  /** El día en que se despertó, «AAAA-MM-DD». */
  date?: unknown;
  data?: { total_sleep_time?: unknown };
}

const esFecha = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Actividad y sueño de Withings a un registro por día en «metricas». Un cero es un reloj sin puesto, no un dato: queda en null; un día sin nada se salta. */
export function convertirRelojDeWithings(actividad: DiaDeActividadDeWithings[], sueno: ResumenDeSuenoDeWithings[], hoy: string): RegistroExterno[] {
  const dias = new Map<string, { pasos: number | null; sueno_min: number | null; energia_activa: number | null }>();
  const dia = (f: string) => dias.get(f) ?? dias.set(f, { pasos: null, sueno_min: null, energia_activa: null }).get(f)!;
  for (const a of actividad) {
    if (!esFecha(a.date)) continue;
    const pasos = num(a.steps);
    const kcal = num(a.calories);
    const d = dia(a.date);
    d.pasos = pasos === null ? null : rango(Math.round(pasos), 1, 200000);
    d.energia_activa = kcal === null ? null : rango(r2(kcal), 0.01, 20000);
  }
  for (const s of sueno) {
    if (!esFecha(s.date)) continue;
    const seg = num(s.data?.total_sleep_time);
    // varias noches con el mismo día de despertar (una siesta) se suman
    const min = seg === null ? null : rango(Math.round(seg / 60), 1, 1440);
    const d = dia(s.date);
    if (min !== null) d.sueno_min = rango((d.sueno_min ?? 0) + min, 1, 1440);
  }
  const registros: RegistroExterno[] = [];
  for (const [fecha, d] of dias) {
    if (d.pasos === null && d.sueno_min === null && d.energia_activa === null) continue;
    registros.push({ id: fecha, coleccion: "metricas", igualA: ["fecha", "origen"], datos: { fecha, ...d, parcial: fecha === hoy, origen: "withings" } });
  }
  return registros;
}
