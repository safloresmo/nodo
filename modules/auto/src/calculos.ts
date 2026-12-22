// Las cuentas de Auto: rendimiento, costo por kilómetro, kilómetros del mes y lo que sigue. Puras: no tocan base, red ni reloj
// (la fecha de hoy llega como argumento) y el dinero va en centavos enteros. Lo que no se puede saber es null, con su porqué.

// ---------- fechas ----------

const dia = (f: string) => Date.parse(`${f}T00:00:00Z`);
export const sumarDias = (fecha: string, n: number): string => new Date(dia(fecha) + n * 86_400_000).toISOString().slice(0, 10);
/** Días de `a` menos días de `b`: positivo si `a` es posterior. */
export const diasEntre = (a: string, b: string): number => Math.round((dia(a) - dia(b)) / 86_400_000);
/** Suma meses de calendario; si el día no existe en el mes de llegada, el último (31 de enero + 1 mes = 28 de febrero). */
export function sumarMeses(fecha: string, n: number): string {
  const [y, m, d] = fecha.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + n;
  const anio = Math.floor(total / 12);
  const mes = (total % 12) + 1;
  const ultimo = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  return `${anio}-${String(mes).padStart(2, "0")}-${String(Math.min(d, ultimo)).padStart(2, "0")}`;
}
export const ultimoDiaDelMes = (mes: string): string => new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).toISOString().slice(0, 10);
export const primerDiaDelMes = (mes: string): string => `${mes}-01`;

// ---------- lo que leen las cuentas ----------

export const MOTORES = ["Gasolina", "Diésel", "Híbrido", "Híbrido enchufable", "Eléctrico"] as const;
export type Motor = (typeof MOTORES)[number];
export const ENERGIAS = ["Gasolina", "Diésel", "Carga en casa", "Carga pública"] as const;
export type Energia = (typeof ENERGIAS)[number];
const esCombustible = (e: string) => e === "Gasolina" || e === "Diésel";
const esElectrica = (e: string) => e === "Carga en casa" || e === "Carga pública";

export interface Auto {
  id: string;
  nombre: string;
  motor: Motor;
  /** Litros. */
  tanque_l: number | null;
  /** kWh de la batería. */
  bateria_kwh: number | null;
  /** kWh cada 100 km, el que la persona da como referencia. */
  consumo_ref: number | null;
  /** Centavos por kWh en casa. */
  tarifa_luz: number | null;
  moneda: string;
}
export interface Carga {
  id: string;
  auto: string;
  fecha: string;
  energia: Energia;
  /** Litros o kWh. */
  cantidad: number | null;
  costo: number | null;
  km: number | null;
  lleno: boolean;
  bateria_ini: number | null;
  bateria_fin: number | null;
  /** «Me faltó anotar una carga antes». */
  falto: boolean;
  km_bateria: number | null;
  moneda: string;
}
export interface Gasto {
  id: string;
  auto: string;
  fecha: string;
  que: string;
  costo: number;
  km: number | null;
  moneda: string;
}
export interface Servicio {
  id: string;
  auto: string;
  que: string;
  cada_km: number | null;
  cada_meses: number | null;
  ultimo_fecha: string | null;
  ultimo_km: number | null;
  activo: boolean;
}
export interface Tramite {
  id: string;
  auto: string;
  tipo: string;
  nombre: string | null;
  vence: string | null;
  costo: number | null;
  quien: string | null;
  estado: "Pendiente" | "Pagado" | "No le toca";
  cumplido_el: string | null;
}

export const esEnchufable = (a: Pick<Auto, "motor">) => a.motor === "Híbrido enchufable";
export const usaCombustible = (a: Pick<Auto, "motor">) => a.motor !== "Eléctrico";
export const usaElectricidad = (a: Pick<Auto, "motor">) => a.motor === "Eléctrico" || a.motor === "Híbrido enchufable";

const redondear = (n: number, d = 2): number => Math.round(n * 10 ** d) / 10 ** d;

/** Del más viejo al más nuevo; a igual fecha, el de menos kilómetros (los sin kilómetros al final) y luego por id. */
export const ordenarCargas = (cargas: Carga[]): Carga[] => [...cargas].sort((a, b) => a.fecha.localeCompare(b.fecha) || (a.km ?? Infinity) - (b.km ?? Infinity) || a.id.localeCompare(b.id));

// ---------- una carga ----------

