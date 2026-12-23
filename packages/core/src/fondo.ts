// El fondo de ahorro de nómina: lo que el trabajador aporta lo dicen sus recibos y lo que pone la empresa sale del recibo o, si no
// aparece, se estima con la configuración que regía. Puro y sin cifras fijas: ni el porcentaje ni que la empresa iguale están aquí.
// Trabajo lo lee de sus recibos y Finanzas lo lee de los de Trabajo (no pueden importarse entre sí), así que la cuenta vive aquí.
// Todo en centavos.

export interface ConfigDeFondo {
  desde: string;
  hasta: string | null;
  porcentaje_trabajador: number | null;
  empresa_iguala: boolean;
  porcentaje_empresa: number | null;
  /** Lo máximo que se estima de la empresa en un año; null, sin tope. */
  tope_anual: number | null;
  entrega_mes: number | null;
  entrega_dia: number | null;
}
export interface ReciboDeFondo {
  recibo: string;
  fecha_pago: string;
  trabajador: number;
  /** Lo que el recibo dice que puso la empresa; 0 si no aparece. */
  empresa: number;
}
export interface EntregaDeFondo {
  fecha: string;
  monto: number;
}

/** Los renglones de un recibo que cuentan para el fondo: el grupo de la línea o, sin él, el de su tipo en el catálogo. */
export function recibosDeFondo(
  recibos: { id: string; fecha_pago: string }[],
  conceptos: { recibo: string; clase: string; tipo: string; grupo: string | null; importe: number }[],
  tipos: { clase: string; clave: string; grupo: string | null }[],
): ReciboDeFondo[] {
  const grupoDe = new Map(tipos.map((t) => [`${t.clase}|${t.clave}`, t.grupo]));
  const porRecibo = new Map<string, { trabajador: number; empresa: number }>();
  for (const c of conceptos) {
    if ((c.grupo ?? grupoDe.get(`${c.clase}|${c.tipo}`) ?? null) !== "ahorro") continue;
    const suma = porRecibo.get(c.recibo) ?? { trabajador: 0, empresa: 0 };
    if (c.clase === "deduccion") suma.trabajador += c.importe;
    else suma.empresa += c.importe;
    porRecibo.set(c.recibo, suma);
  }
  return recibos.flatMap((r) => {
    const s = porRecibo.get(r.id);
    return s && (s.trabajador > 0 || s.empresa > 0) ? [{ recibo: r.id, fecha_pago: r.fecha_pago, ...s }] : [];
  });
}

export interface AporteDeFondo {
  recibo: string;
  fecha: string;
  trabajador: number;
  empresa: number;
  empresa_estimada: boolean;
}
export interface EntregaLeida {
  fecha: string;
  /** Lo que se recibió. */
  monto: number;
  /** Lo que el fondo llevaba a esa fecha según los recibos (y la estimación de la empresa). */
  saldo: number;
  /** Lo recibido menos lo que llevaba: positivo, la empresa puso más de lo estimado (o hubo intereses). */
  diferencia: number;
  estimado: boolean;
}
export interface Pendiente {
  trabajador: number;
  empresa_real: number;
  empresa_estimada: number;
  total: number;
  recibos: number;
  desde: string | null;
}
export interface FondoPorAnio {
  anio: number;
  trabajador: number;
  empresa_real: number;
  empresa_estimada: number;
}
export interface LecturaDeFondo {
  aportes: AporteDeFondo[];
  /** Lo que el fondo lleva hoy, sin lo ya entregado. */
  pendiente: Pendiente;
  por_anio: FondoPorAnio[];
  entregas: EntregaLeida[];
  /** Cada aportación suma y cada entrega resta lo que el fondo llevaba: es lo que Finanzas pone en la cuenta del fondo. */
  flujos: { fecha: string; monto: number }[];
  proxima_entrega: { fecha: string | null; mes: number; dia: number | null; en_dias: number | null } | null;
  avisos: string[];
}

