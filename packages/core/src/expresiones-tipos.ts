// Comprobación estática de tipos de una fórmula contra el esquema de su colección y las relacionadas.
import { type Currency, isCurrency } from "./money.ts";
import type { FieldDef } from "./schema.ts";
import { type ErrorExpr, type Limites, type Nodo, err, limitesConfigurados } from "./expresiones-sintaxis.ts";

export interface CampoCalculado {
  tipo: "calculado";
  formula: string;
  etiqueta?: string;
}
export type CampoExpr = FieldDef | CampoCalculado;
export interface ColeccionExpr {
  campos: Record<string, CampoExpr>;
}
export type Esquemas = Record<string, ColeccionExpr>;

export type Base = "numero" | "dinero" | "texto" | "fecha" | "booleano" | "vacio" | "relacion" | "error";
export interface Tipo {
  base: Base;
  /** Dinero: la moneda fija, o "variable" si la dice otro campo del registro. */
  moneda?: Currency | "variable";
}

export interface DepCampo {
  coleccion: string;
  campo: string;
}
export interface Dependencias {
  /** Campos (de cualquier colección) cuyo valor cambia el resultado, incluidas las relaciones que se siguen. */
  campos: DepCampo[];
  /** Colecciones cuyos registros se leen: sirve para invalidar cachés. */
  colecciones: string[];
  /** Depende del día de hoy: el resultado cambia aunque no cambie ningún registro. */
  usaHoy: boolean;
}

export const tiene = (o: unknown, k: string): boolean => typeof o === "object" && o !== null && Object.hasOwn(o, k);

export function campoDe(esquemas: Esquemas, coleccion: string, clave: string): CampoExpr | undefined {
  if (!tiene(esquemas, coleccion)) return undefined;
  const campos = esquemas[coleccion]?.campos;
  if (!tiene(campos, clave)) return undefined;
  const def = campos![clave];
  return def && typeof def === "object" ? def : undefined;
}

const NOMBRE_BASE: Record<Base, string> = {
  numero: "un número",
  dinero: "dinero",
  texto: "un texto",
  fecha: "una fecha",
  booleano: "verdadero/falso",
  vacio: "vacío",
  relacion: "una relación",
  error: "?",
};
const desc = (t: Tipo) => (t.base === "dinero" && t.moneda && t.moneda !== "variable" ? `dinero (${t.moneda})` : NOMBRE_BASE[t.base]);

interface Firma {
  min: number;
  max: number;
  firma: string;
}
const FUNCIONES = new Map<string, Firma>([
  ["si", { min: 3, max: 3, firma: "si(condicion, si_cierta, si_falsa)" }],
  ["vacio", { min: 1, max: 1, firma: "vacio(valor)" }],
  ["o_si_vacio", { min: 2, max: 2, firma: "o_si_vacio(valor, alternativa)" }],
  ["y", { min: 2, max: 20, firma: "y(a, b, ...)" }],
  ["o", { min: 2, max: 20, firma: "o(a, b, ...)" }],
  ["no", { min: 1, max: 1, firma: "no(a)" }],
  ["redondear", { min: 1, max: 2, firma: "redondear(valor, decimales)" }],
  ["abs", { min: 1, max: 1, firma: "abs(valor)" }],
  ["min", { min: 2, max: 20, firma: "min(a, b, ...)" }],
  ["max", { min: 2, max: 20, firma: "max(a, b, ...)" }],
  ["hoy", { min: 0, max: 0, firma: "hoy()" }],
  ["dias_entre", { min: 2, max: 2, firma: "dias_entre(desde, hasta)" }],
  ["sumar_dias", { min: 2, max: 2, firma: "sumar_dias(fecha, dias)" }],
  ["sumar_meses", { min: 2, max: 2, firma: "sumar_meses(fecha, meses)" }],
  ["mes", { min: 1, max: 1, firma: "mes(fecha)" }],
  ["anio", { min: 1, max: 1, firma: "anio(fecha)" }],
  ["concatenar", { min: 1, max: 20, firma: "concatenar(a, b, ...)" }],
  ["longitud", { min: 1, max: 1, firma: "longitud(texto)" }],
  ["minusculas", { min: 1, max: 1, firma: "minusculas(texto)" }],
  ["mayusculas", { min: 1, max: 1, firma: "mayusculas(texto)" }],
  ["suma", { min: 1, max: 2, firma: "suma(coleccion.campo, condicion)" }],
  ["promedio", { min: 1, max: 2, firma: "promedio(coleccion.campo, condicion)" }],
  ["cuenta", { min: 1, max: 2, firma: "cuenta(coleccion, condicion)" }],
  ["minimo", { min: 1, max: 20, firma: "minimo(coleccion.campo, condicion) o minimo(a, b)" }],
  ["maximo", { min: 1, max: 20, firma: "maximo(coleccion.campo, condicion) o maximo(a, b)" }],
]);
const ALIAS = new Map([
  ["unir", "concatenar"],
  ["largo", "longitud"],
]);
export const NOMBRES_FUNCIONES: readonly string[] = [...FUNCIONES.keys(), ...ALIAS.keys()];
const AGREGADOS = new Set(["suma", "promedio", "cuenta", "minimo", "maximo"]);

