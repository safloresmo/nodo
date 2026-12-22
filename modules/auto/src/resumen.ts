import type { Summaries, SummarySource } from "@nodo/blocks";
import { centsToPesos } from "@nodo/core";
import {
  type Lectura,
  type MesDeAuto,
  type PorHacer,
  type Rinde,
  type Siguiente,
  alcanceDeCarga,
  costoDeCarga,
  diasParaVencer,
  kwhDeCarga,
  lecturasDeKm,
  loQueSigue,
  mesDeAuto,
  ordenarCargas,
  pagadoAnterior,
  rinde,
  rindeDeCarga,
  siguienteServicio,
  sumarMeses,
} from "./calculos.ts";
import type { AutoD, Datos, Placa, Reg, ServicioD, TramiteD } from "./leer.ts";

// Lo que la página muestra, ya calculado: el mismo resumen para los bloques del tablero y para quien lo pide por la API. Todo en centavos; las
// acciones lo pasan a pesos (`enPesos`). El dinero de monedas distintas nunca se suma. La placa solo va donde se dice (`conPlaca`).

export const dinero = (centavos: number, moneda = "MXN"): string => `${centavos < 0 ? "−" : ""}$${(Math.abs(centavos) / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${moneda === "MXN" ? "" : ` ${moneda}`}`;

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const nombreDelMes = (mes: string): string => MESES[Number(mes.slice(5, 7)) - 1]!;

export interface RindeSalida {
  gasolina: { km: number; litros: number; km_por_l: number; por_km: number | null; intervalos: number } | null;
  bateria: { km: number; kwh: number; kwh_100km: number; por_km: number | null; estimado: boolean; intervalos: number } | null;
  reparto: { km_gasolina: number; km_bateria: number; estimado: boolean } | null;
  porque: string | null;
  ignorados: { fecha: string; porque: string }[];
}
const rindeSalida = (r: Rinde): RindeSalida => ({
  gasolina: r.gasolina && { km: r.gasolina.km, litros: r.gasolina.litros, km_por_l: r.gasolina.km_por_l, por_km: r.gasolina.centavos_por_km, intervalos: r.gasolina.intervalos },
  bateria: r.bateria && { km: r.bateria.km, kwh: r.bateria.kwh, kwh_100km: r.bateria.kwh_100km, por_km: r.bateria.centavos_por_km, estimado: r.bateria.estimado, intervalos: r.bateria.intervalos },
  reparto: r.reparto,
  porque: r.porque,
  ignorados: r.ignorados.map((i) => ({ fecha: i.fecha, porque: i.porque })),
});

export interface MesSalida {
  mes: string;
  km: number | null;
  /** Hasta qué día llega el kilometraje que se pudo calcular (nunca pasa de la última lectura). */
  km_desde: string | null;
  km_hasta: string | null;
  km_parcial: boolean;
  km_porque: string | null;
  costo: number;
  energia: number;
  por_km: number | null;
  energia_por_km: number | null;
  /** true si algún costo es kWh × tarifa y no lo anotado. */
  estimado: boolean;
  sin_costo: number;
  por_concepto: { concepto: string; total: number }[];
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
  tarifa_luz: number | null;
  /** Dato personal: solo con sesión de la persona o en la ficha; con una llave, null. */
  placa: Placa | null;
  km_actual: number | null;
  km_actual_fecha: string | null;
  ultima_carga: { fecha: string; km: number; energia: string } | null;
  mes: MesSalida;
  rinde_mes: RindeSalida;
  rinde_total: RindeSalida;
  siguiente: (PorHacer & { auto_nombre: string }) | null;
}

export interface Resumen {
  hoy: string;
  mes: string;
  moneda_principal: string;
  autos: FilaDeAuto[];
  lo_que_sigue: (PorHacer & { auto_nombre: string })[];
  /** El mes de todos los autos, por moneda. */
  mes_total: { moneda: string; costo: number; energia: number; km: number | null; por_km: number | null; por_auto: { auto: string; nombre: string; costo: number; km: number | null; por_km: number | null }[] }[];
}

