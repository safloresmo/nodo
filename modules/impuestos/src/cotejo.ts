// El cotejo con el SAT: lo que Nodo tiene (recibos de Trabajo y deducciones de Impuestos) frente a lo que la persona trajo del SAT
// (comprobantes en XML o los totales del visor escritos a mano). Todo aquí es puro: recibe lo leído y devuelve lo que se pinta.
// Dinero en centavos. Nunca se adivina entre dos candidatos iguales: sin su folio fiscal se dice que no se pueden emparejar.

export type EstadoDeRecibo = "cuadra" | "falta_en_sat" | "no_dicen_lo_mismo" | "falta_en_nodo" | "aun" | "sin_emparejar";
export type EstadoDeFactura = "cuadra" | "sin_clasificar" | "efectivo" | "falta_en_nodo" | "falta_en_sat" | "no_dicen_lo_mismo" | "nota_de_credito";

export interface ReciboNodo {
  id: string;
  version: number;
  fecha: string;
  folio: string | null;
  ganado: number;
  retenido: number;
  moneda: string;
  empleo: string;
}
export interface Comprobante {
  uuid: string;
  fecha: string;
  tipo: "N" | "I" | "E";
  monto: number;
  gravado: number | null;
  exento: number | null;
  isr_retenido: number | null;
  uso_cfdi: string | null;
  forma_pago: string | null;
  emisor: string | null;
  moneda: string;
}
export interface Carga {
  ejercicio: number;
  via: "xml" | "totales";
  corte: string;
  recibos: number | null;
  ganado: number | null;
  retenido: number | null;
  traido: string;
}
export interface DeduccionNodo {
  id: string;
  concepto: string;
  monto: number;
  fecha: string;
  comprobante: string | null;
}
export interface NotaDeCotejo {
  id: string;
  version: number;
  clave: string;
  estado: "pedido" | "entendido" | "arreglado" | "confirmado";
  /** El estado del renglón cuando se anotó: si el renglón cambia, la nota ya no aplica. */
  sobre: string | null;
  fecha: string;
  etiqueta: string | null;
  detalle: string | null;
  monto: number | null;
}
export interface Entrada {
  ejercicio: number;
  hoy: string;
  recibos: ReciboNodo[];
  comprobantes: Comprobante[];
  cargas: Carga[];
  deducciones: DeduccionNodo[];
  notas: NotaDeCotejo[];
}

export interface ItemDeRecibo {
  clave: string;
  estado: EstadoDeRecibo;
  fecha: string;
  recibo: string | null;
  version: number | null;
  folio_sat: string | null;
  folio_nodo: string | null;
  empleo: string | null;
  ganado_nodo: number | null;
  ganado_sat: number | null;
  isr_nodo: number | null;
  isr_sat: number | null;
  /** Lo retenido según Nodo menos lo del SAT (o, si solo difiere lo ganado, la diferencia de lo ganado). */
  diferencia: number;
  difiere: ("ganado" | "retenido" | "folio")[];
  /** Por qué es «aún»: el pago es futuro o es posterior al corte del SAT. */
  motivo: "futuro" | "despues_del_corte" | null;
  /** Cuántos candidatos iguales hay (solo en «sin_emparejar»). */
  candidatos: number;
  /** En «falta_en_sat»: la persona ya buscó el recibo en el visor y confirmó que tampoco está. Antes solo se sabe que no está entre sus archivos. */
  confirmado: boolean;
  /** Cuadra sin XML: los totales del visor, escritos a mano, coinciden con los de Nodo. */
  sin_xml: boolean;
  nota: { estado: "pedido" | "entendido"; fecha: string } | null;
}
export interface ItemDeFactura {
  clave: string;
  estado: EstadoDeFactura;
  fecha: string;
  concepto: string;
  /** Con signo: una nota de crédito resta. */
  monto: number;
  monto_sat: number | null;
  deduccion: string | null;
  uuid: string | null;
  uso_cfdi: string | null;
  emisor: string | null;
  explica: string;
  fundamento: string | null;
  nota: { estado: "pedido" | "entendido"; fecha: string } | null;
}
export interface Arreglado {
  clave: string;
  etiqueta: string;
  detalle: string;
  fecha: string;
  monto: number | null;
}
export interface Totales {
  recibos: number;
  ganado: number;
  retenido: number;
}
/** «faltan_en_archivos»: con XML, Nodo solo sabe qué archivos se trajeron, no qué hay en el SAT; lo que falta se busca primero en el visor. */
export type Titular = "sin_datos" | "cuadra" | "sat_retuvo_menos" | "faltan_en_archivos" | "sat_retuvo_mas" | "revisar" | "solo_totales";