function distancia(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}
/** Hasta 3 nombres parecidos, para «¿quisiste decir…?». Acotado: nunca mira más de 200 candidatos ni nombres largos. */
export function parecidos(nombre: string, candidatos: readonly string[]): string[] {
  if (nombre.length > 64) return [];
  const n = nombre.toLowerCase();
  return candidatos
    .slice(0, 200)
    .map((c) => [c, distancia(n, c.toLowerCase())] as const)
    .filter(([, d]) => d <= Math.max(2, Math.floor(n.length / 3)))
    .sort((x, y) => x[1] - y[1])
    .slice(0, 3)
    .map(([c]) => c);
}
const lista = (xs: readonly string[], max = 12) => (xs.length > max ? `${xs.slice(0, max).join(", ")}…` : xs.join(", ")) || "(ninguno)";

interface Ctx {
  esquemas: Esquemas;
  coleccion: string;
  limites: Limites;
  errores: ErrorExpr[];
  deps: Map<string, DepCampo>;
  colecciones: Set<string>;
  usaHoy: boolean;
  agg: number;
  /** Dentro de la condición de un resumen: la colección de los registros que se recorren. */
  hijo?: string;
  tipoCalculado: (coleccion: string, campo: string) => Tipo;
}
const ERROR: Tipo = { base: "error" };
const MAX_ERRORES = 50;

const dep = (ctx: Ctx, coleccion: string, campo: string) => {
  ctx.deps.set(`${coleccion}\u0000${campo}`, { coleccion, campo });
  ctx.colecciones.add(coleccion);
};
const falla = (ctx: Ctx, e: ErrorExpr) => void (ctx.errores.length < MAX_ERRORES && ctx.errores.push(e));

function tipoDeDef(def: CampoExpr, coleccion: string, clave: string, n: Nodo, ctx: Ctx): Tipo {
  switch (def.tipo) {
    case "calculado":
      return ctx.tipoCalculado(coleccion, clave);
    case "texto":
    case "enlace":
    case "imagen":
      return { base: "texto" };
    case "numero":
    case "entero":
      return { base: "numero" };
    case "dinero":
      return { base: "dinero", moneda: isCurrency(def.moneda) ? def.moneda : "variable" };
    case "fecha":
      return { base: "fecha" };
    case "booleano":
      return { base: "booleano" };
    case "relacion":
      return { base: "relacion" };
    default:
      falla(ctx, err("tipo", `El campo «${clave}» es una lista (o de un tipo que las fórmulas no leen).`, n.desde, n.hasta, "Las fórmulas leen texto, número, dinero, fecha, verdadero/falso y relaciones."));
      return ERROR;
  }
}

const sugerir = (nombre: string, candidatos: readonly string[]) => {
  const p = parecidos(nombre, candidatos);
  return p.length ? `¿Quisiste decir ${p.map((x) => `«${x}»`).join(" o ")}? ` : "";
};
const camposDe = (ctx: Ctx, col: string) => (tiene(ctx.esquemas, col) ? Object.keys(ctx.esquemas[col]?.campos ?? {}) : []);

