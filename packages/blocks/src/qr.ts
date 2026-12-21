// Código QR mínimo: modo de bytes, corrección de errores nivel M, versiones 1 a 15 (hasta 412 bytes).
// Se escribió sin dependencias para pasar un enlace de widget de la computadora al teléfono; se comprueba
// contra vectores de una implementación independiente en packages/blocks/test/qr.test.ts.

/** [palabras de corrección por bloque, número de bloques] del nivel M, de la versión 1 a la 15. */
const NIVEL_M = [[10, 1], [16, 1], [26, 1], [18, 2], [24, 2], [16, 4], [18, 4], [22, 4], [22, 5], [26, 5], [30, 5], [22, 8], [22, 9], [24, 9], [24, 10]] as const;
export const QR_VERSION_MAX = NIVEL_M.length;

const tamano = (v: number) => v * 4 + 17;

function posicionesAlineacion(v: number): number[] {
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2;
  const paso = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
  const pos = [6];
  for (let p = tamano(v) - 7; pos.length < n; p -= paso) pos.splice(1, 0, p);
  return pos;
}

function palabrasTotales(v: number): number {
  let bits = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const n = Math.floor(v / 7) + 2;
    bits -= (25 * n - 10) * n - 55;
    if (v >= 7) bits -= 36;
  }
  return Math.floor(bits / 8);
}

const datosDe = (v: number) => palabrasTotales(v) - NIVEL_M[v - 1]![0] * NIVEL_M[v - 1]![1];
const cabecera = (v: number) => 4 + (v < 10 ? 8 : 16);

/** Bytes que caben en la versión `v`. */
export const capacidad = (v: number): number => Math.floor((datosDe(v) * 8 - cabecera(v)) / 8);

// Aritmética de Reed-Solomon sobre GF(256) con el polinomio 0x11D
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 256) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!;
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0);

function correccion(datos: number[], n: number): number[] {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const sig = new Array<number>(gen.length + 1).fill(0);
    gen.forEach((c, j) => {
      sig[j] = sig[j]! ^ c;
      sig[j + 1] = sig[j + 1]! ^ mul(c, EXP[i]!);
    });
    gen = sig;
  }
  const resto = new Array<number>(n).fill(0);
  for (const d of datos) {
    const f = d ^ resto.shift()!;
    resto.push(0);
    if (f) gen.slice(1).forEach((c, j) => (resto[j] = resto[j]! ^ mul(c, f)));
  }
  return resto;
}

function palabrasDeDatos(bytes: Uint8Array, v: number): number[] {
  const bits: number[] = [];
  const poner = (valor: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((valor >>> i) & 1);
  };
  poner(0b0100, 4);
  poner(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) poner(b, 8);
  const total = datosDe(v) * 8;
  poner(0, Math.min(4, total - bits.length));
  while (bits.length % 8) bits.push(0);
  const palabras: number[] = [];
  for (let i = 0; i < bits.length; i += 8) palabras.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let relleno = 0xec; palabras.length < datosDe(v); relleno ^= 0xec ^ 0x11) palabras.push(relleno);
  return palabras;
}

function intercalar(palabras: number[], v: number): number[] {
  const [ecc, bloques] = NIVEL_M[v - 1]!;
  const cortos = bloques - (palabras.length % bloques);
  const largoCorto = Math.floor(palabras.length / bloques);
  const datos: number[][] = [];
  let p = 0;
  for (let b = 0; b < bloques; b++) {
    const n = largoCorto + (b < cortos ? 0 : 1);
    datos.push(palabras.slice(p, p + n));
    p += n;
  }
  const ecs = datos.map((d) => correccion(d, ecc));
  const salida: number[] = [];
  for (let i = 0; i <= largoCorto; i++) datos.forEach((d) => i < d.length && salida.push(d[i]!));
  for (let i = 0; i < ecc; i++) ecs.forEach((e) => salida.push(e[i]!));
  return salida;
}

const MASCARAS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function bch(valor: number, bitsDato: number, gen: number, bitsGen: number): number {
  let r = valor << (bitsGen - 1);
  for (let i = bitsDato + bitsGen - 2; i >= bitsGen - 1; i--) if ((r >>> i) & 1) r ^= gen << (i - bitsGen + 1);
  return (valor << (bitsGen - 1)) | r;
}

