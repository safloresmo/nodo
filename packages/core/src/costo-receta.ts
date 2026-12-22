import { unidadConocida } from "./cantidades.ts";
import { normalizeConcept } from "./fingerprint.ts";

// El costo de cocinar una receta con los precios de quien la mira. Todo en centavos enteros: cada línea se calcula exacta y se redondea
// una sola vez, al final, repartiendo los centavos para que las líneas sumen el total que se muestra. Nunca se inventa un precio:
// sin precio, o con una unidad que no se puede convertir, la línea queda fuera y la receta dice «al menos».

/** Un precio por presentación, ya convertido a una base: «$50 el kilo» = 5000 centavos por 1000 g. */
export interface PrecioCosto {
  centavos: number;
  cantidad: number;
  /** «g», «ml», «pieza» o la unidad de la receta tal cual («rama», «diente»). */
  base: string;
  fuente: "propio" | "casa";
  /** AAAA-MM-DD de cuando se anotó o se compró. */
  de: string | null;
  lugar?: string | null;
}

export const PRESENTACIONES = [
  { id: "kilo", etiqueta: "Kilo", frase: "el kilo", cantidad: 1000, base: "g" },
  { id: "medio_kilo", etiqueta: "Medio kilo", frase: "el medio kilo", cantidad: 500, base: "g" },
  { id: "cuarto_kilo", etiqueta: "Cuarto de kilo", frase: "el cuarto de kilo", cantidad: 250, base: "g" },
  { id: "litro", etiqueta: "Litro", frase: "el litro", cantidad: 1000, base: "ml" },
  { id: "medio_litro", etiqueta: "Medio litro", frase: "el medio litro", cantidad: 500, base: "ml" },
  { id: "docena", etiqueta: "Docena", frase: "la docena", cantidad: 12, base: "pieza" },
  { id: "pieza", etiqueta: "Pieza", frase: "la pieza", cantidad: 1, base: "pieza" },
] as const;
export type PresentacionId = (typeof PRESENTACIONES)[number]["id"] | "unidad";

// Equivalencias de volumen a mililitros. Origen: medidas caseras que usa la FDA para etiquetar alimentos (1 taza = 240 ml,
// 1 cucharada = 15 ml, 1 cucharadita = 5 ml). Libra y onza son exactas por definición.
const ML: Record<string, number> = { taza: 240, cucharada: 15, cucharadita: 5 };
const G: Record<string, number> = { lb: 453.59237, oz: 28.349523125 };

// De volumen a peso solo para estos ingredientes tal cual (crudos y secos): gramos por taza de 240 ml, medidas caseras de USDA FoodData
// Central (harina de trigo 125 g, azúcar granulada 200 g, arroz blanco crudo 185 g, sal de mesa 292 g). Cualquier otro: se pide el precio
// en la unidad de la receta.
const GRAMOS_POR_TAZA: Record<string, number> = { harina: 125, "harina de trigo": 125, azucar: 200, "azucar blanca": 200, "azucar refinada": 200, arroz: 185, "arroz blanco": 185, sal: 292, "sal fina": 292 };

/** «huevos» y «huevo» son el mismo ingrediente: minúsculas, sin acentos y cada palabra larga en singular. */
export const claveDeIngrediente = (nombre: string): string =>
  normalizeConcept(nombre)
    .split(" ")
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w))
    .join(" ");

/** La cantidad de la receta en g, ml, piezas o en su propia unidad. */
export function aBase(cantidad: number, unidad: string | null | undefined): { valor: number; base: string } {
  const crudo = (unidad ?? "").trim().toLowerCase();
  const u = unidadConocida(crudo) ?? crudo;
  if (u === "g" || u === "ml") return { valor: cantidad, base: u };
  if (u === "kg") return { valor: cantidad * 1000, base: "g" };
  if (u === "l") return { valor: cantidad * 1000, base: "ml" };
  if (u in ML) return { valor: cantidad * ML[u]!, base: "ml" };
  if (u in G) return { valor: cantidad * G[u]!, base: "g" };
  if (u === "" || u === "pieza") return { valor: cantidad, base: "pieza" };
  return { valor: cantidad, base: u };
}

/** `valor` de la base `de` a la base `hacia`, o null si no hay una equivalencia segura. */
export function convertir(valor: number, de: string, hacia: string, nombre: string): number | null {
  if (de === hacia) return valor;
  const gramos = GRAMOS_POR_TAZA[claveDeIngrediente(nombre)];
  if (!gramos) return null;
  if (de === "ml" && hacia === "g") return (valor * gramos) / 240;
  if (de === "g" && hacia === "ml") return (valor * 240) / gramos;
  return null;
}

/** Los centavos exactos de una línea con un precio, o null si no se puede convertir su unidad. */
export function costoDeLinea(i: { cantidad?: number | null; unidad?: string | null; nombre: string }, p: PrecioCosto): number | null {
  if (i.cantidad == null) return null;
  const r = aBase(i.cantidad, i.unidad);
  const v = convertir(r.valor, r.base, p.base, i.nombre);
  return v === null ? null : (p.centavos * v) / p.cantidad;
}

