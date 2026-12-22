// Entender texto de recetas escrito o pegado por una persona: un ingrediente («2 tazas de arroz»), una lista de pasos o una receta
// entera. Todo es local y puro: no manda nada a ningún lado. Lo que no se entiende se deja como texto, sin perder ni inventar nada.
import { unidadConocida } from "./cantidades.ts";

export const LIMITES_RECETA = { ingredientes: 60, pasos: 40, paso: 1000, nombre: 120, unidad: 30 } as const;
/** Un texto más largo que esto no se analiza: no es una receta. */
export const MAX_TEXTO = 50_000;

export interface IngredienteEntendido {
  cantidad: number | null;
  unidad: string | null;
  nombre: string;
}

const NUMEROS: Record<string, number> = { un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, medio: 0.5, media: 0.5 };
const VULGARES: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3 };
const sinAcentos = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const redondo = (n: number) => Math.round(n * 100) / 100;
const valido = (n: number) => Number.isFinite(n) && n > 0 && n <= 100000;

/** La cantidad que abre una lista de palabras y cuántas palabras ocupa; una unidad pegada («400g») vuelve como `resto`. */
function leerCantidad(p: string[]): { valor: number; usadas: number; resto?: string } | null {
  const a = p[0];
  if (!a) return null;
  const mezcla = a.match(/^(\d{1,6})([½¼¾⅓⅔])$/u);
  if (mezcla) return { valor: redondo(Number(mezcla[1]) + VULGARES[mezcla[2]!]!), usadas: 1 };
  if (VULGARES[a]) return { valor: redondo(VULGARES[a]!), usadas: 1 };
  const frac = (t: string) => t.match(/^(\d{1,4})\/(\d{1,4})$/);
  const f = frac(a);
  if (f) return Number(f[2]) > 0 && valido(Number(f[1]) / Number(f[2])) ? { valor: redondo(Number(f[1]) / Number(f[2])), usadas: 1 } : null;
  const n = a.match(/^(\d{1,6}(?:[.,]\d{1,3})?)([^\d\s.,/-][^\s]{0,29})?$/u);
  if (n) {
    const v = Number(n[1]!.replace(",", "."));
    if (!valido(v)) return null;
    if (n[2]) return { valor: v, usadas: 1, resto: n[2] };
    const g = p[1] ? frac(p[1]) : null;
    if (g && Number.isInteger(v) && Number(g[2]) > 0) return { valor: redondo(v + Number(g[1]) / Number(g[2])), usadas: 2 };
    const vg = p[1] && VULGARES[p[1]] && Number.isInteger(v) ? VULGARES[p[1]]! : null;
    return vg ? { valor: redondo(v + vg), usadas: 2 } : { valor: v, usadas: 1 };
  }
  const w = NUMEROS[sinAcentos(a)];
  return w ? { valor: w, usadas: 1 } : null;
}

/** «2 tazas de arroz», «½ taza de leche», «400g de papa», «sal al gusto», «4 huevos»: cantidad, unidad y nombre. Sin entender, todo es nombre. */
export function entenderIngrediente(linea: string): IngredienteEntendido {
  const texto = linea.replace(/^[\s\-•*·▪●◦–—☐□✓]+/u, "").replace(/\s+/g, " ").trim();
  const entero = { cantidad: null, unidad: null, nombre: texto };
  if (!texto) return entero;
  const palabras = texto.split(" ");
  const c = leerCantidad(palabras);
  if (!c) {
    const gusto = texto.match(/^(.+?),?\s+al gusto$/i);
    return gusto ? { cantidad: null, unidad: "al gusto", nombre: gusto[1]!.trim() } : entero;
  }
  const resto = c.resto ? [c.resto, ...palabras.slice(c.usadas)] : palabras.slice(c.usadas);
  let unidad: string | null = null;
  let i = 0;
  if (resto[0] && /^(un|una)$/i.test(resto[0]) === false) {
    const u = unidadConocida(resto[0]);
    if (u) (unidad = u), (i = 1);
  }
  if (!unidad && c.resto) return entero; // «2x» o «3kg2»: no es una cantidad con unidad
  if (unidad && /^(de|del)$/i.test(resto[i] ?? "")) i++;
  const nombre = resto.slice(i).join(" ").replace(/^[,;:]\s*/, "").trim();
  if (!nombre) return entero;
  return { cantidad: c.valor, unidad, nombre };
}

