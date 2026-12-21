import { type OpcionesDeRed, descargar } from "@nodo/plugin-sdk";

// La foto de lo que se añade al súper. Un nombre genérico («jitomate») sale de un mapa a las imágenes de TheMealDB; uno con marca
// («leche lala») se busca en Open Food Facts y solo se acepta si la marca coincide con una palabra escrita. Sin coincidencia clara
// no hay foto: mejor ninguna que una equivocada. Solo sale el nombre del producto, con el agente «Nodo/1.0».

const MEALDB = "https://www.themealdb.com/images/ingredients/";

/** Español de México a nombre de TheMealDB; cada fila trae sus sinónimos (en singular y sin acentos). */
const GENERICOS: [string[], string][] = [
  [["jitomate", "tomate rojo"], "Tomatoes"],
  [["cebolla"], "Onion"],
  [["cebolla morada"], "Red Onions"],
  [["ajo"], "Garlic"],
  [["papa", "patata"], "Potatoes"],
  [["zanahoria"], "Carrots"],
  [["calabacita", "calabaza"], "Courgettes"],
  [["pepino"], "Cucumber"],
  [["lechuga"], "Lettuce"],
  [["espinaca"], "Spinach"],
  [["brocoli"], "Broccoli"],
  [["apio"], "Celery"],
  [["chile", "chile verde", "chile serrano", "chile jalapeno"], "Green Chilli"],
  [["pimiento", "pimiento morron"], "Green Pepper"],
  [["pimiento rojo"], "Red Pepper"],
  [["elote", "maiz"], "Sweetcorn"],
  [["champinon", "hongo", "setas"], "Mushrooms"],
  [["berenjena"], "Aubergine"],
  [["betabel", "remolacha"], "Beetroot"],
  [["col", "repollo"], "Cabbage"],
  [["chicharo"], "Peas"],
  [["ejote"], "Green Beans"],
  [["aguacate"], "Avocado"],
  [["cilantro"], "Coriander"],
  [["perejil"], "Parsley"],
  [["menta", "hierbabuena"], "Mint"],
  [["albahaca"], "Basil"],
  [["jengibre"], "Ginger"],
  [["esparrago"], "Asparagus"],
  [["puerro"], "Leek"],
  [["rabano"], "Radish"],
  [["calabaza de castilla"], "Pumpkin"],
  [["limon"], "Lime"],
  [["limon amarillo"], "Lemon"],
  [["naranja"], "Orange"],
  [["manzana"], "Apples"],
  [["platano", "banana"], "Banana"],
  [["fresa"], "Strawberries"],
  [["mango"], "Mango"],
  [["pera"], "Pears"],
  [["durazno"], "Peaches"],
  [["arandano"], "Blueberries"],
  [["frambuesa"], "Raspberries"],
  [["granada"], "Pomegranate"],
  [["higo"], "Figs"],
  [["datil"], "Medjool Dates"],
  [["toronja"], "Grapefruit"],
  [["pollo", "pechuga de pollo"], "Chicken Breasts"],
  [["muslo de pollo", "pierna de pollo"], "Chicken Legs"],
  [["carne molida", "carne de res", "res"], "Beef"],
  [["bistec", "filete de res"], "Beef Fillet"],
  [["cerdo", "carne de cerdo"], "Pork"],
  [["chuleta de cerdo"], "Pork Chops"],
  [["tocino"], "Bacon"],
  [["jamon"], "Ham"],
  [["salchicha"], "Sausages"],
  [["chorizo"], "Chorizo"],
  [["pavo"], "Turkey Mince"],
  [["cordero"], "Lamb"],
  [["salmon"], "Salmon"],
  [["camaron"], "Prawns"],
  [["huevo"], "Eggs"],
  [["pescado"], "White Fish"],
  [["sardina"], "Sardines"],
  [["leche"], "Milk"],
  [["mantequilla"], "Butter"],
  [["queso parmesano"], "Parmesan"],
  [["queso feta"], "Feta"],
  [["arroz"], "Rice"],
  [["lenteja"], "Lentils"],
  [["pasta", "espagueti", "spaghetti"], "Spaghetti"],
  [["fideo"], "Vermicelli Pasta"],
  [["harina"], "Plain Flour"],
  [["harina de trigo"], "Flour"],
  [["azucar"], "Sugar"],
  [["azucar morena"], "Brown Sugar"],
  [["sal"], "Salt"],
  [["pimienta"], "Black Pepper"],
  [["aceite", "aceite de oliva"], "Olive Oil"],
  [["aceite vegetal"], "Vegetable Oil"],
  [["vinagre"], "White Wine Vinegar"],
  [["miel"], "Honey"],
  [["avena"], "Oats"],
  [["pan"], "Bread"],
  [["tortilla"], "Tortillas"],
  [["cacahuate"], "Peanuts"],
  [["nuez"], "Walnuts"],
  [["almendra"], "Almonds"],
  [["pasas"], "Raisins"],
  [["mayonesa"], "Mayonnaise"],
  [["mostaza"], "Mustard"],
  [["salsa de tomate", "catsup", "ketchup"], "Tomato Ketchup"],
  [["salsa de soya"], "Soy Sauce"],
  [["mermelada"], "Jam"],
  [["crema de cacahuate"], "Peanut Butter"],
  [["vainilla"], "Vanilla Extract"],
  [["canela"], "Cinnamon"],
  [["comino"], "Cumin"],
  [["oregano"], "Oregano"],
  [["paprika", "pimenton"], "Paprika"],
  [["laurel"], "Bay Leaves"],
  [["cerveza"], "Beer"],
  [["vino", "vino tinto"], "Red Wine"],
  [["vino blanco"], "White Wine"],
  [["agua"], "Water"],
  [["jugo de naranja"], "Orange Juice"],
  [["tofu"], "Tofu"],
  [["elote en lata"], "Sweetcorn"],
];