/** Los kWh de una carga eléctrica: los anotados o, en casa con % y capacidad, los que salen de la diferencia de batería (estimados). */
export function kwhDeCarga(c: Carga, auto: Pick<Auto, "bateria_kwh">): { valor: number | null; estimado: boolean } {
  if (!esElectrica(c.energia)) return { valor: null, estimado: false };
  if (c.cantidad !== null) return { valor: c.cantidad, estimado: false };
  if (c.energia === "Carga en casa" && auto.bateria_kwh && c.bateria_ini !== null && c.bateria_fin !== null && c.bateria_fin > c.bateria_ini) return { valor: redondear((auto.bateria_kwh * (c.bateria_fin - c.bateria_ini)) / 100, 3), estimado: true };
  return { valor: null, estimado: false };
}

/** El costo de una carga: el anotado o, en casa sin costo, kWh × tarifa (estimado). */
export function costoDeCarga(c: Carga, auto: Pick<Auto, "bateria_kwh" | "tarifa_luz">): { centavos: number | null; estimado: boolean } {
  if (c.costo !== null) return { centavos: c.costo, estimado: false };
  const kwh = kwhDeCarga(c, auto).valor;
  if (c.energia === "Carga en casa" && kwh !== null && auto.tarifa_luz) return { centavos: Math.round(kwh * auto.tarifa_luz), estimado: true };
  return { centavos: null, estimado: false };
}

// ---------- intervalos entre cargas ----------

export interface Anomalia {
  carga: string;
  fecha: string;
  tipo: "baja" | "repite";
  km: number;
  antes: number;
}
export interface Ignorado {
  /** La carga que cierra el intervalo. */
  hasta: string;
  fecha: string;
  porque: string;
}
interface Tramo {
  a: Carga;
  b: Carga;
  /** Las cargas después de `a`, hasta `b` inclusive. */
  cargas: Carga[];
  porque: string | null;
}

/**
 * Recorre una corriente de cargas (combustible o electricidad) y la parte en tramos entre dos anclas. Combustible: ancla es un tanque
 * lleno con kilómetros; eléctrico: cualquier carga con kilómetros. Un kilometraje que baja o se repite invalida el tramo que lo toca.
 */
function tramos(corriente: Carga[], combustible: boolean): { tramos: Tramo[]; anomalias: Anomalia[] } {
  const salida: Tramo[] = [];
  const anomalias: Anomalia[] = [];
  let ancla: Carga | null = null;
  let acum: Carga[] = [];
  let malo: string | null = null;
  let ultimoKm: number | null = null;
  for (const c of corriente) {
    const raro = c.km !== null && ultimoKm !== null && c.km <= ultimoKm;
    if (raro) anomalias.push({ carga: c.id, fecha: c.fecha, tipo: c.km! < ultimoKm! ? "baja" : "repite", km: c.km!, antes: ultimoKm! });
    else if (c.km !== null) ultimoKm = c.km;
    if (ancla) {
      acum.push(c);
      if (c.falto) malo ??= "falta una carga que no se anotó";
      if (raro) malo ??= "el kilometraje baja o se repite";
    }
    const esAncla = c.km !== null && !raro && (!combustible || c.lleno);
    if (esAncla && ancla) salida.push({ a: ancla, b: c, cargas: acum, porque: malo });
    if (esAncla) {
      ancla = c;
      acum = [];
      malo = null;
    } else if (combustible && c.lleno) {
      // un tanque lleno sin kilómetros (o con kilómetros raros) corta la cuenta
      ancla = null;
      acum = [];
      malo = null;
    }
  }
  return { tramos: salida, anomalias };
}

export interface IntervaloCombustible {
  desde: string;
  hasta: string;
  fecha_hasta: string;
  /** Kilómetros entre los dos tanques llenos. */
  km: number;
  litros: number;
  costo: number | null;
  km_por_l: number;
  centavos_por_km: number | null;
}

/** Rendimiento de combustible: solo entre dos tanques llenos, con los litros de las cargas de en medio y la segunda. */
export function intervalosDeCombustible(cargas: Carga[], auto: Pick<Auto, "bateria_kwh" | "tarifa_luz">): { intervalos: IntervaloCombustible[]; ignorados: Ignorado[]; anomalias: Anomalia[] } {
  const r = tramos(ordenarCargas(cargas).filter((c) => esCombustible(c.energia)), true);
  const intervalos: IntervaloCombustible[] = [];
  const ignorados: Ignorado[] = [];
  for (const t of r.tramos) {
    const ignora = (porque: string) => ignorados.push({ hasta: t.b.id, fecha: t.b.fecha, porque });
    if (t.porque) {
      ignora(t.porque);
      continue;
    }
    if (t.cargas.some((c) => c.cantidad === null || c.cantidad <= 0)) {
      ignora("una carga no dice cuántos litros fueron");
      continue;
    }
    const litros = t.cargas.reduce((s, c) => s + c.cantidad!, 0);
    const km = t.b.km! - t.a.km!;
    const costos = t.cargas.map((c) => costoDeCarga(c, auto).centavos);
    const costo = costos.every((x) => x !== null) ? costos.reduce((s, x) => s + x!, 0) : null;
    intervalos.push({ desde: t.a.id, hasta: t.b.id, fecha_hasta: t.b.fecha, km, litros: redondear(litros, 3), costo, km_por_l: redondear(km / litros), centavos_por_km: costo === null ? null : Math.round(costo / km) });
  }
  return { intervalos, ignorados, anomalias: r.anomalias };
}

