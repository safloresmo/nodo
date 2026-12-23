// Widget de Nodo para Scriptable. Lo baja el cargador: se actualiza solo, sin volver a pegar nada.
// El enlace del widget va en «Parameter» del widget de Scriptable (https://…/w/nodo_w_…), nunca en este código.
// Con la palabra «bloqueo» después del enlace, la pantalla de bloqueo también muestra el dinero y lo que el servidor marca como sensible (Salud); sin ella lo oculta.
// Los colores salen de packages/ui/src/tokens.css: el servidor los pone aquí al servir el guion (nada a mano).
const COLORES = __COLORES__;
__DIBUJOS__
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const ANCHO = { small: 126, medium: 290, large: 290 };
const FILAS = { small: 3, medium: 4, large: 8 };
const TAM_CIFRA = { small: 30, medium: 36, large: 42 };
// https siempre; http solo hacia la propia máquina (el token no debe viajar sin cifrar)
const ENLACE = /^(https:\/\/[^\s/]+|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?)\/w\/(nodo_w_[A-Za-z0-9]{40})(?:\.(?:json|txt))?(?:\s+(bloqueo))?$/;

const dinamico = (n, tabla, a = 1) => Color.dynamic(new Color(tabla.claro[n], a), new Color(tabla.oscuro[n], a));
const C = Object.fromEntries(["hoja", "tinta", "gris", "raya", "rojo"].map((n) => [n, dinamico(n, COLORES)]));
// el acento es el del área si el nombre coincide con uno de los de Nodo
function acentos(area) {
  const clave = String(area ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const t = COLORES.areas[clave];
  return t ? { acento: dinamico("acento", t), suave: dinamico("suave", t) } : { acento: dinamico("acento", COLORES), suave: dinamico("suave", COLORES) };
}

const pad = (n) => String(n).padStart(2, "0");
const dia = (f) => `${Number(f.slice(8, 10))} ${MESES[Number(f.slice(5, 7)) - 1]}`;
const hoyIso = () => { const h = new Date(); return `${h.getFullYear()}-${pad(h.getMonth() + 1)}-${pad(h.getDate())}`; };
function cuando(iso) {
  const d = new Date(iso);
  const hora = `${d.getHours()}:${pad(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString() ? hora : `${d.getDate()} ${MESES[d.getMonth()]} ${hora}`;
}

function texto(pila, t, fuente, color, lineas = 1) {
  const x = pila.addText(String(t));
  x.font = fuente;
  if (color) x.textColor = color;
  x.lineLimit = lineas;
  x.minimumScaleFactor = 0.6;
  return x;
}

function barra(pila, pct, ancho, alto, color) {
  const f = pila.addStack();
  f.size = new Size(ancho, alto);
  f.backgroundColor = C.raya;
  f.cornerRadius = alto / 2;
  const r = f.addStack();
  r.size = new Size(Math.max(alto, (ancho * Math.min(100, Math.max(0, pct))) / 100), alto);
  r.backgroundColor = color;
  r.cornerRadius = alto / 2;
}

function lienzo(ancho, alto) {
  const d = new DrawContext();
  d.size = new Size(ancho, alto);
  d.opaque = false;
  d.respectScreenScale = true;
  return d;
}

function linea(pila, puntos, ancho, alto, color) {
  const vs = puntos.map((p) => p.valor);
  const min = Math.min(...vs), max = Math.max(...vs);
  const h = alto - 8;
  const xy = vs.map((v, i) => new Point(4 + (vs.length === 1 ? (ancho - 8) / 2 : (i * (ancho - 8)) / (vs.length - 1)), 4 + (max === min ? h / 2 : h - ((v - min) / (max - min)) * h)));
  const d = lienzo(ancho, alto);
  d.setStrokeColor(color);
  d.setFillColor(color);
  d.setLineWidth(2);
  if (xy.length > 1) {
    const p = new Path();
    p.move(xy[0]);
    p.addLines(xy);
    d.addPath(p);
    d.strokePath();
  }
  const u = xy[xy.length - 1];
  d.fillEllipse(new Rect(u.x - 3, u.y - 3, 6, 6));
  const img = pila.addImage(d.getImage());
  img.imageSize = d.size;
}

function anillo(pila, pct, lado) {
  const d = lienzo(lado, lado);
  d.setStrokeColor(Color.white());
  d.setLineWidth(5);
  const c = lado / 2, r = c - 4, pasos = Math.max(2, Math.round((Math.min(100, Math.max(0, pct)) / 100) * 60));
  const arco = Array.from({ length: pasos + 1 }, (_, i) => { const a = -Math.PI / 2 + (i / pasos) * 2 * Math.PI * (Math.min(100, Math.max(0, pct)) / 100); return new Point(c + r * Math.cos(a), c + r * Math.sin(a)); });
  const p = new Path();
  p.move(arco[0]);
  p.addLines(arco);
  d.addPath(p);
  d.strokePath();
  const img = pila.addImage(d.getImage());
  img.imageSize = d.size;
}

const tieneDinero = (v) => /"(formato|tipo)":"dinero"/.test(JSON.stringify(v.datos ?? {}));
// el servidor marca lo sensible (`sensible`); un servidor que aún no lo marca solo deja ocultar el dinero
const reservado = (v) => tieneDinero(v) || v.sensible === true;
// «titulo: valor» de las líneas ya formateadas por el servidor
const par = (l) => { const i = l.indexOf(": "); return i < 0 ? [l, ""] : [l.slice(0, i), l.slice(i + 2)]; };

function cuerpo(pila, v, fam, ac) {
  const ancho = ANCHO[fam] ?? ANCHO.medium, n = FILAS[fam] ?? 4, grande = TAM_CIFRA[fam] ?? 36;
  const renglones = (xs) => (xs.length ? xs : ["Sin datos"]).forEach((l) => texto(pila, l, Font.regularSystemFont(fam === "small" ? 12 : 14), C.tinta));
  switch (v.tipo) {
    case "cifra":
    case "progreso": {
      texto(pila, v.principal, Font.boldRoundedSystemFont(grande), C.tinta);
      if (v.porcentaje != null) {
        pila.addSpacer(4);
        barra(pila, v.porcentaje, ancho, 8, ac.acento);
        pila.addSpacer(4);
        if (v.tipo === "cifra") texto(pila, `${v.porcentaje} %`, Font.mediumSystemFont(12), C.gris);
      }
      if (v.tipo === "progreso" && v.lineas[2]) texto(pila, v.lineas[2], Font.regularSystemFont(12), C.gris);
      else if (v.tipo === "cifra" && v.principal.includes(" de ")) texto(pila, "de la meta", Font.regularSystemFont(11), C.gris);
      break;
    }
    case "tira": {
      const filas = v.lineas.slice(1).map(par);
      if (fam === "medium") {
        const h = pila.addStack();
        for (const [t, x] of filas.slice(0, 3)) {
          const col = h.addStack();
          col.layoutVertically();
          texto(col, x, Font.boldRoundedSystemFont(22), C.tinta);
          texto(col, t, Font.regularSystemFont(11), C.gris);
          h.addSpacer(12);
        }
      } else for (const [t, x] of filas.slice(0, fam === "small" ? 2 : 6)) { texto(pila, x, Font.boldRoundedSystemFont(fam === "small" ? 20 : 26), C.tinta); texto(pila, t, Font.regularSystemFont(11), C.gris); }
      if (!filas.length) renglones([]);
      break;
    }
    case "lista":
    case "fichas":
      renglones(v.lineas.slice(1, 1 + Math.min(n, 5)));
      break;
    case "linea": {
      texto(pila, v.principal, Font.boldRoundedSystemFont(fam === "small" ? 18 : 24), C.tinta);
      const ps = (v.datos?.puntos ?? []).slice(-30);
      pila.addSpacer(6);
      if (ps.length) linea(pila, ps, ancho, fam === "large" ? 120 : fam === "medium" ? 56 : 44, ac.acento);
      break;
    }
    case "barras": {
      const bs = (v.datos?.barras ?? []).slice(0, Math.min(n, 5));
      const max = Math.max(...bs.map((b) => b.valor), 1);
      bs.forEach((b, i) => {
        const h = pila.addStack();
        texto(h, par(v.lineas[i + 1] ?? "")[0], Font.regularSystemFont(11), C.gris);
        h.addSpacer();
        texto(h, par(v.lineas[i + 1] ?? "")[1], Font.mediumSystemFont(11), C.tinta);
        barra(pila, (Math.max(0, b.valor) / max) * 100, ancho, 5, ac.acento);
        pila.addSpacer(3);
      });
      if (!bs.length) renglones([]);
      break;
    }
    case "calendario": {
      const hoy = hoyIso();
      // uno de varios días que ya empezó sigue en curso hasta su último día
      const ev = (v.datos?.eventos ?? []).filter((e) => (e.hasta ?? e.fecha) >= hoy).slice(0, fam === "small" ? 2 : fam === "medium" ? 3 : 7);
      if (!ev.length) texto(pila, "Sin eventos próximos", Font.regularSystemFont(13), C.gris);
      for (const e of ev) {
        const h = pila.addStack();
        h.spacing = 8;
        texto(h, dia(e.fecha < hoy ? hoy : e.fecha), Font.semiboldSystemFont(fam === "small" ? 11 : 13), ac.acento).minimumScaleFactor = 1;
        texto(h, e.titulo || "(sin título)", Font.regularSystemFont(fam === "small" ? 11 : 13), C.tinta);
      }
      break;
    }
    default:
      renglones(v.lineas.slice(1, 1 + n));
  }
}

function bloqueo(w, v, fam, conDinero) {
  const oculto = reservado(v) && !conDinero;
  const dato = oculto ? (tieneDinero(v) ? "Cifras ocultas" : "Datos ocultos") : v.principal;
  if (fam === "accessoryInline") { w.addText(`${v.nombre}: ${dato}`); return; }
  w.addAccessoryWidgetBackground = true;
  if (fam === "accessoryCircular") {
    if (v.porcentaje != null && !oculto) anillo(w, v.porcentaje, 56);
    else texto(w, oculto ? "—" : v.principal, Font.boldRoundedSystemFont(16), null).centerAlignText();
    return;
  }
  texto(w, v.nombre, Font.semiboldSystemFont(12), null);
  texto(w, dato, Font.boldSystemFont(15), null);
  if (!oculto && v.porcentaje != null) barra(w, v.porcentaje, 120, 5, Color.white());
  else if (!oculto && v.lineas[2]) texto(w, v.lineas[2], Font.regularSystemFont(11), null);
}


// ---- Widgets de Nodo (v 2): los siete del iPhone. El servidor ya quitó importes y medicinas que no se deben ver; aquí solo se pinta. ----
// Los dibujos (platillo, pastillas, canasta, auto, tira) vienen de dibujos.js: son los mismos de la vista previa de la web.
const AREA_DE = { puedes: "finanzas", pagos: "finanzas", dia: "trabajo", toma: "salud", super: "casa", comida: "recetario", auto: "auto" };
// de estos tres no hay tamaño grande: en uno grande se ven como en el mediano
const SIN_GRANDE = new Set(["puedes", "toma", "auto"]);
const AN = { small: 134, medium: 314, large: 314 };
// alto útil de cada tamaño, sin el pie «Actualizado»
const AL = { small: 136, medium: 116, large: 312 };
const PESOS = { regular: Font.regularSystemFont, medium: Font.mediumSystemFont, semibold: Font.semiboldSystemFont, bold: Font.boldSystemFont, redondo: Font.boldRoundedSystemFont };
function hace(iso) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return min < 60 ? "hace un momento" : min < 1440 ? `hace ${plural(Math.round(min / 60), "hora", "horas")}` : `hace ${plural(Math.round(min / 1440), "día", "días")}`;
}
const fila = (pila, sep = 0) => { const f = pila.addStack(); f.spacing = sep; return f; };
const columna = (pila, sep = 0) => { const f = pila.addStack(); f.layoutVertically(); f.spacing = sep; return f; };
// texto que nunca se parte a media palabra: baja de tamaño o recorta con «…»
function fit(pila, t, ancho, tam, peso, color, lineas = 1, minimo = 0.72) {
  const e = encajar(t, ancho, tam, lineas, peso === "bold" || peso === "redondo", minimo);
  const x = texto(pila, e.t, PESOS[peso](e.tam), color, e.n);
  x.minimumScaleFactor = 0.9;
  return x;
}
function dibujo(pila, ancho, alto, pintar) {
  const d = lienzo(ancho, alto);
  pintar(d);
  const img = pila.addImage(d.getImage());
  img.imageSize = d.size;
  return img;
}
function redondo(d, x, y, ancho, alto, r, color) {
  const p = new Path();
  p.addRoundedRect(new Rect(x, y, ancho, alto), r, r);
  d.addPath(p);
  d.setFillColor(color);
  d.fillPath();
}
// de un nombre de color de dibujos.js al Color de Scriptable; `sobre` cambia acento y suave cuando el fondo es el propio acento
function colorDe(n, a, ac, sobre) {
  if (n === "blanco") return new Color("#" + "ffffff", a);
  if (n === "negro") return new Color("#" + "000000", a);
  if (n[0] === "#") return new Color(n, a);
  if (n.includes(":")) { const t = acentos(n.slice(2)); return n[0] === "a" ? t.acento : t.suave; }
  if (n === "acento") return sobre ? C.hoja : ac.acento;
  if (n === "suave") return sobre ? dinamico("hoja", COLORES, 0.45) : ac.suave;
  return C[n];
}
// pinta un dibujo de dibujos.js dentro de ancho × alto (centrado, a escala), sobre un fondo redondeado opcional
function pintar(pila, dib, ancho, alto, ac, opc = {}) {
  return dibujo(pila, ancho, alto, (d) => {
    if (opc.fondo) redondo(d, 0, 0, ancho, alto, opc.radio ?? 10, opc.fondo);
    const k = Math.min(ancho / dib.w, alto / dib.h), ox = (ancho - dib.w * k) / 2, oy = (alto - dib.h * k) / 2;
    for (const o of dib.ops) {
      const pts = o.p.map(([x, y]) => new Point(ox + x * k, oy + y * k));
      const p = new Path();
      p.move(pts[0]);
      p.addLines(o.c === false ? pts : [...pts, pts[0]]);
      if (o.f) { d.setFillColor(colorDe(o.f, o.a, ac, opc.sobre)); d.addPath(p); d.fillPath(); }
      if (o.s) { d.setStrokeColor(colorDe(o.s, o.f ? 1 : o.a, ac, opc.sobre)); d.setLineWidth(Math.max(1.2, o.lw * k)); d.addPath(p); d.strokePath(); }
    }
  });
}
// Puntos: las tomas hechas llenas y las que faltan vacías.
function puntos(pila, hechas, total, lado, color) {
  const n = Math.min(total, 8);
  dibujo(pila, n * (lado + 4), lado + 2, (d) => {
    d.setLineWidth(1.5);
    for (let i = 0; i < n; i++) {
      const r = new Rect(i * (lado + 4) + 1, 1, lado, lado);
      d.setFillColor(color);
      d.setStrokeColor(color);
      if (i < hechas) d.fillEllipse(r); else d.strokeEllipse(r);
    }
  });
}
// El arco del día, de la mañana a la noche: cada cosa con hora es un punto a su hora y la marca grande es ahora.
function arcoDelDia(pila, eventos, ancho, alto, ac) {
  const ini = 6 * 60, fin = 24 * 60;
  const frac = (h) => Math.min(1, Math.max(0, ((Number(h.slice(0, 2)) * 60 + Number(h.slice(3)) - ini) / (fin - ini))));
  const ahora = new Date(), fa = Math.min(1, Math.max(0, (ahora.getHours() * 60 + ahora.getMinutes() - ini) / (fin - ini)));
  const cx = ancho / 2, base = alto - 6, rx = cx - 8, ry = alto - 14;
  const pt = (f) => new Point(cx - rx * Math.cos(Math.PI * f), base - ry * Math.sin(Math.PI * f));
  dibujo(pila, ancho, alto, (d) => {
    d.setStrokeColor(C.raya);
    d.setLineWidth(3);
    const p = new Path();
    const trazo = Array.from({ length: 41 }, (_, i) => pt(i / 40));
    p.move(trazo[0]);
    p.addLines(trazo);
    d.addPath(p);
    d.strokePath();
    d.setFillColor(ac.acento);
    for (const e of eventos) { const q = pt(frac(e.hora)); d.fillEllipse(new Rect(q.x - 4, q.y - 4, 8, 8)); }
    const a = pt(fa);
    d.setStrokeColor(C.tinta);
    d.setLineWidth(2);
    d.strokeEllipse(new Rect(a.x - 6, a.y - 6, 12, 12));
  });
}
function foto(pila, img, ancho, alto, r) {
  const x = pila.addImage(img);
  x.imageSize = new Size(ancho, alto);
  x.cornerRadius = r;
  x.applyFillingContentMode();
  return x;
}

function mensajeVacio(w, v, fam, ac, fondoAcento) {
  const t = v.mensaje ?? { titulo: v.nombre, detalle: "" };
  const color = fondoAcento ? C.hoja : C.tinta, ancho = AN[fam] ?? AN.medium;
  texto(w, v.nombre, Font.semiboldSystemFont(12), color);
  w.addSpacer();
  fit(w, t.titulo, ancho, fam === "small" ? 16 : 20, "bold", color, 3);
  if (t.detalle) fit(w, t.detalle, ancho, fam === "small" ? 11 : 13, "regular", color, 3);
  w.addSpacer();
}

const NODO = {
  puedes(w, v, fam, ac) {
    const d = v.datos, ancho = AN[fam] ?? AN.medium, ocultas = v.oculto.importes;
    const estado = estadoPuedes(d), sin = estado === "No alcanza";
    // sin importes el protagonista es si vas bien o justo; la tira de días dice cómo baja hasta el pago
    const grande = ocultas || sin ? estado : (d.por_dia ?? "—");
    const chico = ocultas ? `${plural(d.dias_al_pago, "día", "días")} para tu pago` : sin ? `hasta el ${d.hasta_texto}` : "hoy";
    const pie = ocultas ? `Cobras el ${d.hasta_texto}` : sin ? `${plural(d.dias_al_pago, "día", "días")} para tu pago` : `${d.total} hasta el ${d.hasta_texto}`;
    if (fam === "small") {
      w.backgroundColor = ac.acento;
      texto(w, v.nombre, Font.semiboldSystemFont(12), C.hoja);
      w.addSpacer(4);
      fit(w, grande, ancho, 34, "redondo", C.hoja, 1, 0.55);
      fit(w, chico, ancho, 13, "regular", C.hoja);
      w.addSpacer();
      pintar(w, dibTira(d.forma, ancho, 36), ancho, 36, ac, { sobre: true });
      w.addSpacer(4);
      fit(w, pie, ancho, 11, "regular", C.hoja, 1);
      return;
    }
    texto(w, v.nombre, Font.semiboldSystemFont(12), ac.acento);
    w.addSpacer(4);
    const f = fila(w);
    f.size = new Size(ancho, fam === "large" ? 150 : AL.medium - 22);
    const izq = columna(f);
    fit(izq, grande, ancho * 0.52, fam === "large" ? 44 : 38, "redondo", C.tinta);
    fit(izq, chico, ancho * 0.52, 13, "regular", C.gris);
    izq.addSpacer(6);
    fit(izq, pie, ancho * 0.52, 11, "regular", C.gris, 2);
    f.addSpacer();
    const wt = Math.round(ancho * 0.42), ht = fam === "large" ? 110 : AL.medium - 30;
    pintar(f, dibTira(d.forma, wt, ht), wt, ht, ac);
    if (fam === "large") { w.addSpacer(10); fit(w, sin ? "Lo que ya tienes comprometido pasa de lo que hay." : "La primera barra es hoy; la última, el día de tu pago.", ancho, 12, "regular", C.gris, 3); }
  },

  dia(w, v, fam, ac) {
    const d = v.datos, ancho = AN[fam] ?? AN.medium;
    const proximo = d.eventos[0];
    const porHacer = d.por_hacer ? `${d.por_hacer} por hacer` : "Nada por hacer";
    const evento = (e) => `${limpiarEvento(e.texto, e.hora)}`;
    if (fam === "small") {
      texto(w, d.semana, Font.semiboldSystemFont(12), ac.acento);
      texto(w, d.dia, Font.boldRoundedSystemFont(44), C.tinta);
      w.addSpacer();
      if (proximo) { fit(w, horaCorta(proximo.hora), ancho, 12, "medium", ac.acento); fit(w, evento(proximo), ancho, 13, "semibold", C.tinta, 2); }
      w.addSpacer(2);
      texto(w, porHacer, Font.regularSystemFont(11), C.gris);
      return;
    }
    const n = fam === "large" ? 5 : 4, alto = fam === "large" ? 150 : AL.medium;
    const f = fila(w, 12);
    f.size = new Size(ancho, alto);
    const izq = columna(f);
    izq.size = new Size(92, alto);
    texto(izq, d.semana, Font.semiboldSystemFont(12), ac.acento);
    texto(izq, d.dia, Font.boldRoundedSystemFont(fam === "large" ? 52 : 50), C.tinta);
    texto(izq, fam === "large" ? d.mes : "", Font.regularSystemFont(12), C.gris);
    izq.addSpacer();
    texto(izq, porHacer, Font.regularSystemFont(11), C.gris);
    const der = columna(f, 0);
    const ladoDer = ancho - 92 - 12;
    der.size = new Size(ladoDer, alto);
    const filas = [...d.eventos.slice(0, n).map((e) => ({ h: horaCorta(e.hora), t: evento(e), s: fam === "large" ? e.detalle : "" })), ...d.pendientes.slice(0, Math.max(0, fam === "large" ? 0 : n - d.eventos.length)).map((p) => ({ h: "○", t: p.texto, s: "" }))];
    if (!filas.length) { der.addSpacer(); texto(der, "Nada con hora hoy", Font.regularSystemFont(13), C.gris); der.addSpacer(); }
    if (filas.length === 1) der.addSpacer();
    filas.forEach((r, i) => {
      if (i) der.addSpacer();
      const x = fila(der, 8);
      const h = x.addStack();
      h.size = new Size(40, 16);
      texto(h, r.h, Font.regularSystemFont(12), C.gris);
      const c = columna(x);
      fit(c, r.t, ladoDer - 48, 13.5, "semibold", C.tinta);
      if (r.s) fit(c, r.s, ladoDer - 48, 11, "regular", C.gris);
    });
    if (filas.length === 1) der.addSpacer();
    if (fam === "large") {
      w.addSpacer(8);
      if (d.eventos.length) arcoDelDia(w, d.eventos, 250, 52, ac);
      w.addSpacer(6);
      for (const p of d.pendientes.slice(0, 5)) { const r = fila(w, 8); texto(r, "○", Font.regularSystemFont(13), C.gris); fit(r, p.texto, ancho - 24, 13, "regular", C.tinta); w.addSpacer(4); }
    }
  },

  toma(w, v, fam, ac) {
    const d = v.datos, ancho = AN[fam] ?? AN.medium;
    const horas = [...new Set(d.tomas.map((t) => t.hora))];
    const porHora = (h) => d.tomas.filter((t) => t.hora === h);
    const nombre = (ts) => (ts[0].nombre ? (ts.length > 1 ? `${ts[0].nombre} y ${ts.length - 1} más` : ts[0].nombre) : plural(ts.reduce((a, t) => a + t.piezas, 0), "pieza", "piezas"));
    if (fam === "small") {
      w.backgroundColor = ac.suave;
      texto(w, v.nombre, Font.semiboldSystemFont(12), ac.acento);
      w.addSpacer();
      if (d.listo) { fit(w, "Listo por hoy", ancho, 20, "bold", C.tinta, 2); texto(w, `${d.hechas} de ${d.horas} tomas`, Font.regularSystemFont(12), C.tinta); w.addSpacer(); return; }
      texto(w, d.siguiente.hora, Font.boldRoundedSystemFont(30), C.tinta);
      fit(w, d.siguiente.tarde ? `Ya toca · ${nombre(porHora(d.siguiente.hora))}` : nombre(porHora(d.siguiente.hora)), ancho, 12, "regular", C.tinta, 2);
      w.addSpacer(4);
      const f = fila(w, 6);
      pintar(f, dibPastillas(porHora(d.siguiente.hora), 72, 34), 72, 34, ac);
      f.addSpacer();
      puntos(f, d.hechas, d.horas, 8, C.tinta);
      return;
    }
    const cab = fila(w);
    texto(cab, "Medicinas", Font.semiboldSystemFont(12), ac.acento);
    cab.addSpacer();
    texto(cab, `${d.hechas} de ${d.horas} tomas`, Font.regularSystemFont(11), C.gris);
    w.addSpacer(6);
    if (fam === "medium") {
      const f = fila(w, 6);
      const celda = (ancho - 12) / 3;
      for (const h of horas.slice(0, 3)) {
        const ts = porHora(h), hecha = ts.every((t) => t.estado !== "pendiente");
        const c = columna(f, 2);
        c.size = new Size(celda, AL.medium - 22);
        c.backgroundColor = hecha ? ac.suave : C.raya;
        c.cornerRadius = 12;
        c.setPadding(6, 4, 6, 4);
        c.centerAlignContent();
        texto(c, h, Font.boldRoundedSystemFont(16), C.tinta);
        pintar(c, dibPastillas(ts, celda - 14, 44), celda - 14, 44, ac);
        fit(c, hecha ? "Listas" : nombre(ts), celda - 12, 11, "regular", C.tinta);
      }
      return;
    }
    for (const h of horas.slice(0, 7)) {
      const ts = porHora(h), hecha = ts.every((t) => t.estado !== "pendiente");
      const r = fila(w, 10);
      texto(r, h, Font.boldRoundedSystemFont(17), hecha ? C.gris : C.tinta);
      pintar(r, dibPastillas(ts, 66, 32), 66, 32, ac);
      fit(r, hecha ? "Lista" : nombre(ts), ancho - 150, 13, "regular", hecha ? C.gris : C.tinta);
      w.addSpacer(4);
    }
  },

  pagos(w, v, fam, ac) {
    const d = v.datos, ancho = AN[fam] ?? AN.medium, hoy = hoyIso();
    const cuando = (p) => (p.vencido ? "Vencido" : diasTexto(diasPara(p.fecha, hoy)));
    // con importes el renglón dice cuánto; sin ellos, cuándo
    const cola = (p) => (v.oculto.importes ? cuando(p) : p.monto ?? cuando(p));
    const hojaDe = (pila, p) => {
      const c = columna(pila, 0);
      c.backgroundColor = ac.suave;
      c.cornerRadius = 8;
      c.setPadding(4, 8, 4, 8);
      texto(c, p.dia, Font.boldRoundedSystemFont(22), p.vencido ? C.rojo : C.tinta);
      texto(c, p.mes, Font.regularSystemFont(11), C.tinta);
    };
    if (fam === "small") {
      const p = d.pagos[0];
      texto(w, "Siguiente pago", Font.semiboldSystemFont(12), ac.acento);
      w.addSpacer(4);
      const f = fila(w, 8);
      hojaDe(f, p);
      fit(f, p.concepto, ancho - 64, 14, "bold", C.tinta, 3);
      w.addSpacer();
      fit(w, cola(p), ancho, 22, "redondo", p.vencido ? C.rojo : C.tinta);
      texto(w, d.n_semana > 1 ? `${d.n_semana} esta semana` : "Luego nada esta semana", Font.regularSystemFont(11), C.gris);
      return;
    }
    const cab = fila(w);
    texto(cab, v.nombre, Font.semiboldSystemFont(12), ac.acento);
    cab.addSpacer();
    texto(cab, v.oculto.importes ? plural(d.n_semana, "pago", "pagos") + " esta semana" : d.total_semana ? `${d.total_semana} esta semana` : plural(d.n_semana, "pago", "pagos") + " esta semana", Font.regularSystemFont(11), C.gris);
    const tope = fam === "large" ? 7 : 3, ver = d.pagos.slice(0, tope);
    w.addSpacer(fam === "large" ? 6 : 4);
    if (fam === "medium" && ver.length < 3) w.addSpacer();
    ver.forEach((p, i) => {
      if (i) w.addSpacer(ver.length < 5 ? 10 : undefined);
      const r = fila(w, 8);
      const n = fila(r);
      n.size = new Size(54, 26);
      texto(n, p.dia, Font.boldRoundedSystemFont(20), p.vencido ? C.rojo : C.tinta).minimumScaleFactor = 1;
      texto(n, ` ${p.mes}`, Font.regularSystemFont(11), C.gris);
      fit(r, p.concepto, ancho - 54 - 84, 14, "regular", C.tinta);
      r.addSpacer();
      fit(r, cola(p), 80, 14, "medium", p.vencido ? C.rojo : v.oculto.importes ? C.tinta : C.gris);
    });
    if (fam === "medium") w.addSpacer();
  },

  super(w, v, fam, ac) {
    const d = v.datos, ancho = AN[fam] ?? AN.medium;
    w.backgroundColor = ac.suave;
    const lista = (pila, tope, conCantidad) => {
      const ver = d.cosas.slice(0, tope);
      for (const c of ver) { const r = fila(pila, 6); texto(r, "○", Font.regularSystemFont(14), C.tinta); fit(r, c.cosa, conCantidad ? ancho - 90 : 160, 14, "regular", C.tinta); if (conCantidad && c.cantidad) { r.addSpacer(); texto(r, c.cantidad, Font.regularSystemFont(12), C.tinta); } pila.addSpacer(conCantidad ? 5 : 3); }
      if (d.n > ver.length) texto(pila, `y ${d.n - ver.length} más`, Font.regularSystemFont(11), C.tinta);
    };
    if (fam === "small") {
      texto(w, v.nombre, Font.semiboldSystemFont(12), C.tinta);
      const f = fila(w, 4);
      const c = columna(f);
      texto(c, d.n, Font.boldRoundedSystemFont(40), C.tinta);
      fit(c, "por comprar", 64, 11, "regular", C.tinta);
      f.addSpacer();
      pintar(f, dibCanasta(d.n, d.cosas), 68, 58, ac);
      w.addSpacer();
      const nombres = d.cosas.slice(0, 3).map((x) => x.cosa).join(", ");
      fit(w, d.n > 3 ? `${nombres} y ${d.n - 3} más` : nombres, ancho, 11, "regular", C.tinta, 2);
      return;
    }
    if (fam === "medium") {
      const f = fila(w, 10);
      f.size = new Size(ancho, AL.medium);
      const izq = columna(f, 0);
      texto(izq, v.nombre, Font.semiboldSystemFont(12), C.tinta);
      izq.addSpacer(2);
      pintar(izq, dibCanasta(d.n, d.cosas), 118, 98, ac);
      const der = columna(f, 0);
      const cab = fila(der);
      cab.addSpacer();
      texto(cab, `${d.n} por comprar`, Font.boldSystemFont(13), C.tinta);
      der.addSpacer(6);
      lista(der, 5, false);
      return;
    }
    const f = fila(w, 12);
    const izq = columna(f);
    texto(izq, v.nombre, Font.semiboldSystemFont(12), C.tinta);
    texto(izq, d.n, Font.boldRoundedSystemFont(52), C.tinta);
    texto(izq, "por comprar", Font.regularSystemFont(13), C.tinta);
    f.addSpacer();
    pintar(f, dibCanasta(d.n, d.cosas), 150, 125, ac);
    w.addSpacer(10);
    lista(w, 8, true);
  },

  comida(w, v, fam, ac, img) {
    const d = v.datos, ancho = AN[fam] ?? AN.medium;
    const titulo = d.hoy?.titulo ?? "Hoy comes", nombre = d.hoy?.nombre ?? "Sin plan para hoy";
    const imagen = (pila, a, h) => (img ? foto(pila, img, a, h, 10) : pintar(pila, dibPlatillo(nombre, titulo), a, h, ac, { fondo: ac.suave }));
    if (fam === "small") {
      imagen(w, ancho, 78);
      w.addSpacer(4);
      texto(w, titulo, Font.semiboldSystemFont(11), ac.acento);
      fit(w, nombre, ancho, 15, "bold", C.tinta, 2);
      return;
    }
    if (fam === "large") {
      imagen(w, ancho, 150);
      w.addSpacer(6);
      texto(w, titulo, Font.semiboldSystemFont(12), ac.acento);
      fit(w, nombre, ancho, 22, "bold", C.tinta, 2);
      w.addSpacer(6);
      for (const x of d.despues) { const r = fila(w, 10); texto(r, x.dia, Font.regularSystemFont(12), C.gris); fit(r, x.nombre, ancho - 40, 14, "regular", C.tinta); w.addSpacer(3); }
      return;
    }
    const f = fila(w, 12);
    f.size = new Size(ancho, AL.medium);
    imagen(f, 116, AL.medium);
    const c = columna(f, 2);
    c.size = new Size(ancho - 128, AL.medium);
    texto(c, titulo, Font.semiboldSystemFont(12), ac.acento);
    fit(c, nombre, ancho - 128, 20, "bold", C.tinta, 2);
    c.addSpacer();
    for (const x of d.despues.slice(0, 3)) { const r = fila(c, 8); texto(r, x.dia, Font.regularSystemFont(11), C.gris); fit(r, x.nombre, ancho - 128 - 36, 13, "regular", C.tinta); c.addSpacer(2); }
  },

  auto(w, v, fam, ac, img) {
    const d = v.datos, s = d.siguiente, ancho = AN[fam] ?? AN.medium;
    const titulo = s ? (s.dias != null ? `${s.texto} ${diasTexto(s.dias)}` : s.faltan_km != null ? `${s.texto} en ${s.faltan_km} km` : s.texto) : d.nombre;
    w.backgroundColor = ac.suave;
    const coche = (pila, a, h) => (img ? foto(pila, img, a, h, 8) : pintar(pila, dibAuto(d.tipo, d.color), a, h, ac));
    if (fam === "small") {
      fit(w, titulo, ancho, 15, "bold", C.tinta, 3);
      w.addSpacer();
      coche(w, ancho, 62);
      return;
    }
    const f = fila(w, 8);
    f.size = new Size(ancho, AL.medium);
    const c = columna(f, 2);
    c.size = new Size(116, AL.medium);
    fit(c, titulo, 116, 19, "bold", C.tinta, 4);
    if (s) fit(c, d.nombre, 116, 12, "regular", C.tinta);
    const der = columna(f);
    der.size = new Size(ancho - 124, AL.medium);
    der.addSpacer();
    coche(der, ancho - 124, 96);
  },
};

// La pantalla de bloqueo: sin cifras ni nombres que el servidor no mandó. Cada clase da su título y su dato (lineasDeBloqueo, de dibujos.js).
function bloqueoNodo(w, v, fam) {
  const [titulo, dato, extra, corto] = v.estado === "ok" ? lineasDeBloqueo(v) : [v.nombre, v.mensaje?.titulo ?? (v.estado === "sin_acceso" ? "Sin acceso" : "Sin datos"), "", "—"];
  if (fam === "accessoryInline") { w.addText(recorta(`${titulo}: ${dato}`, 32)); return; }
  w.addAccessoryWidgetBackground = true;
  if (fam === "accessoryCircular") {
    texto(w, corto, Font.boldRoundedSystemFont(corto.length > 3 ? 13 : 20), null).centerAlignText();
    return;
  }
  fit(w, titulo, 150, 12, "semibold", null);
  fit(w, dato, 150, 15, "bold", null, 2);
  if (extra) fit(w, extra, 150, 11, "regular", null);
  if (v.clase === "toma" && v.estado === "ok" && !v.datos.listo) puntos(w, v.datos.hechas, v.datos.horas, 7, Color.white());
}

function armarNodo(v, fam, opciones) {
  const { origen, sinConexion, imagen } = opciones;
  const ac = acentos(AREA_DE[v.clase]);
  const w = new ListWidget();
  w.url = origen + (v.estado === "ok" || v.estado === "vacio" ? v.abrir || "/" : "/");
  w.refreshAfterDate = new Date(Date.now() + Math.max(60, v.refrescar_seg || 900) * 1000);
  if (fam.startsWith("accessory")) { bloqueoNodo(w, v, fam); return w; }
  w.backgroundColor = C.hoja;
  w.setPadding(12, 12, 10, 12);
  if (v.estado === "sin_acceso") mensajeVacio(w, { ...v, mensaje: { titulo: "Ya no tienes acceso a esta área", detalle: "Pídelo a quien la administra." } }, fam, ac, false);
  else if (v.estado === "error") mensajeVacio(w, { ...v, mensaje: { titulo: "Aún no llegan tus datos", detalle: "Se intenta de nuevo en unos minutos." } }, fam, ac, false);
  else if (v.estado === "vacio") {
    if (v.clase === "puedes" && fam === "small") w.backgroundColor = ac.acento;
    mensajeVacio(w, v, fam, ac, v.clase === "puedes" && fam === "small");
  } else {
    // en el grande de estos tres se ve el mediano, centrado en vez de pegado arriba
    const forzado = SIN_GRANDE.has(v.clase) && fam === "large";
    if (forzado) w.addSpacer();
    NODO[v.clase](w, v, forzado ? "medium" : fam, ac, imagen);
  }
  w.addSpacer();
  // sobre el acento (el chico de «Puedes gastar») el pie va en el color de la hoja, no en gris
  const pie = w.backgroundColor === ac.acento ? C.hoja : sinConexion ? C.rojo : C.gris;
  if ((v.estado === "ok" || v.estado === "vacio") && (fam !== "small" || sinConexion)) texto(w, sinConexion ? `Sin conexión · ${hace(v.actualizado)}` : `Actualizado ${cuando(v.actualizado)}`, Font.regularSystemFont(9), pie);
  return w;
}

function armar(v, fam, opciones) {
  if (v.v === 2) return armarNodo(v, fam, opciones);
  const { origen, conDinero, sinConexion } = opciones;
  const ac = acentos(v.area);
  const w = new ListWidget();
  w.url = origen + (v.abrir || "/");
  w.refreshAfterDate = new Date(Date.now() + (v.refrescar_seg || 900) * 1000);
  if (fam.startsWith("accessory")) {
    if (v.estado !== "ok") { w.addText(`${v.nombre}: ${v.principal}`); return w; }
    bloqueo(w, v, fam, conDinero);
    return w;
  }
  w.backgroundColor = C.hoja;
  w.setPadding(12, 12, 10, 12);
  texto(w, v.nombre, Font.semiboldSystemFont(12), v.estado === "ok" ? ac.acento : C.gris);
  w.addSpacer(6);
  const c = w.addStack();
  c.layoutVertically();
  if (v.estado === "ok") cuerpo(c, v, fam, ac);
  else texto(c, v.principal, Font.semiboldSystemFont(16), C.rojo, 2);
  w.addSpacer();
  texto(w, sinConexion ? `Sin conexión · dato de ${cuando(v.actualizado)}` : `Actualizado ${cuando(v.actualizado)}`, Font.regularSystemFont(9), sinConexion ? C.rojo : C.gris);
  return w;
}

function aviso(fam, origen, titulo, detalle) {
  const w = new ListWidget();
  if (origen) w.url = origen;
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  if (fam === "accessoryInline") { w.addText(`${titulo}`); return w; }
  if (fam.startsWith("accessory")) w.addAccessoryWidgetBackground = true;
  else w.backgroundColor = C.hoja;
  texto(w, titulo, Font.semiboldSystemFont(14), fam.startsWith("accessory") ? null : C.rojo, 2);
  if (detalle) texto(w, detalle, Font.regularSystemFont(11), fam.startsWith("accessory") ? null : C.gris, 4);
  return w;
}

// Copia del último dato bueno, un archivo por widget (nombre derivado del enlace, sin ponerlo en claro)
const archivos = FileManager.local();
function copiaDe(token, bloqueo) {
  let h = 5381;
  // la pantalla de bloqueo pide menos datos que el inicio: cada una guarda su copia
  for (const c of bloqueo ? `${token}:b` : token) h = ((h << 5) + h + c.charCodeAt(0)) >>> 0;
  return archivos.joinPath(archivos.documentsDirectory(), `nodo-widget-${h.toString(16)}.json`);
}

async function leer(origen, token, bloqueo) {
  const copia = copiaDe(token, bloqueo);
  try {
    const r = new Request(`${origen}/w/${token}.json${bloqueo ? "?p=bloqueo" : ""}`);
    r.timeoutInterval = 15;
    const crudo = await r.loadString();
    const estado = r.response?.statusCode;
    if (estado === 404) {
      // revocado: lo guardado ya no se enseña, ni sin red más adelante
      if (archivos.fileExists(copia)) archivos.remove(copia);
      return { fallo: "revocado" };
    }
    if (estado === 200) {
      const v = JSON.parse(crudo);
      if (v?.v === 1 || v?.v === 2) {
        archivos.writeString(copia, crudo);
        return { v };
      }
    }
  } catch {}
  // sin red, límite de lecturas o error del servidor: lo último que hubo
  if (archivos.fileExists(copia)) {
    try { return { v: JSON.parse(archivos.readString(copia)), sinConexion: true }; } catch {}
  }
  return { fallo: "sin_conexion" };
}

// La foto del platillo o del auto sale del mismo enlace; sin ella (o sin red) se queda el dibujo.
async function bajarFoto(origen, token) {
  try {
    const r = new Request(`${origen}/w/${token}/foto`);
    r.timeoutInterval = 10;
    return await r.loadImage();
  } catch { return null; }
}

async function pedirEnlace() {
  const a = new Alert();
  a.title = "Enlace del widget";
  a.message = "Pégalo para ver una muestra. En el widget de la pantalla de inicio va en «Parameter».";
  a.addTextField("https://…/w/nodo_w_…");
  a.addAction("Ver muestra");
  a.addCancelAction("Cancelar");
  return (await a.presentAlert()) === -1 ? "" : a.textFieldValue(0).trim();
}

async function elegirTamano() {
  const t = [["Chico", "small"], ["Mediano", "medium"], ["Grande", "large"], ["Bloqueo, circular", "accessoryCircular"], ["Bloqueo, rectangular", "accessoryRectangular"], ["Bloqueo, en línea", "accessoryInline"]];
  const a = new Alert();
  a.title = "Tamaño de la muestra";
  t.forEach(([n]) => a.addAction(n));
  a.addCancelAction("Cancelar");
  const i = await a.presentSheet();
  return i === -1 ? null : t[i][1];
}

const enWidget = config.runsInWidget;
let fam = config.widgetFamily ?? "medium";
let parametro = String(args.widgetParameter ?? "").trim();
if (!enWidget) {
  if (!parametro) parametro = await pedirEnlace();
  fam = (parametro && (await elegirTamano())) || null;
}
const dado = ENLACE.exec(parametro);
let w;
if (!fam) w = null;
else if (!dado) w = aviso(fam, "", "Falta el enlace", "Pon el enlace del widget en «Parameter».");
else {
  const [, origen, token, marca] = dado;
  const r = await leer(origen, token, fam.startsWith("accessory"));
  if (r.v) w = armar(r.v, fam, { origen, conDinero: marca === "bloqueo", sinConexion: r.sinConexion, imagen: r.v.v === 2 && r.v.foto && !r.sinConexion && !fam.startsWith("accessory") ? await bajarFoto(origen, token) : null });
  else if (r.fallo === "revocado") w = aviso(fam, origen, "Enlace revocado", "Crea otro widget en Nodo y cambia el enlace.");
  else w = aviso(fam, origen, "Sin conexión", "Aún no hay datos guardados.");
}
if (w) {
  if (enWidget) Script.setWidget(w);
  else {
    const mostrar = { small: "presentSmall", medium: "presentMedium", large: "presentLarge", accessoryCircular: "presentAccessoryCircular", accessoryRectangular: "presentAccessoryRectangular", accessoryInline: "presentAccessoryInline" }[fam] ?? "presentMedium";
    await w[mostrar]();
  }
}
Script.complete();
