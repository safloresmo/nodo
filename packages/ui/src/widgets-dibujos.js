// Los dibujos de los widgets del iPhone, en un solo sitio: el guion de Scriptable los pinta con DrawContext y la vista previa de la web los
// pinta en SVG, con las mismas formas. El servidor pega este archivo dentro del guion (sin los `export`), así que aquí no hay nada que dependa
// del navegador ni de Scriptable. Un dibujo es { w, h, ops }; cada op es { p: puntos, f: relleno, s: contorno, lw, a, c: false si va abierta }.
// Los colores son nombres: un token (tinta, hoja, gris, raya, rojo, acento, suave), «a:casa» o «s:casa» (el acento o el tono suave de un área),
// blanco, negro, o un tono de la persona («#rrggbb», el de su medicina o su auto).

const TAU = Math.PI * 2;
const H = "#";
const gira = (pts, ang, cx, cy) => {
  if (!ang) return pts;
  const c = Math.cos((ang * Math.PI) / 180), s = Math.sin((ang * Math.PI) / 180);
  return pts.map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
};
const el = (cx, cy, rx, ry, ang = 0, n = 40) => gira(Array.from({ length: n }, (_, i) => [cx + rx * Math.cos((TAU * i) / n), cy + ry * Math.sin((TAU * i) / n)]), ang, cx, cy);
const rr = (x, y, w, h, r, ang = 0) => {
  r = Math.min(r, w / 2, h / 2);
  const pts = [];
  for (const [cx, cy, a0] of [[x + w - r, y + r, -90], [x + w - r, y + h - r, 0], [x + r, y + h - r, 90], [x + r, y + r, 180]])
    for (let i = 0; i <= 6; i++) pts.push([cx + r * Math.cos(((a0 + 15 * i) * Math.PI) / 180), cy + r * Math.sin(((a0 + 15 * i) * Math.PI) / 180)]);
  return gira(pts, ang, x + w / 2, y + h / 2);
};
const arco = (cx, cy, rx, ry, a0, a1, n = 20) => Array.from({ length: n + 1 }, (_, i) => { const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; });
const pares = (xs) => Array.from({ length: xs.length / 2 }, (_, i) => [xs[2 * i], xs[2 * i + 1]]);
const forma = (p, f, s = null, lw = 3, a = 1) => ({ p, f, s, lw, a });
const trazo = (p, s, lw = 3, a = 1) => ({ p, f: null, s, lw, a, c: false });
const sombra = (cx, cy, rx, ry, a = 0.16) => forma(el(cx, cy, rx, ry), "negro", null, 0, a);
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
// mezcla un tono de la persona con blanco (255) o negro (0) para sacar su luz y su borde
const mez = (h, a, t) => "#" + rgb(h).map((v) => Math.round(v + (a - v) * t).toString(16).padStart(2, "0")).join("");

/** Pone un dibujo en otro: lo corre (x, y) y lo escala k; el grosor del trazo no baja de 1.2 */
function colocar(ops, x, y, k) {
  return ops.map((o) => ({ ...o, p: o.p.map(([px, py]) => [x + px * k, y + py * k]), lw: o.lw ? Math.max(1.2, o.lw * k) : 0 }));
}

// ---- texto que cabe --------------------------------------------------------------------------------------------------------------

/** Ajusta un texto a un ancho en puntos: nunca parte una palabra (baja el tamaño hasta 72 % y, si aun así no cabe, recorta con «…»). Devuelve el texto (ya recortado) y cuántos renglones ocupa. */
export function encajar(t, ancho, tam, lineas = 1, negrita = false, minimo = 0.72) {
  const cw = (s) => s * (negrita ? 0.6 : 0.55);
  const palabras = String(t ?? "").split(/\s+/).filter(Boolean);
  const larga = Math.max(0, ...palabras.map((p) => p.length));
  const partir = (s) => {
    const por = Math.max(2, Math.floor(ancho / cw(s))), ls = [];
    let cur = "";
    for (const p of palabras) {
      const q = p.length > por ? p.slice(0, por - 1) + "…" : p;
      if ((cur ? cur.length + 1 : 0) + q.length <= por) cur = cur ? `${cur} ${q}` : q;
      else { ls.push(cur); cur = q; }
    }
    if (cur) ls.push(cur);
    return { ls, por };
  };
  // baja el tamaño hasta que todo quepa en las líneas dadas, sin pasar de `minimo`; si aun así no cabe, recorta
  let s = tam, { ls, por } = partir(s);
  while ((ls.length > lineas || larga > por) && s > tam * minimo) { s -= 0.5; ({ ls, por } = partir(s)); }
  if (ls.length > lineas) {
    const k = ls.slice(0, lineas);
    // se quitan palabras enteras hasta que quepa el «…»; solo una palabra sola que no cabe se corta
    const u = k[lineas - 1].replace(/…$/, "").split(" ");
    while (u.length > 1 && u.join(" ").length + 1 > por) u.pop();
    k[lineas - 1] = (u.join(" ").length + 1 > por ? u.join(" ").slice(0, por - 1) : u.join(" ")).replace(/[\s,.;:–-]+$/, "") + "…";
    return { t: k.join(" "), tam: s, n: lineas };
  }
  return { t: ls.join(" "), tam: s, n: Math.max(1, ls.length) };
}