const dias = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
const ultimoDia = (anio: number, mes: number) => new Date(Date.UTC(anio, mes, 0)).getUTCDate();
const iso = (anio: number, mes: number, dia: number) => `${String(anio).padStart(4, "0")}-${String(mes).padStart(2, "0")}-${String(Math.min(dia, ultimoDia(anio, mes))).padStart(2, "0")}`;

/** monto × num ÷ den, redondeado a medio hacia arriba y sin perder centavos en cifras grandes. */
export function proporcion(monto: number, num: number, den: number): number {
  const n = BigInt(Math.round(num * 10_000));
  const d = BigInt(Math.round(den * 10_000));
  return Number((BigInt(monto) * n * 2n + d) / (d * 2n));
}

/** La configuración que regía ese día; si dos se encimaran, la que empezó después. */
export const configEn = (configs: ConfigDeFondo[], fecha: string): ConfigDeFondo | null =>
  configs.filter((c) => c.desde <= fecha && (c.hasta === null || c.hasta >= fecha)).sort((a, b) => (a.desde < b.desde ? 1 : -1))[0] ?? null;

/** Lo que la empresa pondría en un recibo: lo mismo que el trabajador si iguala, o su porcentaje sobre la misma base que el del trabajador. */
function estimarEmpresa(cfg: ConfigDeFondo, trabajador: number): number | null {
  if (cfg.empresa_iguala) return trabajador;
  if (cfg.porcentaje_empresa !== null && cfg.porcentaje_trabajador !== null && cfg.porcentaje_trabajador > 0) return proporcion(trabajador, cfg.porcentaje_empresa, cfg.porcentaje_trabajador);
  return null;
}

