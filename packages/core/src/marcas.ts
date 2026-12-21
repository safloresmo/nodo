import { MARCAS } from "./marcas-datos.ts";

// Qué marca es un nombre. Solo propone: lo que se guarda es lo que la persona confirma o elige (campo «marca»).

export interface Marca {
  id: string;
  nombre: string;
  alias?: string[];
  dominio: string;
  /** Color de la marca en hexadecimal sin «#»; solo si el paquete trae su icono. */
  color?: string;
  /** Cobra por cuenta de otro comercio: si el concepto nombra a los dos, gana el comercio. */
  pasarela?: boolean;
}

export { MARCAS };

/** El valor de «marca» con que la persona dice que ese registro no lleva logotipo. */
export const SIN_MARCA = "ninguna";

const RUIDO = new Set(["mx", "mex", "mexico", "cdmx", "sa", "de", "cv", "pago", "compra", "cargo", "recurrente", "pos", "www", "com", "net", "tarjeta", "sucursal", "suc", "tienda", "tda", "no", "num", "mensual", "anual", "suscripcion", "plus", "premium", "estudiante", "familiar", "plan", "basico", "basic", "pro", "individual", "anual", "gb", "tb", "mb"]);

/** Minúsculas, sin acentos y solo palabras y números: «NETFLIX*COM MX 0123» y «netflix.com» dan «netflix com mx 0123» y «netflix com». */
export function normalizarTexto(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    // «oxxo1234» y «7eleven» se separan por donde cambia de letras a números: igual en el texto y en los alias
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .trim();
}

interface Candidato {
  marca: Marca;
  texto: string;
  exacto: boolean;
}

function candidatosDe(catalogo: readonly Marca[]): Candidato[] {
  const salida: Candidato[] = [];
  for (const marca of catalogo) {
    const propios = marca.alias ?? [];
    // una marca con un alias «=» tiene un nombre corto que también es una palabra común: su nombre y su id piden coincidir enteros
    const soloExacto = propios.some((a) => a.startsWith("="));
    for (const crudo of [marca.nombre, marca.id, ...propios]) {
      const marcado = crudo.startsWith("=");
      const texto = normalizarTexto(marcado ? crudo.slice(1) : crudo);
      const exacto = marcado || (soloExacto && (crudo === marca.nombre || crudo === marca.id));
      // una o dos letras sueltas son demasiado comunes para buscarlas dentro de un concepto
      if (texto && (exacto || texto.length >= 3)) salida.push({ marca, texto, exacto });
    }
  }
  return salida;
}
const PREDETERMINADOS = candidatosDe(MARCAS);

/**
 * La marca que parece nombrar un texto (nombre de cuenta, suscripción o concepto de un movimiento), o null.
 * Gana la coincidencia más larga; una pasarela (PayPal, Mercado Pago…) solo si no hay otra marca.
 */
export function proponerMarca(texto: string | null | undefined, catalogo?: readonly Marca[]): Marca | null {
  if (!texto) return null;
  const palabras = normalizarTexto(texto).split(" ").filter(Boolean);
  if (palabras.length === 0) return null;
  const completo = ` ${palabras.join(" ")} `;
  const sinRuido = palabras.filter((p) => !RUIDO.has(p) && !/^\d+$/.test(p)).join(" ");
  let mejor: { marca: Marca; puntos: number } | null = null;
  for (const c of catalogo ? candidatosDe(catalogo) : PREDETERMINADOS) {
    let puntos = 0;
    if (c.exacto) puntos = sinRuido === c.texto || completo.trim() === c.texto ? 1000 + c.texto.length : 0;
    else if (completo.includes(` ${c.texto} `) || (` ${sinRuido} `).includes(` ${c.texto} `)) puntos = (sinRuido === c.texto ? 1000 : 0) + c.texto.length;
    if (!puntos) continue;
    // una pasarela vale menos que cualquier marca que no lo sea
    if (c.marca.pasarela) puntos -= 500;
    if (!mejor || puntos > mejor.puntos) mejor = { marca: c.marca, puntos };
  }
  return mejor?.marca ?? null;
}

export function marcaPorId(id: string | null | undefined): Marca | null {
  return (id && MARCAS.find((m) => m.id === id)) || null;
}

const DOMINIO = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

/** Lo que alguien pega («https://www.Crunchyroll.com/es/») como dominio, o null si no lo parece. */
export function dominioDeEntrada(entrada: string): string | null {
  const limpio = entrada.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0]!.replace(/\.$/, "");
  return limpio.length <= 80 && DOMINIO.test(limpio) ? limpio : null;
}

/** La clave con que se pide el logotipo: el id de una marca del catálogo o un dominio; null si el valor no es ninguna de las dos. */
export function claveDeLogo(valor: string | null | undefined): string | null {
  if (!valor || valor === SIN_MARCA) return null;
  return marcaPorId(valor) ? valor : dominioDeEntrada(valor) === valor ? valor : null;
}

/** Las marcas cuyo nombre o alias empieza como lo escrito: para el selector a mano. */
export function buscarMarcas(consulta: string, limite = 8): Marca[] {
  const q = normalizarTexto(consulta);
  if (q.length < 2) return [];
  const empieza = (m: Marca) => [m.nombre, m.id, ...(m.alias ?? []).map((a) => a.replace(/^=/, ""))].some((t) => normalizarTexto(t).split(" ").some((p) => p.startsWith(q)) || normalizarTexto(t).startsWith(q));
  return MARCAS.filter(empieza).slice(0, limite);
}

export interface MarcaResuelta {
  /** Con qué se pide el logotipo. */
  clave: string;
  nombre: string;
  /** La persona la eligió o la confirmó; false es solo una propuesta por el nombre. */
  confirmada: boolean;
}

/**
 * La marca de un registro: la guardada si la hay (una elegida a mano vale más que cualquier propuesta; «ninguna» apaga el
 * logotipo) y, si no, la que sugiere el primero de sus textos que se reconozca.
 */
export function resolverMarca(guardada: string | null | undefined, ...textos: (string | null | undefined)[]): MarcaResuelta | null {
  if (guardada === SIN_MARCA) return null;
  const clave = claveDeLogo(guardada);
  if (clave) return { clave, nombre: marcaPorId(clave)?.nombre ?? clave, confirmada: true };
  for (const t of textos) {
    const m = proponerMarca(t);
    if (m) return { clave: m.id, nombre: m.nombre, confirmada: false };
  }
  return null;
}