export const recorta = (t, n) => (t.length <= n ? t : t.slice(0, n).replace(/\s+\S*$/, "").replace(/[,.;:–-]+$/, "") + "…");
export const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
export const diasTexto = (n) => (n < 0 ? `hace ${plural(-n, "día", "días")}` : n === 0 ? "hoy" : n === 1 ? "mañana" : `en ${n} días`);
export const horaCorta = (h) => String(h).replace(/^0/, "");
const diaUtc = (iso) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
/** Días de `hoy` a `fecha` (ambas «aaaa-mm-dd») */
export const diasPara = (fecha, hoy) => Math.round((diaUtc(fecha) - diaUtc(hoy)) / 86400000);
/** «Cita, 14:00–21:30» ya trae su hora en la propia fila: se quita para no decirla dos veces */
export const limpiarEvento = (texto, hora) => String(texto).replace(/^\d{1,2}:\d{2}\s+/, "").replace(/[,\s·–-]*\d{1,2}:\d{2}(?:\s*[–-]\s*\d{1,2}:\d{2})?\s*$/, "").trim() || String(texto);
/** «Vas bien», «Vas justo» o «No alcanza», sin decir cuánto: sale de la forma de la tira */
export function estadoPuedes(d) {
  if (d.negativo || d.sin_margen) return "No alcanza";
  const f = d.forma ?? [];
  return f.length && f[f.length - 1] < 0.2 ? "Vas justo" : "Vas bien";
}
/** Lo que dice la pantalla de bloqueo: título, dato, extra y la marca corta del círculo */
export function lineasDeBloqueo(v) {
  const d = v.datos ?? {};
  switch (v.clase) {
    case "puedes": return [v.nombre, `${estadoPuedes(d)}${d.negativo || d.sin_margen ? "" : " hoy"}`, `${plural(d.dias_al_pago, "día", "días")} para tu pago`, String(d.dias_al_pago)];
    case "dia": {
      const e = d.eventos[0], otros = d.eventos.length - 1;
      return ["Tu día", e ? `${horaCorta(e.hora)} ${limpiarEvento(e.texto, e.hora)}` : d.por_hacer ? `${d.por_hacer} por hacer` : "Día libre", [otros > 0 ? `y ${otros} más con hora` : "", e && d.por_hacer ? `${d.por_hacer} por hacer` : ""].filter(Boolean).join(" · "), String(d.dia)];
    }
    case "toma": return d.listo ? ["Medicinas", "Listo por hoy", `${d.hechas} de ${d.horas} tomas`, `${d.hechas}/${d.horas}`] : ["Sigue tu toma", `Toma a las ${d.siguiente.hora}`, `Van ${d.hechas} de ${d.horas}`, `${d.hechas}/${d.horas}`];
    case "pagos": {
      const p = d.pagos[0];
      return ["Próximos pagos", d.n_semana ? `${plural(d.n_semana, "pago", "pagos")} esta semana` : "Nada esta semana", p ? `${p.concepto}, ${p.dia} ${p.mes}` : "", String(d.n_semana)];
    }
    case "super": return ["Súper", `${d.n} por comprar`, d.cosas.slice(0, 3).map((c) => c.cosa).join(", "), String(d.n)];
    case "comida": return ["Hoy comes", d.hoy?.nombre ?? "Sin plan para hoy", d.despues[0] ? `${d.despues[0].dia} ${d.despues[0].nombre}` : "", "Hoy"];
    case "auto": return ["Tu auto", d.siguiente ? `${d.siguiente.texto} ${d.siguiente.dias != null ? diasTexto(d.siguiente.dias) : ""}`.trim() : d.nombre, d.nombre, d.siguiente?.dias != null ? String(Math.max(0, d.siguiente.dias)) : "—"];
    default: return [v.nombre, "", "", ""];
  }
}

// ---- la tira de días hasta el pago -----------------------------------------------------------------------------------------------

export function dibTira(forma_, w, h) {
  // con pocos días las barras no se ensanchan: se quedan de a lo más 16 de ancho
  const n = forma_.length, gap = n > 10 ? 2 : 3, bw = Math.min(16, Math.max(3, (w - gap * (n - 1)) / n));
  return { w, h, ops: forma_.map((f, i) => forma(rr(i * (bw + gap), h - Math.max(4, f * h), bw, Math.max(4, f * h), Math.min(3, bw / 2)), i === 0 || i === n - 1 ? "acento" : "suave")) };
}

// ---- el platillo ------------------------------------------------------------------------------------------------------------------

