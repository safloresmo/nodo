// Analizador del lenguaje de expresiones (docs/formulas.md): de texto a árbol, sin eval ni dependencias.
export interface Limites {
  /** Caracteres de una fórmula. */
  texto: number;
  /** Niveles del árbol. */
  profundidad: number;
  nodos: number;
  /** Resúmenes (suma, cuenta…) por fórmula. */
  agregados: number;
  /** Registros relacionados que un resumen recorre al evaluar. */
  registrosRelacionados: number;
  /** Presupuesto de pasos de evaluación por evaluador (una petición). */
  pasos: number;
  /** Caracteres del texto que produce una fórmula. */
  textoResultado: number;
}

export const LIMITES_POR_OMISION: Limites = {
  texto: 500,
  profundidad: 12,
  nodos: 64,
  agregados: 3,
  registrosRelacionados: 5000,
  pasos: 1_000_000,
  textoResultado: 2000,
};

// Techos duros: lo configurable nunca los pasa, así una configuración torpe no abre la puerta a colgar el proceso.
const TECHO: Limites = { texto: 5000, profundidad: 64, nodos: 1000, agregados: 20, registrosRelacionados: 50_000, pasos: 10_000_000, textoResultado: 20_000 };

export function limitesConfigurados(parcial?: Partial<Limites>): Limites {
  const salida = { ...LIMITES_POR_OMISION };
  for (const k of Object.keys(TECHO) as (keyof Limites)[]) {
    const v = parcial?.[k];
    if (typeof v === "number" && Number.isSafeInteger(v) && v >= 1) salida[k] = Math.min(v, TECHO[k]);
  }
  return salida;
}

export type CodigoError = "sintaxis" | "caracter" | "limite" | "campo" | "funcion" | "argumentos" | "tipo" | "moneda" | "agregado" | "ciclo" | "formula";

export interface ErrorExpr {
  codigo: CodigoError;
  mensaje: string;
  /** Desplazamiento (desde 0) del primer carácter implicado y del siguiente al último. */
  desde: number;
  hasta: number;
  esperado?: string;
  arreglo: string;
  /** Solo al compilar un conjunto de definiciones. */
  coleccion?: string;
  campo?: string;
}

export const err = (codigo: CodigoError, mensaje: string, desde: number, hasta: number, arreglo: string, esperado?: string): ErrorExpr => ({
  codigo,
  mensaje,
  desde,
  hasta,
  arreglo,
  ...(esperado ? { esperado } : {}),
});

/** Una línea legible para quien debe corregir la fórmula. */
export function formatearError(e: ErrorExpr, formula?: string): string {
  const donde = e.coleccion && e.campo ? `${e.coleccion}.${e.campo}, ` : "";
  const trozo = formula !== undefined && e.hasta > e.desde ? ` «${formula.slice(e.desde, Math.min(e.hasta, e.desde + 40))}»` : "";
  return `${donde}posición ${e.desde + 1}${trozo}: ${e.mensaje}${e.esperado ? ` Se esperaba ${e.esperado}.` : ""} Cómo corregirlo: ${e.arreglo}`;
}

export interface Resuelta {
  via: "campo" | "salto" | "hijos" | "hijo";
  /** Colección donde vive el campo leído (o los hijos). */
  coleccion: string;
  /** Salto: campo de relación del registro actual. Hijos: relación del hijo que apunta aquí. */
  relacion?: string;
  clave?: string;
  /** Resúmenes de dinero: la moneda fija del campo, o "variable" si la dice cada registro. */
  dinero?: string;
}

interface Base extends Pos {
  h: number;
}
export interface Pos {
  desde: number;
  hasta: number;
}
export type Operador = "+" | "-" | "*" | "/" | "=" | "<>" | "<" | "<=" | ">" | ">=" | "y" | "o";
export type Nodo =
  | (Base & { k: "num"; v: number })
  | (Base & { k: "txt"; v: string })
  | (Base & { k: "bool"; v: boolean })
  | (Base & { k: "vacio" })
  | (Base & { k: "ref"; a: string; rel?: string; b?: string; r?: Resuelta })
  | (Base & { k: "neg"; x: Nodo })
  | (Base & { k: "no"; x: Nodo })
  | (Base & { k: "bin"; op: Operador; a: Nodo; b: Nodo })
  | (Base & { k: "fn"; nombre: string; args: Nodo[]; agg?: boolean });

type SinH<T> = T extends unknown ? Omit<T, "h"> : never;

interface Tok extends Pos {
  t: "num" | "txt" | "id" | "op" | "fin";
  v: string;
  n?: number;
}

