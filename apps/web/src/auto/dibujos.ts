// Siluetas de perfil. Misma escala (120 unidades por metro) y mismo suelo (y = 200) en todos los tipos. Los colores van como texto sin
// «#» y se arman aquí: así viven en un solo sitio y el tono del auto es lo único que cambia (--pintura).
const H = "#";
let n = 0;

interface Forma {
  caja: string;
  ejes: [number, number];
  r: number;
  rin: number;
  y: number;
  cuerpo: string;
  vidrio: string;
  cristales: string;
  postes: string;
  puertas: string;
  hombro: string;
  hombroLuz: string;
  talle: string;
  estribo?: string;
  fascia?: string;
  plastico?: string;
  faro: string;
  faroLuz: string;
  cala: string;
  calaLuz: string;
  entrada: string;
  manijas: [number, number][];
  espejo: [number, number];
  tapa: [number, number];
  rieles?: string;
  aleron?: string;
  caja2?: string;
}

const rueda = (x: number, y: number, r: number, rin: number, radios = 5, giro = 0) => {
  const R = r * rin;
  const brazo = `M${-R * 0.13} ${-R * 0.2} L${-R * 0.2} ${-R * 0.93} A${R * 0.95} ${R * 0.95} 0 0 1 ${-R * 0.04} ${-R * 0.95} L0 ${-R * 0.34} L${R * 0.04} ${-R * 0.95} A${R * 0.95} ${R * 0.95} 0 0 1 ${R * 0.2} ${-R * 0.93} L${R * 0.13} ${-R * 0.2}Z`;
  return `<g transform="translate(${x} ${y})">
    <circle r="${r}" fill="${H}17191c"/><circle r="${r - 1.6}" fill="none" stroke="${H}3a3e44" stroke-width="1.2"/>
    <circle r="${R + 1.6}" fill="${H}0d0e10"/><circle r="${R}" fill="${H}2b2f35"/>
    <circle r="${R * 0.62}" fill="${H}565c64"/><circle r="${R * 0.62}" fill="none" stroke="${H}7b828b" stroke-width="1"/>
    <path d="M${R * 0.4} ${-R * 0.5} A${R * 0.64} ${R * 0.64} 0 0 1 ${R * 0.62} ${R * 0.14}" fill="none" stroke="${H}b9402c" stroke-width="${R * 0.16}"/>
    <g transform="rotate(${giro})">${Array.from({ length: radios }, (_, i) => `<path d="${brazo}" transform="rotate(${(360 / radios) * i})" fill="${H}d3d7dc"/>`).join("")}</g>
    <circle r="${R - 0.9}" fill="none" stroke="${H}dfe3e7" stroke-width="2.2"/>
    <path d="M${-R + 1} 0 A${R - 1} ${R - 1} 0 0 0 ${R - 1} 0" fill="none" stroke="${H}8b929b" stroke-width="2.2"/>
    <circle r="${R * 0.2}" fill="${H}aeb4bb"/><circle r="${R * 0.1}" fill="${H}5c636c"/>
  </g>`;
};