function checkRef(n: Extract<Nodo, { k: "ref" }>, ctx: Ctx): Tipo {
  const { esquemas } = ctx;
  if (n.rel !== undefined && n.b === undefined) {
    falla(ctx, err("sintaxis", `«${n.a}[${n.rel}]» está incompleto: falta el campo.`, n.desde, n.hasta, `Escribe ${n.a}[${n.rel}].campo dentro de un resumen (suma, promedio…) o cuenta(${n.a}[${n.rel}]).`));
    return ERROR;
  }
  if (n.b === undefined) {
    const def = campoDe(esquemas, ctx.coleccion, n.a);
    if (def) {
      dep(ctx, ctx.coleccion, n.a);
      n.r = { via: "campo", coleccion: ctx.coleccion, clave: n.a };
      return tipoDeDef(def, ctx.coleccion, n.a, n, ctx);
    }
    if (tiene(esquemas, n.a)) {
      falla(ctx, err("agregado", `«${n.a}» es una colección, no un campo.`, n.desde, n.hasta, `Para contarla escribe cuenta(${n.a}); para operar un campo suyo, suma(${n.a}.campo).`));
    } else {
      const campos = camposDe(ctx, ctx.coleccion);
      falla(ctx, err("campo", `La colección «${ctx.coleccion}» no tiene un campo «${n.a}».`, n.desde, n.hasta, `${sugerir(n.a, campos)}Los campos son: ${lista(campos)}. Escribe la clave exacta, en minúsculas y sin acentos.`));
    }
    return ERROR;
  }
  if (ctx.hijo !== undefined && n.a === ctx.hijo && n.rel === undefined) {
    const def = campoDe(esquemas, ctx.hijo, n.b);
    if (!def) {
      const campos = camposDe(ctx, ctx.hijo);
      falla(ctx, err("campo", `La colección «${ctx.hijo}» no tiene un campo «${n.b}».`, n.desde, n.hasta, `${sugerir(n.b, campos)}Los campos son: ${lista(campos)}.`));
      return ERROR;
    }
    dep(ctx, ctx.hijo, n.b);
    n.r = { via: "hijo", coleccion: ctx.hijo, clave: n.b };
    return tipoDeDef(def, ctx.hijo, n.b, n, ctx);
  }
  const rel = campoDe(esquemas, ctx.coleccion, n.a);
  if (rel && n.rel === undefined) {
    if (rel.tipo !== "relacion") {
      falla(ctx, err("campo", `«${n.a}» no es una relación (es ${rel.tipo}), así que no se le puede pedir «${n.b}».`, n.desde, n.hasta, `Usa «${n.a}» solo; el punto sirve para campos de relación, como cliente.nombre.`));
      return ERROR;
    }
    const destino = rel.coleccion;
    if (typeof destino !== "string" || !tiene(esquemas, destino)) {
      falla(ctx, err("campo", `La relación «${n.a}» apunta a una colección que no existe en este conjunto.`, n.desde, n.hasta, "Revisa el campo «coleccion» de la relación."));
      return ERROR;
    }
    const def = campoDe(esquemas, destino, n.b);
    if (!def) {
      const campos = camposDe(ctx, destino);
      falla(ctx, err("campo", `La colección «${destino}» (a la que apunta «${n.a}») no tiene un campo «${n.b}».`, n.desde, n.hasta, `${sugerir(n.b, campos)}Los campos son: ${lista(campos)}.`));
      return ERROR;
    }
    if (def.tipo === "relacion") {
      falla(ctx, err("campo", `«${n.a}.${n.b}» es otra relación: solo se puede saltar una.`, n.desde, n.hasta, "Crea en la colección intermedia un campo calculado con el dato que necesitas y léelo desde aquí."));
      return ERROR;
    }
    dep(ctx, ctx.coleccion, n.a);
    dep(ctx, destino, n.b);
    n.r = { via: "salto", coleccion: destino, relacion: n.a, clave: n.b };
    return tipoDeDef(def, destino, n.b, n, ctx);
  }
  if (tiene(esquemas, n.a)) {
    falla(ctx, err("agregado", `«${n.a}.${n.b}» recorre la colección «${n.a}», y eso solo se puede dentro de suma, promedio, cuenta, minimo o maximo.`, n.desde, n.hasta, `Escribe suma(${n.a}.${n.b}), por ejemplo.`));
  } else {
    const campos = camposDe(ctx, ctx.coleccion).filter((c) => campoDe(esquemas, ctx.coleccion, c)?.tipo === "relacion");
    falla(ctx, err("campo", `«${n.a}» no es una relación de «${ctx.coleccion}».`, n.desde, n.hasta, `${sugerir(n.a, campos)}Las relaciones de esta colección son: ${lista(campos)}.`));
  }
  return ERROR;
}