const PUNTOS = new Set(["+", "-", "*", "/", "(", ")", ",", ".", "[", "]", "=", "<", ">"]);
const ES_ID_INICIO = /[A-Za-z_]/;
const ES_ID = /[A-Za-z0-9_]/;
const ES_DIGITO = /[0-9]/;

function lexer(texto: string, errores: ErrorExpr[]): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  while (i < texto.length) {
    const c = texto[i]!;
    if (/\s/.test(c)) {
      i++;
    } else if (ES_DIGITO.test(c)) {
      let j = i;
      while (j < texto.length && ES_DIGITO.test(texto[j]!)) j++;
      if (texto[j] === "." && ES_DIGITO.test(texto[j + 1] ?? "")) {
        j++;
        while (j < texto.length && ES_DIGITO.test(texto[j]!)) j++;
      }
      const n = Number(texto.slice(i, j));
      if (j - i > 15 || !Number.isFinite(n)) errores.push(err("sintaxis", "El número es demasiado grande o tiene demasiadas cifras.", i, j, "Usa números de hasta 15 cifras."));
      if (j < texto.length && ES_ID_INICIO.test(texto[j]!)) errores.push(err("sintaxis", "Un número no puede pegarse a letras.", i, j + 1, "Separa el número del texto con un operador o usa comillas para texto."));
      toks.push({ t: "num", v: texto.slice(i, j), n, desde: i, hasta: j });
      i = j;
    } else if (ES_ID_INICIO.test(c)) {
      let j = i;
      while (j < texto.length && ES_ID.test(texto[j]!)) j++;
      toks.push({ t: "id", v: texto.slice(i, j), desde: i, hasta: j });
      i = j;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      let s = "";
      let cerrado = false;
      while (j < texto.length) {
        const d = texto[j]!;
        if (d === c) {
          cerrado = true;
          j++;
          break;
        }
        if (d === "\\") {
          const e = texto[j + 1];
          if (e === "\\" || e === '"' || e === "'") {
            s += e;
            j += 2;
            continue;
          }
          errores.push(err("sintaxis", "Secuencia con \\ no válida en un texto.", j, Math.min(j + 2, texto.length), 'Dentro de un texto solo valen \\\\ , \\" y \\\'.'));
          j += 2;
          continue;
        }
        s += d;
        j++;
      }
      if (!cerrado) errores.push(err("sintaxis", "Falta la comilla que cierra el texto.", i, texto.length, `Cierra el texto con ${c}.`));
      toks.push({ t: "txt", v: s, desde: i, hasta: j });
      i = j;
    } else {
      const dos = texto.slice(i, i + 2);
      if (dos === "<=" || dos === ">=" || dos === "<>") {
        toks.push({ t: "op", v: dos, desde: i, hasta: i + 2 });
        i += 2;
      } else if (dos === "!=" || dos === "==" || dos === "&&" || dos === "||") {
        const arreglo = dos === "!=" ? "Para «distinto» usa <>." : dos === "==" ? "Para «igual» usa un solo =." : dos === "&&" ? "Para «y» escribe la palabra y." : "Para «o» escribe la palabra o.";
        errores.push(err("sintaxis", `El operador «${dos}» no existe en este lenguaje.`, i, i + 2, arreglo));
        i += 2;
      } else if (PUNTOS.has(c)) {
        toks.push({ t: "op", v: c, desde: i, hasta: i + 1 });
        i++;
      } else {
        const letra = /\p{L}/u.test(c);
        errores.push(
          err("caracter", `El carácter «${c}» no se puede usar.`, i, i + 1, letra ? "Los nombres no llevan acentos ni ñ (usa anio, no año); el texto va entre comillas." : "Quítalo; si es parte de un texto, ponlo entre comillas."),
        );
        i++;
      }
    }
    if (errores.length >= 20) break;
  }
  toks.push({ t: "fin", v: "", desde: texto.length, hasta: texto.length });
  return toks;
}

class Fallo extends Error {
  e: ErrorExpr;
  constructor(e: ErrorExpr) {
    super(e.mensaje);
    this.e = e;
  }
}

const COMPARADORES = new Set(["=", "<>", "<", "<=", ">", ">="]);

export type Analisis = { ok: true; ast: Nodo } | { ok: false; errores: ErrorExpr[] };

