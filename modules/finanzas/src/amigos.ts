// Cuentas entre amigos: reglas puras, sin base ni reloj. Todo el dinero va en centavos enteros.
//
// El dinero de un grupo (un viaje, una cena, un depa) no es de la persona que lo anota: ella solo lleva su parte como gasto. Cada grupo tiene una cuenta
// de contraparte (clase «préstamo», como las tandas) que SOLO lleva lo que se anotó en sus movimientos:
//   · pagaste tú y anotas el gasto: sale el total de tu cuenta, tu parte es gasto y el resto es dinero que te deben (traspaso a la cuenta del grupo);
//   · pagó otra persona y anotas el gasto: tu parte es gasto tuyo y queda como deuda en la cuenta del grupo, sin que salga dinero;
//   · sin anotar: ninguna cuenta tuya se mueve. El gasto vive solo en el grupo (quién debe a quién), nunca como dinero o deuda en tus cuentas;
//   · liquidar es un traspaso contra la cuenta del grupo (ni gasto ni ingreso) y solo mueve lo que esa cuenta lleva: lo que pasa de ahí se marca sin movimiento.
// Invariante: la cuenta del grupo = suma de lo anotado en los gastos y pagos vivos; el patrimonio solo baja tu parte de cada gasto anotado.

export const DIVISIONES = ["igual", "partes", "consumo"] as const;
export type Division = (typeof DIVISIONES)[number];
export const MAX_PERSONAS = 20;
export const MAX_UNIDADES = 100;

/**
 * Reparte `total` centavos en proporción a `pesos` sin perder ni inventar un centavo: a cada quien el piso de su parte y los centavos que sobran, de uno en
 * uno, a quienes tienen el mayor resto; con restos iguales, a quien va primero. Siempre el mismo resultado para la misma entrada.
 */
export function repartir(total: number, pesos: number[]): number[] {
  if (pesos.length === 0) throw new Error("no hay a quién repartir");
  const suma = pesos.reduce((a, p) => a + BigInt(p), 0n);
  if (suma <= 0n) throw new Error("los pesos deben sumar más que cero");
  const t = BigInt(total);
  const base = pesos.map((p) => (t * BigInt(p)) / suma);
  const resto = pesos.map((p) => (t * BigInt(p)) % suma);
  let faltan = Number(t - base.reduce((a, b) => a + b, 0n));
  const orden = pesos.map((_, i) => i).sort((a, b) => (resto[a]! === resto[b]! ? a - b : resto[a]! > resto[b]! ? -1 : 1));
  const salida = base.map(Number);
  for (const i of orden) {
    if (faltan === 0) break;
    salida[i]! += 1;
    faltan--;
  }
  return salida;
}

export interface EntradaDeParte {
  persona: string;
  /** «partes»: cuántas partes lleva (entero, 1 a 100). */
  unidades?: number;
  /** «consumo»: lo que pidió, en centavos. */
  pedido?: number;
}
export interface ParteDeGasto {
  persona: string;
  monto: number;
  unidades: number | null;
  pedido: number | null;
}

/** Lo que le toca a cada quien. `partes` va en el orden de las personas del grupo: ese orden decide a quién va el centavo que sobra. */
export function dividir(division: Division, total: number, partes: EntradaDeParte[]): ParteDeGasto[] {
  if (!Number.isInteger(total) || total <= 0) throw new Error("el total es un entero de centavos mayor que cero");
  if (partes.length === 0) throw new Error("falta al menos una persona");
  if (new Set(partes.map((p) => p.persona)).size !== partes.length) throw new Error("una persona sale dos veces");
  if (division === "igual") return partes.map((p, i) => ({ persona: p.persona, monto: repartir(total, partes.map(() => 1))[i]!, unidades: null, pedido: null }));
  if (division === "partes") {
    const u = partes.map((p) => p.unidades ?? 0);
    if (u.some((x) => !Number.isInteger(x) || x < 1 || x > MAX_UNIDADES)) throw new Error(`cada quien lleva de 1 a ${MAX_UNIDADES} partes`);
    const montos = repartir(total, u);
    return partes.map((p, i) => ({ persona: p.persona, monto: montos[i]!, unidades: u[i]!, pedido: null }));
  }
  const pedidos = partes.map((p) => p.pedido ?? 0);
  if (pedidos.some((x) => !Number.isInteger(x) || x < 0)) throw new Error("lo pedido es un entero de centavos, cero o más");
  const pedido = pedidos.reduce((a, b) => a + b, 0);
  if (pedido > total) throw new Error("lo pedido suma más que la cuenta");
  // lo que sobra (lo compartido y la propina) se reparte en proporción a lo pedido; si nadie pidió nada, por igual
  const extra = repartir(total - pedido, pedido > 0 ? pedidos : pedidos.map(() => 1));
  return partes.map((p, i) => ({ persona: p.persona, monto: pedidos[i]! + extra[i]!, unidades: null, pedido: pedidos[i]! }));
}

export interface GastoDeGrupo {
  id: string;
  pago: string;
  monto: number;
  partes: { persona: string; monto: number }[];
}
export interface PagoDeGrupo {
  de: string;
  a: string;
  monto: number;
}

