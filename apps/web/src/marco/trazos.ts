/**
 * El logotipo en movimiento: pasa por tres gráficas que se reconocen y acaba en la «n» con su nodo.
 * Barras; sus puntas quedan como los puntos de una línea; el último punto dibuja una dona, y la dona se abre en la letra.
 * Todo son puntos, rectas y arcos de circunferencia: nada se deforma. Cada gráfica se completa y se queda un momento.
 */
export interface Trazo {
  d: string;
  grosor: number;
  /** Las partes de la dona llevan tonos distintos, como en una gráfica. */
  tono?: number;
}
/** Siempre siete, en este orden: las tres partes de la dona (de punta recta), la letra y las barras, la línea, sus puntos y el nodo. */
export type Cuadro = [Trazo, Trazo, Trazo, Trazo, Trazo, Trazo, Trazo];

const GROSOR = 9;
const NADA: Trazo = { d: "", grosor: 6 };
/** El trazo exacto de docs/diseno/logo/nodo.svg, para cuando está quieto. */
const MARCA: Cuadro = [NADA, NADA, NADA, { d: "M16.5 50V14M16.5 28a14 14 0 0 1 28 0v18", grosor: GROSOR }, NADA, NADA, { d: "M44.5 47.5h.01", grosor: 15 }];

type Punto = readonly [number, number];
const BASE = 52;
/** Las puntas de las barras, que son también los puntos de la línea. */
const PUNTAS: readonly Punto[] = [[9.5, 41], [24.5, 25], [39.5, 34], [54.5, 13]];
const ULTIMA = PUNTAS.at(-1)!;
/** A qué distancia del principio de la línea está cada punto. */
const HASTA = PUNTAS.reduce<number[]>((h, p, i) => [...h, i ? h[i - 1]! + Math.hypot(p[0] - PUNTAS[i - 1]![0], p[1] - PUNTAS[i - 1]![1]) : 0], []);
const LARGO_LINEA = HASTA.at(-1)!;

/** Las tres partes de la dona, en grados como el reloj desde la derecha, y dónde queda cada una en el arco de la «n». */
const PARTES = [
  { de: 315, a: 398, enN: [239, 301], tono: 0.55 },
  { de: 408, a: 568, enN: [299, 360], tono: 1 },
  { de: 578, a: 665, enN: [540, 601], tono: 0.3 },
] as const;
const DONA = { x: 32, y: 32, r: 21 };
const GROSOR_DONA = 13;
const EN_N = { x: 30.5, y: 28, r: 14 };

const num = (n: number) => String(Math.round(n * 1000) / 1000);
const mezcla = (a: number, b: number, p: number) => a + (b - a) * p;
const limitar = (x: number) => Math.min(1, Math.max(0, x));
/** Arranca y frena con suavidad: de 0 a 1 entre `de` y `de + dura`. */
const suave = (ms: number, de: number, dura: number) => {
  const p = limitar((ms - de) / dura);
  return p * p * p * (p * (p * 6 - 15) + 10);
};
/** Resorte de 0 a 1 que se pasa apenas y se asienta. */
function resorte(ms: number, omega = 11, zeta = 0.7): number {
  if (ms <= 0) return 0;
  const s = ms / 1000;
  const w = omega * Math.sqrt(1 - zeta ** 2);
  return 1 - Math.exp(-zeta * omega * s) * (Math.cos(w * s) + ((zeta * omega) / w) * Math.sin(w * s));
}

const recta = (x: number, de: number, a: number) => `M${num(x)} ${num(de)}V${num(Math.abs(a - de) < 0.01 ? de - 0.01 : a)}`;
const punto = (p: Punto) => `M${num(p[0])} ${num(p[1])}h.01`;
const enCirculo = (c: typeof DONA, g: number): Punto => [c.x + c.r * Math.cos((g * Math.PI) / 180), c.y + c.r * Math.sin((g * Math.PI) / 180)];
const arco = (c: typeof DONA, de: number, a: number) => `M${enCirculo(c, de).map(num).join(" ")}A${num(c.r)} ${num(c.r)} 0 0 1 ${enCirculo(c, Math.max(a, de + 0.05)).map(num).join(" ")}`;
/** El punto de la línea a esa distancia de su principio. */
function enLinea(s: number): Punto {
  const k = Math.max(1, HASTA.findIndex((h) => h >= s - 1e-6));
  const p = limitar((s - HASTA[k - 1]!) / (HASTA[k]! - HASTA[k - 1]!));
  return [mezcla(PUNTAS[k - 1]![0], PUNTAS[k]![0], p), mezcla(PUNTAS[k - 1]![1], PUNTAS[k]![1], p)];
}
function linea(de: number, a: number): string {
  if (a - de < 0.05) return "";
  const pts = [enLinea(de), ...PUNTAS.filter((_, i) => HASTA[i]! > de && HASTA[i]! < a), enLinea(a)];
  return pts.map((p, i) => `${i ? "L" : "M"}${num(p[0])} ${num(p[1])}`).join("");
}

// los tiempos de la entrada, en milisegundos desde los cuatro puntos
const T = { barras: 140, puntas: 1340, traza: 1580, recoge: 2480, dona: 2720, letra: 4350, total: 5400 };
/** Lo que tarda la marca en volver a los cuatro puntos, antes de repetir. */
const VUELVE = 950;

export type Secuencia = "entrada" | "vuelta";
/** La entrada: de cuatro puntos a la marca. */
export const ENTRADA: Secuencia = "entrada";
/** La vuelta que se repite mientras algo carga: sale de la marca y regresa a ella. */
export const VUELTA: Secuencia = "vuelta";
export const duracion = (s: Secuencia) => T.total + (s === "vuelta" ? VUELVE : 0);