/** Texto a árbol. Nunca lanza; los errores léxicos salen todos juntos y el primer error de sintaxis detiene el análisis. */
export function analizar(texto: unknown, limitesParciales?: Partial<Limites>): Analisis {
  const limites = limitesConfigurados(limitesParciales);
  if (typeof texto !== "string") return { ok: false, errores: [err("formula", "La fórmula debe ser un texto.", 0, 0, "Escribe la fórmula entre comillas, como texto.")] };
  if (texto.length > limites.texto) {
    return { ok: false, errores: [err("limite", `La fórmula tiene ${texto.length} caracteres y el límite es ${limites.texto}.`, limites.texto, texto.length, "Divídela en dos campos calculados, uno que use al otro.")] };
  }
  if (texto.trim() === "") return { ok: false, errores: [err("sintaxis", "La fórmula está vacía.", 0, 0, 'Escribe una expresión, por ejemplo: precio * cantidad.')] };
  const errores: ErrorExpr[] = [];
  const toks = lexer(texto, errores);
  if (errores.length) return { ok: false, errores };
  let i = 0;
  let nodos = 0;
  let nivel = 0;
  const tok = () => toks[i]!;
  const sig = () => toks[i + 1];
  const descr = (t: Tok) => (t.t === "fin" ? "el final de la fórmula" : `«${t.t === "txt" ? `"${t.v}"` : t.v}»`);
  const esOp = (v: string) => tok().t === "op" && tok().v === v;
  const esId = (v: string) => tok().t === "id" && tok().v === v;

  const mk = (n: SinH<Nodo>, hijos: Nodo[] = []): Nodo => {
    if (++nodos > limites.nodos) {
      throw new Fallo(err("limite", `La fórmula tiene más de ${limites.nodos} elementos (números, nombres, operadores y funciones).`, n.desde, n.hasta, "Divídela en dos campos calculados, uno que use al otro."));
    }
    const h = 1 + Math.max(0, ...hijos.map((x) => x.h));
    if (h > limites.profundidad) {
      throw new Fallo(err("limite", `La fórmula está anidada a más de ${limites.profundidad} niveles.`, n.desde, n.hasta, "Quita paréntesis y funciones anidadas, o divídela en dos campos calculados."));
    }
    return { ...n, h } as Nodo;
  };
  const entrar = (t: Tok) => {
    if (++nivel > limites.profundidad) {
      throw new Fallo(err("limite", `La fórmula está anidada a más de ${limites.profundidad} niveles.`, t.desde, t.hasta, "Quita paréntesis y funciones anidadas, o divídela en dos campos calculados."));
    }
  };
  const esperar = (v: string, que: string): Tok => {
    if (!esOp(v)) {
      const t = tok();
      throw new Fallo(err("sintaxis", `Se encontró ${descr(t)} donde debía ir «${v}».`, t.desde, Math.max(t.hasta, t.desde + 1), `Pon «${v}» ${que}.`, `«${v}»`));
    }
    return toks[i++]!;
  };

  const ident = (): Tok => {
    const t = tok();
    if (t.t !== "id") throw new Fallo(err("sintaxis", `Se encontró ${descr(t)} donde debía ir un nombre.`, t.desde, Math.max(t.hasta, t.desde + 1), "Escribe el nombre de un campo.", "un nombre de campo"));
    i++;
    return t;
  };

  const parseO = (): Nodo => {
    let a = parseY();
    while (esId("o")) {
      i++;
      const b = parseY();
      a = mk({ k: "bin", op: "o", a, b, desde: a.desde, hasta: b.hasta }, [a, b]);
    }
    return a;
  };
  const parseY = (): Nodo => {
    let a = parseNo();
    while (esId("y")) {
      i++;
      const b = parseNo();
      a = mk({ k: "bin", op: "y", a, b, desde: a.desde, hasta: b.hasta }, [a, b]);
    }
    return a;
  };
  const parseNo = (): Nodo => {
    if (esId("no") && sig()?.v !== "(") {
      const t = toks[i++]!;
      entrar(t);
      const x = parseNo();
      nivel--;
      return mk({ k: "no", x, desde: t.desde, hasta: x.hasta }, [x]);
    }
    return parseCmp();
  };
  const parseCmp = (): Nodo => {
    const a = parseSuma();
    if (tok().t === "op" && COMPARADORES.has(tok().v)) {
      const op = toks[i++]!.v as Operador;
      const b = parseSuma();
      if (tok().t === "op" && COMPARADORES.has(tok().v)) {
        const t = tok();
        throw new Fallo(err("sintaxis", "No se pueden encadenar comparaciones (a < b < c).", t.desde, t.hasta, "Júntalas con y: a < b y b < c."));
      }
      return mk({ k: "bin", op, a, b, desde: a.desde, hasta: b.hasta }, [a, b]);
    }
    return a;
  };
  const parseSuma = (): Nodo => {
    let a = parseProd();
    while (esOp("+") || esOp("-")) {
      const op = toks[i++]!.v as Operador;
      const b = parseProd();
      a = mk({ k: "bin", op, a, b, desde: a.desde, hasta: b.hasta }, [a, b]);
    }
    return a;
  };
  const parseProd = (): Nodo => {
    let a = parseSigno();
    while (esOp("*") || esOp("/")) {
      const op = toks[i++]!.v as Operador;
      const b = parseSigno();
      a = mk({ k: "bin", op, a, b, desde: a.desde, hasta: b.hasta }, [a, b]);
    }
    return a;
  };
  const parseSigno = (): Nodo => {
    if (esOp("-")) {
      const t = toks[i++]!;
      entrar(t);
      const x = parseSigno();
      nivel--;
      return mk({ k: "neg", x, desde: t.desde, hasta: x.hasta }, [x]);
    }
    return parseAtomo();
  };
  const parseAtomo = (): Nodo => {
    const t = tok();
    if (t.t === "num") {
      i++;
      return mk({ k: "num", v: t.n!, desde: t.desde, hasta: t.hasta });
    }
    if (t.t === "txt") {
      i++;
      return mk({ k: "txt", v: t.v, desde: t.desde, hasta: t.hasta });
    }
    if (esOp("(")) {
      entrar(t);
      i++;
      const x = parseO();
      const cierre = esperar(")", "para cerrar el paréntesis que abriste");
      nivel--;
      // el paréntesis no crea nodo: se ensancha la posición para que los errores señalen todo
      return { ...x, desde: t.desde, hasta: cierre.hasta };
    }
    if (t.t === "id") {
      const sigue = sig();
      const llamada = sigue?.t === "op" && sigue.v === "(";
      if (!llamada) {
        if (t.v === "verdadero" || t.v === "falso") {
          i++;
          return mk({ k: "bool", v: t.v === "verdadero", desde: t.desde, hasta: t.hasta });
        }
        if (t.v === "nulo" || t.v === "vacio") {
          i++;
          return mk({ k: "vacio", desde: t.desde, hasta: t.hasta });
        }
        if (t.v === "y" || t.v === "o" || t.v === "no") {
          throw new Fallo(err("sintaxis", `«${t.v}» es un operador y aquí falta lo que va antes o después.`, t.desde, t.hasta, t.v === "no" ? "Pon un paréntesis: (no a)." : `Escribe «a ${t.v} b», o la función ${t.v}(a, b).`));
        }
      } else {
        i += 2;
        entrar(t);
        const args: Nodo[] = [];
        if (!esOp(")")) {
          args.push(parseO());
          while (esOp(",")) {
            i++;
            args.push(parseO());
          }
        }
        const cierre = esperar(")", `para cerrar la función ${t.v}( ... )`);
        nivel--;
        return mk({ k: "fn", nombre: t.v, args, desde: t.desde, hasta: cierre.hasta }, args);
      }
      i++;
      let rel: string | undefined;
      let b: string | undefined;
      let hasta = t.hasta;
      if (esOp("[")) {
        i++;
        rel = ident().v;
        hasta = esperar("]", "para cerrar la relación").hasta;
      }
      if (esOp(".")) {
        i++;
        const s = ident();
        b = s.v;
        hasta = s.hasta;
        if (esOp(".")) {
          const p = tok();
          throw new Fallo(err("sintaxis", "Solo se puede saltar una relación (relacion.campo).", p.desde, p.hasta + 1, "Crea en la colección intermedia un campo calculado y léelo desde aquí."));
        }
      }
      return mk({ k: "ref", a: t.v, ...(rel !== undefined ? { rel } : {}), ...(b !== undefined ? { b } : {}), desde: t.desde, hasta });
    }
    const quePasa = t.t === "fin" ? "La fórmula termina antes de tiempo: falta un valor." : `Se encontró ${descr(t)} donde debía ir un valor.`;
    throw new Fallo(err("sintaxis", quePasa, t.desde, Math.max(t.hasta, t.desde + 1), "Escribe un número, un texto entre comillas, el nombre de un campo, verdadero/falso o una función.", "un valor"));
  };

  try {
    const ast = parseO();
    if (tok().t !== "fin") {
      const t = tok();
      throw new Fallo(err("sintaxis", `Sobra ${descr(t)} después de una expresión completa.`, t.desde, t.hasta, "Quítalo, o junta las dos partes con un operador (+, y, o…).", "el final de la fórmula"));
    }
    return { ok: true, ast };
  } catch (e) {
    if (e instanceof Fallo) return { ok: false, errores: [e.e] };
    // un error propio del analizador no debe tumbar a quien lo llama
    return { ok: false, errores: [err("sintaxis", "No se pudo analizar la fórmula.", 0, texto.length, "Simplifícala y vuelve a intentar.")] };
  }
}