const sinTildes = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const PALABRAS = [
  ["sopa", /\b(sopa|caldo|pozole|crema|menudo|consome|birria|cocido|ramen|lentejas)\b/],
  ["tacos", /\b(tacos?|quesadillas?|tostadas?|enchiladas?|enmoladas?|gorditas?|sopes?|tlayudas?|flautas?|chilaquiles|burritos?|tamales?)\b/],
  ["pasta", /\b(pasta|espagueti|spaghetti|lasana|fideos?|macarrones|ravioles|tallarines|penne|fettuccini)\b/],
  ["carne", /\b(carne|pollo|bistec|filete|asado|milanesa|pescado|hamburguesas?|costillas?|arrachera|cerdo|res|chuletas?|salmon|camarones|albondigas|pechuga)\b/],
  ["ensalada", /\b(ensaladas?|bowl|verduras?|vegetales)\b/],
  ["desayuno", /\b(desayuno|huevos?|hotcakes?|omelette|molletes?|cereal|avena|fruta|licuado|yogur|pan|waffles?)\b/],
];
/** De qué platillo es, por las palabras del nombre (y de qué comida: «Hoy desayunas» es un desayuno) */
export function tipoDePlatillo(nombre, titulo = "") {
  const t = sinTildes(nombre);
  for (const [tipo, re] of PALABRAS) if (re.test(t)) return tipo;
  return /desayun/.test(sinTildes(titulo)) ? "desayuno" : "generico";
}
const plato = (r = 37) => [sombra(50, 90, r * 0.82, 4.5), forma(el(50, 48, r, r), "blanco", "tinta", 3), forma(el(50, 48, r * 0.74, r * 0.74), null, "negro", 2, 0.12)];
const vapor = (x, ph) => trazo(Array.from({ length: 14 }, (_, i) => [x + 3.2 * Math.sin((i / 13) * TAU * 1.1 + ph), 34 - (i / 13) * 24]), "gris", 3);
const PLATILLOS = {
  sopa: () => [
    sombra(50, 89, 32, 4.5), vapor(36, 0), vapor(50, 2), vapor(64, 4),
    forma([...arco(50, 46, 36, 34, 0, 180, 24)], "a:recetario", "tinta", 3),
    forma(el(50, 46, 36, 9), "a:viajes", "tinta", 3),
    forma(el(38, 46, 4, 3), "a:casa", null), forma(el(58, 48, 4, 3), "a:casa", null), forma(el(67, 45, 3.2, 2.6), "rojo", null), forma(el(47, 44, 3, 2.4), "rojo", null),
    forma(rr(36, 80, 28, 6, 3), "tinta"),
  ],
  tacos: () => {
    const taco = (cx, cy) => [
      forma([...arco(cx, cy, 20, 20, 180, 360, 18)], "s:proyectos", "tinta", 3),
      forma(el(cx, cy - 15, 13, 5.5, 0, 24), "a:casa", "tinta", 2.2),
      forma(el(cx - 5, cy - 16, 2.6, 2.6), "rojo"), forma(el(cx + 5, cy - 14, 2.6, 2.6), "rojo"),
    ];
    return [...plato(), ...taco(50, 52), ...taco(30, 66), ...taco(70, 66)];
  },
  ensalada: () => [
    sombra(50, 90, 31, 4.5), forma(el(50, 48, 38, 38), "s:casa", "tinta", 3), forma(el(50, 48, 30, 30), null, "a:casa", 2),
    ...[[-20, 33, 27], [40, 66, 31], [100, 60, 66], [165, 36, 70], [-70, 62, 30], [220, 40, 40]].map(([a, x, y]) => forma(el(x, y, 15, 6.5, a), "a:casa", "tinta", 2)),
    forma(el(50, 44, 7, 7), "rojo", "tinta", 2), forma(el(34, 52, 6, 6), "rojo", "tinta", 2), forma(el(64, 40, 6, 6), "rojo", "tinta", 2),
    forma(el(56, 58, 6.5, 6.5), "blanco", "tinta", 2), forma(el(42, 36, 5, 5), "a:viajes", "tinta", 2),
  ],
  carne: () => [
    ...plato(),
    forma(rr(53, 50, 14, 12, 6), "s:proyectos", "tinta", 2.4), forma(el(70, 38, 5, 5), "a:casa", "tinta", 2), forma(el(78, 48, 5, 5), "a:casa", "tinta", 2), forma(el(72, 56, 5, 5), "a:casa", "tinta", 2),
    forma(el(40, 48, 22, 17, -22), "a:recetario", "tinta", 3),
    ...[-12, 0, 12].map((d) => trazo([[27 + d * 0.5, 40 + d * 0.4], [47 + d * 0.5, 56 + d * 0.4]], "negro", 2.4, 0.35)),
    forma(el(50, 40, 4.5, 4.5), "hoja", "tinta", 2),
  ],
  pasta: () => [
    ...plato(),
    forma(el(50, 50, 25, 18, -10), "a:viajes", "tinta", 3),
    trazo(arco(50, 50, 20, 13, 190, 420, 24), "hoja", 3), trazo(arco(50, 50, 13, 8, 10, 280, 24), "hoja", 3), trazo(arco(50, 50, 6, 4, 30, 330, 16), "hoja", 2.6),
    forma(el(50, 50, 6, 5), "rojo", "tinta", 2), forma(el(62, 38, 7, 3.6, -30), "a:casa", "tinta", 2), forma(el(66, 44, 5.5, 3, 20), "a:casa", "tinta", 2),
  ],
  desayuno: () => [
    ...plato(),
    forma(el(46, 50, 21, 17, -12, 28).map(([x, y], i) => [x + 2.4 * Math.sin(i * 1.7), y + 2.4 * Math.cos(i * 2.3)]), "blanco", "tinta", 2.6),
    forma(el(46, 49, 8.5, 8.5), "a:proyectos", "tinta", 2.2), forma(el(43, 46, 2.2, 2.2), "blanco", null, 0, 0.8),
    forma(rr(62, 26, 18, 18, 4, 14), "s:proyectos", "tinta", 2.6), trazo([[66, 31], [76, 33]], "a:proyectos", 2),
    forma(rr(60, 60, 22, 7, 3.5, -22), "rojo", "tinta", 2.2),
  ],
  generico: () => [
    sombra(50, 90, 30, 4.5), forma(el(50, 48, 31, 31), "blanco", "tinta", 3), forma(el(50, 48, 22, 22), null, "negro", 2, 0.12),
    // tenedor
    forma(rr(8, 40, 3.6, 38, 1.8), "gris", "tinta", 1.8), forma(rr(4, 18, 3, 20, 1.5), "gris", "tinta", 1.6), forma(rr(9.6, 18, 3, 20, 1.5), "gris", "tinta", 1.6), forma(rr(15, 18, 3, 20, 1.5), "gris", "tinta", 1.6), forma(rr(4, 32, 14, 9, 4), "gris", "tinta", 1.8),
    // cuchillo
    forma(rr(88, 40, 3.6, 38, 1.8), "gris", "tinta", 1.8), forma([[88, 18], [93, 22], [93, 44], [88, 44]], "gris", "tinta", 1.8),
  ],
};
/** El platillo en una caja de 100 × 100 */
export function dibPlatillo(nombre, titulo) {
  return { w: 100, h: 100, ops: PLATILLOS[tipoDePlatillo(nombre, titulo)]() };
}