export interface VistaCotejo {
  ejercicio: number;
  hoy: string;
  hay_datos: boolean;
  titular: Titular;
  /** Lo que Nodo tiene del ejercicio hasta hoy (en pesos mexicanos). */
  nodo: Totales;
  /** Lo que dice el SAT: los totales escritos si los hay y, si no, la suma de los comprobantes. */
  sat: (Totales & { corte: string | null; de: "totales" | "comprobantes" }) | null;
  /** Retenido según Nodo menos retenido según el SAT, de lo que se puede comparar (hasta el corte). */
  diferencia_retenido: number;
  comparados: { nodo: Totales; sat: Totales; corte: string } | null;
  recibos: ItemDeRecibo[];
  cuadran: { recibos: number; de: number; facturas: number; facturas_de: number };
  facturas: ItemDeFactura[];
  hay_facturas_del_sat: boolean;
  arreglados: Arreglado[];
  otra_moneda: number;
  avisos: string[];
}

const USOS_PERSONALES = /^D(0[1-9]|10)$/;
const USOS_DE_SALUD = /^D0[12]$/;
const UUID_EN_TEXTO = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export const FUNDAMENTO_SALUD = "Ley del ISR, artículo 151, fracción I";
export const FUNDAMENTO_USO = "SAT, guía de llenado del ejercicio 2025, apartado 2.3";

function notaVigente(notas: NotaDeCotejo[], clave: string, estado: string): ItemDeRecibo["nota"] {
  const n = notas.find((x) => x.clave === clave && (x.estado === "pedido" || x.estado === "entendido") && x.sobre === estado);
  return n ? { estado: n.estado as "pedido" | "entendido", fecha: n.fecha } : null;
}
const confirmadoDe = (notas: NotaDeCotejo[], clave: string): boolean => notas.some((x) => x.clave === clave && x.estado === "confirmado" && x.sobre === "falta_en_sat");