const AUTOS: Record<string, Forma> = {
  sedan: {
    caja: "0 8 600 206", ejes: [146, 476], r: 40, rin: 0.75, y: 160,
    cuerpo: "M40 178C29 178 23 172 22 161L19.5 138C18.5 120 20 106 26 93C28.5 85.5 34 81 43 79C62 75 80 72.5 96 68C128 49 162 34 206 29C240 25.2 284 25.6 314 31C352 38.5 392 62 424 84.5C470 86 526 90.5 555 101C571 107 580 116 581.5 131L582.5 152C583 163 581 168 576 172C571 177.5 562 179 549 179L518.3 178A46 46 0 1 0 433.7 178L188.3 178A46 46 0 1 0 103.7 178Z",
    vidrio: "M126 74.5C150 55 178 42.5 212 38C246 34.2 282 34.6 308 39.2C338 46 370 66 395 86.5C330 84.5 218 79.5 126 74.5Z",
    cristales: "M320 32.5C354 40 393 62.5 424 84.5L411 86C382 65 348 46 314 36.5ZM100 66C130 48 163 33.5 200 29.5L204 33.5C170 38 140 51 112 69.5Z",
    postes: "M262 30L272 30L275 90L262 90ZM176 40L180.5 38L170 84L165 84Z",
    puertas: "M270 82C271 112 271 146 269 172M396 86C401 112 401 146 398 172L200 172C197 146 181 134 176 112C173 100 171 90 169 78",
    hombro: "M22 104C130 92 300 97 420 104C480 107 530 109 572 114.5",
    hombroLuz: "M24 101.5C130 89.5 300 94.5 420 101.5C480 104.5 530 106.5 570 112",
    talle: "M206 158C290 154 370 146 428 133",
    estribo: "M100 172L190 171L432 171L522 172L560 173L560 186L90 186L36 172Z",
    faro: "M580 121C570 111.5 550 106 520 105C526 114 548 122.5 581 124.5Z",
    faroLuz: "M527 107.8C548 109.5 565 114 576.5 121",
    cala: "M20.3 113C40 112.5 62 108.5 80 101C64 96.5 44 95.5 25 96.5C22.5 101 21 107 20.3 113Z",
    calaLuz: "M24.5 104C42 103.5 58 102.3 71 100.5",
    entrada: "M583 146C574 145 562 146 554 150C559 158 571 161 583 160.5Z",
    fascia: "M24 164C40 166 62 166 84 164L88 178L40 179C31 178 26 173 24 164Z",
    manijas: [[282, 97.5], [186, 95]],
    espejo: [384, 74], tapa: [112, 100],
  },
  hatchback: {
    caja: "0 8 570 206", ejes: [122, 434], r: 40, rin: 0.75, y: 160,
    cuerpo: "M62 178C50 178 44 172 43 161L40.5 136C40 121 46.5 111 49 95C51.5 78 58 60 70 45C76 34 92 28.5 116 26C168 20.5 236 20 272 26.5C310 34 348 60 380 86C424 87 474 91.5 502 102C519 108.5 527 118 528.5 133L529.5 152C530 163 528 168 524 172C519 177.5 510 179 498 179L476.3 178A46 46 0 1 0 391.7 178L164.3 178A46 46 0 1 0 79.7 178Z",
    vidrio: "M92 78.5C94 60 104 44 128 37.5C170 32 234 31.5 264 36.5C296 43.5 328 66 351 88C266 86.5 172 83 92 78.5Z",
    cristales: "M279 28C314 36 351 62 380 86L367 87.5C340 66 308 45 273 33ZM57 73C61 62 66 52 74 44L84 47C76 54 70 64 67 75Z",
    postes: "M226 26L236 26L240 92L227 92ZM142 32L147 31L139 88L133.5 88Z",
    puertas: "M235 84C236 112 236 146 234 172M353 88C358 112 358 146 355 172L176 172C173 148 160 134 154 114C150 102 143 92 138 82",
    hombro: "M42 113C130 98 260 100 376 106C430 108 480 110 519 115.5",
    hombroLuz: "M43 110.5C130 95.5 260 97.5 376 103.5C430 105.5 480 107.5 517 113",
    talle: "M182 158C260 154 330 146 386 133",
    estribo: "M80 171L166 170L392 170L480 172L512 173L512 186L70 186L60 172Z",
    faro: "M527 123C518 113 498 107 469 106C475 116 496 125 528 126.5Z",
    faroLuz: "M476 109C496 111 512 115.5 523.5 123",
    cala: "M41.5 118C56 116 71 109.5 82 98C72 94.5 61 94 50.5 95.5C46 102 42.5 109 41.5 118Z",
    calaLuz: "M46 109C57 107.5 66 104 74 98.5",
    entrada: "M530 147C521 146 509 147 501 151C506 159 518 162 530 161.5Z",
    fascia: "M44 160C56 164 66 164 76 160L74 178L62 179C52 178 46 172 44 160Z",
    manijas: [[247, 100], [159, 98]],
    espejo: [340, 75.5], tapa: [100, 108],
    aleron: "M70 45C74 34 90 28.5 116 26L122 31C102 34.5 88 39.5 79 48Z",
  },
  suv: {
    caja: "0 -14 552 228", ejes: [127, 428], r: 45, rin: 0.74, y: 155,
    cuerpo: "M40.2 173C27.4 172 21.8 166 20.9 154L18.2 120C17.7 104 22.8 94 25.1 77C27.8 54 32.9 33 43 18C47.6 10 58.6 6 77 4C139.6 -3 231.6 -5 277.6 2C312.6 9 345.7 34 374.2 60C417.4 61.5 483.7 65 511.3 75C526 81 532.4 91 533.4 107L534.7 150C534.7 163 528.8 171 515.9 172L477 172A52 52 0 1 0 379 172L176 172A52 52 0 1 0 78 172Z",
    vidrio: "M56.8 52C60.5 36 67.8 24 80.7 16.5C148.8 9 227.9 7.5 270.2 13C299.7 20 325.4 41 347.5 62.5C248.2 61.5 147 58 56.8 52Z",
    cristales: "M284 3.5C316.2 11 347.5 35.5 374.2 60L362.2 61.5C337.4 40 308.9 20 278.5 9ZM28.3 58C30 45 35 33 42 22L55 27C46 36 41 47 39 59.5Z",
    postes: "M225.2 4L235.3 4L239 68L226.1 68ZM134.1 8L140.5 8L135 64L127.6 64Z",
    puertas: "M233.4 60C234.4 92 234.4 130 232.5 160M350.3 62C355.8 92 355.8 130 353 160L185.6 160C181.9 134 165.4 118 156.2 96C150.6 84 137.8 74 132.2 62",
    hombro: "M18.6 98C121.2 82 259.2 84 369.6 90C434 92 489.2 93.5 527.8 99",
    hombroLuz: "M19.1 95.5C121.2 79.5 259.2 81.5 369.6 87.5C434 89.5 489.2 91 526 96.5",
    talle: "M187.4 146C259.2 142 323.6 134 373.3 121",
    plastico: "M20 146C38.4 150 56.8 150 75.2 148C78.9 118 101 96 126.7 96C156.2 96 178.2 122 180.1 156L375.1 156C377 122 399 96 428.5 96C456.1 96 478.2 118 481.8 146C498.4 146 518.6 143 534.3 138L534.3 190L18.2 190Z",
    faro: "M532.9 97C523.2 87.5 504.8 81.5 476.3 80C481.8 90 502.1 99.5 533.4 101Z",
    faroLuz: "M482.8 83C503 85 518.6 89.5 529.2 97",
    cala: "M18.6 105C34.7 103.5 51.3 97.5 62.3 86C52.2 81 38.4 79.5 25.1 80C21.4 88 19.1 96 18.6 105Z",
    calaLuz: "M22.8 94.5C34.7 93.5 45.8 90.5 54 86",
    entrada: "M535.2 116C526 116 515 118 508.5 122C513.1 129 525.1 131 535.2 130Z",
    manijas: [[246, 81.5], [158, 80]],
    espejo: [337, 49.5], tapa: [90, 84],
    rieles: "M89.9 -2C148.8 -8.5 218.7 -10 266.6 -5M99.1 -2.5L97.3 3M255.5 -5.5L259.2 0",
    aleron: "M43 18C47.6 10 58.6 6 77 4L86.2 8C70.6 10.5 58.6 16 50.4 25Z",
  },
  van: {
    caja: "0 -40 604 256", ejes: [150, 452], r: 44, rin: 0.72, y: 156,
    cuerpo: "M44 173C32 172 26 166 25 154L22.5 100C21.5 70 22 40 26 10C28 -6 34 -16 50 -20C122 -28 300 -31 392 -27C418 -25 432 -15 444 4L506 66C540 72 560 76 570 88C578 98 580 112 580 130L581 150C581 163 575 171 562 172L500 172A51 51 0 1 0 404 172L198 172A51 51 0 1 0 102 172Z",
    vidrio: "M64 -13C64 -13 200 -17 330 -16L424 -14C440 -10 452 8 470 56L64 56Z",
    cristales: "M436 -14C446 -4 452 10 508 70L494 70C466 42 452 22 424 -10ZM26 12C28 -6 34 -16 50 -20L66 -14C48 -9 41 0 39 14Z",
    postes: "M327 -18L339 -18L339 58L327 58ZM177 -17L187 -17L187 58L177 58Z",
    puertas: "M333 -10C334.500 40 334.500 120 332 162M182 -10C183.500 40 183 120 181 162M181 162L332 162M452 52C460 84 460 122 457 162L333 162M112 20C113 70 113 120 112 160",
    hombro: "M23 98C140 90 300 90 440 94C500 96 545 99 579 106",
    hombroLuz: "M24 95.500C140 87.500 300 87.500 440 91.500C500 93.500 545 96.500 578 103",
    talle: "M212 148C296 146 372 141 400 135",
    plastico: "M20 146C38 150 56 150 94 148C98 118 122 100 150 100C178 100 202 118 206 156L396 156C400 122 424 100 452 100C480 100 502 118 506 146C524 146 556 143 580 138L580 190L18 190Z",
    faro: "M579 98C569 89 551 83 523 81C528 91 549 101 580 103Z",
    faroLuz: "M530 84C550 86 566 91 576 98",
    cala: "M25 66C32 62 40 62 46 64L44 118C38 120 30 120 24 119Z",
    calaLuz: "M34 70L33 112",
    entrada: "M581 122C572 122 561 124 554 128C559 135 571 137 581 136Z",
    manijas: [[348, 60], [302, 60]],
    espejo: [440, 42], tapa: [96, 80],
  },
  pickup: {
    caja: "-4 -24 648 238", ejes: [144, 518], r: 47, rin: 0.7, y: 153,
    cuerpo: "M24 166C15 166 12 161 12 153L10.5 78C10.5 69 14 65 22 64.5L247 63C250 40 256 12 263 -2C267 -10 277 -13 298 -13.5C346 -15 382 -13 400 -7C424 3 446 32 463 60C520 60.5 584 61.5 610 67C623 70.5 629 79 629.5 92L631.5 144C631 158 624 166 610 167L570.2 167A54 54 0 1 0 465.8 167L196.2 167A54 54 0 1 0 91.8 167Z",
    vidrio: "M264.5 56C266 38 270 18 275 6C278 -0.5 284 -2.5 298 -3C340 -4 374 -3 391 1C411 9 429 35 442 59.5C380 58.5 320 57 264.5 56Z",
    cristales: "M405 -5C426 5 447 33 463 60L451 61C436 36 420 13 398 -1ZM262 58C263 38 266 18 270 6L281 3C278 22 276 40 275 58Z",
    postes: "M343 -12L354 -12L358 62L344 62Z",
    puertas: "M44 68L44 150M250 63L250 156M352 58C353 90 353 128 351 156M444 60C450 90 450 128 447 156L256 156",
    hombro: "M11 92C130 84 330 84 460 87C530 87.5 590 88.5 628 92",
    hombroLuz: "M11 89.5C130 81.5 330 81.5 460 84.5C530 85 590 86 626 89.5",
    talle: "M208 142C300 139 390 132 456 121",
    plastico: "M8 146L92 148C94 118 116 98 144 98C174 98 198 122 202 156L458 156C462 122 488 97 518 97C548 97 570 118 574 144L634 138L634 190L8 190Z",
    faro: "M629 80C616 76.5 602 75.5 586 76C588 87 604 95 630 96Z",
    faroLuz: "M592 79C605 78.5 617 79.5 626 82.5",
    cala: "M10.8 74C16 73 23 73 29 74.5L28 108C22 110 16 110 11.3 109.5Z",
    calaLuz: "M20 78L19.5 104",
    entrada: "M631 106L606 107C603 112 604 120 608 125L632 126Z",
    manijas: [[366, 77.5], [272, 77.5]],
    espejo: [432, 45], tapa: [216, 80],
    caja2: "M14 70L246 68.5",
  },
};