// ---- las pastillas ----------------------------------------------------------------------------------------------------------------

/** Una pieza de medicina según el dibujo que la persona eligió (los de la pantalla de Medicinas), en 100 × 100, con su sombra */
export function dibPastilla(tipo, hex) {
  const c = /^#[0-9a-f]{6}$/i.test(hex) ? hex : mez(`${H}999999`, 255, 0.5), borde = mez(c, 0, 0.55), luz = mez(c, 255, 0.55);
  const sol = sombra(50, 88, tipo === "Jarabe" ? 24 : 31, 4.5, 0.2);
  const cuerpo = {
    Redonda: () => [forma(el(50, 46, 33, 33), c, borde, 2.8), forma(el(50, 41, 25, 22), luz, null, 0, 0.5), trazo([[30, 47], [70, 47]], borde, 2.4, 0.7), trazo([[30, 50.5], [70, 50.5]], "blanco", 1.6, 0.8)],
    Ovalada: () => [forma(rr(9, 29, 82, 36, 18, -18), c, borde, 2.8), forma(rr(17, 33, 66, 18, 9, -18), luz, null, 0, 0.5), trazo(gira([[50, 31], [50, 63]], -18, 50, 47), borde, 2.4, 0.7), trazo(gira([[52.4, 31], [52.4, 63]], -18, 50, 47), "blanco", 1.6, 0.8)],
    Cápsula: () => {
      const L = 44, r = 20, g = -26, m = (pts) => gira(pts.map(([x, y]) => [x + 50, y + 46]), g, 50, 46);
      return [
        forma(m([...arco(-L + r, 0, r, r, 90, 270, 12), [0, -r], [0, r]]), c, borde, 2.8),
        forma(m([[0, r], [0, -r], ...arco(L - r, 0, r, r, 270, 450, 12)]), "blanco", borde, 2.8),
        trazo(m([[-L + r + 2, -r + 7], [-6, -r + 7]]), "blanco", 3.4, 0.7), trazo(m([[6, -r + 7], [L - r - 2, -r + 7]]), luz, 3.4, 0.7),
      ];
    },
    Perla: () => [forma(el(50, 46, 40, 25, -16), c, borde, 2.8), forma(el(55, 55, 27, 10, -16), luz, null, 0, 0.35), trazo(gira(arco(50, 46, 30, 15, 205, 262, 10), -16, 50, 46), "blanco", 4.4, 0.85)],
    Jarabe: () => [forma(rr(31, 12, 38, 14, 4), "blanco", borde, 2.4), forma(rr(37, 24, 26, 10, 3), c, borde, 2.4), forma(rr(23, 32, 54, 54, 10), c, borde, 2.8), forma(rr(31, 46, 38, 24, 3), "blanco", borde, 1.8), trazo([[36, 54], [64, 54]], borde, 2.4, 0.6), trazo([[36, 61], [55, 61]], borde, 2.4, 0.6)],
    Otra: () => [forma(rr(18, 22, 64, 56, 18, -10), c, borde, 2.8), forma(rr(24, 27, 52, 30, 12, -10), luz, null, 0, 0.5)],
  };
  return { w: 100, h: 100, ops: [sol, ...(cuerpo[tipo] ?? cuerpo.Otra)()] };
}
/** Hasta tres piezas en fila, cada una con su lugar y su sombra */
export function dibPastillas(tomas, w, h) {
  const n = Math.max(1, Math.min(3, tomas.length)), celda = w / n, k = Math.min(celda, h) / 100;
  return { w, h, ops: tomas.slice(0, n).flatMap((t, i) => colocar(dibPastilla(t.forma, t.color).ops, i * celda + (celda - 100 * k) / 2, (h - 100 * k) / 2, k)) };
}

// ---- el súper: una canasta que se llena -------------------------------------------------------------------------------------------