export interface IntervaloElectrico {
  desde: string;
  hasta: string;
  fecha_hasta: string;
  km: number;
  /** Lo que se cargó después de la primera carga, hasta la segunda. */
  kwh_cargados: number;
  /** Lo que gastó el auto: lo cargado menos lo que subió el nivel de la batería. */
  kwh_gastados: number;
  kwh_100km: number;
  /** true si la cuenta se corrigió con el cambio de nivel de la batería. */
  corregido: boolean;
  /** true si algún kWh salió de los porcentajes y no de lo anotado. */
  estimado: boolean;
  costo: number | null;
  costo_estimado: boolean;
  centavos_por_km: number | null;
}

/**
 * kWh cada 100 km entre dos cargas con kilómetros. Con la capacidad y el nivel de batería al terminar cada carga, se corrige por lo
 * que subió o bajó el nivel; sin ellos, solo vale entre cargas que terminan en 95 % o más.
 */
export function intervalosElectricos(cargas: Carga[], auto: Pick<Auto, "bateria_kwh" | "tarifa_luz">): { intervalos: IntervaloElectrico[]; ignorados: Ignorado[]; anomalias: Anomalia[] } {
  const r = tramos(ordenarCargas(cargas).filter((c) => esElectrica(c.energia)), false);
  const intervalos: IntervaloElectrico[] = [];
  const ignorados: Ignorado[] = [];
  for (const t of r.tramos) {
    const ignora = (porque: string) => ignorados.push({ hasta: t.b.id, fecha: t.b.fecha, porque });
    if (t.porque) {
      ignora(t.porque);
      continue;
    }
    const kwhs = t.cargas.map((c) => kwhDeCarga(c, auto));
    if (kwhs.some((k) => k.valor === null)) {
      ignora("una carga no dice cuántos kWh fueron");
      continue;
    }
    const cargados = kwhs.reduce((s, k) => s + k.valor!, 0);
    const km = t.b.km! - t.a.km!;
    const cap = auto.bateria_kwh;
    const niveles = cap && t.a.bateria_fin !== null && t.b.bateria_fin !== null;
    let gastados = cargados;
    if (niveles) gastados = cargados - (cap! * (t.b.bateria_fin! - t.a.bateria_fin!)) / 100;
    else if (!(t.a.bateria_fin !== null && t.b.bateria_fin !== null && t.a.bateria_fin >= 95 && t.b.bateria_fin >= 95)) {
      ignora("sin el nivel de la batería, solo se calcula entre cargas que terminan en 95 % o más");
      continue;
    }
    if (gastados <= 0) {
      ignora("las cuentas no salen: revisa los niveles de batería");
      continue;
    }
    const costos = t.cargas.map((c) => costoDeCarga(c, auto));
    const conCosto = costos.every((x) => x.centavos !== null) && cargados > 0;
    // el precio medio del kWh de esas cargas, por lo que de verdad se gastó
    const costo = conCosto ? Math.round((costos.reduce((s, x) => s + x.centavos!, 0) / cargados) * gastados) : null;
    intervalos.push({ desde: t.a.id, hasta: t.b.id, fecha_hasta: t.b.fecha, km, kwh_cargados: redondear(cargados, 3), kwh_gastados: redondear(gastados, 3), kwh_100km: redondear((gastados / km) * 100), corregido: Boolean(niveles), estimado: kwhs.some((k) => k.estimado), costo, costo_estimado: costos.some((x) => x.estimado), centavos_por_km: costo === null ? null : Math.round(costo / km) });
  }
  return { intervalos, ignorados, anomalias: r.anomalias };
}

// ---------- kilómetros ----------

export interface Lectura {
  fecha: string;
  km: number;
}