/** El interior de un <svg>: la pintura se pone con la variable --pintura del propio <svg>. */
export interface Dibujo {
  caja: string;
  interior: string;
}

export function dibujar(tipo: string): Dibujo {
  if (tipo === "moto") return moto();
  const a = AUTOS[tipo] ?? AUTOS.sedan!, id = `a${++n}`, [t, d] = a.ejes;
  const [ex, ey] = a.espejo;
  const claro = `color-mix(in srgb, var(--pintura) 62%, ${H}ffffff)`, obscuro = `color-mix(in srgb, var(--pintura) 62%, ${H}000000)`;
  return { caja: a.caja, interior: `<defs>
    <clipPath id="${id}c"><path d="${a.cuerpo}"/></clipPath>
    <clipPath id="${id}v"><path d="${a.vidrio}"/></clipPath>
    <linearGradient id="${id}l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${H}ffffff" stop-opacity=".34"/><stop offset=".34" stop-color="${H}ffffff" stop-opacity=".12"/><stop offset=".5" stop-color="${H}ffffff" stop-opacity="0"/><stop offset=".62" stop-color="${H}000000" stop-opacity=".04"/><stop offset="1" stop-color="${H}000000" stop-opacity=".34"/></linearGradient>
    <linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${H}3d4a55"/><stop offset="1" stop-color="${H}1b2229"/></linearGradient>
    <radialGradient id="${id}s"><stop offset="0" stop-color="${H}000000" stop-opacity=".42"/><stop offset=".7" stop-color="${H}000000" stop-opacity=".2"/><stop offset="1" stop-color="${H}000000" stop-opacity="0"/></radialGradient>
  </defs>
  <ellipse cx="${(t + d) / 2}" cy="200" rx="${(d - t) / 2 + 128}" ry="11" fill="url(#${id}s)"/>
  <path d="${[t, d].map((x) => `M${x - a.r - 9} ${a.y}A${a.r + 9} ${a.r + 9} 0 0 1 ${x + a.r + 9} ${a.y}V171H${x - a.r - 9}Z`).join("")}M${t} 160H${d}V184H${t}Z" fill="${H}0c0d0f"/>
  ${a.rieles ? `<path d="${a.rieles}" fill="none" stroke="${H}2a2e33" stroke-width="3.6" stroke-linecap="round"/>` : ""}
  <path d="${a.cuerpo}" fill="var(--pintura)"/>
  <g clip-path="url(#${id}c)">
    <path d="${a.cuerpo}" fill="url(#${id}l)"/>
    <path d="${a.talle}" fill="none" stroke="${obscuro}" stroke-width="2.2" opacity=".45"/><path d="${a.talle}" transform="translate(0 2.2)" fill="none" stroke="${claro}" stroke-width="1.6" opacity=".55"/>
    <path d="${a.cristales}" fill="${H}1d242b"/>
    <path d="${a.hombro}" fill="none" stroke="${obscuro}" stroke-width="2.6" opacity=".5"/>
    <path d="${a.hombroLuz}" fill="none" stroke="${claro}" stroke-width="2.4" opacity=".9"/>
    ${a.plastico ? `<path d="${a.plastico}" fill="${H}24272b"/>` : `<path d="${a.estribo}" fill="${H}1f2226"/><path d="${a.fascia}" fill="${H}1f2226"/>`}
    ${a.caja2 ? `<path d="${a.caja2}" fill="none" stroke="${H}1f2226" stroke-width="5"/>` : ""}
    ${a.aleron ? `<path d="${a.aleron}" fill="${H}1b1e22"/>` : ""}
    <path d="${a.entrada}" fill="${H}15171a"/>
  </g>
  <path d="${a.puertas}" fill="none" stroke="${H}000000" stroke-opacity=".42" stroke-width="1.5" stroke-linejoin="round"/>
  <path d="${a.vidrio}" fill="url(#${id}g)" stroke="${H}15181b" stroke-width="2.2" stroke-linejoin="round"/>
  <g clip-path="url(#${id}v)">
    <path d="M${ex - 74} -20H${ex - 40}L${ex - 86} 100H${ex - 136}ZM${ex - 30} -20H${ex - 20}L${ex - 66} 100H${ex - 78}ZM${ex - 190} -20H${ex - 164}L${ex - 206} 100H${ex - 240}Z" fill="${H}ffffff" opacity=".1"/>
    <path d="${a.postes}" fill="${H}101215"/>
  </g>
  ${a.manijas.map(([x, y]) => `<rect x="${x}" y="${y}" width="21" height="4.6" rx="2.3" fill="${claro}"/><rect x="${x}" y="${y + 3.4}" width="21" height="1.6" rx=".8" fill="${H}000000" opacity=".4"/>`).join("")}
  <rect x="${a.tapa[0]}" y="${a.tapa[1]}" width="15" height="13" rx="3.5" fill="none" stroke="${H}000000" stroke-opacity=".3" stroke-width="1.3"/>
  <path d="${a.faro}" fill="${H}dfe8ee" stroke="${H}0f1114" stroke-opacity=".5" stroke-width="1.2"/><path d="${a.faroLuz}" fill="none" stroke="${H}ffffff" stroke-width="3" stroke-linecap="round"/>
  <path d="${a.cala}" fill="${H}8e1d18" stroke="${H}0f1114" stroke-opacity=".4" stroke-width="1"/><path d="${a.calaLuz}" fill="none" stroke="${H}ff6a55" stroke-width="2.8" stroke-linecap="round"/>
  <g transform="translate(${ex} ${ey})"><path d="M-3 12.5C-7 4 -3 -2 6 -3C14 -3.5 19 0 19 6C19 11 15 13.5 9 13.5Z" fill="var(--pintura)" stroke="${H}000000" stroke-opacity=".35" stroke-width="1"/><path d="M-3 12.5C-4.5 9.5 -4.8 7 -4 5C2 9 12 10 18.5 8.5C17.5 12 14 13.5 9 13.5Z" fill="${H}000000" opacity=".45"/></g>
  ${rueda(t, a.y, a.r, a.rin, 5, 8)}${rueda(d, a.y, a.r, a.rin, 5, 30)}` };
}