const BOTELLA = /\b(leche|agua|jugo|refresco|aceite|vino|cerveza|vinagre|yogur|crema|salsa|shampoo|detergente|suavizante|cloro)\b/;
const PAN = /\b(pan|bolillo|tortillas?|baguette|galletas?|donas?|pastel|panque)\b/;
const CAJA = /\b(arroz|pasta|cereal|cafe|azucar|sal|harina|avena|frijol|lentejas|galletas|papel|jabon|aspirinas?|pilas|servilletas|te|atun|latas?|sopa)\b/;
const FRUTA = [["rojo", "a:casa"], ["a:viajes", "a:casa"], ["a:casa", "tinta"]];
function articulo(cosa, i, cx, base) {
  const t = sinTildes(cosa);
  if (BOTELLA.test(t)) return [forma(rr(cx - 4.5, base - 44, 9, 8, 2), "a:auto", "tinta", 2), forma(rr(cx - 8, base - 38, 16, 38, 5), "blanco", "tinta", 2.4), forma(rr(cx - 8, base - 28, 16, 12, 1), "a:auto", null, 0, 0.9)];
  if (PAN.test(t)) return [forma(el(cx, base - 20, 22, 10.5, -28), "a:viajes", "tinta", 2.4), trazo(gira([[cx - 6, base - 25], [cx - 3, base - 17]], 0, 0, 0), "tinta", 2, 0.6), trazo([[cx + 1, base - 22], [cx + 4, base - 14]], "tinta", 2, 0.6)];
  if (CAJA.test(t)) return [forma(rr(cx - 10, base - 38, 20, 38, 3), "a:estudio", "tinta", 2.4), forma(rr(cx - 10, base - 30, 20, 11, 0), "blanco", null, 0, 0.85)];
  const [a, b] = FRUTA[i % FRUTA.length];
  return [forma(el(cx, base - 15, 13.5, 13, 0), a, "tinta", 2.4), trazo([[cx, base - 28], [cx + 2, base - 35]], "tinta", 2.2), forma(el(cx + 7, base - 34, 7, 3.4, -25), b, "tinta", 1.8)];
}
const HUECOS = [[44, 0], [64, 0], [54, 1], [34, 1], [74, 1], [24, 0], [84, 0], [94, 1]];
/** La canasta con tantos artículos como cosas faltan (hasta ocho), cada uno con la forma de lo que es */
export function dibCanasta(n, cosas) {
  const dentro = HUECOS.slice(0, Math.min(n, 8)).map(([x, fila], i) => ({ x, fila, i })).sort((a, b) => a.fila - b.fila);
  const base = (fila) => (fila ? 62 : 54);
  return {
    w: 120, h: 100,
    ops: [
      sombra(60, 96, 46, 3.5, 0.2),
      trazo(arco(60, 48, 40, 40, 180, 360, 24), "a:proyectos", 5),
      ...dentro.flatMap(({ x, fila, i }) => articulo(cosas[i]?.cosa ?? "", i, x, base(fila))),
      forma([[8, 46], [112, 46], [101, 94], [19, 94]], "a:proyectos", "tinta", 3),
      trazo([[12, 62], [108, 62]], "negro", 2.2, 0.3), trazo([[15, 78], [105, 78]], "negro", 2.2, 0.3),
      ...[30, 50, 70, 90].map((x, j) => trazo([[x - 6 + (j % 2) * 3, 48], [x - 8 + (j % 2) * 3 + (x < 60 ? -2 : 2) * 0, 92]], "negro", 1.6, 0.18)),
      forma(rr(4, 40, 112, 11, 5.5), "a:proyectos", "tinta", 3), trazo([[12, 44], [108, 44]], "blanco", 2.2, 0.4),
    ],
  };
}