export const monedaPrincipal = (datos: Pick<Datos, "autos">): string => {
  const cuenta = new Map<string, number>();
  for (const a of datos.autos) cuenta.set(a.d.moneda, (cuenta.get(a.d.moneda) ?? 0) + 1);
  return [...cuenta].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "MXN";
};

const nombreDeTramite = (t: { nombre: string | null; tipo: string }) => t.nombre ?? t.tipo;

/** Todo lo que se calcula de un área, sobre datos ya leídos. */
function base(datos: Datos) {
  const cargas = datos.cargas.map((r) => r.d);
  const gastos = datos.gastos.map((r) => r.d);
  const servicios = datos.servicios.map((r) => r.d);
  const tramites = datos.tramites.map((r) => r.d);
  const lecturas = new Map<string, Lectura[]>();
  const lecturasDe = (auto: string): Lectura[] => {
    if (!lecturas.has(auto)) lecturas.set(auto, lecturasDeKm(auto, cargas, gastos, servicios));
    return lecturas.get(auto)!;
  };
  const vivos = new Set(datos.autos.map((a) => a.id));
  const nombres = new Map(datos.autos.map((a) => [a.id, a.d.nombre]));
  return { cargas, gastos, servicios, tramites, lecturasDe, vivos, nombres };
}

const mesSalida = (m: MesDeAuto): MesSalida => ({ mes: m.mes, km: m.km.km, km_desde: m.km.desde, km_hasta: m.km.hasta, km_parcial: m.km.parcial, km_porque: m.km.porque, costo: m.costo.total, energia: m.costo.energia, por_km: m.por_km, energia_por_km: m.energia_por_km, estimado: m.costo.estimado, sin_costo: m.costo.sin_costo, por_concepto: m.costo.por_concepto });

function filaDeAuto(datos: Datos, reg: Reg<AutoD>, hoy: string, mes: string, b: ReturnType<typeof base>, sigue: (PorHacer & { auto_nombre: string })[], conPlaca: boolean): FilaDeAuto {
  const a = reg.d;
  const propias = b.cargas.filter((c) => c.auto === a.id);
  const lecturas = b.lecturasDe(a.id);
  const m = mesDeAuto(a, propias, b.gastos.filter((g) => g.auto === a.id), b.servicios.filter((s) => s.auto === a.id), mes);
  const ultima = ordenarCargas(propias).filter((c) => c.km !== null).at(-1);
  return {
    auto: a.id,
    version: reg.version,
    nombre: a.nombre,
    marca: a.marca,
    modelo: a.modelo,
    variante: a.variante,
    anio: a.anio,
    tipo: a.tipo,
    motor: a.motor,
    color: a.color,
    moneda: a.moneda,
    desde: a.desde,
    con_foto: a.foto !== null,
    tanque_l: a.tanque_l,
    bateria_kwh: a.bateria_kwh,
    consumo_ref: a.consumo_ref,
    tarifa_luz: a.tarifa_luz,
    placa: conPlaca ? (datos.placas.find((p) => p.d.auto === a.id)?.d ?? null) : null,
    km_actual: lecturas.at(-1)?.km ?? null,
    km_actual_fecha: lecturas.at(-1)?.fecha ?? null,
    ultima_carga: ultima ? { fecha: ultima.fecha, km: ultima.km!, energia: ultima.energia } : null,
    mes: mesSalida(m),
    rinde_mes: rindeSalida(m.rinde),
    rinde_total: rindeSalida(rinde(a, propias)),
    siguiente: sigue.find((s) => s.auto === a.id) ?? null,
  };
}

