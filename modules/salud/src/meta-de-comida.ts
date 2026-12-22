import { type Comida, type MetaDe, type Pesaje, diasEntre, lunesDe, metaVigente, suavizar, sumarDias, totalDelDia, unoPorDia } from "./calculos.ts";

// «Tu meta de comida»: una cuenta pura sobre lo que la persona anotó. Los kilos por semana van en centésimas (enteros) y
// una centésima de kg por semana son 11 kcal al día (7700 kcal por kg entre 7 días, por 100); lo demás se redondea aquí, a la vista.
// No da consejos médicos: propone un número y la persona decide.

export const VENTANA = 14;
export const DIAS_DE_COMIDA = 10;
export const DIAS_DE_PESAJE = 4;
export const COBERTURA_DE_PESAJE = 10;
/** Lo que se aleja lo comido de la meta (en por ciento) antes de no tocarla. */
export const DESVIO_MAXIMO = 20;
export const MINIMO_ABSOLUTO = 1500;
export const MINIMO_POR_OMISION = 1800;
export const CAMBIOS_PERMITIDOS = [50, 100, 150, 200] as const;
export const CAMBIO_POR_OMISION = 100;
/** Ritmo elegido, en centésimas de kg por semana: de bajar 0.7 a subir 0.5. */
export const RITMO_BAJA_MAXIMA = -70;
export const RITMO_SUBE_MAXIMA = 50;
export const KCAL_POR_CENTESIMA = 11;
export const KCAL_POR_GRAMO_DE_CARBOHIDRATO = 4;

export interface Limites {
  /** Centésimas de kg por semana; negativo baja. */
  ritmo: number;
  minimo: number;
  cambio_max: number;
}

/** Pasa los kilos por semana que escribe la persona (−0.4) a centésimas enteras (−40). */
export const aCentesimas = (kg: number): number => Math.round(kg * 100);

/** Redondeo a la decena o a la cifra pedida, con la mitad hacia afuera del cero (Math.round no es simétrico con negativos). */
export const redondear = (n: number, paso: number): number => Math.sign(n) * Math.round(Math.abs(n) / paso) * paso + 0;

export function limitesValidos(l: Limites): string | null {
  if (!Number.isInteger(l.ritmo) || l.ritmo < RITMO_BAJA_MAXIMA || l.ritmo > RITMO_SUBE_MAXIMA) return "El ritmo va de bajar 0.7 kg por semana a subir 0.5.";
  if (!Number.isInteger(l.minimo) || l.minimo < MINIMO_ABSOLUTO) return `El mínimo no puede ser menor de ${MINIMO_ABSOLUTO} kcal.`;
  if (!(CAMBIOS_PERMITIDOS as readonly number[]).includes(l.cambio_max)) return "El cambio máximo por semana es de 50 a 200 kcal, de 50 en 50.";
  return null;
}

export type Razon = "igual" | "ritmo" | "tope_semana" | "minimo" | "en_minimo" | "baja_rapida";

export interface Macros3 {
  proteina: number;
  carbohidratos: number;
  grasa: number;
}

export interface Propuesta {
  actual: number;
  nueva: number;
  cambio: number;
  razon: Razon;
  /** Las metas de macros ya con el cambio en carbohidratos; null si no se pueden repartir (ver `sin_macros`). */
  macros: (Macros3 & { carbohidratos_antes: number }) | null;
  sin_macros: "sin_metas" | "no_cuadran" | "no_caben" | null;
}

export interface Datos {
  dias_anotados: number;
  dias_necesarios: number;
  ventana: number;
  /** kcal al día, redondeado, de los días anotados completos. */
  promedio_kcal: number | null;
  pesajes_dias: number;
  pesajes_cobertura: number;
  ritmo_real: number | null;
  peso_kg: number | null;
}

export interface Resultado {
  semana: { desde: string; hasta: string };
  estado: "sin_meta" | "faltan_datos" | "no_coincide" | "propuesta";
  datos: Datos;
  /** Lo que falta para proponer, en palabras sueltas: «comida» y «peso». */
  faltan: ("comida" | "peso")[];
  actual: number | null;
  propuesta: Propuesta | null;
  peso: { puntos: { fecha: string; kg: number }[]; plan: { fecha: string; kg: number }[] };
}