/** Las líneas con texto, sin viñetas ni casillas delante. */
const lineas = (texto: string): string[] => texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** Varias líneas pegadas en el campo de ingredientes: un ingrediente por línea. */
export function dividirIngredientes(texto: string): IngredienteEntendido[] {
  return lineas(texto).map(entenderIngrediente).filter((i) => i.nombre);
}

/** Un paso sin la viñeta ni la numeración de adelante («2. Bate», «Paso 2:», «- Bate»), pero sin tocar una cantidad («2 huevos»). */
export function limpiarPaso(linea: string): string {
  return linea
    .trim()
    .replace(/^[\-•*·▪●◦–—☐□]+\s*/u, "")
    .replace(/^(?:paso\s+)?\(?\d{1,3}(?:[.):]\s|\s-\s)\s*/i, "")
    .trim();
}

/** Varias líneas pegadas en pasos: un paso por línea. */
export function dividirPasos(texto: string): string[] {
  return lineas(texto).map(limpiarPaso).filter(Boolean);
}

/** «45 min», «1 h 30 min», «1 hora», «90 minutos»: los minutos, o null. */
export function minutosDeTexto(texto: string): number | null {
  const t = sinAcentos(texto);
  let total = 0;
  let hay = false;
  for (const m of t.matchAll(/(\d{1,4}(?:[.,]\d)?)\s*(horas?|hrs?|h|minutos?|mins?|m)(?![a-z])/g)) {
    const v = Number(m[1]!.replace(",", "."));
    total += m[2]!.startsWith("h") ? v * 60 : v;
    hay = true;
  }
  return hay && total > 0 && total <= 1440 ? Math.round(total) : null;
}

/** El tiempo que pide un paso («cuece 20 minutos», «1 h 30 min», «de 10 a 15 minutos» → 10): el primero que aparece, o null. */
export function minutosDePaso(texto: string): number | null {
  const N = "\\d{1,4}(?:[.,]\\d)?";
  const H = "(?:horas?|hrs?|h)(?![a-z])";
  const M = "(?:minutos?|mins?|m)(?![a-z])";
  const t = sinAcentos(texto).replace(new RegExp(`(${N})\\s*(?:a|-|y)\\s*${N}(\\s*(?:${H}|${M}))`), "$1$2");
  const g = t.match(new RegExp(`${N}\\s*${H}(?:\\s*(?:y\\s*)?${N}\\s*${M})?|${N}\\s*${M}`));
  return g ? minutosDeTexto(g[0]) : null;
}

type Seccion = "ingredientes" | "pasos";
const ENCABEZADOS: Record<string, Seccion> = {
  ingredientes: "ingredientes",
  preparacion: "pasos", procedimiento: "pasos", pasos: "pasos", instrucciones: "pasos", elaboracion: "pasos", direcciones: "pasos",
  "modo de preparacion": "pasos", "modo de hacer": "pasos", "como se hace": "pasos", "como prepararlo": "pasos", "forma de preparacion": "pasos",
};
const PORCIONES = ["rinde", "porciones", "raciones", "sirve", "personas"];
const TIEMPOS = ["tiempo", "tiempo total", "tiempo de preparacion", "tiempo de coccion", "coccion", "duracion"];