function moto(): Dibujo {
  const id = `a${++n}`;
  const radios = (g: number) => [0, 72, 144, 216, 288].map((r) => `<path d="M-6 -11L-2.5 -49H2.5L6 -11Z" transform="rotate(${r})" fill="${H}aeb4bb"/>`).join("");
  const llanta = (x: number, g: number, disco: boolean) => `<g transform="translate(${x} 134)"><circle r="59" fill="none" stroke="${H}17191c" stroke-width="14"/><circle r="65.5" fill="none" stroke="${H}3a3e44" stroke-width="1.2"/><circle r="51" fill="none" stroke="${H}0d0e10" stroke-width="2"/><circle r="49" fill="none" stroke="${H}c9ced4" stroke-width="4"/><g transform="rotate(${g})">${radios(g)}</g>${disco ? `<circle r="29" fill="${H}8b929b"/><circle r="29" fill="none" stroke="${H}c9ced4" stroke-width="1.5"/><circle r="19" fill="${H}565c64"/><g fill="${H}3a3f46">${[0, 45, 90, 135, 180, 225, 270, 315].map((r) => `<circle cx="24" cy="0" r="2.2" transform="rotate(${r})"/>`).join("")}</g>` : `<circle r="24" fill="none" stroke="${H}7b828b" stroke-width="4"/>`}<circle r="13" fill="${H}4a5058"/><circle r="5" fill="${H}c9ced4"/></g>`;
  const metal = (d: string, ancho: number) => `<path d="${d}" fill="none" stroke="${H}6b727b" stroke-width="${ancho}" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="${H}d3d7dc" stroke-width="${ancho * 0.36}" stroke-linecap="round" stroke-linejoin="round" transform="translate(0 -${ancho * 0.18})"/>`;
  return { caja: "40 -14 540 228", interior: `<defs><linearGradient id="${id}l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${H}ffffff" stop-opacity=".42"/><stop offset=".5" stop-color="${H}ffffff" stop-opacity="0"/><stop offset="1" stop-color="${H}000000" stop-opacity=".32"/></linearGradient>
  <radialGradient id="${id}s"><stop offset="0" stop-color="${H}000000" stop-opacity=".4"/><stop offset="1" stop-color="${H}000000" stop-opacity="0"/></radialGradient></defs>
  <ellipse cx="312" cy="200" rx="250" ry="10" fill="url(#${id}s)"/>
  ${llanta(168, 10, false)}${llanta(456, 28, true)}
  <path d="M168 128L266 114L270 132L168 144Z" fill="${H}2f343a"/><path d="M168 128L266 114" stroke="${H}6b727b" stroke-width="2.4" stroke-linecap="round"/>
  <path d="M208 120L240 52" stroke="${H}1c1f23" stroke-width="9" stroke-linecap="round"/><path d="M212 112L236 62" stroke="${H}d8402c" stroke-width="9" stroke-linecap="butt" stroke-dasharray="3 3.600"/>
  <path d="M168 136L282 142" stroke="${H}2a2e33" stroke-width="3.400" stroke-dasharray="4 2"/>
  <path d="M236 70L270 122M392 50L316 100L292 124" fill="none" stroke="${H}23272c" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M262 108H332L350 126L346 160C330 172 290 174 268 166L256 134Z" fill="${H}565c64"/><path d="M262 108H332L350 126" fill="none" stroke="${H}8b929b" stroke-width="2.600" stroke-linejoin="round"/>
  <path d="M318 62L358 50L384 92L344 112Z" fill="${H}7b828b"/><path d="M322 70L356 59M326 79L362 68M331 88L368 77M336 97L374 86" stroke="${H}3a3f46" stroke-width="2.600" stroke-linecap="round"/>
  <path d="M316 62L360 49" stroke="${H}c9ced4" stroke-width="3" stroke-linecap="round"/>
  <circle cx="290" cy="142" r="17" fill="${H}8b929b"/><circle cx="290" cy="142" r="10" fill="${H}565c64"/><circle cx="290" cy="142" r="4" fill="${H}c9ced4"/><circle cx="330" cy="144" r="10" fill="${H}7b828b"/>
  ${metal("M372 100C394 112 398 146 372 164C356 176 320 178 288 178L226 176", 12)}
  <path d="M112 134C110 129 113 125 119 126L240 160C248 162 250 180 242 181L124 150C116 148 113 141 112 134Z" fill="${H}a4abb3"/><path d="M118 129L242 165" stroke="${H}eef1f4" stroke-width="3" stroke-linecap="round"/><path d="M112 134C110 129 113 125 119 126L127 128L124 151L120 150C115 147 113 141 112 134Z" fill="${H}3a3f46"/>
  <path d="M404 40L440 100" stroke="${H}1c1f23" stroke-width="13" stroke-linecap="round"/><path d="M404 40L440 100" stroke="${H}4a5058" stroke-width="6" stroke-linecap="round"/>
  <path d="M438 96L456 134" stroke="${H}8b929b" stroke-width="10" stroke-linecap="round"/><path d="M436 96L454 132" stroke="${H}e2e6ea" stroke-width="3" stroke-linecap="round"/>
  <path d="M446 108L462 116L458 128L446 122Z" fill="${H}d8402c"/><path d="M446 108L462 116L458 128L446 122Z" fill="url(#${id}l)"/>
  <path d="M388 106A76 76 0 0 1 512 88" fill="none" stroke="var(--pintura)" stroke-width="11" stroke-linecap="round"/><path d="M392 100A76 76 0 0 1 478 58" fill="none" stroke="${H}ffffff" stroke-opacity=".38" stroke-width="2.600" stroke-linecap="round"/>
  <path d="M104 108A74 74 0 0 1 238 98" fill="none" stroke="${H}23272c" stroke-width="7" stroke-linecap="round"/>
  <path d="M96 56C124 40 168 44 214 56L292 64L290 82C236 88 184 84 150 72C128 64 108 62 96 56Z" fill="${H}23272c"/><path d="M134 50C168 47 206 55 276 64" fill="none" stroke="${H}4a5058" stroke-width="2.400" stroke-linecap="round"/>
  <path d="M96 50C118 36 150 36 176 44L170 56C146 52 120 54 98 58Z" fill="var(--pintura)"/><path d="M96 50C118 36 150 36 176 44L170 56C146 52 120 54 98 58Z" fill="url(#${id}l)"/>
  <path d="M92 52L106 49L110 62L96 64Z" fill="${H}d8402c"/><path d="M92 52L98 51" stroke="${H}ff8a76" stroke-width="2.400" stroke-linecap="round"/>
  <path d="M284 60C288 32 326 14 368 22C390 27 404 42 398 62C390 82 358 90 326 92C300 94 282 82 284 60Z" fill="var(--pintura)"/><path d="M284 60C288 32 326 14 368 22C390 27 404 42 398 62C390 82 358 90 326 92C300 94 282 82 284 60Z" fill="url(#${id}l)"/>
  <path d="M298 56C316 40 350 34 384 40" fill="none" stroke="${H}ffffff" stroke-opacity=".55" stroke-width="3" stroke-linecap="round"/><path d="M366 20L384 22" stroke="${H}2a2e33" stroke-width="7" stroke-linecap="round"/>
  <path d="M392 36L382 12L358 6" fill="none" stroke="${H}2a2e33" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M372 8L352 4" stroke="${H}17191c" stroke-width="10" stroke-linecap="round"/><path d="M380 14L368 -4" stroke="${H}2a2e33" stroke-width="3"/><ellipse cx="364" cy="-6" rx="11" ry="5.500" fill="${H}2a2e33"/><ellipse cx="364" cy="-6" rx="8" ry="3.200" fill="${H}8b929b"/>
  <path d="M388 40C404 34 420 38 424 48" fill="none" stroke="${H}23272c" stroke-width="9" stroke-linecap="round"/><ellipse cx="396" cy="34" rx="10" ry="6" fill="${H}1c1f23"/><ellipse cx="396" cy="33" rx="6.500" ry="3.200" fill="${H}5a8fbd"/>
  <circle cx="432" cy="64" r="22" fill="${H}1c1f23"/><circle cx="432" cy="64" r="19" fill="${H}c9ced4"/><circle cx="432" cy="64" r="15.500" fill="${H}eef3f6"/><path d="M420 60A14 14 0 0 1 436 51" fill="none" stroke="${H}ffffff" stroke-width="3" stroke-linecap="round"/><path d="M432 64m-15.500 0a15.500 15.500 0 0 0 31 0" fill="${H}000000" opacity=".08"/>
  <path d="M258 168H294" stroke="${H}1c1f23" stroke-width="6" stroke-linecap="round"/>` };
}