/** Todas las lecturas del tablero de un auto, de cualquier colección, de la más vieja a la más nueva; las que bajan se descartan. */
export function lecturasDeKm(auto: string, cargas: Carga[], gastos: Gasto[], servicios: Servicio[]): Lectura[] {
  const todas: Lectura[] = [];
  for (const c of cargas) if (c.auto === auto && c.km !== null) todas.push({ fecha: c.fecha, km: c.km });
  for (const g of gastos) if (g.auto === auto && g.km !== null) todas.push({ fecha: g.fecha, km: g.km });
  for (const s of servicios) if (s.auto === auto && s.ultimo_fecha && s.ultimo_km !== null) todas.push({ fecha: s.ultimo_fecha, km: s.ultimo_km });
  todas.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.km - b.km);
  const limpias: Lectura[] = [];
  for (const l of todas) {
    const ultima = limpias.at(-1);
    if (ultima && l.fecha === ultima.fecha) ultima.km = Math.max(ultima.km, l.km);
    else if (!ultima || l.km >= ultima.km) limpias.push({ ...l });
  }
  return limpias;
}

/** Lecturas que bajan contra una más vieja (el mismo día no cuenta: el orden de un día no se sabe). */
export function lecturasQueBajan(auto: string, cargas: Carga[], gastos: Gasto[], servicios: Servicio[]): { fecha: string; km: number; antes: number }[] {
  const todas: Lectura[] = [];
  for (const c of cargas) if (c.auto === auto && c.km !== null) todas.push({ fecha: c.fecha, km: c.km });
  for (const g of gastos) if (g.auto === auto && g.km !== null) todas.push({ fecha: g.fecha, km: g.km });
  for (const s of servicios) if (s.auto === auto && s.ultimo_fecha && s.ultimo_km !== null) todas.push({ fecha: s.ultimo_fecha, km: s.ultimo_km });
  todas.sort((a, b) => a.fecha.localeCompare(b.fecha));
  const malas: { fecha: string; km: number; antes: number }[] = [];
  for (const l of todas) {
    const mayor = Math.max(-1, ...todas.filter((x) => x.fecha < l.fecha).map((x) => x.km));
    if (mayor > l.km) malas.push({ fecha: l.fecha, km: l.km, antes: mayor });
  }
  return malas;
}

export interface KmDelPeriodo {
  km: number | null;
  /** El primer y el último día que cuentan; el último nunca pasa de la última lectura. */
  desde: string | null;
  hasta: string | null;
  /** true si el periodo no cabe entero dentro de las lecturas. */
  parcial: boolean;
  porque: string | null;
}

/** El kilometraje al final de un día, por interpolación lineal entre lecturas; nunca fuera de la primera y la última. */
function kmAl(lecturas: Lectura[], fecha: string): number {
  const i = lecturas.findIndex((l) => l.fecha >= fecha);
  const b = lecturas[i]!;
  if (b.fecha === fecha || i === 0) return b.km;
  const a = lecturas[i - 1]!;
  return a.km + ((b.km - a.km) * diasEntre(fecha, a.fecha)) / diasEntre(b.fecha, a.fecha);
}

/** Kilómetros entre el final del día anterior a `desde` y el final de `hasta`; con menos de dos lecturas, o fuera de ellas, null. */
export function kmDelPeriodo(lecturas: Lectura[], desde: string, hasta: string): KmDelPeriodo {
  const nada = (porque: string): KmDelPeriodo => ({ km: null, desde: null, hasta: null, parcial: false, porque });
  if (lecturas.length < 2) return nada("hacen falta al menos dos lecturas del kilometraje");
  const primera = lecturas[0]!.fecha;
  const ultima = lecturas.at(-1)!.fecha;
  const inicio = sumarDias(desde, -1);
  if (hasta <= primera) return nada("todavía no hay lecturas de ese periodo");
  if (inicio >= ultima) return nada(`la última lectura es del ${ultima}`);
  const a = inicio < primera ? primera : inicio;
  const b = hasta > ultima ? ultima : hasta;
  return { km: Math.round(kmAl(lecturas, b) - kmAl(lecturas, a)), desde: sumarDias(a, 1), hasta: b, parcial: a !== inicio || b !== hasta, porque: null };
}

// ---------- el costo ----------

export interface CostoDelPeriodo {
  total: number;
  /** Solo lo de las cargas. */
  energia: number;
  por_concepto: { concepto: string; total: number }[];
  /** true si algún costo es kWh × tarifa y no lo anotado. */
  estimado: boolean;
  /** Cargas del periodo sin costo y sin forma de calcularlo: no entran en la suma. */
  sin_costo: number;
}