// ---- el auto -----------------------------------------------------------------------------------------------------------------------
// Las siluetas son las de la pantalla de Auto (sedán, hatchback, SUV, van y pickup), muestreadas a puntos.
const AUTOS = {
  sedan: { c: [0,8,600,206], e: [146, 476], r: 40, rin: 0.75, y: 160,
    cuerpo: [40,178,33,177,27,173,23,168,22,161,21,154,20,147,20,140,19,133,19,126,20,119,20,112,22,105,24,98,26,92,30,86,36,82,42,79,49,78,56,76,63,75,70,74,77,73,84,71,90,69,97,67,103,64,109,60,115,57,122,54,128,51,134,48,141,45,147,43,154,41,161,38,167,36,174,35,181,33,188,32,195,31,202,30,209,29,216,28,223,28,230,27,237,27,244,27,251,27,258,27,265,27,272,27,279,27,286,28,293,28,300,29,307,30,314,31,321,32,327,34,334,36,341,39,347,41,354,44,360,47,366,50,373,53,379,56,385,60,391,63,397,67,403,70,409,74,415,78,421,82,427,85,434,85,441,85,448,86,455,86,462,86,469,87,476,87,483,88,490,89,497,89,504,90,511,91,518,92,525,93,531,95,538,96,545,98,552,100,558,102,565,105,570,109,575,115,579,121,581,127,582,134,582,141,582,148,583,155,582,162,579,169,574,174,568,177,561,178,554,179,547,179,540,179,533,178,526,178,519,178,520,172,522,165,522,158,521,151,519,145,517,138,513,132,508,127,503,123,497,119,490,116,484,115,477,114,470,114,463,116,456,118,450,122,445,126,440,131,436,137,433,144,431,150,430,157,430,164,431,171,434,178,427,178,420,178,413,178,406,178,399,178,392,178,385,178,378,178,371,178,364,178,357,178,350,178,343,178,336,178,329,178,322,178,315,178,308,178,301,178,294,178,287,178,280,178,273,178,266,178,259,178,252,178,245,178,238,178,231,178,224,178,217,178,209,178,202,178,195,178,188,178,191,172,192,165,192,158,191,151,189,144,186,138,182,132,178,127,172,122,166,119,160,116,153,114,146,114,139,114,132,116,125,119,119,122,114,127,109,132,106,138,103,144,101,151,100,158,100,165,102,172,103,178,96,178,89,178,82,178,75,178,68,178,61,178,54,178,47,178],
    vidrio: [126,75,133,69,141,64,148,59,156,55,164,51,173,48,181,45,190,42,199,40,208,39,217,38,226,37,235,36,244,36,253,35,262,35,271,36,280,36,289,37,298,38,307,39,316,41,324,44,332,47,341,51,349,55,357,60,364,64,372,69,379,74,387,80,394,85,388,86,379,86,370,86,361,85,352,85,343,85,334,84,325,84,315,84,306,83,297,83,288,82,279,82,270,82,261,81,252,81,243,80,234,80,225,80,216,79,207,79,198,78,189,78,180,77,171,77,162,76,153,76,144,75,135,75],
    faro: [580,121,574,116,567,113,559,110,552,108,544,107,536,106,529,105,521,105,525,110,532,114,539,117,546,119,554,121,561,122,569,123,577,124],
    cala: [20,113,28,113,36,112,44,111,52,109,59,108,67,106,74,103,78,101,71,99,63,98,55,97,47,96,39,96,31,96,24,98,22,105] },
  hatchback: { c: [0,8,570,206], e: [122, 434], r: 40, rin: 0.75, y: 160,
    cuerpo: [62,178,55,177,49,174,45,168,43,162,42,155,42,148,41,141,40,134,41,127,42,120,44,113,46,107,48,100,49,93,51,86,52,79,55,73,57,66,60,60,64,54,68,48,72,43,77,38,82,34,89,31,96,29,102,28,109,27,116,26,123,25,130,25,137,24,144,24,151,23,158,23,165,22,172,22,179,22,186,22,193,22,200,22,207,22,214,22,221,22,228,22,235,23,242,23,249,24,256,24,263,25,270,26,277,27,283,29,290,31,297,34,303,36,309,39,316,42,322,46,328,49,334,53,340,56,346,60,351,64,357,68,363,72,368,77,374,81,379,85,386,86,393,86,400,87,407,87,414,87,421,88,428,88,435,89,442,90,449,91,456,92,462,93,469,94,476,95,483,96,490,98,496,100,503,102,509,105,515,109,521,114,525,119,527,126,528,133,529,140,529,147,530,154,529,161,527,167,523,173,517,176,511,178,504,179,497,179,490,179,483,178,477,177,479,171,480,164,480,157,479,150,477,143,474,137,470,131,465,126,460,122,454,118,447,116,440,114,433,114,426,115,420,116,413,119,407,123,402,127,397,132,393,138,391,145,389,151,388,158,388,165,390,172,391,178,384,178,377,178,370,178,363,178,356,178,349,178,342,178,335,178,328,178,321,178,314,178,307,178,300,178,293,178,286,178,279,178,272,178,265,178,258,178,251,178,244,178,237,178,230,178,223,178,216,178,209,178,202,178,195,178,188,178,181,178,175,178,168,178,166,174,167,168,168,161,168,154,166,147,164,140,160,134,156,129,151,124,145,120,139,117,132,115,125,114,118,114,111,115,105,117,98,120,93,124,88,129,83,135,80,141,78,147,76,154,76,161,77,168,79,175,76,178,69,178],
    vidrio: [92,79,94,70,97,61,102,54,108,47,115,42,124,39,132,37,141,36,150,35,159,35,168,34,177,34,186,33,195,33,204,33,213,33,222,33,231,34,240,34,249,35,258,36,267,37,275,40,284,43,292,46,300,50,308,55,315,59,323,64,330,70,337,75,344,81,350,87,343,88,334,88,325,87,316,87,307,87,298,87,289,87,280,86,271,86,262,86,253,86,244,85,235,85,226,85,217,84,209,84,200,84,191,83,182,83,173,82,164,82,155,82,146,81,137,81,128,80,119,80,110,79,101,79],
    faro: [527,123,521,118,514,114,506,111,498,109,490,108,482,107,474,106,471,108,477,114,484,118,492,120,499,123,507,124,515,125,524,126],
    cala: [42,118,49,117,57,114,64,111,71,107,77,103,81,98,73,96,65,95,57,95,50,96,46,103,43,110] },
  suv: { c: [0,-14,552,228], e: [127, 428], r: 45, rin: 0.74, y: 155,
    cuerpo: [40,173,33,172,27,169,23,163,21,156,21,149,20,142,19,135,19,128,18,121,18,114,19,107,20,101,22,94,23,87,25,80,26,73,27,66,28,59,29,52,31,46,33,39,35,32,38,26,42,20,46,14,52,10,58,8,65,6,72,5,79,4,86,3,93,2,100,2,107,1,114,1,121,0,127,0,134,-1,141,-1,148,-1,155,-2,162,-2,169,-2,176,-2,183,-2,190,-2,197,-2,204,-2,211,-2,218,-2,225,-2,232,-2,239,-1,246,-1,253,-1,260,0,267,1,274,2,281,3,288,5,295,7,301,9,308,12,314,15,320,19,326,22,332,26,338,30,343,34,349,38,354,43,360,47,365,52,370,56,376,60,383,60,390,61,397,61,404,61,411,62,418,62,425,62,432,63,439,63,446,64,453,65,460,65,467,66,474,67,481,68,487,69,494,70,501,72,508,74,514,76,520,80,526,85,529,91,532,97,533,104,534,111,534,118,534,125,534,132,534,139,535,146,535,153,533,160,530,166,524,170,518,172,511,172,504,172,497,172,490,172,483,172,477,171,479,164,480,157,480,150,479,143,477,136,474,130,470,124,466,119,460,114,455,110,448,107,442,104,435,103,428,103,421,103,414,104,408,107,401,110,396,114,390,119,386,124,382,130,379,136,377,143,376,150,376,157,377,164,379,171,373,172,366,172,359,172,352,172,345,172,338,172,331,172,324,172,317,172,310,172,303,172,296,172,289,172,282,172,275,172,268,172,261,172,254,172,247,172,240,172,233,172,226,172,219,172,212,172,205,172,198,172,191,172,184,172,177,172,178,167,179,160,179,153,178,146,177,139,174,132,171,126,166,121,162,116,156,111,150,108,143,105,137,104,130,103,123,103,116,104,109,106,103,109,97,112,91,117,87,122,83,128,79,134,77,140,76,147,75,154,75,161,77,168,75,172,68,172,61,172,54,173,47,173],
    vidrio: [57,52,59,43,63,35,68,28,74,21,81,16,90,15,99,15,108,14,117,13,126,12,135,12,144,11,153,11,162,11,171,10,180,10,189,10,198,10,206,10,215,10,224,10,233,10,242,11,251,11,260,12,269,13,278,15,286,18,294,22,302,26,310,31,317,36,324,42,331,47,338,53,344,59,343,62,334,62,325,62,316,62,307,62,298,62,289,62,280,61,271,61,263,61,254,61,245,61,236,60,227,60,218,60,209,59,200,59,191,59,182,58,173,58,164,58,155,57,146,57,137,57,128,56,119,56,110,55,101,55,93,54,84,54,75,53,66,53],
    faro: [533,97,527,92,520,88,512,86,505,84,497,82,489,81,481,80,478,83,484,88,491,92,498,95,506,97,514,99,522,100,529,101],
    cala: [19,105,27,104,34,102,42,99,49,96,56,92,62,86,55,83,47,81,39,80,31,80,24,82,21,89,20,97] },
  van: { c: [0,-40,604,256], e: [150, 452], r: 44, rin: 0.72, y: 156,
    cuerpo: [44,173,37,172,31,168,27,163,25,156,25,149,24,142,24,135,24,128,23,121,23,114,23,107,22,100,22,93,22,86,22,79,22,72,22,65,22,58,23,51,23,44,23,37,24,30,24,23,25,16,26,9,27,2,30,-5,34,-10,39,-15,45,-18,52,-20,59,-21,66,-22,73,-22,80,-23,87,-23,94,-24,101,-24,108,-24,115,-25,122,-25,129,-25,136,-26,143,-26,150,-26,157,-26,164,-27,171,-27,178,-27,185,-27,192,-28,199,-28,206,-28,213,-28,220,-28,227,-28,234,-28,241,-28,248,-29,255,-29,262,-29,269,-29,276,-29,283,-29,290,-29,297,-29,304,-29,311,-29,318,-29,325,-29,332,-29,339,-28,346,-28,353,-28,360,-28,367,-28,374,-28,381,-27,388,-27,395,-27,402,-26,409,-24,415,-22,422,-19,427,-15,433,-10,437,-5,442,0,446,6,451,11,456,16,461,21,466,26,471,31,476,36,481,41,486,46,491,51,495,55,500,60,505,65,512,67,519,68,526,70,533,71,540,73,546,75,553,77,559,80,565,83,570,88,574,94,577,101,578,107,579,114,580,121,580,128,580,135,581,142,581,149,580,156,578,163,573,168,567,171,560,172,553,172,546,172,539,172,532,172,525,172,518,172,511,172,504,172,501,169,502,162,503,155,503,148,501,142,499,135,496,129,492,123,487,118,482,113,476,110,469,107,463,105,456,104,449,104,442,105,435,107,429,109,423,113,417,118,412,123,408,128,405,135,403,141,401,148,401,155,402,162,403,169,400,172,393,172,386,172,379,172,372,172,365,172,358,172,351,172,344,172,337,172,330,172,323,172,316,172,309,172,302,172,295,172,288,172,281,172,274,172,267,172,260,172,253,172,246,172,239,172,232,172,225,172,218,172,211,172,204,172,198,171,200,164,201,157,201,150,200,143,198,137,195,130,191,124,186,119,181,114,175,111,169,107,162,105,156,104,149,104,142,104,135,106,128,109,122,112,117,116,112,121,107,127,104,133,101,139,100,146,99,153,99,160,101,167,100,172,93,172,86,172,79,172,72,173,65,173,58,173,51,173],
    vidrio: [64,-13,73,-13,82,-13,91,-14,100,-14,109,-14,118,-14,127,-14,136,-15,145,-15,154,-15,163,-15,172,-15,181,-15,190,-16,199,-16,209,-16,218,-16,227,-16,236,-16,245,-16,254,-16,263,-16,272,-16,281,-16,290,-16,299,-16,308,-16,317,-16,326,-16,335,-16,344,-16,353,-16,362,-15,371,-15,380,-15,389,-15,398,-15,407,-14,416,-14,425,-14,433,-10,440,-4,446,3,450,11,455,19,458,27,462,36,465,44,469,52,465,56,456,56,447,56,438,56,429,56,420,56,411,56,402,56,393,56,383,56,374,56,365,56,356,56,347,56,338,56,329,56,320,56,311,56,302,56,293,56,284,56,275,56,266,56,257,56,248,56,239,56,230,56,221,56,212,56,203,56,194,56,185,56,176,56,167,56,158,56,149,56,140,56,131,56,121,56,112,56,103,56,94,56,85,56,76,56,67,56,64,50,64,41,64,32,64,23,64,14,64,5,64,-4],
    faro: [579,98,573,93,565,90,558,87,550,85,542,83,535,82,527,81,525,85,532,90,539,94,546,97,554,99,561,101,569,102,577,103],
    cala: [25,66,32,63,40,63,46,66,46,74,45,81,45,89,45,97,44,105,44,113,41,119,34,120,26,119,24,113,24,105,24,97,25,90,25,82,25,74] },
  pickup: { c: [-4,-24,648,238], e: [144, 518], r: 47, rin: 0.7, y: 153,
    cuerpo: [24,166,17,165,13,159,12,152,12,145,12,138,12,131,11,125,11,118,11,111,11,104,11,97,11,90,11,83,11,76,13,69,18,65,25,64,32,64,39,64,46,64,53,64,60,64,67,64,74,64,81,64,88,64,95,64,102,64,109,64,116,64,123,64,130,64,137,64,144,64,151,64,158,64,165,64,172,64,179,63,186,63,193,63,200,63,207,63,214,63,221,63,228,63,235,63,242,63,247,61,248,54,249,48,251,41,252,34,254,27,255,20,257,13,259,7,262,0,266,-6,271,-9,278,-12,285,-13,292,-13,299,-14,306,-14,313,-14,320,-14,327,-14,334,-14,341,-14,348,-14,355,-13,362,-13,369,-12,376,-12,382,-11,389,-10,396,-8,403,-6,409,-2,415,1,420,6,425,11,430,15,435,21,439,26,444,31,448,37,452,43,456,49,460,54,463,60,470,60,477,60,484,60,491,60,498,60,505,61,512,61,519,61,526,61,533,61,540,61,547,62,554,62,561,62,568,63,575,63,582,64,589,64,596,65,603,66,610,67,616,69,622,73,626,79,629,85,630,92,630,99,630,106,630,113,631,120,631,127,631,134,631,141,631,148,629,155,625,161,620,165,613,167,606,167,599,167,592,167,585,167,578,167,571,167,571,161,572,154,572,147,570,140,568,134,565,127,562,121,557,116,552,111,546,107,540,104,534,102,527,100,520,99,513,99,506,101,499,102,493,105,487,109,482,113,477,118,473,124,469,130,467,137,465,143,464,150,464,157,465,164,462,167,455,167,448,167,441,167,434,167,427,167,420,167,413,167,406,167,399,167,392,167,385,167,378,167,371,167,364,167,357,167,350,167,343,167,336,167,329,167,322,167,315,167,308,167,301,167,294,167,287,167,280,167,273,167,266,167,259,167,252,167,245,167,238,167,231,167,224,167,217,167,210,167,203,167,196,167,198,160,198,153,198,146,196,139,194,133,191,127,187,121,183,115,177,111,172,107,165,104,159,101,152,100,145,99,138,99,131,101,125,103,118,106,112,109,107,114,102,119,98,125,95,131,92,137,91,144,90,151,90,158,91,165,87,167,80,167,73,167,66,167,59,167,52,166,45,166,38,166,31,166],
    vidrio: [265,56,265,47,267,38,268,29,270,20,273,11,277,3,284,-1,293,-3,302,-3,311,-3,321,-3,330,-3,339,-3,348,-3,357,-3,366,-2,375,-1,384,0,393,2,401,6,408,12,414,18,420,25,426,33,431,40,435,48,440,56,437,59,428,59,419,59,410,59,401,59,392,59,383,58,374,58,364,58,355,58,346,58,337,57,328,57,319,57,310,57,301,57,292,57,283,56,274,56],
    faro: [629,80,621,78,613,77,606,76,598,76,590,76,587,80,593,86,599,90,607,93,614,94,622,95,630,96,629,88],
    cala: [11,74,19,73,27,74,29,80,29,88,28,96,28,104,24,109,16,110,11,106,11,98,11,90,11,82] },
};
function moto(hex) {
  const llanta = (x) => [forma(el(x, 150, 40, 40), "negro", "gris", 3), forma(el(x, 150, 24, 24), null, "gris", 4), forma(el(x, 150, 7, 7), "blanco")];
  return [
    ...llanta(100), ...llanta(300),
    trazo([[100, 150], [150, 100], [230, 100], [300, 150]], "negro", 7), trazo([[230, 100], [270, 60], [300, 56]], "negro", 7),
    forma(el(205, 92, 44, 22, -8), hex, mez(hex, 0, 0.55), 3), forma(rr(128, 72, 70, 14, 7, -6), "negro", null),
    forma(rr(292, 40, 26, 14, 6), "blanco", "tinta", 2.4),
  ];
}
export function dibAuto(tipo, hex) {
  const color = /^#[0-9a-f]{6}$/i.test(hex) ? hex : `${H}2F6FB0`, borde = mez(color, 0, 0.55);
  const [x0, w] = tipo === "moto" ? [40, 320] : [(AUTOS[tipo] ?? AUTOS.sedan).c[0] - 14, (AUTOS[tipo] ?? AUTOS.sedan).c[2] + 28];
  const y0 = tipo === "moto" ? 30 : (AUTOS[tipo] ?? AUTOS.sedan).c[1] - 8, h = 224 - y0;
  const piso = [forma(rr(x0, 196, w, 20, 10), "raya"), sombra(x0 + w / 2, 199, w * 0.42, 7, 0.32)];
  if (tipo === "moto") return { w, h, ops: [...piso, ...moto(color)] };
  const a = AUTOS[tipo] ?? AUTOS.sedan, [ex, dx] = a.e;
  const rueda = (x) => [forma(el(x, a.y, a.r + 8, a.r + 8), "negro"), forma(el(x, a.y, a.r, a.r), "negro", "gris", 2), forma(el(x, a.y, a.r * a.rin, a.r * a.rin), "gris", "negro", 2), forma(el(x, a.y, a.r * 0.32, a.r * 0.32), "blanco")];
  return {
    w, h,
    ops: [
      ...piso, ...rueda(ex), ...rueda(dx),
      forma(pares(a.cuerpo), color, borde, 3.5),
      forma(pares(a.vidrio), "negro", borde, 2.6, 0.82),
      forma(pares(a.faro), "blanco", null, 0), forma(pares(a.cala), "rojo", null, 0),
    ],
  };
}
