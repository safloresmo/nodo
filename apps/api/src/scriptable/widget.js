// Widget de Nodo para Scriptable. Lo baja el cargador: se actualiza solo, sin volver a pegar nada.
// El enlace del widget va en «Parameter» del widget de Scriptable (https://…/w/nodo_w_…), nunca en este código.
// Con la palabra «bloqueo» después del enlace, la pantalla de bloqueo también muestra el dinero y lo que el servidor marca como sensible (Salud); sin ella lo oculta.
// Los colores salen de packages/ui/src/tokens.css: el servidor los pone aquí al servir el guion (nada a mano).
const COLORES = __COLORES__;
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const ANCHO = { small: 126, medium: 290, large: 290 };
const FILAS = { small: 3, medium: 4, large: 8 };
const TAM_CIFRA = { small: 30, medium: 36, large: 42 };
// https siempre; http solo hacia la propia máquina (el token no debe viajar sin cifrar)
const ENLACE = /^(https:\/\/[^\s/]+|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?)\/w\/(nodo_w_[A-Za-z0-9]{40})(?:\.(?:json|txt))?(?:\s+(bloqueo))?$/;

const dinamico = (n, tabla) => Color.dynamic(new Color(tabla.claro[n]), new Color(tabla.oscuro[n]));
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

function armar(v, fam, opciones) {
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
function copiaDe(token) {
  let h = 5381;
  for (const c of token) h = ((h << 5) + h + c.charCodeAt(0)) >>> 0;
  return archivos.joinPath(archivos.documentsDirectory(), `nodo-widget-${h.toString(16)}.json`);
}

async function leer(origen, token) {
  const copia = copiaDe(token);
  try {
    const r = new Request(`${origen}/w/${token}.json`);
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
      if (v?.v === 1) {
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
  const r = await leer(origen, token);
  if (r.v) w = armar(r.v, fam, { origen, conDinero: marca === "bloqueo", sinConexion: r.sinConexion });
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
