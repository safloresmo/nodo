// Los cálculos de Casa: de quién es el turno, qué vence, qué falta y quién le debe cuánto a quién. Puros: no tocan base,
// red ni reloj (la fecha de hoy llega como argumento) y el dinero va en centavos enteros.

// ---------- fechas ----------

const dia = (f: string) => Date.parse(`${f}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const sumarDias = (fecha: string, n: number): string => iso(dia(fecha) + n * 86_400_000);
/** Días de `a` menos días de `b`: positivo si `a` es posterior. */
export const diasEntre = (a: string, b: string): number => Math.round((dia(a) - dia(b)) / 86_400_000);
export const lunesDe = (fecha: string): string => sumarDias(fecha, -((new Date(dia(fecha)).getUTCDay() + 6) % 7));
export const domingoDe = (fecha: string): string => sumarDias(lunesDe(fecha), 6);

/** Suma meses sin pasarse del fin de mes: el 31 de enero más un mes es el 28 (o 29) de febrero. */
export function sumarMeses(fecha: string, meses: number): string {
  const [a, m, d] = fecha.split("-").map(Number) as [number, number, number];
  const total = a * 12 + (m - 1) + meses;
  const y = Math.floor(total / 12);
  const mm = total % 12;
  const ultimo = new Date(Date.UTC(y, mm + 1, 0)).getUTCDate();
  return `${String(y).padStart(4, "0")}-${String(mm + 1).padStart(2, "0")}-${String(Math.min(d, ultimo)).padStart(2, "0")}`;
}

// ---------- personas y turnos ----------

export interface Persona {
  id: string;
  nombre: string;
  nivel: "leer" | "datos" | "definicion";
  /** Desde cuándo está en el área (AAAA-MM-DD): lo que se hizo antes no cuenta contra quien llegó después. */
  desde?: string | null;
  estado?: "acceso" | "invitada";
}

export interface Quehacer {
  id: string;
  tarea: string;
  /** Cada cuántos días toca; null: se hace cuando haga falta y, hecho, queda hecho. */
  cada_dias: number | null;
  proxima: string | null;
  hecho: boolean;
  pausada: boolean;
  responsable_id: string | null;
  rotacion: string[];
  ultima_vez: string | null;
}
export interface Hecho {
  quehacer: string;
  persona: string;
  fecha: string;
}
export interface Ausencia {
  persona: string;
  desde: string;
  hasta: string;
}
export interface ContextoDeTurnos {
  personas: Persona[];
  ausencias: Ausencia[];
  hechos: Hecho[];
}

export const estaAusente = (ausencias: Ausencia[], persona: string, fecha: string): boolean => ausencias.some((a) => a.persona === persona && a.desde <= fecha && fecha <= a.hasta);

/** Entre quiénes se turna un quehacer ese día: la rotación, sin quien ya no está en el área ni quien está ausente. */
export function candidatos(q: Pick<Quehacer, "rotacion" | "responsable_id">, personas: Persona[], ausencias: Ausencia[], fecha: string): string[] {
  const base = [...new Set(q.rotacion.length ? q.rotacion : q.responsable_id ? [q.responsable_id] : [])];
  const vigentes = new Set(personas.map((p) => p.id));
  return base.filter((id) => vigentes.has(id) && !estaAusente(ausencias, id, fecha));
}

/**
 * Quién sigue en la rotación, con justicia: quien menos veces lo hizo entre los últimos turnos (cuatro por persona) desde
 * que están todos; de ahí, quien hace más que lo hizo; de ahí, el orden de la lista. Quien llega a mitad no arrastra lo que
 * se hizo antes de llegar, y quien cubre un turno ajeno suma uno y espera más para el siguiente.
 */
export function elegirDeLaRotacion(cands: string[], orden: string[], hechos: Hecho[], personas: Persona[]): string | null {
  if (!cands.length) return null;
  const desde = personas.filter((p) => cands.includes(p.id)).reduce((m, p) => (p.desde && p.desde > m ? p.desde : m), "");
  const recientes = [...hechos].filter((h) => h.fecha >= desde).sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0)).slice(0, Math.max(4, cands.length * 4));
  const cuenta = (id: string) => recientes.filter((h) => h.persona === id).length;
  const ultima = (id: string) => hechos.filter((h) => h.persona === id).reduce((m, h) => (h.fecha > m ? h.fecha : m), "");
  const lugar = (id: string) => (orden.includes(id) ? orden.indexOf(id) : orden.length);
  return [...cands].sort((a, b) => cuenta(a) - cuenta(b) || (ultima(a) < ultima(b) ? -1 : ultima(a) > ultima(b) ? 1 : 0) || lugar(a) - lugar(b) || (a < b ? -1 : 1))[0]!;
}

export interface Toca {
  persona: string | null;
  /** «asignado»: la persona fijada; «rotacion»: la que sigue; «salto»: la fijada no está y se pasa a la siguiente; «nadie»: sin a quién. */
  por: "asignado" | "rotacion" | "salto" | "nadie";
}

/** A quién le toca un quehacer ese día. */
export function quienToca(q: Quehacer, fecha: string, ctx: ContextoDeTurnos): Toca {
  const vigente = (id: string | null): id is string => id !== null && ctx.personas.some((p) => p.id === id) && !estaAusente(ctx.ausencias, id, fecha);
  if (vigente(q.responsable_id)) return { persona: q.responsable_id, por: "asignado" };
  const cands = candidatos({ rotacion: q.rotacion, responsable_id: null }, ctx.personas, ctx.ausencias, fecha);
  const elegida = elegirDeLaRotacion(cands, q.rotacion, ctx.hechos.filter((h) => h.quehacer === q.id), ctx.personas);
  if (!elegida) return { persona: null, por: "nadie" };
  return { persona: elegida, por: q.responsable_id ? "salto" : "rotacion" };
}

export type EstadoDeQuehacer = "hecho" | "pausado" | "sin_fecha" | "vencido" | "hoy" | "pronto" | "despues";
export function estadoDeQuehacer(q: Pick<Quehacer, "hecho" | "cada_dias" | "pausada" | "proxima">, hoy: string): { estado: EstadoDeQuehacer; dias: number | null } {
  if (q.hecho && q.cada_dias === null) return { estado: "hecho", dias: null };
  if (q.pausada) return { estado: "pausado", dias: null };
  if (!q.proxima) return { estado: "sin_fecha", dias: null };
  const d = diasEntre(q.proxima, hoy);
  return { estado: d < 0 ? "vencido" : d === 0 ? "hoy" : d <= 7 ? "pronto" : "despues", dias: d };
}

/** Qué tan encima está un quehacer con periodo: días desde la última vez entre su periodo (1 = ya toca). Sin última vez usa la fecha en que toca y no inventa días. */
export function urgenciaDeQuehacer(q: Pick<Quehacer, "cada_dias" | "ultima_vez" | "proxima" | "pausada">, hoy: string): { dias_desde: number | null; urgencia: number } | null {
  if (!q.cada_dias || q.pausada) return null;
  const cuenta = (dias: number) => Math.round((Math.max(dias, 0) / q.cada_dias!) * 100) / 100;
  if (q.ultima_vez) {
    const dias = Math.max(diasEntre(hoy, q.ultima_vez), 0);
    return { dias_desde: dias, urgencia: cuenta(dias) };
  }
  return q.proxima ? { dias_desde: null, urgencia: cuenta(q.cada_dias + diasEntre(hoy, q.proxima)) } : null;
}

export interface Turno {
  fecha: string;
  quehacer: string;
  tarea: string;
  persona: string | null;
  por: Toca["por"];
}

/**
 * Los turnos de un rango de fechas: cada quehacer en cada día que le toca, con quién. Un quehacer vencido sale el primer
 * día del rango. Para los siguientes se supone que cada turno se hace en su día, así que la rotación sigue su cuenta.
 */
export function agenda(quehaceres: Quehacer[], ctx: ContextoDeTurnos, desde: string, hasta: string): Turno[] {
  const salida: Turno[] = [];
  for (const q of quehaceres) {
    if (q.pausada || (q.hecho && q.cada_dias === null) || !q.proxima) continue;
    let d = q.proxima < desde ? desde : q.proxima;
    let hechos = ctx.hechos.filter((h) => h.quehacer === q.id);
    for (let n = 0; n < 400 && d <= hasta; n++) {
      const t = quienToca(n === 0 ? q : { ...q, responsable_id: null }, d, { ...ctx, hechos });
      salida.push({ fecha: d, quehacer: q.id, tarea: q.tarea, persona: t.persona, por: t.por });
      if (!q.cada_dias) break;
      if (t.persona) hechos = [...hechos, { quehacer: q.id, persona: t.persona, fecha: d }];
      d = sumarDias(d, q.cada_dias);
    }
  }
  return salida.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.tarea.localeCompare(b.tarea, "es")));
}

/** Cuántos quehaceres hizo cada persona desde una fecha. */
export function hechosPorPersona(hechos: Hecho[], desde: string): Record<string, number> {
  const por: Record<string, number> = {};
  for (const h of hechos) if (h.fecha >= desde) por[h.persona] = (por[h.persona] ?? 0) + 1;
  return por;
}

/** Lo que queda de un quehacer al hacerlo: su próxima fecha y quién sigue. */
export function despuesDeHacer(q: Quehacer, fecha: string, quien: string, ctx: ContextoDeTurnos): { proxima: string | null; hecho: boolean; siguiente: string | null } {
  if (!q.cada_dias) return { proxima: null, hecho: true, siguiente: null };
  const proxima = sumarDias(fecha, q.cada_dias);
  const hechos = [...ctx.hechos, { quehacer: q.id, persona: quien, fecha }];
  const siguiente = q.rotacion.length ? quienToca({ ...q, responsable_id: null }, proxima, { ...ctx, hechos }).persona : q.responsable_id;
  return { proxima, hecho: false, siguiente };
}

// ---------- vencimientos y despensa ----------

export interface Vencimiento {
  id: string;
  concepto: string;
  fecha: string;
  tipo: string | null;
  costo: number | null;
  hecho: boolean;
  cada_meses: number | null;
  aviso_dias: number | null;
  /** Un pago de la casa (luz, agua, renta…), con lo que costó la última vez y la anterior, en centavos. */
  pago?: boolean;
  ultimo_pago?: number | null;
  pago_anterior?: number | null;
  compra_el?: string | null;
  garantia_meses?: number | null;
}
export type NivelDeVencimiento = "vencido" | "hoy" | "pronto" | "despues";
export interface VencimientoClasificado {
  id: string;
  concepto: string;
  fecha: string;
  tipo: string | null;
  costo: number | null;
  /** Negativo: ya venció hace tantos días. */
  dias: number;
  nivel: NivelDeVencimiento;
}
export const AVISO_POR_OMISION = 7;

/** Lo pendiente que ya venció o vence dentro del horizonte, del más urgente al menos. «Pronto» es dentro de su aviso (7 días si no lo dice). */
export function clasificarVencimientos(vs: Vencimiento[], hoy: string, horizonte = 60): VencimientoClasificado[] {
  return vs
    .filter((v) => !v.hecho)
    .map((v) => {
      const dias = diasEntre(v.fecha, hoy);
      const nivel: NivelDeVencimiento = dias < 0 ? "vencido" : dias === 0 ? "hoy" : dias <= (v.aviso_dias ?? AVISO_POR_OMISION) ? "pronto" : "despues";
      return { id: v.id, concepto: v.concepto, fecha: v.fecha, tipo: v.tipo, costo: v.costo, dias, nivel };
    })
    .filter((v) => v.dias <= horizonte)
    .sort((a, b) => a.dias - b.dias || a.concepto.localeCompare(b.concepto, "es"));
}

/** La fecha que sigue a un vencimiento que se repite, al cumplirlo ese día: la siguiente de su cadencia que aún no pasó. */
export function siguienteVencimiento(fecha: string, cadaMeses: number, hoy: string): string {
  let k = 1;
  let f = sumarMeses(fecha, cadaMeses);
  while (f <= hoy && k < 1200) f = sumarMeses(fecha, cadaMeses * ++k);
  return f;
}

export interface Existencia {
  id: string;
  producto: string;
  cantidad: number | null;
  minimo: number | null;
  lugar: string | null;
  caduca: string | null;
}
/** Lo que está en su mínimo o por debajo (sin mínimo no se avisa). */
export const faltantes = (items: Existencia[]): Existencia[] =>
  items.filter((x) => x.minimo !== null && (x.cantidad ?? 0) <= x.minimo).sort((a, b) => (a.cantidad ?? 0) - (b.cantidad ?? 0) || a.producto.localeCompare(b.producto, "es"));

export function porCaducar(items: Existencia[], hoy: string, dentroDe = 14): (Existencia & { dias: number; nivel: "caducado" | "pronto" })[] {
  return items
    .filter((x) => x.caduca !== null && (x.cantidad ?? 1) > 0)
    .map((x) => ({ ...x, dias: diasEntre(x.caduca!, hoy), nivel: (diasEntre(x.caduca!, hoy) < 0 ? "caducado" : "pronto") as "caducado" | "pronto" }))
    .filter((x) => x.dias <= dentroDe)
    .sort((a, b) => a.dias - b.dias || a.producto.localeCompare(b.producto, "es"));
}

// ---------- dinero entre personas ----------

/**
 * Reparte `total` centavos según los pesos: cada quien recibe el piso de su proporción y el resto de centavos (menos de uno
 * por persona) lo absorbe quien pagó, si participa, o si no la persona de más peso (la primera en empate). Siempre suma `total`.
 */
export function repartir(total: number, pesos: number[], quienPago = -1): number[] {
  if (!Number.isSafeInteger(total) || total <= 0) throw new RangeError("el total debe ser un entero de centavos mayor que cero");
  if (!pesos.length || pesos.some((p) => !Number.isSafeInteger(p) || p <= 0)) throw new RangeError("cada peso debe ser un entero mayor que cero");
  const suma = pesos.reduce((a, p) => a + BigInt(p), 0n);
  const partes = pesos.map((p) => Number((BigInt(total) * BigInt(p)) / suma));
  const resto = total - partes.reduce((a, p) => a + p, 0);
  const a = quienPago >= 0 && quienPago < pesos.length ? quienPago : pesos.indexOf(Math.max(...pesos));
  partes[a]! += resto;
  return partes;
}

export interface GastoCalc {
  pago: string;
  monto: number;
  moneda: string;
  partes: { persona: string; monto: number }[];
}
export interface LiquidacionCalc {
  de: string;
  a: string;
  monto: number;
  moneda: string;
}
/** Saldo de cada persona por moneda, en centavos: positivo, le deben; negativo, debe. Todos juntos suman cero. */
export type Saldos = Record<string, Record<string, number>>;

export function saldos(gastos: GastoCalc[], liquidaciones: LiquidacionCalc[]): Saldos {
  const s: Saldos = {};
  const suma = (moneda: string, persona: string, centavos: number) => {
    const m = (s[moneda] ??= {});
    m[persona] = (m[persona] ?? 0) + centavos;
  };
  for (const g of gastos) {
    suma(g.moneda, g.pago, g.monto);
    for (const p of g.partes) suma(g.moneda, p.persona, -p.monto);
  }
  // quien paga una deuda queda más cerca de cero; quien la recibe, también
  for (const l of liquidaciones) {
    suma(l.moneda, l.de, l.monto);
    suma(l.moneda, l.a, -l.monto);
  }
  return s;
}

/** Los saldos de cada moneda suman cero. */
export const cuadra = (s: Saldos): boolean => Object.values(s).every((m) => Object.values(m).reduce((a, c) => a + c, 0) === 0);

export interface Pago {
  de: string;
  a: string;
  monto: number;
}

const MAX_EXACTO = 16;

/** La partición de los saldos en más grupos que suman cero por sí solos: un grupo de k personas se salda con k − 1 pagos. */
function grupos(f: [string, number][]): [string, number][][] {
  const n = f.length;
  if (n > MAX_EXACTO) return [f];
  const N = 1 << n;
  const suma = new Float64Array(N);
  const mejor = new Int8Array(N);
  const ultimo = new Int8Array(N);
  for (let m = 1; m < N; m++) {
    const i = 31 - Math.clz32(m & -m);
    suma[m] = suma[m & (m - 1)]! + f[i]![1];
    let b = -1;
    for (let j = 0; j < n; j++) if (m & (1 << j) && mejor[m ^ (1 << j)]! > b) ((b = mejor[m ^ (1 << j)]!), (ultimo[m] = j));
    mejor[m] = b + (suma[m] === 0 ? 1 : 0);
  }
  const orden: number[] = [];
  for (let m = N - 1; m; m ^= 1 << ultimo[m]!) orden.unshift(ultimo[m]!);
  const salida: [string, number][][] = [[]];
  let corrido = 0;
  for (const i of orden) {
    salida.at(-1)!.push(f[i]!);
    corrido += f[i]![1];
    if (corrido === 0) salida.push([]);
  }
  return salida.filter((g) => g.length);
}

/**
 * Los pagos mínimos que dejan a todos a mano. Los saldos de una moneda se parten en los grupos que suman cero por sí solos
 * (cuantos más, menos pagos) y dentro de cada uno el que más debe paga al que más le deben. Con más de 16 personas con saldo
 * se salda como un solo grupo, que no siempre es el mínimo.
 */
export function transferencias(saldo: Record<string, number>): Pago[] {
  const cmp = (a: [string, number], b: [string, number]) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  const todos = Object.entries(saldo).filter(([, c]) => c !== 0).sort(cmp);
  const pagos: Pago[] = [];
  for (const g of grupos(todos)) {
    const f = g.map(([p, c]) => [p, c] as [string, number]);
    for (;;) {
      f.sort(cmp);
      const acreedor = f[0]!;
      const deudor = f.at(-1)!;
      if (acreedor[1] <= 0 || deudor[1] >= 0) break;
      const monto = Math.min(acreedor[1], -deudor[1]);
      pagos.push({ de: deudor[0], a: acreedor[0], monto });
      acreedor[1] -= monto;
      deudor[1] += monto;
    }
  }
  return pagos.sort((a, b) => b.monto - a.monto || (a.de < b.de ? -1 : a.de > b.de ? 1 : a.a < b.a ? -1 : 1));
}

/** Cuánto pagó cada persona (en gastos vivos), por moneda: la gráfica de «quién ha puesto». */
export function pagadoPorPersona(gastos: GastoCalc[], desde?: string, fechas?: string[]): Saldos {
  const s: Saldos = {};
  gastos.forEach((g, i) => {
    if (desde && fechas && fechas[i]! < desde) return;
    const m = (s[g.moneda] ??= {});
    m[g.pago] = (m[g.pago] ?? 0) + g.monto;
  });
  return s;
}

/** Lo que se compra seguido: lo comprado al menos dos veces que ahora no está pendiente, lo más repetido primero. */
export function frecuentes(compras: { cosa: string; comprado: boolean }[], limite = 6): string[] {
  const clave = (c: string) => c.trim().toLowerCase();
  const pendientes = new Set(compras.filter((c) => !c.comprado).map((c) => clave(c.cosa)));
  const cuenta = new Map<string, { nombre: string; n: number }>();
  for (const c of compras) {
    if (!c.comprado) continue;
    const x = cuenta.get(clave(c.cosa)) ?? { nombre: c.cosa.trim(), n: 0 };
    x.n++;
    cuenta.set(clave(c.cosa), x);
  }
  return [...cuenta.entries()].filter(([k, x]) => x.n >= 2 && !pendientes.has(k)).sort((a, b) => b[1].n - a[1].n || a[1].nombre.localeCompare(b[1].nombre, "es")).slice(0, limite).map(([, x]) => x.nombre);
}

/** Lo que vale la lista: la suma de lo que tiene precio (centavos) y cuántos renglones no lo tienen. */
export function totalEstimado(filas: { precio: number | null }[]): { total: number; sin_precio: number } {
  let total = 0;
  let sin = 0;
  for (const f of filas) f.precio === null ? sin++ : (total += f.precio);
  return { total, sin_precio: sin };
}

/** El último precio de cada cosa comprada (la de fecha más reciente), por su nombre sin mayúsculas. */
export function ultimosPrecios(compras: { cosa: string; precio: number | null; comprado_el: string | null }[]): { cosa: string; precio: number }[] {
  const por = new Map<string, { cosa: string; precio: number; el: string }>();
  for (const c of compras) {
    if (c.precio === null) continue;
    const k = c.cosa.trim().toLowerCase();
    const el = c.comprado_el ?? "";
    if (!por.has(k) || el >= por.get(k)!.el) por.set(k, { cosa: c.cosa.trim(), precio: c.precio, el });
  }
  return [...por.values()].map(({ cosa, precio }) => ({ cosa, precio }));
}

/** Cuántas piezas suma una compra a la despensa: solo un número solo o con «piezas»; con otra unidad («2 litros») no se sabe y da null. */
export function piezasDeCantidad(cantidad: string | null): number | null {
  const m = /^\s*(\d{1,4})\s*(?:pzas?|pzs?|piezas?|unidades?)?\.?\s*$/i.exec(cantidad ?? "");
  return m && Number(m[1]) > 0 ? Number(m[1]) : null;
}

/** Cuánto más (o menos) fue un pago que el anterior, en centavos; null si no hay con qué comparar. */
export const diferenciaConElAnterior = (actual: number, anterior: number | null | undefined): number | null => (anterior === null || anterior === undefined ? null : actual - anterior);

/** El día en que vence una garantía: la fecha de compra más sus meses. */
export const vencimientoDeGarantia = (compra: string, meses: number): string => sumarMeses(compra, meses);