function penalizacion(m: boolean[][]): number {
  const n = m.length;
  let p = 0;
  const lineas = [...m, ...m.map((_, x) => m.map((f) => f[x]!))];
  for (const l of lineas) {
    let corrida = 1;
    for (let i = 1; i <= n; i++) {
      if (i < n && l[i] === l[i - 1]) corrida++;
      else {
        if (corrida >= 5) p += corrida - 2;
        corrida = 1;
      }
    }
    // patrón 1:1:3:1:1 con cuatro claros a un lado
    for (let i = 0; i + 11 <= n; i++) {
      const s = l.slice(i, i + 11).map(Number).join("");
      if (s === "10111010000" || s === "00001011101") p += 40;
    }
  }
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) if (m[y]![x] === m[y]![x + 1] && m[y]![x] === m[y + 1]![x] && m[y]![x] === m[y + 1]![x + 1]) p += 3;
  const oscuros = m.flat().filter(Boolean).length;
  return p + Math.floor(Math.abs((oscuros * 100) / (n * n) - 50) / 5) * 10;
}

/**
 * La matriz del código (true = módulo oscuro), sin zona de silencio. Lanza si el texto no cabe en la versión 15.
 * Sin `forzada` elige la de menor penalización de la norma; forzarla (0 a 7) sirve para comparar con otras implementaciones,
 * que desempatan distinto.
 */
export function qrMatriz(texto: string, forzada?: number): boolean[][] {
  const bytes = new TextEncoder().encode(texto);
  const v = Array.from({ length: QR_VERSION_MAX }, (_, i) => i + 1).find((x) => bytes.length <= capacidad(x));
  if (!v) throw new RangeError(`el texto mide ${bytes.length} bytes y el código admite ${capacidad(QR_VERSION_MAX)}`);
  const n = tamano(v);
  const m = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const reservado = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const poner = (x: number, y: number, oscuro: boolean) => {
    m[y]![x] = oscuro;
    reservado[y]![x] = true;
  };

  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]] as const)
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        poner(x, y, d !== 4 && d !== 2);
      }
  for (let i = 8; i < n - 8; i++) {
    poner(i, 6, i % 2 === 0);
    poner(6, i, i % 2 === 0);
  }
  const pos = posicionesAlineacion(v);
  for (const cy of pos)
    for (const cx of pos) {
      if ((cx === 6 && cy === 6) || (cx === 6 && cy === n - 7) || (cx === n - 7 && cy === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) poner(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  // zonas de formato (se rellenan al final) y el módulo oscuro fijo
  for (let i = 0; i < 9; i++) {
    reservado[8]![i] = true;
    reservado[i]![8] = true;
  }
  for (let i = 0; i < 8; i++) {
    reservado[8]![n - 1 - i] = true;
    reservado[n - 1 - i]![8] = true;
  }
  poner(8, n - 8, true);
  if (v >= 7) {
    const info = bch(v, 6, 0x1f25, 13);
    for (let i = 0; i < 18; i++) {
      const bit = ((info >>> i) & 1) === 1;
      poner(Math.floor(i / 3), n - 11 + (i % 3), bit);
      poner(n - 11 + (i % 3), Math.floor(i / 3), bit);
    }
  }

  const palabras = intercalar(palabrasDeDatos(bytes, v), v);
  const bits = palabras.flatMap((w) => Array.from({ length: 8 }, (_, i) => ((w >>> (7 - i)) & 1) === 1));
  let k = 0;
  for (let derecha = n - 1; derecha >= 1; derecha -= 2) {
    if (derecha === 6) derecha = 5;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < 2; j++) {
        const x = derecha - j;
        const y = ((derecha + 1) & 2) === 0 ? n - 1 - i : i;
        if (!reservado[y]![x]) m[y]![x] = bits[k++] ?? false;
      }
  }

  let mejor: boolean[][] | null = null;
  let pena = Infinity;
  for (let mascara = forzada ?? 0; mascara < (forzada === undefined ? 8 : forzada + 1); mascara++) {
    const c = m.map((f, y) => f.map((o, x) => (!reservado[y]![x] && MASCARAS[mascara]!(x, y) ? !o : o)));
    // nivel M = 00 en los dos bits de nivel
    const formato = bch(mascara, 5, 0x537, 11) ^ 0x5412;
    const bit = (i: number) => ((formato >>> i) & 1) === 1;
    const ponerF = (x: number, y: number, i: number) => (c[y]![x] = bit(i));
    for (let i = 0; i < 6; i++) ponerF(8, i, i);
    ponerF(8, 7, 6);
    ponerF(8, 8, 7);
    ponerF(7, 8, 8);
    for (let i = 9; i < 15; i++) ponerF(14 - i, 8, i);
    for (let i = 0; i < 8; i++) ponerF(n - 1 - i, 8, i);
    for (let i = 8; i < 15; i++) ponerF(8, n - 15 + i, i);
    const p = penalizacion(c);
    if (p < pena) [pena, mejor] = [p, c];
  }
  return mejor!;
}
