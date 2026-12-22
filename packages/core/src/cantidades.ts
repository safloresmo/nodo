// Cómo se dicen las cantidades de una receta: la unidad concuerda en número y la frase lleva «de». Es lo único que escribe estas
// frases, para la ficha, el formulario y el súper. No toca lo guardado ni el cálculo de escalar.

const UNIDADES = new Set(["taza", "cucharada", "cucharadita", "diente", "rebanada", "lata", "pizca", "puñado", "manojo", "rama", "ramita", "hoja", "paquete", "bote", "botella", "vaso", "copa", "cabeza", "tira", "sobre", "barra", "filete", "rodaja", "gota", "trozo", "cubo", "litro", "gramo", "kilo", "mililitro", "kilogramo"]);
const SIN_UNIDAD = new Set(["pieza", "piezas"]);
const FRACCION: Record<number, string> = { 0.25: "1/4", 0.5: "1/2", 0.75: "3/4" };

const ABREVIADAS: Record<string, string> = { g: "g", gr: "g", grs: "g", kg: "kg", kgs: "kg", ml: "ml", l: "l", lt: "l", lts: "l", tz: "taza", cda: "cucharada", cdas: "cucharada", cdita: "cucharadita", cditas: "cucharadita", pza: "pieza", pzas: "pieza", lb: "lb", oz: "oz" };
const NOMBRES: Record<string, string> = { gramo: "g", kilo: "kg", kilogramo: "kg", mililitro: "ml", litro: "l" };

/** La unidad como se guarda («tazas» → «taza», «cdas» → «cucharada», «gr» → «g»), o null si la palabra no es una unidad conocida. */
export function unidadConocida(palabra: string): string | null {
  const k = palabra.trim().toLowerCase().replace(/\.$/, "");
  if (ABREVIADAS[k]) return ABREVIADAS[k]!;
  if (SIN_UNIDAD.has(k)) return "pieza";
  const base = unidadBase(k);
  return UNIDADES.has(base) ? (NOMBRES[base] ?? base) : null;
}

const unidadBase = (u: string): string => (u.endsWith("s") && UNIDADES.has(u.slice(0, -1)) ? u.slice(0, -1) : u);

/** «1 1/2 tazas», «1/2 taza», «400 g», «4» (piezas): la cantidad con su unidad concordada; sin cantidad, la unidad sola («al gusto»). */
export function cantidadTexto(cantidad: number | null | undefined, unidad: string | null | undefined): string {
  const u = (unidad ?? "").trim();
  if (cantidad == null) return u;
  const k = u.toLowerCase();
  const entero = Math.trunc(cantidad);
  const base = unidadBase(k);
  // los medios y cuartos son de cocina; en g, kg, ml… queda el decimal
  const fr = !u || SIN_UNIDAD.has(k) || UNIDADES.has(base) ? FRACCION[Math.round((cantidad - entero) * 100) / 100] : undefined;
  const c = fr ? [entero || "", fr].filter(Boolean).join(" ") : String(cantidad);
  if (SIN_UNIDAD.has(k) || !u) return c;
  return `${c} ${UNIDADES.has(base) ? (cantidad > 1 ? `${base}s` : base) : u}`;
}

/** «Tortillas» se dice «tortillas» tras la cantidad; un nombre con otra mayúscula («Chile Serrano», «TV») se deja como está. */
const comoSeDice = (nombre: string): string => (/^\p{Lu}[^\p{Lu}]*$/u.test(nombre.trim()) ? nombre.trim().toLowerCase() : nombre);

/** El plural de «cebolla» o «tortilla de harina» solo si es seguro: una palabra que acaba en vocal sin acento, sola o antes de «de». */
function plural(nombre: string): string | null {
  const [primera = "", ...resto] = nombre.trim().split(/\s+/);
  if (!/^[a-zñ]+[aeo]$/i.test(primera) || (resto.length && !["de", "del"].includes(resto[0]!.toLowerCase()))) return null;
  return [`${primera}s`, ...resto].join(" ");
}

/** Lo que se cuenta por piezas: «1/2 cebolla», «1 cebolla», «2 cebollas»; cuando el plural no es seguro, «2 piezas de chile serrano». */
function enPiezas(cantidad: number, c: string, nombre: string): string {
  const yaPlural = /s$/i.test(nombre.trim());
  if (cantidad <= 1) return yaPlural ? `${c} pieza de ${nombre}` : `${c} ${nombre}`;
  if (yaPlural) return `${c} ${nombre}`;
  const p = plural(nombre);
  return p ? `${c} ${p}` : `${c} piezas de ${nombre}`;
}

/**
 * La línea de un ingrediente: «2 tazas de arroz», «3 dientes de ajo», «al gusto sal» se dice «sal, al gusto». Las piezas no llevan
 * unidad: «1/2 cebolla», «2 cebollas», «2 piezas de chile serrano» si no hay un plural seguro. La cantidad queda siempre al principio.
 */
export function ingredienteTexto(i: { cantidad?: number | null; unidad?: string | null; nombre: string }): string {
  const c = cantidadTexto(i.cantidad, i.unidad);
  if (i.cantidad == null) return c ? `${i.nombre}, ${c}` : i.nombre;
  const sinUnidad = !i.unidad?.trim() || SIN_UNIDAD.has(i.unidad.trim().toLowerCase());
  return sinUnidad ? enPiezas(i.cantidad, c, comoSeDice(i.nombre)) : `${c} de ${comoSeDice(i.nombre)}`;
}

/** El ingrediente como se escribiría para volver a entenderlo: «2 tazas de arroz», «4 tortilla de harina», «sal al gusto». */
export function ingredienteEscrito(i: { cantidad?: number | null; unidad?: string | null; nombre: string }): string {
  if (i.cantidad == null) return i.unidad ? `${i.nombre} ${i.unidad}` : i.nombre;
  const u = (i.unidad ?? "").trim();
  const c = cantidadTexto(i.cantidad, u);
  return u && !SIN_UNIDAD.has(u.toLowerCase()) ? `${c} de ${i.nombre}` : `${c} ${i.nombre}`;
}