function mismaMoneda(a: Tipo, b: Tipo): boolean {
  const x = a.moneda ?? "variable";
  const y = b.moneda ?? "variable";
  return x === "variable" || y === "variable" || x === y;
}
const monedaDe = (a: Tipo, b: Tipo): Currency | "variable" => (a.moneda && a.moneda !== "variable" ? a.moneda : b.moneda && b.moneda !== "variable" ? b.moneda : "variable");

const hayError = (...ts: Tipo[]) => ts.some((t) => t.base === "error");

function errorMoneda(ctx: Ctx, n: Nodo, a: Tipo, b: Tipo) {
  falla(ctx, err("moneda", `Mezcla ${a.moneda} con ${b.moneda}: no hay tipo de cambio dentro de las fórmulas.`, n.desde, n.hasta, "Convierte uno de los dos montos antes (guarda el monto en la moneda que toca) o usa solo montos de la misma moneda.", "dinero de la misma moneda"));
}

function checkBin(n: Extract<Nodo, { k: "bin" }>, ta: Tipo, tb: Tipo, ctx: Ctx): Tipo {
  if (hayError(ta, tb)) return ERROR;
  const { op } = n;
  const mal = (arreglo: string, esperado?: string) => {
    falla(ctx, err("tipo", `No se puede usar «${op}» con ${desc(ta)} y ${desc(tb)}.`, n.desde, n.hasta, arreglo, esperado));
    return ERROR;
  };
  if (op === "y" || op === "o") {
    if (!["booleano", "vacio"].includes(ta.base) || !["booleano", "vacio"].includes(tb.base)) return mal(`Los dos lados de «${op}» deben ser verdadero/falso: compara antes (por ejemplo total > 0).`, "verdadero/falso");
    return { base: "booleano" };
  }
  if (["=", "<>", "<", "<=", ">", ">="].includes(op)) {
    if ((op === "=" || op === "<>") && (n.a.k === "vacio" || n.b.k === "vacio")) {
      falla(ctx, err("tipo", "Comparar con vacío con «=» nunca da verdadero.", n.desde, n.hasta, "Usa vacio(campo) o no vacio(campo)."));
      return ERROR;
    }
    if (ta.base === "relacion" || tb.base === "relacion") return mal("Una relación se prueba con vacio(campo); para comparar datos del registro relacionado usa relacion.campo.");
    if (ta.base === "vacio" || tb.base === "vacio") return { base: "booleano" };
    if (ta.base !== tb.base) return mal("Compara cosas del mismo tipo: número con número, fecha con fecha, texto con texto.", desc(ta));
    if (ta.base === "dinero" && !mismaMoneda(ta, tb)) {
      errorMoneda(ctx, n, ta, tb);
      return ERROR;
    }
    if (ta.base === "booleano" && op !== "=" && op !== "<>") return mal("Con verdadero/falso solo valen = y <>.");
    return { base: "booleano" };
  }
  const suma = op === "+" || op === "-";
  if (ta.base === "vacio" || tb.base === "vacio") {
    const otro = ta.base === "vacio" ? tb : ta;
    return otro.base === "vacio" ? { base: "numero" } : otro.base === "numero" || otro.base === "dinero" ? otro : mal("Solo se hacen cuentas con números y dinero.");
  }
  if (ta.base === "fecha" || tb.base === "fecha") return mal(op === "-" && ta.base === "fecha" && tb.base === "fecha" ? "Para los días entre dos fechas usa dias_entre(a, b)." : "A una fecha se le suman días con sumar_dias(fecha, n) o meses con sumar_meses(fecha, n).");
  if (ta.base === "texto" || tb.base === "texto") return mal(op === "+" ? "Para juntar textos usa concatenar(a, b)." : "Los textos no se calculan; usa longitud(texto) si buscas su tamaño.");
  if (ta.base === "booleano" || tb.base === "booleano" || ta.base === "relacion" || tb.base === "relacion") return mal("Solo se hacen cuentas con números y dinero; para contar verdaderos usa si(cond, 1, 0).");
  if (ta.base === "numero" && tb.base === "numero") return { base: "numero" };
  if (suma) {
    if (ta.base === "dinero" && tb.base === "dinero") {
      if (!mismaMoneda(ta, tb)) {
        errorMoneda(ctx, n, ta, tb);
        return ERROR;
      }
      return { base: "dinero", moneda: monedaDe(ta, tb) };
    }
    return mal("Suma dinero con dinero y números con números; para escalar un monto multiplícalo (monto * 1.16).", "dos números o dos dineros");
  }
  if (op === "*") {
    if (ta.base === "dinero" && tb.base === "dinero") return mal("Dinero por dinero no tiene sentido; multiplica el dinero por un número.");
    return ta.base === "dinero" ? ta : tb;
  }
  if (ta.base === "dinero" && tb.base === "dinero") {
    if (!mismaMoneda(ta, tb)) {
      errorMoneda(ctx, n, ta, tb);
      return ERROR;
    }
    return { base: "numero" };
  }
  if (ta.base === "numero") return mal("No se divide un número entre dinero; divide el dinero entre el número.");
  return ta;
}