/** La portada de todos los autos de un área. */
export function calcularResumen(datos: Datos, hoy: string, conPlaca = false): Resumen {
  const mes = hoy.slice(0, 7);
  const b = base(datos);
  const sigue = loQueSigue(b.servicios.filter((s) => b.vivos.has(s.auto)), b.tramites.filter((t) => b.vivos.has(t.auto)), b.lecturasDe, hoy, nombreDeTramite).map((s) => ({ ...s, auto_nombre: b.nombres.get(s.auto)! }));
  const autos = datos.autos.map((r) => filaDeAuto(datos, r, hoy, mes, b, sigue, conPlaca));
  const monedas = [...new Set(autos.map((a) => a.moneda))].sort();
  return {
    hoy,
    mes,
    moneda_principal: monedaPrincipal(datos),
    autos,
    lo_que_sigue: sigue,
    mes_total: monedas.map((moneda) => {
      const de = autos.filter((a) => a.moneda === moneda);
      const conKm = de.filter((a) => a.mes.km !== null);
      const costo = de.reduce((s, a) => s + a.mes.costo, 0);
      const km = conKm.length ? conKm.reduce((s, a) => s + a.mes.km!, 0) : null;
      return { moneda, costo, energia: de.reduce((s, a) => s + a.mes.energia, 0), km, por_km: km && conKm.length === de.length ? Math.round(costo / km) : null, por_auto: de.map((a) => ({ auto: a.auto, nombre: a.nombre, costo: a.mes.costo, km: a.mes.km, por_km: a.mes.por_km })) };
    }),
  };
}

// ---------- la ficha de un auto ----------

export interface FichaDeCarga {
  carga: string;
  version: number;
  fecha: string;
  energia: string;
  cantidad: number | null;
  costo: number | null;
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
  /** Lo que rindió el intervalo que cierra esta carga, si cierra uno. */
  rinde: { km: number; km_por_l: number | null; kwh_100km: number | null; por_km: number | null } | null;
}

export interface FichaDeTramite {
  tramite: string;
  version: number;
  tipo: string;
  nombre: string | null;
  estado: string;
  vence: string | null;
  dias: number | null;
  costo: number | null;
  quien: string | null;
  nota: string | null;
  cumplido_el: string | null;
  /** El último de este tipo que ya se pagó: para decir «2026 pagada, pagaste $2,000». */
  anterior: { cumplido_el: string; costo: number | null } | null;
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
  siguiente: Siguiente | null;
  porque: string | null;
}

export function fichaDeCarga(datos: Datos, r: Reg<AutoD>, carga: string, b = base(datos)): FichaDeCarga {
  const c = datos.cargas.find((x) => x.id === carga)!;
  const costo = costoDeCarga(c.d, r.d);
  const cierra = rindeDeCarga(r.d, b.cargas, carga);
  const salida: FichaDeCarga["rinde"] = cierra.combustible ? { km: cierra.combustible.km, km_por_l: cierra.combustible.km_por_l, kwh_100km: null, por_km: cierra.combustible.centavos_por_km } : cierra.electrico ? { km: cierra.electrico.km, km_por_l: null, kwh_100km: cierra.electrico.kwh_100km, por_km: cierra.electrico.centavos_por_km } : null;
  return { carga, version: c.version, fecha: c.d.fecha, energia: c.d.energia, cantidad: c.d.cantidad, costo: costo.centavos, costo_estimado: costo.estimado, kwh_estimados: kwhDeCarga(c.d, r.d).estimado, km: c.d.km, lleno: c.d.lleno, bateria_ini: c.d.bateria_ini, bateria_fin: c.d.bateria_fin, lugar: c.d.lugar, minutos: c.d.minutos, falto: c.d.falto, km_bateria: c.d.km_bateria, nota: c.d.nota, rinde: salida };
}

export function fichaDeTramite(t: Reg<TramiteD>, todos: TramiteD[], hoy: string): FichaDeTramite {
  const ant = pagadoAnterior(t.d, todos.filter((x) => x.id !== t.id));
  return { tramite: t.id, version: t.version, tipo: t.d.tipo, nombre: t.d.nombre, estado: t.d.estado, vence: t.d.vence, dias: diasParaVencer(t.d, hoy), costo: t.d.costo, quien: t.d.quien, nota: t.d.nota, cumplido_el: t.d.cumplido_el, anterior: ant && ant.cumplido_el ? { cumplido_el: ant.cumplido_el, costo: ant.costo } : null };
}

export interface Ficha {
  hoy: string;
  auto: FilaDeAuto;
  mes_pasado: MesSalida;
  servicios: FichaDeServicio[];
  tramites: FichaDeTramite[];
  cargas: FichaDeCarga[];
  gastos: { gasto: string; version: number; fecha: string; que: string; costo: number; km: number | null; nota: string | null }[];
}