/** Todo lo gastado en un auto entre dos fechas, por concepto. Cada auto tiene una sola moneda: lo de otra no se suma. */
export function costoDelPeriodo(auto: Auto, cargas: Carga[], gastos: Gasto[], desde: string, hasta: string): CostoDelPeriodo {
  const por = new Map<string, number>();
  let energia = 0;
  let estimado = false;
  let sinCosto = 0;
  for (const c of cargas) {
    if (c.auto !== auto.id || c.fecha < desde || c.fecha > hasta || c.moneda !== auto.moneda) continue;
    const k = costoDeCarga(c, auto);
    if (k.centavos === null) {
      sinCosto++;
      continue;
    }
    estimado ||= k.estimado;
    energia += k.centavos;
    por.set(c.energia, (por.get(c.energia) ?? 0) + k.centavos);
  }
  let total = energia;
  for (const g of gastos) {
    if (g.auto !== auto.id || g.fecha < desde || g.fecha > hasta || g.moneda !== auto.moneda) continue;
    total += g.costo;
    por.set(g.que, (por.get(g.que) ?? 0) + g.costo);
  }
  return { total, energia, por_concepto: [...por].map(([concepto, t]) => ({ concepto, total: t })).sort((a, b) => b.total - a.total || a.concepto.localeCompare(b.concepto, "es")), estimado, sin_costo: sinCosto };
}

export const porKm = (centavos: number, km: number | null): number | null => (km !== null && km > 0 ? Math.round(centavos / km) : null);

// ---------- el rendimiento de un periodo ----------

export interface Rinde {
  /** Combustible. En un enchufable, solo los km que se hicieron con gasolina. */
  gasolina: { km: number; litros: number; km_por_l: number; centavos_por_km: number | null; intervalos: number } | null;
  bateria: { km: number; kwh: number; kwh_100km: number; centavos_por_km: number | null; estimado: boolean; intervalos: number } | null;
  /** Solo enchufables: cuántos km fueron con cada energía. */
  reparto: { km_gasolina: number; km_bateria: number; estimado: boolean } | null;
  porque: string | null;
  ignorados: Ignorado[];
}

/** Los km con batería de cada carga eléctrica de un enchufable: los anotados o, con referencia, kWh / gasto × 100 sin pasar de los km del intervalo. */
function kmConBateria(auto: Auto, electricas: Carga[]): Map<string, { km: number; estimado: boolean; kwh: number | null; costo: number | null }> {
  const salida = new Map<string, { km: number; estimado: boolean; kwh: number | null; costo: number | null }>();
  let previo: Carga | null = null;
  for (const c of electricas) {
    const kwh = kwhDeCarga(c, auto).valor;
    const costo = costoDeCarga(c, auto).centavos;
    if (c.km_bateria !== null) salida.set(c.id, { km: c.km_bateria, estimado: false, kwh, costo });
    else if (kwh !== null && auto.consumo_ref && !c.falto && c.km !== null && previo?.km != null && c.km > previo.km) salida.set(c.id, { km: Math.min(redondear((kwh / auto.consumo_ref) * 100, 1), c.km - previo.km), estimado: true, kwh, costo });
    if (c.km !== null) previo = c;
  }
  return salida;
}

