// La revisión de una receta: solo avisa. Mira qué ingredientes comunes aparecen en los pasos y no en la lista, y qué datos faltan.
// Pocos falsos avisos valen más que muchos avisos: va por palabra completa y sin acentos, y deja pasar lo que casi siempre está bien.
// shortcut: lista corta de ingredientes comunes y reglas a mano; si pide más, ampliar `COMUNES`, no meter un analizador de texto.

/** Cada ingrediente común, con las palabras que lo nombran (sin acentos): en la lista basta con una de ellas. */
const COMUNES: { nombre: string; palabras: string[] }[] = [
  { nombre: "sal", palabras: ["sal", "sales"] },
  { nombre: "pimienta", palabras: ["pimienta", "pimientas"] },
  { nombre: "aceite", palabras: ["aceite", "aceites"] },
  { nombre: "agua", palabras: ["agua"] },
  { nombre: "azúcar", palabras: ["azucar", "azucares"] },
  { nombre: "mantequilla", palabras: ["mantequilla"] },
  { nombre: "harina", palabras: ["harina", "harinas"] },
  { nombre: "huevo", palabras: ["huevo", "huevos", "yema", "yemas", "clara", "claras"] },
  { nombre: "ajo", palabras: ["ajo", "ajos"] },
  { nombre: "cebolla", palabras: ["cebolla", "cebollas"] },
  { nombre: "leche", palabras: ["leche"] },
];
// «tortilla de harina», «jugo de ajo»: el ingrediente es parte de otro, no un ingrediente aparte
const COMPUESTOS = new Set(["tortilla", "tortillas", "pan", "salsa", "caldo", "sopa", "crema", "jugo", "pasta", "masa", "polvo", "galleta", "galletas", "pastel", "pure", "aderezo", "ensalada", "queso", "chocolate", "dulce"]);
// «agua de cocción» se queda de la pasta o del arroz: casi nunca va en la lista
const AGUA_APARTE = /^(de|del)\s+(la\s+)?(coccion|cocimiento|cocer|hervir)/;

const limpio = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const palabrasDe = (s: string) => limpio(s).split(/[^a-zñ]+/).filter(Boolean);

export interface RecetaARevisar {
  ingredientes: { nombre: string }[];
  pasos: string[];
  cocina: string | null | undefined;
  minutos_preparacion: number;
  minutos_coccion: number;
  con_foto: boolean;
}

/** `faltan`: ingredientes que los pasos usan y la lista no tiene. `vacios`: datos sin llenar, dichos como «tipo de cocina». */
export function revisarReceta(r: RecetaARevisar): { faltan: string[]; vacios: string[] } {
  const enLista = new Set(r.ingredientes.flatMap((i) => palabrasDe(i.nombre)));
  const tokens = r.pasos.map(palabrasDe);
  const faltan = COMUNES.filter((c) => {
    if (c.palabras.some((p) => enLista.has(p))) return false;
    return tokens.some((t) =>
      t.some((w, n) => {
        if (!c.palabras.includes(w)) return false;
        if (t[n - 1] === "sin" || (t[n - 1] === "de" && COMPUESTOS.has(t[n - 2] ?? ""))) return false;
        return !(c.nombre === "agua" && AGUA_APARTE.test(t.slice(n + 1, n + 4).join(" ")));
      }),
    );
  }).map((c) => c.nombre);
  const vacios = [!r.cocina?.trim() && "tipo de cocina", r.minutos_preparacion + r.minutos_coccion === 0 && "tiempos", !r.con_foto && "foto"].filter((x): x is string => !!x);
  return { faltan, vacios };
}