/** Los trámites que se ven: lo pendiente y lo que no toca, y el último pagado solo si no hay nada más de ese tipo. */
function visibles(delAuto: Reg<TramiteD>[]): Reg<TramiteD>[] {
  const hay = new Set(delAuto.filter((t) => t.d.estado !== "Pagado").map((t) => `${t.d.tipo}|${t.d.nombre ?? ""}`));
  const ultimos = new Map<string, Reg<TramiteD>>();
  for (const t of delAuto.filter((x) => x.d.estado === "Pagado" && !hay.has(`${x.d.tipo}|${x.d.nombre ?? ""}`))) {
    const k = `${t.d.tipo}|${t.d.nombre ?? ""}`;
    if (!ultimos.has(k) || (t.d.cumplido_el ?? "") > (ultimos.get(k)!.d.cumplido_el ?? "")) ultimos.set(k, t);
  }
  return [...delAuto.filter((t) => t.d.estado !== "Pagado"), ...ultimos.values()];
}

export function calcularFicha(datos: Datos, reg: Reg<AutoD>, hoy: string, recientes = 20): Ficha {
  const mes = hoy.slice(0, 7);
  const b = base(datos);
  const sigue = loQueSigue(b.servicios.filter((s) => b.vivos.has(s.auto)), b.tramites.filter((t) => b.vivos.has(t.auto)), b.lecturasDe, hoy, nombreDeTramite).map((s) => ({ ...s, auto_nombre: b.nombres.get(s.auto)! }));
  const fila = filaDeAuto(datos, reg, hoy, mes, b, sigue, true);
  const pasado = mesSalida(mesDeAuto(reg.d, b.cargas.filter((c) => c.auto === reg.id), b.gastos.filter((g) => g.auto === reg.id), b.servicios.filter((s) => s.auto === reg.id), sumarMeses(`${mes}-01`, -1).slice(0, 7)));
  const propias = datos.cargas.filter((c) => c.d.auto === reg.id);
  const delAuto = datos.tramites.filter((t) => t.d.auto === reg.id);
  const todos = datos.tramites.map((t) => t.d);
  return {
    hoy,
    auto: fila,
    mes_pasado: pasado,
    servicios: datos.servicios
      .filter((s) => s.d.auto === reg.id)
      .map((s: Reg<ServicioD>): FichaDeServicio => ({ servicio: s.id, version: s.version, que: s.d.que, cada_km: s.d.cada_km, cada_meses: s.d.cada_meses, ultimo_fecha: s.d.ultimo_fecha, ultimo_km: s.d.ultimo_km, activo: s.d.activo, nota: s.d.nota, ...(({ siguiente, porque }) => ({ siguiente, porque }))(siguienteServicio(s.d, b.lecturasDe(reg.id), hoy)) })),
    tramites: visibles(delAuto).map((t) => fichaDeTramite(t, todos, hoy)).sort((x, y) => (x.vence ?? "9999").localeCompare(y.vence ?? "9999")),
    cargas: [...propias].sort((x, y) => y.d.fecha.localeCompare(x.d.fecha) || y.id.localeCompare(x.id)).slice(0, recientes).map((c) => fichaDeCarga(datos, reg, c.id, b)),
    gastos: datos.gastos.filter((g) => g.d.auto === reg.id).sort((x, y) => y.d.fecha.localeCompare(x.d.fecha) || y.id.localeCompare(x.id)).slice(0, recientes).map((g) => ({ gasto: g.id, version: g.version, fecha: g.d.fecha, que: g.d.que, costo: g.d.costo, km: g.d.km, nota: g.d.nota })),
  };
}

/** Lo que dice cada carga al anotarla: el rendimiento de su intervalo o, en casa, lo que alcanza. */
export function alAnotarCarga(datos: Datos, reg: Reg<AutoD>, carga: string): { rinde: FichaDeCarga["rinde"]; ignorado: string | null; alcance: { km: number; por_km: number | null } | null } {
  const f = fichaDeCarga(datos, reg, carga);
  const c = datos.cargas.find((x) => x.id === carga)!;
  const alcance = alcanceDeCarga(c.d, reg.d);
  const ignorado = rindeDeCarga(reg.d, datos.cargas.map((x) => x.d), carga).ignorado;
  return { rinde: f.rinde, ignorado: ignorado?.porque ?? null, alcance: alcance ? { km: alcance.km, por_km: alcance.centavos_por_km } : null };
}