export function compararRecibos(e: Entrada, otra: { n: number }): ItemDeRecibo[] {
  const ej = String(e.ejercicio);
  const cargas = e.cargas.filter((c) => c.ejercicio === e.ejercicio);
  const corte = cargas.reduce<string | null>((m, c) => (m === null || c.corte > m ? c.corte : m), null);
  const nodo = e.recibos.filter((r) => r.fecha.startsWith(ej)).filter((r) => (r.moneda === "MXN" ? true : (otra.n++, false)));
  const vistos = new Set<string>();
  const sat = e.comprobantes.filter((c) => c.tipo === "N" && c.fecha.startsWith(ej)).filter((c) => (vistos.has(c.uuid) ? false : (vistos.add(c.uuid), true))).filter((c) => (c.moneda === "MXN" ? true : (otra.n++, false)));
  if (!sat.length) return [];

  const isr = (c: Comprobante) => c.isr_retenido ?? 0;
  const pares: { r: ReciboNodo; c: Comprobante; folio: boolean }[] = [];
  const recibosLibres = new Set(nodo.map((r) => r.id));
  const satLibres = new Set(sat.map((c) => c.uuid));
  const aparea = (r: ReciboNodo, c: Comprobante, folio: boolean) => {
    pares.push({ r, c, folio });
    recibosLibres.delete(r.id);
    satLibres.delete(c.uuid);
  };

  // 1. por folio fiscal
  const porUuid = new Map(sat.map((c) => [c.uuid, c]));
  for (const r of nodo) {
    const c = r.folio ? porUuid.get(r.folio.toLowerCase()) : undefined;
    if (c && satLibres.has(c.uuid)) aparea(r, c, true);
  }

  // 2. por fecha de pago y montos, solo si el candidato es único de los dos lados
  const libres = () => ({ r: nodo.filter((x) => recibosLibres.has(x.id)), c: sat.filter((x) => satLibres.has(x.uuid)) });
  const unicos = (llave: (x: { fecha: string; ganado: number; isr: number }) => string, aceptar: (r: ReciboNodo, c: Comprobante) => boolean) => {
    const { r: rs, c: cs } = libres();
    const rr = new Map<string, ReciboNodo[]>();
    const cc = new Map<string, Comprobante[]>();
    for (const r of rs) rr.set(llave({ fecha: r.fecha, ganado: r.ganado, isr: r.retenido }), [...(rr.get(llave({ fecha: r.fecha, ganado: r.ganado, isr: r.retenido })) ?? []), r]);
    for (const c of cs) cc.set(llave({ fecha: c.fecha, ganado: c.monto, isr: isr(c) }), [...(cc.get(llave({ fecha: c.fecha, ganado: c.monto, isr: isr(c) })) ?? []), c]);
    for (const [k, a] of rr) {
      const b = cc.get(k);
      if (a.length === 1 && b?.length === 1 && aceptar(a[0]!, b[0]!)) aparea(a[0]!, b[0]!, false);
    }
  };
  unicos((x) => `${x.fecha}|${x.ganado}|${x.isr}`, () => true);
  // lo mismo de ganado y distinto de retenido (o al revés): solo si ese día no queda otro candidato de ningún lado
  unicos(
    (x) => x.fecha,
    (r, c) => r.ganado === c.monto || r.retenido === isr(c),
  );

  const items: ItemDeRecibo[] = [];
  const nota = (clave: string, estado: string) => notaVigente(e.notas, clave, estado);
  for (const { r, c, folio } of pares) {
    const difiere: ItemDeRecibo["difiere"] = [];
    if (r.ganado !== c.monto) difiere.push("ganado");
    if (r.retenido !== isr(c)) difiere.push("retenido");
    if (!folio && r.folio && r.folio.toLowerCase() !== c.uuid) difiere.push("folio");
    const estado: EstadoDeRecibo = difiere.length ? "no_dicen_lo_mismo" : "cuadra";
    const clave = `r:${r.id}`;
    items.push({ clave, estado, fecha: r.fecha, recibo: r.id, version: r.version, folio_sat: c.uuid, folio_nodo: r.folio, empleo: r.empleo, ganado_nodo: r.ganado, ganado_sat: c.monto, isr_nodo: r.retenido, isr_sat: isr(c), diferencia: r.retenido !== isr(c) ? r.retenido - isr(c) : r.ganado - c.monto, difiere, motivo: null, candidatos: 0, confirmado: false, sin_xml: false, nota: estado === "cuadra" ? null : nota(clave, estado) });
  }

  // lo que queda: los de un día con varios candidatos iguales no se emparejan; el resto, o falta o aún
  const { r: sobrantes, c: sobranSat } = libres();
  const cuantos = (fecha: string) => ({ r: sobrantes.filter((x) => x.fecha === fecha).length, c: sobranSat.filter((x) => x.fecha === fecha).length });
  const fechasConAmbos = new Set(sobrantes.map((r) => r.fecha).filter((f) => cuantos(f).c >= 1 && (cuantos(f).r > 1 || cuantos(f).c > 1)));
  for (const r of sobrantes) {
    const clave = `r:${r.id}`;
    const base = { clave, fecha: r.fecha, recibo: r.id, version: r.version, folio_sat: null, folio_nodo: r.folio, empleo: r.empleo, ganado_nodo: r.ganado, ganado_sat: null, isr_nodo: r.retenido, isr_sat: null, difiere: [] as ItemDeRecibo["difiere"] };
    if (fechasConAmbos.has(r.fecha)) {
      const candidatos = sobranSat.filter((c) => c.fecha === r.fecha).length;
      items.push({ ...base, estado: "sin_emparejar", diferencia: 0, motivo: null, candidatos, confirmado: false, sin_xml: false, nota: nota(clave, "sin_emparejar") });
      continue;
    }
    const motivo = r.fecha > e.hoy ? "futuro" : corte !== null && r.fecha > corte ? "despues_del_corte" : null;
    const estado: EstadoDeRecibo = motivo ? "aun" : "falta_en_sat";
    items.push({ ...base, estado, diferencia: r.retenido, motivo, candidatos: 0, confirmado: estado === "falta_en_sat" && confirmadoDe(e.notas, clave), sin_xml: false, nota: estado === "falta_en_sat" ? nota(clave, estado) : null });
  }
  for (const c of sobranSat) {
    if (fechasConAmbos.has(c.fecha)) continue;
    const clave = `s:${c.uuid}`;
    items.push({ clave, estado: "falta_en_nodo", fecha: c.fecha, recibo: null, version: null, folio_sat: c.uuid, folio_nodo: null, empleo: null, ganado_nodo: null, ganado_sat: c.monto, isr_nodo: null, isr_sat: isr(c), diferencia: -isr(c), difiere: [], motivo: null, candidatos: 0, confirmado: false, sin_xml: false, nota: nota(clave, "falta_en_nodo") });
  }
  // si los totales del visor, escritos a mano, coinciden con los de Nodo hasta su corte, un recibo sin XML no es un pendiente
  const totales = cargas.filter((c) => c.via === "totales").sort((a, b) => (a.traido < b.traido ? 1 : -1))[0];
  if (totales && totales.recibos !== null) {
    const hasta = nodo.filter((r) => r.fecha <= totales.corte);
    if (hasta.length === totales.recibos && sum(hasta.map((r) => r.ganado)) === totales.ganado && sum(hasta.map((r) => r.retenido)) === totales.retenido) {
      for (const i of items) if (i.estado === "falta_en_sat" && i.fecha <= totales.corte) Object.assign(i, { estado: "cuadra" as const, sin_xml: true, nota: null, confirmado: false });
    }
  }
  return items.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.clave < b.clave ? -1 : 1));
}