/** Une los tipos de dos ramas (si, o_si_vacio); null si no casan. */
function unificar(a: Tipo, b: Tipo): Tipo | "moneda" | null {
  if (a.base === "vacio") return b;
  if (b.base === "vacio") return a;
  if (a.base !== b.base) return null;
  if (a.base === "dinero") return mismaMoneda(a, b) ? { base: "dinero", moneda: monedaDe(a, b) } : "moneda";
  return a;
}

const ES_COLECCION_CAMPO = (n: Nodo, ctx: Ctx) => n.k === "ref" && n.b !== undefined && !tiene(ctx.esquemas[ctx.coleccion]?.campos, n.a) && tiene(ctx.esquemas, n.a);

function checkAgregado(n: Extract<Nodo, { k: "fn" }>, ctx: Ctx): Tipo {
  const nombre = n.nombre;
  n.agg = true;
  if (ctx.hijo !== undefined) {
    falla(ctx, err("agregado", `No se pueden anidar resúmenes: ${nombre}() dentro de la condición de otro.`, n.desde, n.hasta, "Crea un campo calculado con el resumen interno y úsalo aquí."));
    return ERROR;
  }
  if (++ctx.agg > ctx.limites.agregados) {
    falla(ctx, err("limite", `La fórmula tiene más de ${ctx.limites.agregados} resúmenes (suma, cuenta, promedio, minimo, maximo).`, n.desde, n.hasta, "Reparte los resúmenes en varios campos calculados."));
    return ERROR;
  }
  const ref = n.args[0]!;
  if (ref.k !== "ref") {
    falla(ctx, err("agregado", `El primer argumento de ${nombre}() debe ser ${nombre === "cuenta" ? "una colección" : "coleccion.campo"}.`, ref.desde, ref.hasta, `Escribe ${nombre}(${nombre === "cuenta" ? "servicios" : "servicios.costo"}).`));
    return ERROR;
  }
  const { esquemas } = ctx;
  const col = ref.a;
  if (!tiene(esquemas, col)) {
    const esCampo = tiene(esquemas[ctx.coleccion]?.campos, col);
    const colecciones = Object.keys(esquemas);
    falla(
      ctx,
      err("agregado", esCampo ? `«${col}» es un campo de esta colección, no una colección con registros que apuntan aquí.` : `No existe la colección «${col}».`, ref.desde, ref.hasta, `${esCampo ? "" : sugerir(col, colecciones)}Los resúmenes se hacen sobre una colección con una relación hacia «${ctx.coleccion}». Colecciones: ${lista(colecciones)}.`),
    );
    return ERROR;
  }
  const relaciones = camposDe(ctx, col).filter((c) => {
    const d = campoDe(esquemas, col, c);
    return d?.tipo === "relacion" && d.coleccion === ctx.coleccion;
  });
  let relacion = ref.rel;
  if (relacion !== undefined && !relaciones.includes(relacion)) {
    falla(ctx, err("agregado", `«${col}» no tiene una relación «${relacion}» hacia «${ctx.coleccion}».`, ref.desde, ref.hasta, relaciones.length ? `Las relaciones que apuntan aquí son: ${lista(relaciones)}.` : `Añade a «${col}» un campo de tipo relacion con coleccion «${ctx.coleccion}».`));
    return ERROR;
  }
  if (relacion === undefined) {
    if (relaciones.length === 0) {
      falla(ctx, err("agregado", `«${col}» no tiene ninguna relación hacia «${ctx.coleccion}», así que no hay registros que resumir.`, ref.desde, ref.hasta, `Añade a «${col}» un campo de tipo relacion con coleccion «${ctx.coleccion}».`));
      return ERROR;
    }
    if (relaciones.length > 1) {
      falla(ctx, err("agregado", `«${col}» tiene varias relaciones hacia «${ctx.coleccion}» (${relaciones.join(", ")}): hay que decir cuál.`, ref.desde, ref.hasta, `Escribe ${col}[${relaciones[0]}]${nombre === "cuenta" ? "" : ".campo"}.`));
      return ERROR;
    }
    relacion = relaciones[0]!;
  }
  dep(ctx, col, relacion);
  let tipo: Tipo = { base: "numero" };
  if (nombre === "cuenta") {
    if (ref.b !== undefined) {
      falla(ctx, err("agregado", "cuenta() cuenta registros y no lleva campo.", ref.desde, ref.hasta, `Escribe cuenta(${col}).`));
      return ERROR;
    }
  } else {
    if (ref.b === undefined) {
      falla(ctx, err("agregado", `${nombre}() necesita el campo que resume.`, ref.desde, ref.hasta, `Escribe ${nombre}(${col}.campo).`));
      return ERROR;
    }
    const def = campoDe(esquemas, col, ref.b);
    if (!def) {
      const campos = camposDe(ctx, col);
      falla(ctx, err("campo", `La colección «${col}» no tiene un campo «${ref.b}».`, ref.desde, ref.hasta, `${sugerir(ref.b, campos)}Los campos son: ${lista(campos)}.`));
      return ERROR;
    }
    dep(ctx, col, ref.b);
    const t = tipoDeDef(def, col, ref.b, ref, ctx);
    if (t.base === "error") return ERROR;
    const permitidos: Base[] = nombre === "suma" || nombre === "promedio" ? ["numero", "dinero"] : ["numero", "dinero", "fecha"];
    if (!permitidos.includes(t.base)) {
      falla(ctx, err("tipo", `${nombre}() no se puede aplicar a «${col}.${ref.b}», que es ${desc(t)}.`, ref.desde, ref.hasta, `${nombre} trabaja con ${permitidos.map((p) => NOMBRE_BASE[p]).join(", ")}.`, permitidos.map((p) => NOMBRE_BASE[p]).join(" o ")));
      return ERROR;
    }
    tipo = t;
  }
  ref.r = { via: "hijos", coleccion: col, relacion, ...(ref.b !== undefined ? { clave: ref.b } : {}), ...(tipo.base === "dinero" ? { dinero: tipo.moneda ?? "variable" } : {}) };
  if (n.args[1]) {
    ctx.hijo = col;
    const tc = check(n.args[1], ctx);
    ctx.hijo = undefined;
    if (tc.base !== "booleano" && tc.base !== "error") {
      falla(ctx, err("tipo", `La condición de ${nombre}() es ${desc(tc)}.`, n.args[1].desde, n.args[1].hasta, `Debe ser verdadero/falso, por ejemplo ${col}.campo = "valor".`, "verdadero/falso"));
    }
  }
  return tipo;
}