const limpiarTitulo = (l: string) => l.replace(/^[#>*_\s]+|[*_\s:]+$/g, "").trim();

export interface RecetaEntendida {
  nombre: string;
  porciones: number | null;
  minutos_preparacion: number | null;
  minutos_coccion: number | null;
  ingredientes: IngredienteEntendido[];
  pasos: string[];
  /** Lo que no se encontró: «el nombre», «los ingredientes», «los pasos». */
  faltan: string[];
  /** Líneas que no cupieron en ningún lado; se muestran para que no se pierdan en silencio. */
  sobrantes: string[];
  avisos: string[];
}

const esPaso = (l: string) => /^(?:paso\s+)?\d{1,3}\s*[.):]\s*\S/i.test(l) || l.length > 70 || (/[.!]$/.test(l) && l.split(" ").length >= 6);

/** Separa una receta pegada entera: nombre, porciones, tiempo, ingredientes y pasos, por sus encabezados o, sin ellos, por cómo se ven las líneas. */
export function entenderReceta(texto: string): RecetaEntendida {
  const r: RecetaEntendida = { nombre: "", porciones: null, minutos_preparacion: null, minutos_coccion: null, ingredientes: [], pasos: [], faltan: [], sobrantes: [], avisos: [] };
  if (texto.length > MAX_TEXTO) {
    r.avisos.push("El texto es demasiado largo para una receta. Pega solo la receta.");
    r.faltan.push("el nombre", "los ingredientes", "los pasos");
    return r;
  }
  const todas = lineas(texto);
  let seccion: Seccion | null = null;
  let hayEncabezados = false;
  const ings: string[] = [];
  const pasos: string[] = [];
  const antes: string[] = [];
  for (const crudo of todas) {
    const limpia = limpiarTitulo(crudo);
    const clave = sinAcentos(limpia);
    if (ENCABEZADOS[clave] && limpia.length < 40) {
      seccion = ENCABEZADOS[clave]!;
      hayEncabezados = true;
      continue;
    }
    const dos = limpia.match(/^([^:]{2,40}):\s*(.+)$/);
    const k = dos ? sinAcentos(dos[1]!.trim()) : "";
    if (dos && PORCIONES.includes(k)) {
      const n = Number(dos[2]!.match(/\d{1,3}/)?.[0]);
      if (n >= 1 && n <= 100 && r.porciones == null) r.porciones = n;
      else r.sobrantes.push(crudo);
      continue;
    }
    const inline = !dos ? limpia.match(/^(rinde|sirve)\s+(?:para\s+)?(\d{1,3})\b/i) : null;
    if (inline && r.porciones == null) {
      r.porciones = Number(inline[2]);
      continue;
    }
    if (dos && (TIEMPOS.includes(k) || (ENCABEZADOS[k] === "pasos" && minutosDeTexto(dos[2]!) != null && dos[2]!.length < 25))) {
      const m = minutosDeTexto(dos[2]!);
      if (m == null) r.sobrantes.push(crudo);
      else if (k.includes("preparacion")) r.minutos_preparacion = m;
      else r.minutos_coccion = m;
      continue;
    }
    if (dos && ENCABEZADOS[k]) {
      seccion = ENCABEZADOS[k]!;
      hayEncabezados = true;
      pasos.push(...(seccion === "pasos" ? [dos[2]!] : []));
      if (seccion === "ingredientes") ings.push(dos[2]!);
      continue;
    }
    if (seccion === "ingredientes") ings.push(crudo);
    else if (seccion === "pasos") pasos.push(crudo);
    else antes.push(crudo);
  }
  if (hayEncabezados) {
    if (antes.length) {
      r.nombre = limpiarTitulo(antes[0]!);
      r.sobrantes.push(...antes.slice(1));
    }
  } else if (antes.length) {
    r.nombre = limpiarTitulo(antes[0]!);
    let enPasos = false;
    for (const l of antes.slice(1)) {
      if (!enPasos && esPaso(l)) enPasos = true;
      (enPasos ? pasos : ings).push(l);
    }
    if (!pasos.length && ings.length > 1) r.avisos.push("No encontré los pasos: revisa dónde empiezan.");
  }
  r.ingredientes = ings.map(entenderIngrediente).filter((i) => i.nombre);
  r.pasos = pasos.map(limpiarPaso).filter(Boolean);
  if (!r.nombre) r.faltan.push("el nombre");
  if (!r.ingredientes.length) r.faltan.push("los ingredientes");
  if (!r.pasos.length) r.faltan.push("los pasos");
  const L = LIMITES_RECETA;
  if (r.nombre.length > L.nombre) r.avisos.push(`El nombre tiene ${r.nombre.length} letras y caben ${L.nombre}.`);
  if (r.ingredientes.length > L.ingredientes) r.avisos.push(`Hay ${r.ingredientes.length} ingredientes y caben ${L.ingredientes}.`);
  if (r.pasos.length > L.pasos) r.avisos.push(`Hay ${r.pasos.length} pasos y caben ${L.pasos}.`);
  if (r.pasos.some((p) => p.length > L.paso)) r.avisos.push(`Un paso pasa de ${L.paso} letras.`);
  return r;
}