export function compararFacturas(e: Entrada, otra: { n: number }): ItemDeFactura[] {
  const ej = String(e.ejercicio);
  const vistos = new Set<string>();
  const comps = e.comprobantes.filter((c) => c.tipo !== "N" && c.fecha.startsWith(ej)).filter((c) => (vistos.has(c.uuid) ? false : (vistos.add(c.uuid), true))).filter((c) => (c.moneda === "MXN" ? true : (otra.n++, false)));
  if (!comps.length) return [];
  const deds = e.deducciones.filter((d) => d.fecha.startsWith(ej));
  const nota = (clave: string, estado: string) => notaVigente(e.notas, clave, estado);

  const pareja = new Map<string, DeduccionNodo>(); // uuid -> deducción
  const dedUsadas = new Set<string>();
  const facturas = comps.filter((c) => c.tipo === "I");
  const dePorUuid = new Map(facturas.map((c) => [c.uuid, c]));
  for (const d of deds) {
    const u = d.comprobante?.match(UUID_EN_TEXTO)?.[0]?.toLowerCase();
    const c = u ? dePorUuid.get(u) : undefined;
    if (c && !pareja.has(c.uuid)) {
      pareja.set(c.uuid, d);
      dedUsadas.add(d.id);
    }
  }
  const llave = (fecha: string, monto: number) => `${fecha}|${monto}`;
  const dd = new Map<string, DeduccionNodo[]>();
  const cc = new Map<string, Comprobante[]>();
  for (const d of deds.filter((x) => !dedUsadas.has(x.id))) dd.set(llave(d.fecha, d.monto), [...(dd.get(llave(d.fecha, d.monto)) ?? []), d]);
  for (const c of facturas.filter((x) => !pareja.has(x.uuid))) cc.set(llave(c.fecha, c.monto), [...(cc.get(llave(c.fecha, c.monto)) ?? []), c]);
  for (const [k, a] of dd) {
    const b = cc.get(k);
    if (a.length === 1 && b?.length === 1) {
      pareja.set(b[0]!.uuid, a[0]!);
      dedUsadas.add(a[0]!.id);
    }
  }

  const items: ItemDeFactura[] = [];
  for (const c of comps) {
    if (c.tipo === "E") {
      const clave = `f:${c.uuid}`;
      items.push({ clave, estado: "nota_de_credito", fecha: c.fecha, concepto: `Nota de crédito${c.emisor ? ` de ${c.emisor}` : ""}`, monto: -c.monto, monto_sat: -c.monto, deduccion: null, uuid: c.uuid, uso_cfdi: c.uso_cfdi, emisor: c.emisor, explica: "El emisor te devolvió o descontó algo. Revisa si baja lo que deduces de la factura original.", fundamento: null, nota: nota(clave, "nota_de_credito") });
      continue;
    }
    const d = pareja.get(c.uuid) ?? null;
    const clave = d ? `d:${d.id}` : `f:${c.uuid}`;
    const sinClasificar = c.uso_cfdi === null || !USOS_PERSONALES.test(c.uso_cfdi);
    const efectivo = c.forma_pago === "01" && c.uso_cfdi !== null && USOS_DE_SALUD.test(c.uso_cfdi);
    let estado: EstadoDeFactura;
    let explica: string;
    let fundamento: string | null = null;
    if (efectivo) {
      estado = "efectivo";
      explica = `${d ? "La tienes registrada, pero la" : "El SAT la tiene y tú no. La"} pagaste en efectivo y para gastos de salud la ley pide tarjeta, transferencia o cheque: no se suma sola. Si no fue así, corrígelo con quien te la expidió.`;
      fundamento = FUNDAMENTO_SALUD;
    } else if (sinClasificar) {
      estado = "sin_clasificar";
      explica = `Su uso del CFDI (${c.uso_cfdi ?? "sin uso"}) no es de deducción personal (D01 a D10). Puedes pedir que la cambien o reclasificarla en tu declaración; decides tú si es deducible.`;
      fundamento = FUNDAMENTO_USO;
    } else if (d && d.monto !== c.monto) {
      estado = "no_dicen_lo_mismo";
      explica = "Tu deducción y la factura traen montos distintos. Puede ser a propósito (solo cuenta una parte); si no, revisa cuál es el correcto.";
    } else if (d) {
      estado = "cuadra";
      explica = "La tienen los dos.";
    } else {
      estado = "falta_en_nodo";
      explica = "El SAT la tiene y tú no la has registrado como deducción. Decides tú si la registras.";
    }
    items.push({ clave, estado, fecha: c.fecha, concepto: d?.concepto ?? (c.emisor ? `Factura de ${c.emisor}` : "Factura"), monto: c.monto, monto_sat: c.monto, deduccion: d?.id ?? null, uuid: c.uuid, uso_cfdi: c.uso_cfdi, emisor: c.emisor, explica, fundamento, nota: estado === "cuadra" ? null : nota(clave, estado) });
  }
  for (const d of deds.filter((x) => !dedUsadas.has(x.id))) {
    const clave = `d:${d.id}`;
    items.push({ clave, estado: "falta_en_sat", fecha: d.fecha, concepto: d.concepto, monto: d.monto, monto_sat: null, deduccion: d.id, uuid: null, uso_cfdi: null, emisor: null, explica: "Tú la tienes y entre lo que trajiste del SAT no está. Quizá no bajaste esa factura, o no está timbrada.", fundamento: null, nota: nota(clave, "falta_en_sat") });
  }
  return items.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.clave < b.clave ? -1 : 1));
}