/** Cómo rinde un auto entre dos fechas (los intervalos que terminan ahí); sin fechas, en toda su historia. */
export function rinde(auto: Auto, cargas: Carga[], desde: string | null = null, hasta: string | null = null): Rinde {
  const propias = ordenarCargas(cargas.filter((c) => c.auto === auto.id));
  const enPeriodo = (f: string) => (desde === null || f >= desde) && (hasta === null || f <= hasta);
  const vacio: Rinde = { gasolina: null, bateria: null, reparto: null, porque: null, ignorados: [] };
  const comb = usaCombustible(auto) ? intervalosDeCombustible(propias, auto) : null;
  const ele = usaElectricidad(auto) ? intervalosElectricos(propias, auto) : null;
  // en un enchufable la electricidad se cuenta por carga: los intervalos eléctricos no son su cuenta
  const ignorados = [...(comb?.ignorados ?? []), ...(esEnchufable(auto) ? [] : (ele?.ignorados ?? []))].filter((i) => enPeriodo(i.fecha));
  const resultado: Rinde = { ...vacio, ignorados };

  if (!esEnchufable(auto)) {
    const f = (comb?.intervalos ?? []).filter((i) => enPeriodo(i.fecha_hasta));
    if (f.length) {
      const km = f.reduce((s, i) => s + i.km, 0);
      const litros = f.reduce((s, i) => s + i.litros, 0);
      const conCosto = f.every((i) => i.costo !== null);
      resultado.gasolina = { km, litros: redondear(litros, 3), km_por_l: redondear(km / litros), centavos_por_km: conCosto ? porKm(f.reduce((s, i) => s + i.costo!, 0), km) : null, intervalos: f.length };
    }
    const e = (ele?.intervalos ?? []).filter((i) => enPeriodo(i.fecha_hasta));
    if (e.length) {
      const km = e.reduce((s, i) => s + i.km, 0);
      const kwh = e.reduce((s, i) => s + i.kwh_gastados, 0);
      const conCosto = e.every((i) => i.costo !== null);
      resultado.bateria = { km, kwh: redondear(kwh, 3), kwh_100km: redondear((kwh / km) * 100), centavos_por_km: conCosto ? porKm(e.reduce((s, i) => s + i.costo!, 0), km) : null, estimado: e.some((i) => i.estimado), intervalos: e.length };
    }
    if (!resultado.gasolina && !resultado.bateria) resultado.porque = usaElectricidad(auto) ? "hacen falta dos cargas con kilómetros y el nivel de la batería" : "hacen falta dos tanques llenos con kilómetros";
    return resultado;
  }

  // enchufable: la electricidad se cuenta por carga con sus km de batería; la gasolina, por tanque lleno menos esos km
  const electricas = propias.filter((c) => esElectrica(c.energia));
  const porCarga = kmConBateria(auto, electricas);
  const delPeriodo = electricas.filter((c) => enPeriodo(c.fecha) && porCarga.has(c.id));
  if (delPeriodo.length) {
    const km = delPeriodo.reduce((s, c) => s + porCarga.get(c.id)!.km, 0);
    const con = delPeriodo.filter((c) => porCarga.get(c.id)!.kwh !== null);
    const kwh = con.reduce((s, c) => s + porCarga.get(c.id)!.kwh!, 0);
    const kmDeKwh = con.reduce((s, c) => s + porCarga.get(c.id)!.km, 0);
    const costos = con.map((c) => porCarga.get(c.id)!.costo);
    if (kwh > 0 && kmDeKwh > 0) resultado.bateria = { km, kwh: redondear(kwh, 3), kwh_100km: redondear((kwh / kmDeKwh) * 100), centavos_por_km: costos.every((x) => x !== null) ? porKm(costos.reduce((s, x) => s + x!, 0), kmDeKwh) : null, estimado: delPeriodo.some((c) => porCarga.get(c.id)!.estimado), intervalos: delPeriodo.length };
  }
  const f = (comb?.intervalos ?? []).filter((i) => enPeriodo(i.fecha_hasta));
  const sinBateria: IntervaloCombustible[] = [];
  const porId = new Map(propias.map((c) => [c.id, c]));
  for (const i of f) {
    const [a, b] = [porId.get(i.desde)!, porId.get(i.hasta)!];
    const dentro = electricas.filter((c) => c.fecha > a.fecha && c.fecha <= b.fecha);
    if (dentro.some((c) => !porCarga.has(c.id))) {
      resultado.ignorados.push({ hasta: i.hasta, fecha: i.fecha_hasta, porque: "una carga eléctrica no dice cuántos km se hicieron con batería" });
      continue;
    }
    const km = i.km - dentro.reduce((s, c) => s + porCarga.get(c.id)!.km, 0);
    if (km <= 0) {
      resultado.ignorados.push({ hasta: i.hasta, fecha: i.fecha_hasta, porque: "los km con batería no dejan kilómetros con gasolina" });
      continue;
    }
    sinBateria.push({ ...i, km, km_por_l: redondear(km / i.litros), centavos_por_km: i.costo === null ? null : Math.round(i.costo / km) });
  }
  if (sinBateria.length) {
    const km = sinBateria.reduce((s, i) => s + i.km, 0);
    const litros = sinBateria.reduce((s, i) => s + i.litros, 0);
    resultado.gasolina = { km, litros: redondear(litros, 3), km_por_l: redondear(km / litros), centavos_por_km: sinBateria.every((i) => i.costo !== null) ? porKm(sinBateria.reduce((s, i) => s + i.costo!, 0), km) : null, intervalos: sinBateria.length };
  }
  if (resultado.bateria || resultado.gasolina) {
    const km_bateria = resultado.bateria?.km ?? 0;
    const km_gasolina = resultado.gasolina?.km ?? 0;
    resultado.reparto = { km_gasolina, km_bateria, estimado: resultado.bateria?.estimado ?? false };
  } else resultado.porque = "hacen falta los km con batería de cada carga (o el gasto de referencia) y dos tanques llenos";
  return resultado;
}

