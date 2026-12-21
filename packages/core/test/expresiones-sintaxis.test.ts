import assert from "node:assert/strict";
import { test } from "node:test";
import { type Nodo, analizar, formatearError } from "../src/expresiones.ts";

const forma = (n: Nodo): string => {
  switch (n.k) {
    case "num":
      return String(n.v);
    case "txt":
      return JSON.stringify(n.v);
    case "bool":
      return String(n.v);
    case "vacio":
      return "vacio";
    case "ref":
      return `${n.a}${n.rel ? `[${n.rel}]` : ""}${n.b ? `.${n.b}` : ""}`;
    case "neg":
      return `(neg ${forma(n.x)})`;
    case "no":
      return `(no ${forma(n.x)})`;
    case "bin":
      return `(${n.op} ${forma(n.a)} ${forma(n.b)})`;
    case "fn":
      return `(${n.nombre}${n.args.map((a) => ` ${forma(a)}`).join("")})`;
  }
};
const sx = (t: string) => {
  const r = analizar(t);
  assert.equal(r.ok, true, r.ok ? "" : r.errores.map((e) => e.mensaje).join("|"));
  return r.ok ? forma(r.ast) : "";
};
const mal = (t: string, limites?: Parameters<typeof analizar>[1]) => {
  const r = analizar(t, limites);
  assert.equal(r.ok, false, `debió fallar: ${t.slice(0, 40)}`);
  return r.ok ? [] : r.errores;
};

test("precedencia: * y / antes que + y -, y estos antes que comparar", () => {
  assert.equal(sx("1 + 2 * 3"), "(+ 1 (* 2 3))");
  assert.equal(sx("1 * 2 + 3"), "(+ (* 1 2) 3)");
  assert.equal(sx("1 + 2 < 3 * 4"), "(< (+ 1 2) (* 3 4))");
  assert.equal(sx("(1 + 2) * 3"), "(* (+ 1 2) 3)");
});

test("asociatividad por la izquierda", () => {
  assert.equal(sx("10 - 4 - 3"), "(- (- 10 4) 3)");
  assert.equal(sx("8 / 4 / 2"), "(/ (/ 8 4) 2)");
  assert.equal(sx("a + b - c + d"), "(+ (- (+ a b) c) d)");
});

test("lógica: o < y < no < comparación", () => {
  assert.equal(sx("a o b y c"), "(o a (y b c))");
  assert.equal(sx("a y b o c"), "(o (y a b) c)");
  assert.equal(sx("no a = b"), "(no (= a b))");
  assert.equal(sx("no a y b"), "(y (no a) b)");
  assert.equal(sx("no no a"), "(no (no a))");
});

test("signo menos", () => {
  assert.equal(sx("-2 * 3"), "(* (neg 2) 3)");
  assert.equal(sx("- - 2"), "(neg (neg 2))");
  assert.equal(sx("1 - -2"), "(- 1 (neg 2))");
});

test("literales", () => {
  assert.equal(sx("12.5"), "12.5");
  assert.equal(sx('"hola \\"x\\" \\\\"'), JSON.stringify('hola "x" \\'));
  assert.equal(sx("'comilla simple'"), '"comilla simple"');
  assert.equal(sx("verdadero y falso"), "(y true false)");
  assert.equal(sx("nulo"), "vacio");
  assert.equal(sx("vacio"), "vacio");
});

test("referencias: campo, un salto, y coleccion[relacion].campo", () => {
  assert.equal(sx("km"), "km");
  assert.equal(sx("dueno.nombre"), "dueno.nombre");
  assert.equal(sx("suma(servicios[coche].costo)"), "(suma servicios[coche].costo)");
  assert.equal(sx("cuenta(servicios)"), "(cuenta servicios)");
});

test("funciones: sin argumentos, anidadas, y y/o también como función", () => {
  assert.equal(sx("hoy()"), "(hoy)");
  assert.equal(sx("si(a > 1, max(a, 2), 0)"), "(si (> a 1) (max a 2) 0)");
  assert.equal(sx("y(a, b, c)"), "(y a b c)");
  assert.equal(sx("o(a, b)"), "(o a b)");
  assert.equal(sx("a o (b)"), "(o a b)");
  assert.equal(sx("no(a) y b"), "(y (no a) b)");
});