const totalesDe = (rs: ReciboNodo[]): Totales => ({ recibos: rs.length, ganado: sum(rs.map((r) => r.ganado)), retenido: sum(rs.map((r) => r.retenido)) });

export function compararCotejo(e: Entrada): VistaCotejo {
  const ej = String(e.ejercicio);
  const otra = { n: 0 };
  const avisos: string[] = [];
  const cargas = e.cargas.filter((c) => c.ejercicio === e.ejercicio);
  const totales = cargas.filter((c) => c.via === "totales").sort((a, b) => (a.traido < b.traido ? 1 : -1))[0] ?? null;
  const nodoMxn = e.recibos.filter((r) => r.fecha.startsWith(ej) && r.fecha <= e.hoy && r.moneda === "MXN");
  const nodo = totalesDe(nodoMxn);
  const recibos = compararRecibos(e, otra);
  const facturas = compararFacturas({ ...e, comprobantes: e.comprobantes }, otra);
  const deNomina = [...new Map(e.comprobantes.filter((c) => c.tipo === "N" && c.fecha.startsWith(ej) && c.moneda === "MXN").map((c) => [c.uuid, c])).values()];
  const hayFacturasDelSat = e.comprobantes.some((c) => c.tipo !== "N" && c.fecha.startsWith(ej));
  const corteXml = cargas.filter((c) => c.via === "xml").reduce<string | null>((m, c) => (m === null || c.corte > m ? c.corte : m), null);

  let sat: VistaCotejo["sat"] = null;
  if (totales) sat = { recibos: totales.recibos ?? 0, ganado: totales.ganado ?? 0, retenido: totales.retenido ?? 0, corte: totales.corte, de: "totales" };
  else if (deNomina.length) sat = { recibos: deNomina.length, ganado: sum(deNomina.map((c) => c.monto)), retenido: sum(deNomina.map((c) => c.isr_retenido ?? 0)), corte: corteXml, de: "comprobantes" };

  // lo comparable: lo que Nodo tiene hasta el corte, contra lo del SAT
  let comparados: VistaCotejo["comparados"] = null;
  if (sat?.corte) {
    const hasta = nodoMxn.filter((r) => r.fecha <= sat!.corte!);
    comparados = { nodo: totalesDe(hasta), sat: { recibos: sat.recibos, ganado: sat.ganado, retenido: sat.retenido }, corte: sat.corte };
  }
  const diferencia_retenido = comparados ? comparados.nodo.retenido - comparados.sat.retenido : 0;

  const pendientes = recibos.filter((i) => i.estado !== "cuadra" && i.estado !== "aun");
  const hay_datos = sat !== null || hayFacturasDelSat;
  let titular: Titular;
  if (!hay_datos) titular = "sin_datos";
  else if (!recibos.length && totales) {
    const distinto = comparados && (comparados.nodo.recibos !== comparados.sat.recibos || comparados.nodo.ganado !== comparados.sat.ganado || comparados.nodo.retenido !== comparados.sat.retenido);
    titular = distinto ? (diferencia_retenido > 0 ? "sat_retuvo_menos" : diferencia_retenido < 0 ? "sat_retuvo_mas" : "revisar") : "solo_totales";
  } else if (pendientes.length || facturas.some((f) => !["cuadra", "nota_de_credito"].includes(f.estado))) {
    // con XML solo se sabe qué archivos se trajeron: lo que falta se confirma en el visor antes de decir que el SAT no lo tiene
    const sinConfirmar = sat?.de === "comprobantes" && recibos.some((i) => i.estado === "falta_en_sat" && !i.confirmado);
    titular = diferencia_retenido > 0 ? (sinConfirmar ? "faltan_en_archivos" : "sat_retuvo_menos") : diferencia_retenido < 0 ? "sat_retuvo_mas" : "revisar";
  }
  else titular = "cuadra";
  if (titular === "solo_totales") titular = "cuadra";

  // «lo que se arregló» solo cuenta lo que hoy cuadra: si el recibo vuelve a cambiar, ya no se presume arreglado
  const hoyCuadran = new Set([...recibos, ...facturas].filter((i) => i.estado === "cuadra").map((i) => i.clave));
  const arreglados: Arreglado[] = e.notas
    .filter((n) => n.estado === "arreglado" && hoyCuadran.has(n.clave))
    .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0))
    .map((n) => ({ clave: n.clave, etiqueta: n.etiqueta ?? "", detalle: n.detalle ?? "", fecha: n.fecha, monto: n.monto }));

  if (otra.n) avisos.push(`${otra.n} ${otra.n === 1 ? "comprobante o recibo está en otra moneda y no se compara" : "comprobantes o recibos están en otra moneda y no se comparan"}`);
  if (sat && !recibos.length && totales) avisos.push("Escribiste solo los totales: se comparan los totales, no cada recibo. Para ver recibo por recibo, trae sus XML.");
  const repetidos = e.recibos.filter((r) => r.folio).map((r) => r.folio!.toLowerCase());
  if (new Set(repetidos).size < repetidos.length) avisos.push("Dos recibos de Trabajo traen el mismo folio fiscal: revísalos, uno puede estar repetido.");

  const cuadranR = recibos.filter((i) => i.estado === "cuadra").length;
  const facturasEvaluadas = facturas.filter((f) => f.estado !== "nota_de_credito");
  return {
    ejercicio: e.ejercicio,
    hoy: e.hoy,
    hay_datos,
    titular,
    nodo,
    sat,
    diferencia_retenido,
    comparados,
    recibos,
    cuadran: { recibos: cuadranR, de: recibos.length, facturas: facturasEvaluadas.filter((f) => f.estado === "cuadra").length, facturas_de: facturasEvaluadas.length },
    facturas,
    hay_facturas_del_sat: hayFacturasDelSat,
    arreglados,
    otra_moneda: otra.n,
    avisos,
  };
}