/** El rendimiento del intervalo que cierra una carga, para decírselo a quien la anota; null si esa carga no cierra ninguno. */
export function rindeDeCarga(auto: Auto, cargas: Carga[], carga: string): { combustible: IntervaloCombustible | null; electrico: IntervaloElectrico | null; ignorado: Ignorado | null } {
  const propias = cargas.filter((c) => c.auto === auto.id);
  const comb = intervalosDeCombustible(propias, auto);
  const ele = intervalosElectricos(propias, auto);
  let combustible = comb.intervalos.find((i) => i.hasta === carga) ?? null;
  let ignorado = [...comb.ignorados, ...(esEnchufable(auto) ? [] : ele.ignorados)].find((i) => i.hasta === carga) ?? null;
  if (combustible && esEnchufable(auto)) {
    const mes = rinde(auto, propias, combustible.fecha_hasta, combustible.fecha_hasta);
    const g = mes.gasolina;
    combustible = g ? { ...combustible, km: g.km, km_por_l: g.km_por_l, centavos_por_km: g.centavos_por_km } : null;
    // en un enchufable el intervalo puede no contar por los km con batería, no por el tanque
    if (!g) ignorado = mes.ignorados.find((i) => i.hasta === carga) ?? ignorado;
  }
  return { combustible, electrico: esEnchufable(auto) ? null : (ele.intervalos.find((i) => i.hasta === carga) ?? null), ignorado };
}

/** Lo que alcanza una carga eléctrica, con el gasto de referencia: kWh / gasto × 100 km (estimado) y lo que cuesta cada km a ese ritmo. */
export function alcanceDeCarga(c: Carga, auto: Auto): { km: number; centavos_por_km: number | null } | null {
  const kwh = kwhDeCarga(c, auto).valor;
  if (kwh === null || !auto.consumo_ref) return null;
  const km = redondear((kwh / auto.consumo_ref) * 100, 1);
  const costo = costoDeCarga(c, auto).centavos;
  return { km, centavos_por_km: costo === null || km <= 0 ? null : Math.round(costo / km) };
}

// ---------- servicios ----------

export interface Siguiente {
  /** Qué ocurre primero: los kilómetros o la fecha. */
  por: "km" | "fecha";
  /** El kilometraje al que toca; null si el servicio no es por kilómetros. */
  en_km: number | null;
  faltan_km: number | null;
  fecha: string | null;
  dias: number | null;
  /** true si la fecha sale del ritmo de los últimos 90 días y no de una fecha fija. */
  estimada: boolean;
  vencido: boolean;
}

export const VENTANA_DE_RITMO = 90;

/** Kilómetros por día de los últimos 90 días hasta la última lectura; null si no hay lecturas que lo digan. */
export function ritmoDeKm(lecturas: Lectura[], hoy: string): number | null {
  if (lecturas.length < 2) return null;
  const fin = lecturas.at(-1)!.fecha < hoy ? lecturas.at(-1)!.fecha : hoy;
  const ini = sumarDias(fin, -VENTANA_DE_RITMO);
  const a = ini < lecturas[0]!.fecha ? lecturas[0]!.fecha : ini;
  const dias = diasEntre(fin, a);
  if (dias < 7) return null;
  const km = kmAl(lecturas, fin) - kmAl(lecturas, a);
  return km > 0 ? km / dias : null;
}

/** Lo que sigue de un servicio: por kilómetros o por fecha, lo que ocurra primero. null si no se puede decir, con su porqué. */
export function siguienteServicio(s: Servicio, lecturas: Lectura[], hoy: string): { siguiente: Siguiente | null; porque: string | null } {
  if (!s.activo) return { siguiente: null, porque: "está apagado" };
  if (s.cada_km === null && s.cada_meses === null) return { siguiente: null, porque: "no dice cada cuántos km ni cada cuántos meses" };
  if (s.ultimo_fecha === null && s.ultimo_km === null) return { siguiente: null, porque: "falta anotar cuándo se hizo la última vez" };
  const actual = lecturas.at(-1)?.km ?? null;
  const enKm = s.cada_km !== null && s.ultimo_km !== null ? s.ultimo_km + s.cada_km : null;
  const faltan = enKm !== null && actual !== null ? enKm - actual : null;
  const fechaFija = s.cada_meses !== null && s.ultimo_fecha ? sumarMeses(s.ultimo_fecha, s.cada_meses) : null;
  const ritmo = ritmoDeKm(lecturas, hoy);
  const estimadaKm = faltan === null ? null : faltan <= 0 ? hoy : ritmo ? sumarDias(lecturas.at(-1)!.fecha, Math.ceil(faltan / ritmo)) : null;
  const porKilometros = faltan !== null && (fechaFija === null || (estimadaKm !== null && estimadaKm < fechaFija));
  if (fechaFija === null && faltan === null) return { siguiente: null, porque: s.cada_km !== null && s.ultimo_km === null ? "falta anotar con cuántos km se hizo la última vez" : "no hay lecturas del kilometraje" };
  if (porKilometros) {
    const fecha = estimadaKm;
    return { siguiente: { por: "km", en_km: enKm, faltan_km: faltan, fecha, dias: fecha ? diasEntre(fecha, hoy) : null, estimada: fecha !== null && faltan! > 0, vencido: faltan! <= 0 }, porque: null };
  }
  return { siguiente: { por: "fecha", en_km: enKm, faltan_km: faltan, fecha: fechaFija, dias: diasEntre(fechaFija!, hoy), estimada: false, vencido: fechaFija! < hoy }, porque: null };
}