function check(n: Nodo, ctx: Ctx): Tipo {
  switch (n.k) {
    case "num":
      return { base: "numero" };
    case "txt":
      return { base: "texto" };
    case "bool":
      return { base: "booleano" };
    case "vacio":
      return { base: "vacio" };
    case "ref":
      return checkRef(n, ctx);
    case "neg": {
      const t = check(n.x, ctx);
      if (t.base === "error" || t.base === "numero" || t.base === "dinero") return t;
      falla(ctx, err("tipo", `No se puede cambiar el signo de ${desc(t)}.`, n.desde, n.hasta, "El signo menos es para números y dinero.", "un número o dinero"));
      return ERROR;
    }
    case "no": {
      const t = check(n.x, ctx);
      if (t.base === "error") return t;
      if (t.base === "booleano" || t.base === "vacio") return { base: "booleano" };
      falla(ctx, err("tipo", `«no» se aplica a verdadero/falso y esto es ${desc(t)}.`, n.desde, n.hasta, "Compara antes, por ejemplo no (total > 0), o usa vacio(campo).", "verdadero/falso"));
      return ERROR;
    }
    case "bin": {
      const ta = check(n.a, ctx);
      const tb = check(n.b, ctx);
      return checkBin(n, ta, tb, ctx);
    }
    case "fn":
      return checkFn(n, ctx);
  }
}