/** Redondea cada monto a centavos y reparte los que sobran o faltan, para que las partes sumen el total redondeado. */
export function repartir(exactos: number[]): { partes: number[]; total: number } {
  const limpios = exactos.map((x) => Math.round(x * 1e6) / 1e6);
  const total = Math.round(limpios.reduce((a, b) => a + b, 0));
  const partes = limpios.map(Math.floor);
  let resto = total - partes.reduce((a, b) => a + b, 0);
  const orden = limpios.map((x, n) => [x - Math.floor(x), n] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, n] of orden) {
    if (resto <= 0) break;
    partes[n]!++;
    resto--;
  }
  return { partes, total };
}

export type EstadoDeLinea = "con_precio" | "sin_precio" | "sin_conversion" | "sin_cantidad" | "no_contada";
export interface LineaDeCosto {
  indice: number;
  nombre: string;
  clave: string;
  estado: EstadoDeLinea;
  centavos: number | null;
  precio: (PrecioCosto & { frase: string }) | null;
}
export interface CostoDeReceta {
  lineas: LineaDeCosto[];
  total_centavos: number | null;
  por_porcion_centavos: number | null;
  /** Cuántos ingredientes cuentan y cuántos tienen precio; «faltan» son los que cuentan y no tienen. */
  contados: number;
  con_precio: number;
  faltan: number;
  completo: boolean;
}

/**
 * Costea la receta ya escalada. `precios` trae, por clave de ingrediente, los precios de quien mira en orden de preferencia: el primero
 * que se pueda convertir a la unidad de la receta es el que cuenta. `no_contados` son las claves que la persona dijo que no cuentan.
 */
export function costearReceta(ingredientes: { cantidad?: number | null; unidad?: string | null; nombre: string }[], precios: Map<string, PrecioCosto[]>, noContados: Set<string>, porciones: number): CostoDeReceta {
  const exactos: number[] = [];
  const lineas: LineaDeCosto[] = ingredientes.map((i, indice) => {
    const clave = claveDeIngrediente(i.nombre);
    const base = { indice, nombre: i.nombre, clave, centavos: null, precio: null };
    if (noContados.has(clave)) return { ...base, estado: "no_contada" as const };
    if (i.cantidad == null) return { ...base, estado: "sin_cantidad" as const };
    const candidatos = precios.get(clave) ?? [];
    for (const p of candidatos) {
      const x = costoDeLinea(i, p);
      if (x === null) continue;
      exactos.push(x);
      return { ...base, estado: "con_precio" as const, centavos: exactos.length - 1, precio: { ...p, frase: fraseDePrecio(p) } };
    }
    return { ...base, estado: candidatos.length ? ("sin_conversion" as const) : ("sin_precio" as const) };
  });
  const { partes, total } = repartir(exactos);
  for (const l of lineas) if (l.estado === "con_precio") l.centavos = partes[l.centavos!]!;
  const contados = lineas.filter((l) => l.estado !== "no_contada" && l.estado !== "sin_cantidad").length;
  const conPrecio = exactos.length;
  return {
    lineas,
    total_centavos: conPrecio ? total : null,
    por_porcion_centavos: conPrecio ? Math.max(total > 0 ? 1 : 0, Math.round(total / Math.max(1, porciones))) : null,
    contados,
    con_precio: conPrecio,
    faltan: contados - conPrecio,
    completo: conPrecio > 0 && contados === conPrecio,
  };
}

/** «$24», «$0.25», «$1,250.50»: los pesos enteros sin decimales. */
export const pesosCortos = (centavos: number): string => {
  const [e = "", d = ""] = (Math.abs(centavos) / 100).toFixed(2).split(".");
  return `${centavos < 0 ? "-" : ""}$${e.replace(/\B(?=(\d{3})+$)/g, ",")}${d === "00" ? "" : `.${d}`}`;
};

/** «$24 el kilo», «$48 la docena», «$3 la rama». */
export function fraseDePrecio(p: { centavos: number; cantidad: number; base: string }): string {
  const pres = PRESENTACIONES.find((x) => x.cantidad === p.cantidad && x.base === p.base);
  const por = pres ? pres.frase : p.cantidad === 1 && !["g", "ml", "pieza"].includes(p.base) ? `por ${p.base}` : `por ${p.cantidad} ${p.base}`;
  return `${pesosCortos(p.centavos)} ${por}`;
}

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const fechaLarga = (iso: string) => `${Number(iso.slice(8, 10))} de ${MESES[Number(iso.slice(5, 7)) - 1]}`;

/** De dónde salió el precio y de cuándo: «Súper, 19 de diciembre» o «Lo anotaste el 28 de noviembre». */
export function origenDePrecio(p: Pick<PrecioCosto, "fuente" | "de" | "lugar">): string {
  const cuando = p.de && /^\d{4}-\d{2}-\d{2}/.test(p.de) ? fechaLarga(p.de) : null;
  if (p.fuente === "propio") return cuando ? `Lo anotaste el ${cuando}` : "Lo anotaste tú";
  return `${p.lugar || "Súper"}${cuando ? `, ${cuando}` : ""}`;
}