export interface Entrada {
  hoy: string;
  comidas: Comida[];
  pesajes: Pesaje[];
  metas: MetaDe[];
  limites: Limites;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

/** El peso en tendencia, de 4 lecturas semanales hasta ayer, y la línea del ritmo elegido desde la primera. */
function graficaDePeso(tendencia: { fecha: string; tendencia: number }[], ayer: string, ritmo: number): Resultado["peso"] {
  const puntos: { fecha: string; kg: number }[] = [];
  for (const n of [21, 14, 7, 0]) {
    const f = sumarDias(ayer, -n);
    const p = tendencia.findLast((x) => x.fecha <= f);
    if (p && !puntos.some((q) => q.fecha === p.fecha)) puntos.push({ fecha: p.fecha, kg: r2(p.tendencia) });
  }
  const primero = puntos[0];
  const plan = primero ? puntos.map((p) => ({ fecha: p.fecha, kg: r2(primero.kg + (ritmo / 100) * (diasEntre(primero.fecha, p.fecha) / 7)) })) : [];
  return { puntos, plan };
}

/** Reparte el cambio en carbohidratos (4 kcal por gramo), con el gramo redondeado a la vista; null si algo no permite hacerlo. */
function repartir(metas: MetaDe[], hoy: string, actual: number, cambio: number): { macros: Propuesta["macros"]; sin: Propuesta["sin_macros"] } {
  const v = (t: string): number | null => metaVigente(metas, t, hoy)?.valor ?? null;
  const [p, c, g] = [v("proteina"), v("carbohidratos"), v("grasa")];
  if (p === null || c === null || g === null) return { macros: null, sin: "sin_metas" };
  // si las metas de hoy no suman ya las calorías (con 5 % de holgura), mover los carbohidratos no las cuadraría
  if (Math.abs(4 * p + 4 * c + 9 * g - actual) * 100 > 5 * actual) return { macros: null, sin: "no_cuadran" };
  const nuevos = c + redondear(cambio / KCAL_POR_GRAMO_DE_CARBOHIDRATO, 1);
  if (nuevos < 0) return { macros: null, sin: "no_caben" };
  return { macros: { proteina: p, carbohidratos: nuevos, grasa: g, carbohidratos_antes: c }, sin: null };
}

export function proponerMeta(e: Entrada): Resultado {
  const ayer = sumarDias(e.hoy, -1);
  const desde = sumarDias(e.hoy, -VENTANA);
  const lunes = lunesDe(e.hoy);
  const semana = { desde: lunes, hasta: sumarDias(lunes, 6) };

  const dias = Array.from({ length: VENTANA }, (_, i) => sumarDias(e.hoy, -(i + 1))).map((d) => totalDelDia(e.comidas, d)).filter((t): t is NonNullable<typeof t> => t !== null && !t.parcial && t.macros.calorias !== null);
  const suma = dias.reduce((s, t) => s + t.macros.calorias!, 0);

  const enVentana = unoPorDia(e.pesajes.filter((p) => p.fecha >= desde && p.fecha <= ayer));
  const cobertura = enVentana.length ? diasEntre(enVentana[0]!.fecha, enVentana.at(-1)!.fecha) : 0;
  const tendencia = suavizar(unoPorDia(e.pesajes.filter((p) => p.fecha <= ayer)));
  const dentro = tendencia.filter((p) => p.fecha >= desde);
  const ultimo = tendencia.at(-1) ?? null;
  const ritmoReal = dentro.length >= 2 && cobertura > 0 ? aCentesimas(((dentro.at(-1)!.tendencia - dentro[0]!.tendencia) / diasEntre(dentro[0]!.fecha, dentro.at(-1)!.fecha)) * 7) : null;

  const datos: Datos = { dias_anotados: dias.length, dias_necesarios: DIAS_DE_COMIDA, ventana: VENTANA, promedio_kcal: dias.length ? Math.round(suma / dias.length) : null, pesajes_dias: enVentana.length, pesajes_cobertura: cobertura, ritmo_real: ritmoReal, peso_kg: ultimo ? r2(ultimo.tendencia) : null };
  const grafica = graficaDePeso(tendencia, ayer, e.limites.ritmo);
  const base = { semana, datos, peso: grafica, actual: null, propuesta: null, faltan: [] as Resultado["faltan"] };

  const vigente = metaVigente(e.metas, "calorias", e.hoy)?.valor ?? null;
  if (vigente === null) return { ...base, estado: "sin_meta" };
  const faltan: Resultado["faltan"] = [];
  if (dias.length < DIAS_DE_COMIDA) faltan.push("comida");
  if (enVentana.length < DIAS_DE_PESAJE || cobertura < COBERTURA_DE_PESAJE || ritmoReal === null) faltan.push("peso");
  if (faltan.length) return { ...base, actual: vigente, faltan, estado: "faltan_datos" };
  // lo comido contra la meta, sin decimales: |suma − n·meta| · 100 > 20 · n · meta
  if (Math.abs(suma - dias.length * vigente) * 100 > DESVIO_MAXIMO * dias.length * vigente) return { ...base, actual: vigente, estado: "no_coincide" };

  const real = ritmoReal!;
  let razon: Razon = "ritmo";
  let delta = redondear((e.limites.ritmo - real) * KCAL_POR_CENTESIMA, 50);
  if (Math.abs(delta) > e.limites.cambio_max) {
    delta = Math.sign(delta) * e.limites.cambio_max;
    razon = "tope_semana";
  }
  // una bajada de más de 1 % del peso por semana no se acelera (1 % de P kg son P centésimas); si ya baja más de lo elegido, la fórmula sube sola
  if (delta < 0 && -real > ultimo!.tendencia) {
    delta = 0;
    razon = "baja_rapida";
  }
  const piso = Math.max(e.limites.minimo, MINIMO_ABSOLUTO);
  let nueva = vigente + delta;
  if (nueva < piso) {
    nueva = piso;
    razon = nueva === vigente ? "en_minimo" : "minimo";
  }
  const cambio = nueva - vigente;
  if (cambio === 0 && razon !== "en_minimo" && razon !== "baja_rapida") razon = "igual";
  const { macros, sin } = cambio === 0 ? { macros: null, sin: null } : repartir(e.metas, e.hoy, vigente, cambio);
  return { ...base, actual: vigente, estado: "propuesta", propuesta: { actual: vigente, nueva, cambio, razon, macros, sin_macros: sin } };
}

/** Las metas de macros de «Poner otra»: el mismo reparto para un valor que la persona elige. */
export function repartirOtra(metas: MetaDe[], hoy: string, actual: number, nueva: number): Pick<Propuesta, "macros" | "sin_macros"> {
  const r = repartir(metas, hoy, actual, nueva - actual);
  return { macros: r.macros, sin_macros: r.sin };
}
