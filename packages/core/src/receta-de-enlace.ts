import { leerEtiquetas, limpiarTexto } from "./enlace.ts";
import { type IngredienteEntendido, LIMITES_RECETA as L, entenderIngrediente, limpiarPaso } from "./receta-texto.ts";

// La receta que una página trae en su JSON-LD (schema.org/Recipe): nombre, ingredientes, pasos, porciones, tiempos y la
// dirección de la página como fuente. Solo eso: la foto y el texto largo de la página tienen dueño y no se copian. Todo es
// dato de un tercero: texto plano sin etiquetas ni entidades, con los topes del recetario, y nada se guarda aquí.

export interface RecetaDeEnlace {
  nombre: string;
  porciones: number | null;
  minutos_preparacion: number | null;
  minutos_coccion: number | null;
  ingredientes: IngredienteEntendido[];
  pasos: string[];
  /** La página de donde salió; null si no cabe en el campo de fuente. */
  fuente_url: string | null;
  /** El sitio, para citarlo como fuente. */
  sitio: string;
}

type Objeto = Record<string, unknown>;
const esObjeto = (x: unknown): x is Objeto => typeof x === "object" && x !== null && !Array.isArray(x);
const lista = (x: unknown): unknown[] => (Array.isArray(x) ? x : x === undefined || x === null ? [] : [x]);

const esReceta = (n: Objeto): boolean => lista(n["@type"]).some((t) => typeof t === "string" && /^(?:https?:\/\/schema\.org\/)?recipe$/i.test(t));

function recetasDe(bloques: string[]): Objeto[] {
  const hallados: Objeto[] = [];
  let visitas = 0;
  const ver = (n: unknown, prof: number): void => {
    if (visitas++ > 500 || prof > 4) return;
    if (Array.isArray(n)) return n.slice(0, 100).forEach((x) => ver(x, prof + 1));
    if (!esObjeto(n)) return;
    if (esReceta(n)) hallados.push(n);
    else if (Array.isArray(n["@graph"])) ver(n["@graph"], prof + 1);
  };
  for (const b of bloques) {
    try {
      ver(JSON.parse(b), 0);
    } catch {
      // un bloque que no es JSON no dice nada
    }
  }
  return hallados;
}

/** «PT1H30M», «P0DT45M»: los minutos, o null si no es una duración ISO 8601 o pasa de un día. */
export function minutosIso(x: unknown): number | null {
  if (typeof x !== "string") return null;
  const m = /^P(?:(\d{1,3})D)?(?:T(?:(\d{1,3})H)?(?:(\d{1,4})M)?(?:(\d{1,5})S)?)?$/i.exec(x.trim());
  if (!m || !(m[1] || m[2] || m[3] || m[4])) return null;
  const min = Math.round(Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) + Number(m[4] ?? 0) / 60);
  return min > 0 && min <= 1440 ? min : null;
}

/** Un solo número claro entre 1 y 100 («4», «4 porciones»); con dos («4-6», «12 galletas (2 docenas)») no se adivina. */
function porcionesDe(x: unknown): number | null {
  for (const v of lista(x).slice(0, 5)) {
    const n = typeof v === "number" ? [String(v)] : typeof v === "string" ? v.match(/\d+/g) ?? [] : [];
    if (n.length === 1 && Number.isInteger(Number(n[0])) && Number(n[0]) >= 1 && Number(n[0]) <= 100) return Number(n[0]);
    if (n.length > 1) return null;
  }
  return null;
}

/** Los pasos: texto, HowToStep ({text}), HowToSection ({itemListElement}) y listas de ellos; un texto largo se parte por líneas. */
function pasosDe(x: unknown): string[] {
  const out: string[] = [];
  let visitas = 0;
  const ver = (n: unknown, prof: number): void => {
    if (visitas++ > 300 || prof > 4 || out.length >= L.pasos) return;
    if (typeof n === "string") {
      for (const linea of n.split(/\r?\n|<br\s*\/?>/i)) {
        const t = limpiarTexto(linea, L.paso);
        const p = t ? limpiarPaso(t) : "";
        if (p && out.length < L.pasos) out.push(p);
      }
    } else if (Array.isArray(n)) n.forEach((y) => ver(y, prof + 1));
    else if (esObjeto(n)) ver(n["itemListElement"] ?? n["text"] ?? n["name"], prof + 1);
  };
  ver(x, 0);
  return out;
}

export function recetaDeHtml(html: string, base: URL): RecetaDeEnlace | null {
  const { bloques } = leerEtiquetas(html);
  for (const r of recetasDe(bloques)) {
    const ingredientes = lista(r["recipeIngredient"] ?? r["ingredients"])
      .slice(0, L.ingredientes)
      .map((i) => limpiarTexto(i, L.nombre))
      .filter((t): t is string => t !== null)
      .map(entenderIngrediente)
      .filter((i) => i.nombre);
    const pasos = pasosDe(r["recipeInstructions"]);
    if (!ingredientes.length && !pasos.length) continue;
    const total = minutosIso(r["totalTime"]);
    const prep = minutosIso(r["prepTime"]);
    const coc = minutosIso(r["cookTime"]);
    return {
      nombre: limpiarTexto(r["name"], L.nombre) ?? "",
      porciones: porcionesDe(r["recipeYield"]),
      minutos_preparacion: prep,
      // sin desglose, el tiempo total va a la cocción: el formulario los suma
      minutos_coccion: coc ?? (prep === null ? total : null),
      ingredientes,
      pasos,
      fuente_url: base.href.length <= 500 ? base.href : null,
      sitio: limpiarTexto(base.hostname.replace(/^www\./, ""), 120) ?? "",
    };
  }
  return null;
}