/** Lo que cambió entre dos vistas: renglones que no cuadraban y ahora sí. Se guardan como «lo que se arregló», con su fecha. */
export function arreglosEntre(antes: VistaCotejo, despues: VistaCotejo): { clave: string; etiqueta: string; detalle: string; monto: number | null }[] {
  const ahora = new Map<string, string>([...despues.recibos.map((i) => [i.clave, i.estado] as const), ...despues.facturas.map((i) => [i.clave, i.estado] as const)]);
  const salida: { clave: string; etiqueta: string; detalle: string; monto: number | null }[] = [];
  for (const i of antes.recibos) {
    if (i.estado === "cuadra" || ahora.get(i.clave) !== "cuadra") continue;
    salida.push({ clave: i.clave, etiqueta: `Recibo del ${i.fecha}`, detalle: i.estado === "no_dicen_lo_mismo" ? "Ya cuadra" : "Ya aparece", monto: i.isr_nodo ?? i.isr_sat });
  }
  for (const i of antes.facturas) {
    if (i.estado === "cuadra" || i.estado === "nota_de_credito" || ahora.get(i.clave) !== "cuadra") continue;
    salida.push({ clave: i.clave, etiqueta: i.concepto, detalle: i.estado === "sin_clasificar" ? "Ya cuenta" : i.estado === "no_dicen_lo_mismo" ? "Ya cuadra" : "Ya aparece", monto: i.monto });
  }
  return salida;
}