/** Lo que cada quien tiene a favor (positivo) o debe (negativo): lo que puso, menos lo que le tocaba, más lo que ya pagó y menos lo que ya recibió. Suman cero. */
export function saldosDelGrupo(personas: string[], gastos: GastoDeGrupo[], pagos: PagoDeGrupo[]): Map<string, number> {
  const s = new Map(personas.map((p) => [p, 0]));
  const suma = (p: string, n: number) => s.set(p, (s.get(p) ?? 0) + n);
  for (const g of gastos) {
    suma(g.pago, g.monto);
    for (const x of g.partes) suma(x.persona, -x.monto);
  }
  for (const p of pagos) {
    suma(p.de, p.monto);
    suma(p.a, -p.monto);
  }
  return s;
}

export interface Transferencia {
  de: string;
  a: string;
  monto: number;
}

/** Con ≤ 11 saldos distintos de cero se busca el reparto exacto en el menor número de pagos; con más, el voraz (a lo más uno menos que personas). */
const MAX_EXACTO = 11;

function voraz(items: { persona: string; saldo: number; orden: number }[]): Transferencia[] {
  const debe = items.filter((x) => x.saldo < 0).map((x) => ({ ...x, saldo: -x.saldo })).sort((a, b) => b.saldo - a.saldo || a.orden - b.orden);
  const recibe = items.filter((x) => x.saldo > 0).map((x) => ({ ...x })).sort((a, b) => b.saldo - a.saldo || a.orden - b.orden);
  const salida: Transferencia[] = [];
  while (debe.length && recibe.length) {
    const d = debe[0]!;
    const r = recibe[0]!;
    const m = Math.min(d.saldo, r.saldo);
    salida.push({ de: d.persona, a: r.persona, monto: m });
    d.saldo -= m;
    r.saldo -= m;
    if (d.saldo === 0) debe.shift();
    if (r.saldo === 0) recibe.shift();
    debe.sort((a, b) => b.saldo - a.saldo || a.orden - b.orden);
    recibe.sort((a, b) => b.saldo - a.saldo || a.orden - b.orden);
  }
  return salida;
}

/**
 * Quién le paga a quién con los menos pagos posibles: el saldo se parte en los grupos más numerosos que ya suman cero y cada uno se salda con uno menos
 * pagos que personas. La suma de los pagos es la suma de las deudas y nadie paga más de lo que debe. `orden` desempata de forma fija.
 */
export function liquidacion(saldos: Map<string, number>, orden: Map<string, number>): Transferencia[] {
  const items = [...saldos].filter(([, v]) => v !== 0).map(([persona, saldo]) => ({ persona, saldo, orden: orden.get(persona) ?? 0 })).sort((a, b) => a.orden - b.orden);
  if (items.length === 0) return [];
  if (items.length > MAX_EXACTO) return voraz(items);
  const n = items.length;
  const total = 1 << n;
  const sumas = new Array<number>(total).fill(0);
  for (let m = 1; m < total; m++) {
    const bajo = m & -m;
    sumas[m] = sumas[m ^ bajo]! + items[31 - Math.clz32(bajo)]!.saldo;
  }
  // mejor[m] = la mayor cantidad de grupos de suma cero en que se parte m
  const mejor = new Int8Array(total).fill(-1);
  mejor[0] = 0;
  for (let m = 1; m < total; m++) {
    const bajo = m & -m;
    let b = -1;
    // un grupo que contiene a la persona más baja de m
    for (let sub = m; sub > 0; sub = (sub - 1) & m) {
      if (!(sub & bajo) || sumas[sub] !== 0) continue;
      const resto = mejor[m ^ sub]!;
      if (resto >= 0 && resto + 1 > b) b = resto + 1;
    }
    mejor[m] = b;
  }
  const salida: Transferencia[] = [];
  let m = total - 1;
  while (m > 0) {
    const bajo = m & -m;
    let elegido = 0;
    for (let sub = m; sub > 0; sub = (sub - 1) & m) {
      if (sub & bajo && sumas[sub] === 0 && mejor[m ^ sub]! >= 0 && mejor[m ^ sub]! + 1 === mejor[m]) {
        elegido = sub;
        break;
      }
    }
    salida.push(...voraz(items.filter((_, i) => elegido & (1 << i))));
    m ^= elegido;
  }
  return salida;
}

/** Cuántos pagos harían falta gasto por gasto: cada quien que entra en un gasto y no lo pagó. */
export const pagosGastoPorGasto = (gastos: GastoDeGrupo[]): number => gastos.reduce((a, g) => a + g.partes.filter((p) => p.persona !== g.pago && p.monto > 0).length, 0);

/** Cuánto de un pago con movimiento llega a la cuenta del grupo: lo que esa cuenta lleva en el sentido que se salda, y nada más. */
export function movibleDePago(saldoDeLaCuenta: number, yoPago: boolean, monto: number): number {
  const lleva = yoPago ? Math.max(0, -saldoDeLaCuenta) : Math.max(0, saldoDeLaCuenta);
  return Math.min(monto, lleva);
}

/**
 * Lo que la cuenta del grupo lleva y tu saldo en el grupo no explican: la cuenta solo debería llevar lo que anotaste, así que está explicada si queda entre
 * cero y tu saldo en el grupo (menos si no anotaste todo, nunca más ni del otro lado). Lo que sobra (con signo) es dinero o deuda que no existe: no cuenta
 * en el patrimonio mientras no se resuelva. Con todos a mano (tu saldo 0), cualquier cosa en la cuenta sobra.
 */
export function restoSinCuadrar(saldoDeLaCuenta: number, tuSaldo: number): number {
  const bajo = Math.min(0, tuSaldo);
  const alto = Math.max(0, tuSaldo);
  return saldoDeLaCuenta - Math.min(alto, Math.max(bajo, saldoDeLaCuenta));
}