// ---------- trámites ----------

export const diasParaVencer = (t: Pick<Tramite, "vence">, hoy: string): number | null => (t.vence ? diasEntre(t.vence, hoy) : null);

/** Lo que ya no está pendiente se queda como historia: el pagado más reciente de cada tipo, para decir «2026 pagada». */
export function pagadoAnterior(t: Tramite, todos: Tramite[]): Tramite | null {
  return todos.filter((x) => x.auto === t.auto && x.tipo === t.tipo && (x.nombre ?? "") === (t.nombre ?? "") && x.estado === "Pagado" && x.cumplido_el).sort((a, b) => b.cumplido_el!.localeCompare(a.cumplido_el!))[0] ?? null;
}

export interface PorHacer {
  tipo: "servicio" | "tramite";
  id: string;
  auto: string;
  texto: string;
  fecha: string | null;
  dias: number | null;
  /** El kilometraje al que toca, si el servicio es por kilómetros. */
  en_km: number | null;
  faltan_km: number | null;
  /** Qué ocurre primero en un servicio: los kilómetros o la fecha. */
  por: "km" | "fecha" | null;
  /** Centavos y quién, de un trámite (lo anotado: nada se calcula). */
  costo: number | null;
  quien: string | null;
  estimada: boolean;
  vencido: boolean;
}

/** Lo que sigue en todos los autos, lo más pronto primero; lo que no tiene fecha ni se puede estimar va después, por kilómetros que faltan. */
export function loQueSigue(servicios: Servicio[], tramites: Tramite[], lecturasDe: (auto: string) => Lectura[], hoy: string, nombreDeTramite: (t: Tramite) => string = (t) => t.nombre ?? t.tipo): PorHacer[] {
  const filas: PorHacer[] = [];
  for (const s of servicios) {
    const { siguiente } = siguienteServicio(s, lecturasDe(s.auto), hoy);
    if (siguiente) filas.push({ tipo: "servicio", id: s.id, auto: s.auto, texto: s.que, fecha: siguiente.fecha, dias: siguiente.dias, en_km: siguiente.en_km, faltan_km: siguiente.faltan_km, por: siguiente.por, costo: null, quien: null, estimada: siguiente.estimada, vencido: siguiente.vencido });
  }
  for (const t of tramites) {
    if (t.estado !== "Pendiente" || !t.vence) continue;
    const dias = diasEntre(t.vence, hoy);
    filas.push({ tipo: "tramite", id: t.id, auto: t.auto, texto: nombreDeTramite(t), fecha: t.vence, dias, en_km: null, faltan_km: null, por: null, costo: t.costo, quien: t.quien, estimada: false, vencido: dias < 0 });
  }
  return filas.sort((a, b) => (a.fecha ?? "9999").localeCompare(b.fecha ?? "9999") || (a.faltan_km ?? Infinity) - (b.faltan_km ?? Infinity) || a.texto.localeCompare(b.texto, "es"));
}

// ---------- el mes de un auto ----------

export interface MesDeAuto {
  mes: string;
  km: KmDelPeriodo;
  costo: CostoDelPeriodo;
  /** Centavos por km de todo lo gastado; null sin kilómetros. */
  por_km: number | null;
  /** Centavos por km de solo la energía (gasolina más electricidad), contra los km totales. */
  energia_por_km: number | null;
  rinde: Rinde;
}

export function mesDeAuto(auto: Auto, cargas: Carga[], gastos: Gasto[], servicios: Servicio[], mes: string): MesDeAuto {
  const [desde, hasta] = [primerDiaDelMes(mes), ultimoDiaDelMes(mes)];
  const km = kmDelPeriodo(lecturasDeKm(auto.id, cargas, gastos, servicios), desde, hasta);
  const costo = costoDelPeriodo(auto, cargas, gastos, desde, hasta);
  return { mes, km, costo, por_km: porKm(costo.total, km.km), energia_por_km: porKm(costo.energia, km.km), rinde: rinde(auto, cargas, desde, hasta) };
}