export interface PendienteDelCotejo {
  clave: string;
  titulo: string;
  detalle: string;
  /** «revisar»: algo no cuadra y nadie lo ha atendido; «traer»: falta traer su XML o buscarlo en el visor; «esperando»: ya lo pediste; «info»: no se ha comparado. */
  tipo: "revisar" | "traer" | "esperando" | "info";
}
/** Lo que el cotejo deja pendiente antes de enviar la declaración. Lo ya entendido no cuenta. */
export function pendientesDelCotejo(v: VistaCotejo): { firmeza: "sin_cotejo" | "con_dudas" | "firme"; pendientes: PendienteDelCotejo[] } {
  if (!v.hay_datos) return { firmeza: "sin_cotejo", pendientes: [{ clave: "sin_cotejo", titulo: "Todavía no comparas con el SAT", detalle: "Trae tus recibos en XML o los totales del visor para ver si coinciden.", tipo: "info" }] };
  const pendientes: PendienteDelCotejo[] = [];
  for (const i of v.recibos) {
    if (i.estado === "cuadra" || i.estado === "aun" || i.nota?.estado === "entendido") continue;
    const que = { falta_en_sat: i.confirmado ? "confirmado: no está en el visor del SAT" : "falta traer su XML o buscarlo en el visor", no_dicen_lo_mismo: "no dice lo mismo que el SAT", falta_en_nodo: "está en el SAT y no en Nodo", sin_emparejar: "no se pudo emparejar con el del SAT" }[i.estado];
    const traer = i.estado === "falta_en_sat" && !i.confirmado;
    pendientes.push({ clave: i.clave, titulo: `Recibo del ${i.fecha}`, detalle: `${que}${i.nota?.estado === "pedido" ? " (ya lo pediste)" : ""}`, tipo: traer ? "traer" : i.nota?.estado === "pedido" ? "esperando" : "revisar" });
  }
  for (const i of v.facturas) {
    if (i.estado === "cuadra" || i.nota?.estado === "entendido") continue;
    const que = { sin_clasificar: "no es de deducción personal", efectivo: "pagada en efectivo", falta_en_nodo: "el SAT la tiene y tú no", falta_en_sat: "no aparece entre lo del SAT", no_dicen_lo_mismo: "los montos no coinciden", nota_de_credito: "nota de crédito por revisar" }[i.estado];
    pendientes.push({ clave: i.clave, titulo: i.concepto, detalle: `${que}${i.nota?.estado === "pedido" ? " (ya lo pediste)" : ""}`, tipo: i.nota?.estado === "pedido" ? "esperando" : "revisar" });
  }
  if (!pendientes.length && v.comparados && (v.comparados.nodo.retenido !== v.comparados.sat.retenido || v.comparados.nodo.ganado !== v.comparados.sat.ganado)) pendientes.push({ clave: "totales", titulo: "Los totales no coinciden", detalle: "Lo que ganaste o lo que te retuvieron no es igual en Nodo y en el visor del SAT.", tipo: "revisar" });
  return { firmeza: pendientes.some((p) => p.tipo === "revisar" || p.tipo === "traer") ? "con_dudas" : "firme", pendientes };
}