const DINERO = new Set(["costo", "energia", "por_km", "energia_por_km", "total", "tarifa_luz"]);
/** Los centavos de un resumen pasan a pesos exactos, como los reciben y devuelven las acciones. */
export function enPesos(valor: unknown, clave = ""): unknown {
  if (Array.isArray(valor)) return valor.map((v) => enPesos(v, clave));
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, enPesos(v, k)]));
  return DINERO.has(clave) && typeof valor === "number" ? centsToPesos(valor) : valor;
}

// ---------- lo que leen los bloques con «resumen» ----------

const columna = (campo: string, etiqueta: string, tipo: "texto" | "dinero" | "fecha" | "numero") => ({ campo, etiqueta, tipo });
type FilaDeTabla = { registro: string; version: number; valores: Record<string, unknown> };
const tabla = (columnas: ReturnType<typeof columna>[], filas: FilaDeTabla[]): SummarySource => ({ tabla: { columnas, filas } });
const cifra = (valor: number | null, formato: "dinero" | "numero" = "numero", moneda?: string): SummarySource => ({ cifra: { valor, formato, ...(moneda ? { moneda } : {}) } });

const cuando = (s: PorHacer): string => {
  if (s.dias !== null && (s.tipo === "tramite" || s.por === "fecha" || !s.estimada)) return s.dias === 0 ? "hoy" : s.dias === 1 ? "mañana" : s.dias < 0 ? `hace ${-s.dias} días` : `en ${s.dias} días`;
  if (s.faltan_km !== null) return s.faltan_km <= 0 ? "ya toca" : `faltan ${s.faltan_km.toLocaleString("es-MX")} km`;
  return "sin fecha";
};
export { cuando };

/** Las cifras y tablas de los tableros, en la moneda principal. Nunca llevan la placa. */
export function paraBloques(r: Resumen): Summaries {
  const m = r.moneda_principal;
  const total = r.mes_total.find((x) => x.moneda === m);
  const autos = r.autos.filter((a) => a.moneda === m);
  const conceptos = new Map<string, number>();
  for (const a of autos) for (const c of a.mes.por_concepto) conceptos.set(c.concepto, (conceptos.get(c.concepto) ?? 0) + c.total);
  const fuentes: Record<string, () => SummarySource> = {
    autos_n: () => cifra(r.autos.length),
    costo_mes: () => cifra(total?.costo ?? 0, "dinero", m),
    energia_mes: () => cifra(total?.energia ?? 0, "dinero", m),
    km_mes: () => cifra(total?.km ?? null),
    por_km_mes: () => cifra(total?.por_km ?? null, "dinero", m),
    sigue_n: () => cifra(r.lo_que_sigue.length),
    por_concepto: () => tabla([columna("nombre", "En qué", "texto"), columna("total", "Gastado", "dinero")], [...conceptos].sort((a, b) => b[1] - a[1]).map(([nombre, t]) => ({ registro: nombre, version: 1, valores: { nombre, total: t, moneda: m } }))),
    por_auto: () => tabla([columna("nombre", "Auto", "texto"), columna("total", "Gastado", "dinero")], autos.map((a) => ({ registro: a.auto, version: a.version, valores: { nombre: a.nombre, total: a.mes.costo, moneda: m } }))),
    lo_que_sigue: () => tabla([columna("texto", "Qué", "texto"), columna("auto", "Auto", "texto"), columna("cuando", "Cuándo", "texto")], r.lo_que_sigue.map((s) => ({ registro: s.id, version: 1, valores: { texto: s.texto, auto: s.auto_nombre, cuando: cuando(s) } }))),
  };
  return (clave) => {
    const f = fuentes[clave];
    if (!f) throw new Error(`Auto no tiene un resumen «${clave}»; los hay: ${Object.keys(fuentes).join(", ")}`);
    return f();
  };
}