function checkFn(n: Extract<Nodo, { k: "fn" }>, ctx: Ctx): Tipo {
  const original = n.nombre;
  const nombre = ALIAS.get(original) ?? original;
  const spec = FUNCIONES.get(nombre);
  if (!spec) {
    falla(ctx, err("funcion", `No existe la función «${original}».`, n.desde, n.desde + original.length, `${sugerir(original, NOMBRES_FUNCIONES)}Las funciones son: ${NOMBRES_FUNCIONES.join(", ")}.`));
    for (const a of n.args) check(a, ctx);
    return ERROR;
  }
  n.nombre = nombre;
  if (n.args.length < spec.min || n.args.length > spec.max) {
    const esperado = spec.min === spec.max ? `${spec.min}` : `de ${spec.min} a ${spec.max}`;
    falla(ctx, err("argumentos", `${nombre}() recibe ${esperado} argumento${spec.max === 1 ? "" : "s"} y se le dieron ${n.args.length}.`, n.desde, n.hasta, `Escríbela como ${spec.firma}.`, `${esperado} argumentos`));
    for (const a of n.args) check(a, ctx);
    return ERROR;
  }
  // minimo y maximo son resumen si el primer argumento es coleccion.campo, y comparación de valores si no
  if (AGREGADOS.has(nombre) && (nombre === "suma" || nombre === "promedio" || nombre === "cuenta" || ES_COLECCION_CAMPO(n.args[0]!, ctx))) return checkAgregado(n, ctx);
  if (nombre === "minimo" || nombre === "maximo") n.nombre = nombre === "minimo" ? "min" : "max";
  const f = n.nombre;
  const ts = n.args.map((a) => check(a, ctx));
  if (hayError(...ts)) return ERROR;
  const pedir = (i: number, ok: Base[]): boolean => {
    const t = ts[i]!;
    if (t.base === "vacio" || ok.includes(t.base)) return true;
    falla(ctx, err("tipo", `El argumento ${i + 1} de ${f}() es ${desc(t)}.`, n.args[i]!.desde, n.args[i]!.hasta, `${spec.firma}: ese argumento debe ser ${ok.map((b) => NOMBRE_BASE[b]).join(" o ")}.`, ok.map((b) => NOMBRE_BASE[b]).join(" o ")));
    return false;
  };
  const todos = (ok: Base[]) => ts.map((_, i) => pedir(i, ok)).every(Boolean);
  switch (f) {
    case "si": {
      if (!pedir(0, ["booleano"])) return ERROR;
      return ramas(n, ts[1]!, ts[2]!, ctx);
    }
    case "vacio":
      return { base: "booleano" };
    case "o_si_vacio":
      return ts[0]!.base === "relacion" ? (falla(ctx, err("tipo", "o_si_vacio() no se aplica a una relación.", n.args[0]!.desde, n.args[0]!.hasta, "Usa relacion.campo.")), ERROR) : ramas(n, ts[0]!, ts[1]!, ctx);
    case "y":
    case "o":
      return todos(["booleano"]) ? { base: "booleano" } : ERROR;
    case "no":
      return pedir(0, ["booleano"]) ? { base: "booleano" } : ERROR;
    case "redondear": {
      if (!pedir(0, ["numero", "dinero"]) || (ts[1] && !pedir(1, ["numero"]))) return ERROR;
      const d = n.args[1];
      const max = ts[0]!.base === "dinero" ? 2 : 9;
      if (d?.k === "num" && (!Number.isInteger(d.v) || d.v > max)) {
        falla(ctx, err("argumentos", `Los decimales de redondear() van de 0 a ${max} y se pidió ${d.v}.`, d.desde, d.hasta, ts[0]!.base === "dinero" ? "El dinero se guarda en centavos: usa 0, 1 o 2 decimales." : "Usa un entero de 0 a 9."));
        return ERROR;
      }
      return ts[0]!.base === "vacio" ? { base: "numero" } : ts[0]!;
    }
    case "abs":
      return pedir(0, ["numero", "dinero"]) ? (ts[0]!.base === "vacio" ? { base: "numero" } : ts[0]!) : ERROR;
    case "min":
    case "max": {
      if (!todos(["numero", "dinero", "fecha"])) return ERROR;
      let t: Tipo = ts[0]!;
      for (const [i, otro] of ts.entries()) {
        const u = unificar(t, otro);
        if (u === "moneda") {
          errorMoneda(ctx, n.args[i]!, t, otro);
          return ERROR;
        }
        if (u === null) {
          falla(ctx, err("tipo", `${f}() mezcla ${desc(t)} con ${desc(otro)}.`, n.args[i]!.desde, n.args[i]!.hasta, "Todos los valores deben ser del mismo tipo."));
          return ERROR;
        }
        t = u;
      }
      return t.base === "vacio" ? { base: "numero" } : t;
    }
    case "hoy":
      ctx.usaHoy = true;
      return { base: "fecha" };
    case "dias_entre":
      return todos(["fecha"]) ? { base: "numero" } : ERROR;
    case "sumar_dias":
    case "sumar_meses":
      return pedir(0, ["fecha"]) && pedir(1, ["numero"]) ? { base: "fecha" } : ERROR;
    case "mes":
    case "anio":
      return pedir(0, ["fecha"]) ? { base: "numero" } : ERROR;
    case "concatenar":
      return todos(["texto", "numero", "fecha", "dinero", "booleano"]) ? { base: "texto" } : ERROR;
    case "longitud":
      return pedir(0, ["texto"]) ? { base: "numero" } : ERROR;
    default:
      return pedir(0, ["texto"]) ? { base: "texto" } : ERROR;
  }
}

