import { unidadConocida } from "./cantidades.ts";

// Escalar una cantidad de receta a otras porciones y dejarla como se compraría o se mediría. Lo usan el servidor, la ficha y el menú:
// una sola regla para los tres.

const ENTERAS = new Set(["diente", "rebanada", "lata", "sobre", "rama", "ramita", "hoja", "paquete", "bote", "botella", "barra", "filete", "rodaja", "tira", "cabeza", "manojo", "trozo", "cubo", "gota", "pizca"]);
const CUARTOS = new Set(["taza", "cucharada", "cucharadita", "vaso", "copa", "puñado"]);
// piezas que no se parten: sin unidad o «pieza» y uno de estos nombres, se cuentan enteras
const ENTERAS_POR_NOMBRE = /(^|[^a-z])(huevos?|yemas?|claras?|tortillas?|bolillos?|teleras?)($|[^a-z])/;

const sinAcentos = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** La cantidad para `hasta` porciones, redondeada para leerse. Con las mismas porciones queda igual. */
export function escalar(cantidad: number, unidad: string | null | undefined, desde: number, hasta: number, nombre = ""): number {
  if (hasta === desde) return cantidad;
  // 1e-9 quita el ruido de la coma flotante; la tolerancia de 1e-6 evita que 3.0000001 suba a 4
  const v = Math.round(((cantidad * hasta) / desde) * 1e9) / 1e9;
  if (!(v > 0)) return 0;
  const crudo = (unidad ?? "").trim().toLowerCase();
  const u = unidadConocida(crudo) ?? crudo;
  const arriba = (paso: number) => Math.ceil(v / paso - 1e-6) * paso;
  const cerca = (paso: number) => Math.max(paso, Math.round(v / paso) * paso);
  const sinUnidad = u === "" || u === "pieza";
  if (ENTERAS.has(u) || (sinUnidad && ENTERAS_POR_NOMBRE.test(sinAcentos(nombre)))) return Math.max(1, arriba(1));
  if (sinUnidad) return arriba(0.5);
  if (CUARTOS.has(u)) return cerca(0.25);
  if (u === "g" || u === "ml") return v < 10 ? cerca(0.5) : Math.round(v);
  if (u === "kg" || u === "l") return Math.max(0.01, Math.round(v * 100) / 100);
  return cerca(0.25);
}
