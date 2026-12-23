// Un Scriptable mínimo para correr el guion del widget fuera del teléfono. Solo trae lo que el guion usa y sella cada
// objeto: una propiedad o un método que no existan lanzan. Lo que se pinta queda en un árbol que se puede revisar.
// Las firmas salen de scriptable.app/docs/reference.
const AsyncFunction = (async () => {}).constructor as new (...a: string[]) => (...a: unknown[]) => Promise<unknown>;

export interface Peticion {
  url: string;
}
export interface Respuesta {
  estado: number;
  cuerpo: string;
}
export interface Opciones {
  familia?: string | null;
  parametro?: string | null;
  enWidget?: boolean;
  responder?: (p: Peticion) => Respuesta | Promise<Respuesta>;
  /** Archivos que ya había en el teléfono. */
  archivos?: Map<string, string>;
  /** Respuestas de las ventanas de «enlace» y «tamaño» al correr dentro de Scriptable. */
  alertas?: { texto?: string; tamano?: number };
  ahora?: string;
}

export async function correr(codigo: string, o: Opciones = {}) {
  const { familia = "medium", parametro = "", enWidget = true, responder = async () => ({ estado: 200, cuerpo: "" }), archivos = new Map<string, string>(), alertas = {}, ahora = "2026-12-13T16:30:00" } = o;
  const peticiones: string[] = [];
  let puesto: any = null;
  const sello = <T extends object>(x: T): T => Object.seal(x);

  class Color {
    hex!: string;
    alfa!: number;
    constructor(hex: string, alfa = 1) {
      if (!/^#[0-9a-fA-F]{6}$/.test(hex)) throw new Error(`color mal escrito: ${hex}`);
      Object.assign(this, { hex, alfa });
      Object.seal(this);
    }
    static dynamic(claro: Color, oscuro: Color) {
      return { claro, oscuro };
    }
    static white() {
      return new Color("#ffffff");
    }
  }
  class Size {
    constructor(width: number, height: number) {
      Object.assign(this, { width, height });
    }
  }
  class Point {
    constructor(x: number, y: number) {
      Object.assign(this, { x, y });
    }
  }
  class Rect {
    constructor(x: number, y: number, width: number, height: number) {
      Object.assign(this, { x, y, width, height });
    }
  }
  const fuentes: Record<string, (tam: number) => unknown> = { systemFont: (tam) => ({ peso: "regular", tam }) };
  for (const p of ["regular", "medium", "semibold", "bold"]) for (const f of ["", "Rounded", "Monospaced"]) fuentes[`${p}${f}SystemFont`] = (tam) => ({ peso: p, tam });
  class Path {
    pasos: unknown[] = [];
    move(p: Point) {
      this.pasos.push(["M", p]);
    }
    addLines(ps: Point[]) {
      this.pasos.push(["L", ps]);
    }
    addRoundedRect(r: Rect, ancho: number, alto: number) {
      this.pasos.push(["R", r, ancho, alto]);
    }
  }
  class DrawContext {
    size = new Size(0, 0);
    opaque = true;
    respectScreenScale = false;
    dibujo: unknown[] = [];
    constructor() {
      Object.seal(this);
    }
    setStrokeColor() {}
    setFillColor() {}
    setLineWidth() {}
    addPath(p: Path) {
      this.dibujo.push({ que: "camino", p });
    }
    strokePath() {
      this.dibujo.push({ que: "trazo" });
    }
    fillEllipse(r: Rect) {
      this.dibujo.push({ que: "elipse", r });
    }
    strokeEllipse(r: Rect) {
      this.dibujo.push({ que: "contorno", r });
    }
    fillPath() {
      this.dibujo.push({ que: "relleno" });
    }
    getImage() {
      return { size: this.size, dibujo: this.dibujo };
    }
  }
  class Pila {
    tipo = "pila";
    hijos: any[] = [];
    size: Size | null = null;
    backgroundColor: unknown = null;
    cornerRadius = 0;
    spacing = 0;
    url = "";
    addStack() {
      const p = new Pila();
      Object.seal(p);
      this.hijos.push(p);
      return p;
    }
    addText(t: string) {
      const x = sello({ tipo: "texto", t, font: null as unknown, textColor: null as unknown, lineLimit: 0, minimumScaleFactor: 1, centrado: false, centerAlignText() { this.centrado = true; } });
      this.hijos.push(x);
      return x;
    }
    addImage(img: unknown) {
      const x = sello({ tipo: "imagen", img, imageSize: null as Size | null, cornerRadius: 0, applyFillingContentMode() {} });
      this.hijos.push(x);
      return x;
    }
    addSpacer(n?: number) {
      this.hijos.push({ tipo: "hueco", n: n ?? null });
    }
    setPadding() {}
    layoutVertically() {}
    centerAlignContent() {}
  }
  class ListWidget extends Pila {
    refreshAfterDate: Date | null = null;
    addAccessoryWidgetBackground = false;
    constructor() {
      super();
      Object.seal(this);
    }
    async presentSmall() { puesto = this; }
    async presentMedium() { puesto = this; }
    async presentLarge() { puesto = this; }
    async presentAccessoryCircular() { puesto = this; }
    async presentAccessoryRectangular() { puesto = this; }
    async presentAccessoryInline() { puesto = this; }
  }
  class Request {
    timeoutInterval = 60;
    response: { statusCode: number } | undefined;
    url: string;
    constructor(url: string) {
      this.url = url;
      Object.seal(this);
    }
    async loadString() {
      peticiones.push(this.url);
      const r = await responder({ url: this.url });
      this.response = { statusCode: r.estado };
      return r.cuerpo;
    }
    async loadImage() {
      peticiones.push(this.url);
      const r = await responder({ url: this.url });
      this.response = { statusCode: r.estado };
      if (r.estado !== 200) throw new Error("sin imagen");
      return { foto: this.url };
    }
  }
  const FileManager = {
    local: () => ({
      documentsDirectory: () => "/docs",
      joinPath: (a: string, b: string) => `${a}/${b}`,
      writeString: (ruta: string, t: string) => void archivos.set(ruta, t),
      readString: (ruta: string) => archivos.get(ruta) ?? null,
      fileExists: (ruta: string) => archivos.has(ruta),
      remove: (ruta: string) => void archivos.delete(ruta),
    }),
  };
  class Alert {
    title = "";
    message = "";
    acciones: string[] = [];
    addTextField() {}
    addAction(t: string) { this.acciones.push(t); }
    addCancelAction() {}
    async presentAlert() { return alertas.texto === undefined ? -1 : 0; }
    async presentSheet() { return alertas.tamano ?? -1; }
    textFieldValue() { return alertas.texto ?? ""; }
  }
  const hora = Date.parse(ahora);
  class Reloj extends Date {
    constructor(...a: unknown[]) {
      super(...((a.length ? a : [hora]) as [number]));
    }
    static override now() { return hora; }
  }
  const entorno: Record<string, unknown> = {
    Color, Size, Point, Rect, Font: fuentes, Path, DrawContext, ListWidget, Request, FileManager, Alert, Date: Reloj,
    config: { widgetFamily: familia, runsInWidget: enWidget },
    args: { widgetParameter: parametro },
    Script: { setWidget: (w: unknown) => { puesto = w; }, complete: () => {} },
  };
  // como en Scriptable, son globales: el cargador corre el guion con `new Function`, que no ve variables locales
  const antes = Object.fromEntries(Object.keys(entorno).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, v] of Object.entries(entorno)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  try {
    await new AsyncFunction(`"use strict";\n${codigo}`)();
  } finally {
    for (const [k, d] of Object.entries(antes)) d ? Object.defineProperty(globalThis, k, d) : delete (globalThis as any)[k];
  }
  const textos: string[] = [];
  const imagenes: any[] = [];
  const recorrer = (n: any) => {
    if (n.tipo === "texto") textos.push(n.t);
    if (n.tipo === "imagen") imagenes.push(n.img);
    (n.hijos ?? []).forEach(recorrer);
  };
  if (puesto) recorrer(puesto);
  return { widget: puesto, textos, imagenes, peticiones, archivos };
}