/** Sin mayúsculas, acentos ni signos, con espacios simples. */
export const limpiar = (t: string): string => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9ñ ]+/g, " ").replace(/\s+/g, " ").trim();

const MAPA = new Map(GENERICOS.flatMap(([nombres, ingles]) => nombres.map((n) => [limpiar(n), ingles] as const)));

/** «jitomates», «limones», «pechugas de pollo»: cada palabra pasa a singular. */
const singular = (p: string): string => (p.length > 4 && p.endsWith("es") && /(on|or|l|r|z)es$/.test(p) ? p.slice(0, -2) : p.length > 3 && p.endsWith("s") ? p.slice(0, -1) : p);
const variantes = (n: string): string[] => [n, n.split(" ").map(singular).join(" ")];

/** El nombre en inglés de lo que es solo un genérico del mapa, o null. */
export function nombreGenerico(nombre: string): string | null {
  for (const v of variantes(limpiar(nombre))) {
    const hallado = MAPA.get(v);
    if (hallado) return hallado;
  }
  return null;
}
export const fotoDeGenerico = (ingles: string): string => `${MEALDB}${encodeURIComponent(ingles)}-Small.png`;
/** Todas las fotos del mapa, para comprobarlas. */
export const fotosDelMapa = (): string[] => [...new Set(MAPA.values())].map(fotoDeGenerico);

const PREPOSICIONES = new Set(["de", "del", "para", "con", "sin", "en", "al"]);
/** «leche lala» tiene un genérico al frente; «leche de almendra» o «sal de uvas» no: ahí el genérico engañaría. */
export function genericoAlFrente(nombre: string): string | null {
  const palabras = limpiar(nombre).split(" ");
  if (palabras.length < 2 || palabras.slice(1).some((p) => PREPOSICIONES.has(p))) return null;
  return nombreGenerico(palabras[0]!);
}

export interface Candidata {
  foto: string;
  marcas: string[];
  nombre: string;
}
export interface Salida {
  /** La foto elegida, o null si no hay una clara. */
  foto: string | null;
  origen: "generica" | "marca" | "ninguna";
  /** Todas las que sirven, por si la persona quiere otra. */
  otras: string[];
}