type Parte = (typeof PARTES)[number];
/** Las tres partes de la dona; con `une` en 1 ya tienen el mismo tono. */
const partes = (d: (t: Parte) => string, grosor: number, une: number) => PARTES.map((t) => ({ d: d(t), grosor, tono: mezcla(t.tono, 1, une) })) as [Trazo, Trazo, Trazo];

function entrada(ms: number): Cuadro {
  if (ms >= T.total) return MARCA;

  if (ms < T.dona) {
    // barras: crecen de la base; después la base sube hasta la punta y queda el punto de la línea
    const barras = PUNTAS.map(([x, y], k) => {
      const punta = mezcla(BASE, y, resorte(ms - T.barras - k * 90));
      return recta(x, mezcla(BASE, punta, suave(ms, T.puntas + k * 40, 360)), punta);
    });
    const cabeza = LARGO_LINEA * suave(ms, T.traza, 480);
    // al irse, la línea entra en su último punto y se lleva a los demás
    const cola = LARGO_LINEA * suave(ms, T.recoge, 400);
    const marcador = GROSOR + 4 * suave(ms, T.puntas + 200, 300);
    const sueltas = ms >= T.traza + 200;
    return [
      NADA, NADA, NADA,
      { d: sueltas ? "" : barras.join(""), grosor: GROSOR },
      { d: linea(cola, cabeza), grosor: 6 },
      { d: sueltas ? HASTA.slice(0, -1).map((h) => punto(enLinea(Math.max(cola, h)))).join("") : barras.slice(0, -1).join(""), grosor: marcador },
      { d: sueltas ? punto(ULTIMA) : barras.at(-1)!, grosor: marcador },
    ];
  }

  const p = ms - T.letra;
  if (p < 0) {
    // dona: el último punto se acomoda en la circunferencia y la recorre dibujando sus tres partes
    const llega = suave(ms, T.dona, 260);
    const cabeza = 315 + 350 * suave(ms, T.dona + 130, 900);
    const inicio = enCirculo(DONA, cabeza);
    const cola = LARGO_LINEA * suave(ms, T.recoge, 400);
    return [
      ...partes((t) => (cabeza > t.de && llega > 0.5 ? arco(DONA, t.de, Math.min(t.a, cabeza)) : ""), GROSOR_DONA, 0),
      NADA,
      { d: linea(cola, LARGO_LINEA), grosor: 6 },
      { d: cola < LARGO_LINEA ? punto(enLinea(cola)) : "", grosor: 13 },
      { d: punto([mezcla(ULTIMA[0], inicio[0], llega), mezcla(ULTIMA[1], inicio[1], llega)]), grosor: 13 * (1 - suave(ms, T.dona + 780, 250)) },
    ];
  }

  // letra: las partes se juntan en el arco de arriba y de sus extremos salen el tallo y la pata con el nodo
  const q = suave(p, 0, 520);
  const c = { x: mezcla(DONA.x, EN_N.x, q), y: mezcla(DONA.y, EN_N.y, q), r: mezcla(DONA.r, EN_N.r, q) };
  const crece = resorte(p - 330, 11, 0.72);
  const [izq, der] = [enCirculo(c, mezcla(PARTES[2].de, 540, q)), enCirculo(c, mezcla(PARTES[1].a, 360, q))];
  const letra: string[] = [];
  if (crece > 0) letra.push(`M${num(izq[0])} ${num(izq[1] - 14 * crece)}V${num(izq[1] + 22 * crece)}`, recta(der[0], der[1], der[1] + 18 * crece));
  return [
    ...partes((t) => arco(c, mezcla(t.de, t.enN[0], q), mezcla(t.a, t.enN[1], q)), mezcla(GROSOR_DONA, GROSOR, q), q),
    { d: letra.join(""), grosor: GROSOR }, NADA, NADA,
    { d: crece > 0 ? punto([der[0], der[1] + 19.5 * crece]) : "", grosor: GROSOR + 6 * resorte(p - 300, 12, 0.62) },
  ];
}

/** La marca se recoge: el arco entra en el nodo, el tallo baja y quedan los cuatro puntos. */
function vuelve(ms: number): Cuadro {
  if (ms <= 0) return MARCA;
  const g = mezcla(180, 360, suave(ms, 60, 420));
  const baja = suave(ms, 330, 330);
  const lado = suave(ms, 430, 420);
  const x = mezcla(16.5, PUNTAS[0]![0], lado);
  const fondo = mezcla(50, BASE, lado);
  const nodo: Punto = [mezcla(44.5, ULTIMA[0], lado), mezcla(47.5, BASE, lado)];
  const partes = [recta(x, fondo, mezcla(14, fondo, suave(ms, 180, 520)))];
  if (g < 359.9) partes.push(arco(EN_N, g, 360));
  if (baja < 1) partes.push(recta(44.5, mezcla(28, 47.5, baja), 47.5));
  if (lado > 0) partes.push(punto([mezcla(x, PUNTAS[1]![0], lado), fondo]), punto([mezcla(nodo[0], PUNTAS[2]![0], lado), nodo[1]]));
  return [NADA, NADA, NADA, { d: partes.join(""), grosor: GROSOR }, NADA, NADA, { d: punto(nodo), grosor: 15 - 6 * lado }];
}

/** El logotipo en ese momento de la secuencia. */
export const cuadro = (s: Secuencia, ms: number): Cuadro => (s === "entrada" ? entrada(ms) : ms < VUELVE ? vuelve(ms) : entrada(ms - VUELVE));