export function leerFondo(entrada: { configs: ConfigDeFondo[]; recibos: ReciboDeFondo[]; entregas: EntregaDeFondo[]; hoy: string }): LecturaDeFondo {
  const { configs, entregas, hoy } = entrada;
  const avisos: string[] = [];
  const orden = [...entrada.recibos].sort((a, b) => (a.fecha_pago === b.fecha_pago ? (a.recibo < b.recibo ? -1 : 1) : a.fecha_pago < b.fecha_pago ? -1 : 1));
  const poneEmpresa = new Map<number, number>();
  let sinConfig = 0;
  let sinBase = 0;
  const aportes: AporteDeFondo[] = orden.map((r) => {
    const anio = Number(r.fecha_pago.slice(0, 4));
    if (r.empresa > 0) {
      poneEmpresa.set(anio, (poneEmpresa.get(anio) ?? 0) + r.empresa);
      return { recibo: r.recibo, fecha: r.fecha_pago, trabajador: r.trabajador, empresa: r.empresa, empresa_estimada: false };
    }
    const cfg = configEn(configs, r.fecha_pago);
    if (!cfg) {
      sinConfig++;
      return { recibo: r.recibo, fecha: r.fecha_pago, trabajador: r.trabajador, empresa: 0, empresa_estimada: false };
    }
    let est = estimarEmpresa(cfg, r.trabajador);
    if (est === null) {
      if (cfg.empresa_iguala === false && cfg.porcentaje_empresa !== null) sinBase++;
      est = 0;
    }
    if (cfg.tope_anual !== null) est = Math.max(0, Math.min(est, cfg.tope_anual - (poneEmpresa.get(anio) ?? 0)));
    poneEmpresa.set(anio, (poneEmpresa.get(anio) ?? 0) + est);
    return { recibo: r.recibo, fecha: r.fecha_pago, trabajador: r.trabajador, empresa: est, empresa_estimada: est > 0 };
  });
  if (sinConfig) avisos.push(`${sinConfig} ${sinConfig === 1 ? "recibo con ahorro no tiene" : "recibos con ahorro no tienen"} una configuración del fondo vigente ese día: lo de la empresa no se estima (defínela con «definir_fondo_de_ahorro»).`);
  if (sinBase) avisos.push("la empresa pone un porcentaje pero el del trabajador no está definido: no se puede estimar lo de la empresa sin saber sobre qué base.");

  const entregasOrdenadas = [...entregas].sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
  // cada aportación pertenece a la primera entrega que llega en su fecha o después
  const tocaA = (fecha: string) => entregasOrdenadas.findIndex((e) => e.fecha >= fecha);
  const entregasLeidas: EntregaLeida[] = entregasOrdenadas.map((e, i) => {
    const suyas = aportes.filter((a) => tocaA(a.fecha) === i);
    const saldo = suyas.reduce((x, a) => x + a.trabajador + a.empresa, 0);
    return { fecha: e.fecha, monto: e.monto, saldo, diferencia: e.monto - saldo, estimado: suyas.some((a) => a.empresa_estimada) };
  });

  const entregada = (fecha: string) => {
    const i = tocaA(fecha);
    return i >= 0 && entregasOrdenadas[i]!.fecha <= hoy;
  };
  const vivos = aportes.filter((a) => a.fecha <= hoy && !entregada(a.fecha));
  const pendiente: Pendiente = {
    trabajador: vivos.reduce((x, a) => x + a.trabajador, 0),
    empresa_real: vivos.filter((a) => !a.empresa_estimada).reduce((x, a) => x + a.empresa, 0),
    empresa_estimada: vivos.filter((a) => a.empresa_estimada).reduce((x, a) => x + a.empresa, 0),
    total: 0,
    recibos: vivos.length,
    desde: vivos[0]?.fecha ?? null,
  };
  pendiente.total = pendiente.trabajador + pendiente.empresa_real + pendiente.empresa_estimada;

  const anios = new Map<number, FondoPorAnio>();
  for (const a of aportes) {
    const anio = Number(a.fecha.slice(0, 4));
    const fila = anios.get(anio) ?? { anio, trabajador: 0, empresa_real: 0, empresa_estimada: 0 };
    fila.trabajador += a.trabajador;
    if (a.empresa_estimada) fila.empresa_estimada += a.empresa;
    else fila.empresa_real += a.empresa;
    anios.set(anio, fila);
  }

  const flujos = [
    ...aportes.map((a) => ({ fecha: a.fecha, monto: a.trabajador + a.empresa })),
    ...entregasLeidas.filter((e) => e.saldo > 0).map((e) => ({ fecha: e.fecha, monto: -e.saldo })),
  ].filter((f) => f.monto !== 0).sort((a, b) => (a.fecha === b.fecha ? a.monto - b.monto : a.fecha < b.fecha ? -1 : 1));

  // la fecha de entrega es dato del que está vigente hoy (o del último que empezó); si ya hubo una entrega ese año, la siguiente es la del año que viene
  const cfgHoy = configEn(configs, hoy) ?? [...configs].filter((c) => c.desde <= hoy).sort((a, b) => (a.desde < b.desde ? 1 : -1))[0] ?? null;
  let proxima: LecturaDeFondo["proxima_entrega"] = null;
  if (cfgHoy && cfgHoy.entrega_mes !== null && (cfgHoy.hasta === null || cfgHoy.hasta >= hoy)) {
    const anioHoy = Number(hoy.slice(0, 4));
    const yaEste = (anio: number) => entregasOrdenadas.some((e) => Number(e.fecha.slice(0, 4)) === anio);
    let anio = anioHoy;
    if (cfgHoy.entrega_dia !== null && iso(anio, cfgHoy.entrega_mes, cfgHoy.entrega_dia) < hoy) anio++;
    else if (cfgHoy.entrega_dia === null && cfgHoy.entrega_mes < Number(hoy.slice(5, 7))) anio++;
    if (yaEste(anio)) anio++;
    const fecha = cfgHoy.entrega_dia === null ? null : iso(anio, cfgHoy.entrega_mes, cfgHoy.entrega_dia);
    proxima = { fecha, mes: cfgHoy.entrega_mes, dia: cfgHoy.entrega_dia, en_dias: fecha === null ? null : dias(fecha, hoy) };
  }

  return { aportes, pendiente, por_anio: [...anios.values()].sort((a, b) => b.anio - a.anio), entregas: entregasLeidas, flujos, proxima_entrega: proxima, avisos };
}