export const fuentes = {
  /** Se cambia en las pruebas: nunca sale a la red real. */
  descargar: descargar as typeof descargar,
  red: undefined as OpcionesDeRed | undefined,
  ahora: () => Date.now(),
};

// Open Food Facts pide unas 10 búsquedas por minuto por IP: aquí, 8, de todo el servidor.
const TOPE_POR_MINUTO = 8;
const hechas: number[] = [];
export function hayTurno(): boolean {
  const ahora = fuentes.ahora();
  while (hechas.length && hechas[0]! < ahora - 60_000) hechas.shift();
  if (hechas.length >= TOPE_POR_MINUTO) return false;
  hechas.push(ahora);
  return true;
}
export const reiniciarTurnos = () => void (hechas.length = 0);

const OFF = "https://world.openfoodfacts.org/cgi/search.pl";

/** Busca por el nombre escrito (nada más sale de aquí). Lanza si el servicio no responde. */
export async function buscarMarca(nombre: string): Promise<Candidata[]> {
  const url = new URL(OFF);
  for (const [k, v] of Object.entries({ search_terms: nombre, search_simple: "1", action: "process", json: "1", page_size: "12", tagtype_0: "countries", tag_contains_0: "contains", tag_0: "mexico", fields: "product_name,brands,image_front_small_url" })) url.searchParams.set(k, v);
  const r = await fuentes.descargar(url, { tiempoMs: 10_000, ...fuentes.red }, { maxBytes: 400_000, parcial: false, agente: "Nodo/1.0", aceptar: "application/json" });
  if (r.estado !== 200) throw new Error(`Open Food Facts respondió ${r.estado}`);
  const json = JSON.parse(new TextDecoder().decode(r.cuerpo)) as { products?: { product_name?: unknown; brands?: unknown; image_front_small_url?: unknown }[] };
  return (json.products ?? []).flatMap((p) => {
    const foto = typeof p.image_front_small_url === "string" && /^https:\/\/[^\s]{1,1900}$/.test(p.image_front_small_url) ? p.image_front_small_url : null;
    return foto ? [{ foto, nombre: typeof p.product_name === "string" ? p.product_name : "", marcas: typeof p.brands === "string" ? p.brands.split(",").map((m) => limpiar(m)).filter(Boolean) : [] }] : [];
  });
}

/** Las que dicen la marca que se escribió: primero las que además traen otra palabra escrita en su nombre. */
export function aceptables(escrito: string, candidatas: Candidata[]): string[] {
  const dicho = limpiar(escrito);
  const palabras = dicho.split(" ").filter((p) => p.length >= 3);
  const conMarca = candidatas.filter((c) => c.marcas.some((m) => m.length >= 3 && (` ${dicho} `.includes(` ${m} `) || palabras.includes(m))));
  const sinMarca = (c: Candidata) => palabras.filter((p) => !c.marcas.some((m) => m.split(" ").includes(p)));
  const dice = (c: Candidata) => sinMarca(c).some((p) => limpiar(c.nombre).includes(p));
  return [...conMarca.filter(dice), ...conMarca.filter((c) => !dice(c))].map((c) => c.foto);
}

export type Resultado = Salida | { espera: true } | { error: true };

/** La foto de un nombre: el mapa si es solo un genérico; si no, la marca; si no hay marca clara, el genérico del frente o nada. */
export async function buscarFoto(nombre: string, opciones: { sinGenerico?: boolean } = {}): Promise<Resultado> {
  const generico = nombreGenerico(nombre);
  if (generico && !opciones.sinGenerico) return { foto: fotoDeGenerico(generico), origen: "generica", otras: [] };
  if (generico) return { foto: null, origen: "ninguna", otras: [] };
  if (!hayTurno()) return { espera: true };
  let candidatas: Candidata[];
  try {
    candidatas = await buscarMarca(nombre);
  } catch {
    return { error: true };
  }
  const otras = aceptables(nombre, candidatas);
  if (otras.length) return { foto: otras[0]!, origen: "marca", otras };
  const frente = genericoAlFrente(nombre);
  return frente ? { foto: fotoDeGenerico(frente), origen: "generica", otras: [] } : { foto: null, origen: "ninguna", otras: [] };
}