function ramas(n: Extract<Nodo, { k: "fn" }>, a: Tipo, b: Tipo, ctx: Ctx): Tipo {
  const u = unificar(a, b);
  if (u === "moneda") {
    errorMoneda(ctx, n, a, b);
    return ERROR;
  }
  if (u === null || u.base === "relacion") {
    falla(ctx, err("tipo", `${n.nombre}() junta ${desc(a)} con ${desc(b)}: las dos salidas deben ser del mismo tipo.`, n.desde, n.hasta, "Haz que las dos ramas den el mismo tipo (las dos números, las dos textos…); para «sin valor» usa vacio."));
    return ERROR;
  }
  return u;
}

export interface OpcionesComprobar {
  limites?: Partial<Limites>;
  /** Tipo de otro campo calculado; sin él, un campo calculado leído da tipo desconocido sin error. */
  tipoCalculado?: (coleccion: string, campo: string) => Tipo;
}
export interface Comprobacion {
  tipo: Tipo;
  errores: ErrorExpr[];
  dependencias: Dependencias;
}

/** Tipos de un árbol ya analizado. Devuelve todos los errores a la vez; anota el árbol para el evaluador. */
export function comprobar(ast: Nodo, coleccion: string, esquemas: Esquemas, opciones: OpcionesComprobar = {}): Comprobacion {
  const ctx: Ctx = {
    esquemas,
    coleccion,
    limites: limitesConfigurados(opciones.limites),
    errores: [],
    deps: new Map(),
    colecciones: new Set([coleccion]),
    usaHoy: false,
    agg: 0,
    tipoCalculado: opciones.tipoCalculado ?? (() => ERROR),
  };
  let tipo = ERROR;
  if (!tiene(esquemas, coleccion)) falla(ctx, err("formula", `No existe la colección «${coleccion}».`, 0, 0, `Colecciones: ${lista(Object.keys(esquemas))}.`));
  else tipo = check(ast, ctx);
  const campos = [...ctx.deps.values()].sort((a, b) => (a.coleccion + "\u0000" + a.campo < b.coleccion + "\u0000" + b.campo ? -1 : 1));
  return { tipo, errores: ctx.errores, dependencias: { campos, colecciones: [...ctx.colecciones].sort(), usaHoy: ctx.usaHoy } };
}

export const descripcionTipo = desc;