test("las posiciones señalan el lugar exacto", () => {
  const [e1] = mal("1 + ");
  assert.equal(e1!.desde, 4);
  const [e2] = mal("1 + * 2");
  assert.deepEqual([e2!.desde, e2!.hasta], [4, 5]);
  const [e3] = mal("(1 + 2");
  assert.equal(e3!.desde, 6);
  assert.match(e3!.arreglo, /«\)»/);
  const [e4] = mal("1 2");
  assert.deepEqual([e4!.desde, e4!.hasta], [2, 3]);
  const [e5] = mal("a < b < c");
  assert.deepEqual([e5!.desde, e5!.hasta], [6, 7]);
  assert.match(e5!.arreglo, /\by\b/);
  const [e6] = mal("a.b.c");
  assert.equal(e6!.desde, 3);
  const [e7] = mal('"sin cerrar');
  assert.equal(e7!.desde, 0);
  const [e8] = mal("f(1, 2");
  assert.equal(e8!.desde, 6);
});

test("los errores léxicos salen todos juntos", () => {
  const es = mal("a # b ? año");
  assert.ok(es.length >= 3);
  assert.deepEqual(es.map((e) => e.desde).slice(0, 2), [2, 6]);
  assert.match(es.at(-1)!.arreglo, /acentos/);
  assert.equal(mal("a == b")[0]!.codigo, "sintaxis");
  assert.match(mal("a != b")[0]!.arreglo, /<>/);
  assert.match(mal("a && b")[0]!.arreglo, /\by\b/);
});

test("palabras de operador sueltas, números pegados a letras y números enormes", () => {
  assert.match(mal("y 3")[0]!.mensaje, /operador/);
  assert.equal(mal("12abc").length > 0, true);
  assert.equal(mal("1 +").length, 1);
  assert.equal(mal("9".repeat(30)).length > 0, true);
  assert.equal(mal("").length, 1);
  assert.equal(mal("   ").length, 1);
  assert.equal(mal("1 + )").length, 1);
});

test("formatearError junta posición, trozo, motivo y arreglo", () => {
  const t = "1 + * 2";
  const txt = formatearError(mal(t)[0]!, t);
  assert.match(txt, /posición 5 «\*»/);
  assert.match(txt, /Cómo corregirlo/);
});

test("límites de texto, profundidad y nodos, con su mensaje", () => {
  const largo = mal("1+".repeat(250) + "1");
  assert.equal(largo[0]!.codigo, "limite");
  assert.match(largo[0]!.mensaje, /501 caracteres y el límite es 500/);
  assert.equal(analizar("1".repeat(500)).ok, false);
  assert.equal(analizar("(".repeat(12) + "1" + ")".repeat(12)).ok, true);
  const hondo = mal("(".repeat(13) + "1" + ")".repeat(13));
  assert.match(hondo[0]!.mensaje, /12 niveles/);
  assert.match(mal("-".repeat(13) + "1")[0]!.mensaje, /12 niveles/);
  assert.match(mal("1+1+1+1+1+1+1+1+1+1+1+1+1")[0]!.mensaje, /niveles/);
  const nodos = Array.from({ length: 70 }, () => "a").join(",");
  assert.match(mal(`f(${nodos})`, { texto: 1000 })[0]!.mensaje, /más de 64 elementos/);
});

test("los límites configurables llegan al techo duro y no más", () => {
  assert.equal(analizar("(".repeat(40) + "1" + ")".repeat(40), { profundidad: 50 }).ok, true);
  assert.equal(analizar("(".repeat(100) + "1" + ")".repeat(100), { profundidad: 1e9 }).ok, false);
  assert.equal(analizar("1", { texto: Number.NaN, nodos: -3 }).ok, true);
});

test("entradas hostiles: ni se cuelga ni lanza", () => {
  for (const t of ["(".repeat(5000), "-".repeat(5000), "f(".repeat(2000), "a".repeat(1e6), "1+".repeat(1e5), "\u0000\u0001\ud800", '"' + "\\".repeat(4000), "[".repeat(3000), "a.".repeat(3000), "no ".repeat(2000) + "a"]) {
    const r = analizar(t, { texto: 5000, profundidad: 64, nodos: 1000 });
    assert.equal(r.ok, false);
  }
  for (const x of [undefined, null, 5, {}, [], Symbol.iterator] as unknown[]) assert.equal(analizar(x).ok, false);
  // un nombre como __proto__ es solo un nombre
  assert.equal(sx("__proto__ + constructor"), "(+ __proto__ constructor)");
  assert.equal(sx("__proto__.constructor"), "__proto__.constructor");
});
