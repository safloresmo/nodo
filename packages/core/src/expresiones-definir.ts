// Compilación de todas las fórmulas de un conjunto de colecciones: tipos, ciclos y orden de evaluación.
import { type ErrorExpr, type Limites, type Nodo, analizar, err, limitesConfigurados } from "./expresiones-sintaxis.ts";
import { type DepCampo, type Dependencias, type Esquemas, type Tipo, comprobar, descripcionTipo, tiene } from "./expresiones-tipos.ts";

export interface Compilado {
  coleccion: string;
  campo: string;
  formula: string;
  ast: Nodo;
  /** Tipo del resultado: para anotarlo en el esquema (`resultado`) y que los bloques sepan qué reciben. */
  tipo: Tipo;
  dependencias: Dependencias;
}

export interface Compilacion {
  ok: boolean;
  /** Todos los errores de todas las fórmulas, cada uno con su colección y campo. */
  errores: ErrorExpr[];
  esquemas: Esquemas;
  limites: Limites;
  compilados: ReadonlyMap<string, Compilado>;
  /** Campos calculados sin errores, de modo que cada uno va después de los que lee. */
  orden: DepCampo[];
}

export const claveCampo = (coleccion: string, campo: string) => `${coleccion}\u0000${campo}`;

export interface OpcionesCompilar {
  limites?: Partial<Limites>;
}

interface Pendiente {
  coleccion: string;
  campo: string;
  formula: unknown;
  ast?: Nodo;
  deps: string[];
  errores: ErrorExpr[];
}

export function compilarDefiniciones(esquemas: Esquemas, opciones: OpcionesCompilar = {}): Compilacion {
  const limites = limitesConfigurados(opciones.limites);
  const pendientes = new Map<string, Pendiente>();
  if (typeof esquemas === "object" && esquemas !== null) {
    for (const coleccion of Object.keys(esquemas)) {
      const campos = esquemas[coleccion]?.campos;
      if (typeof campos !== "object" || campos === null) continue;
      for (const campo of Object.keys(campos)) {
        const def = campos[campo];
        if (def?.tipo !== "calculado") continue;
        pendientes.set(claveCampo(coleccion, campo), { coleccion, campo, formula: def.formula, deps: [], errores: [] });
      }
    }
  }
  const etiquetar = (p: Pendiente, errores: ErrorExpr[]) => p.errores.push(...errores.map((e) => ({ ...e, coleccion: p.coleccion, campo: p.campo })));

  // 1. sintaxis y dependencias (los tipos de otros calculados aún no se conocen y no estorban)
  for (const p of pendientes.values()) {
    const a = analizar(p.formula, limites);
    if (!a.ok) {
      etiquetar(p, a.errores);
      continue;
    }
    p.ast = a.ast;
    const previo = comprobar(a.ast, p.coleccion, esquemas, { limites });
    p.deps = previo.dependencias.campos.map((d) => claveCampo(d.coleccion, d.campo)).filter((k) => pendientes.has(k));
  }

  // 2. orden topológico (Kahn): lo que no sale está en un ciclo o depende de uno
  const faltan = new Map<string, number>();
  const lectores = new Map<string, string[]>();
  for (const [k, p] of pendientes) {
    const unicas = [...new Set(p.deps)];
    p.deps = unicas;
    faltan.set(k, unicas.length);
    for (const d of unicas) lectores.set(d, [...(lectores.get(d) ?? []), k]);
  }
  const cola = [...pendientes.keys()].filter((k) => faltan.get(k) === 0);
  const orden: string[] = [];
  for (let i = 0; i < cola.length; i++) {
    const k = cola[i]!;
    orden.push(k);
    for (const l of lectores.get(k) ?? []) {
      const f = faltan.get(l)! - 1;
      faltan.set(l, f);
      if (f === 0) cola.push(l);
    }
  }
  const salio = new Set(orden);
  const resto = new Set([...pendientes.keys()].filter((k) => !salio.has(k)));
  const estado = new Map<string, "ciclo" | "depende">();
  const nombre = (k: string) => `${pendientes.get(k)!.coleccion}.${pendientes.get(k)!.campo}`;
  for (const inicio of resto) {
    if (estado.has(inicio)) continue;
    const camino: string[] = [];
    const donde = new Map<string, number>();
    let cur: string | undefined = inicio;
    while (cur !== undefined && !estado.has(cur) && !donde.has(cur)) {
      donde.set(cur, camino.length);
      camino.push(cur);
      cur = pendientes.get(cur)!.deps.find((d) => resto.has(d));
    }
    if (cur !== undefined && donde.has(cur)) {
      const ciclo = camino.slice(donde.get(cur)!);
      const p = pendientes.get(ciclo[0]!)!;
      const texto = typeof p.formula === "string" ? p.formula : "";
      etiquetar(p, [
        err("ciclo", `Las fórmulas se leen unas a otras sin fin: ${[...ciclo, ciclo[0]!].map(nombre).join(" → ")}.`, 0, texto.length, "Rompe el ciclo: haz que uno de esos campos se calcule solo con campos que no sean calculados."),
      ]);
      for (const m of camino) estado.set(m, camino.indexOf(m) >= donde.get(cur)! ? "ciclo" : "depende");
    } else {
      for (const m of camino) estado.set(m, "depende");
    }
  }
  for (const [k, e] of estado) {
    if (e !== "depende") continue;
    const p = pendientes.get(k)!;
    const texto = typeof p.formula === "string" ? p.formula : "";
    const de = p.deps.filter((d) => resto.has(d)).map(nombre);
    etiquetar(p, [err("ciclo", `Esta fórmula lee ${de.join(", ")}, que está en un ciclo de fórmulas.`, 0, texto.length, "Corrige primero el ciclo.")]);
  }

  // 3. tipos en orden: cada fórmula ya conoce el tipo de las que lee
  const tipos = new Map<string, Tipo>();
  const compilados = new Map<string, Compilado>();
  for (const k of orden) {
    const p = pendientes.get(k)!;
    if (!p.ast || p.errores.length) {
      tipos.set(k, { base: "error" });
      continue;
    }
    const c = comprobar(p.ast, p.coleccion, esquemas, { limites, tipoCalculado: (col, campo) => tipos.get(claveCampo(col, campo)) ?? { base: "error" } });
    etiquetar(p, c.errores);
    const util = c.tipo.base !== "vacio" && c.tipo.base !== "relacion";
    if (!c.errores.length && !util) {
      etiquetar(p, [
        err("tipo", c.tipo.base === "vacio" ? "La fórmula siempre da vacío." : "La fórmula da una relación, que no es un valor que se pueda mostrar.", 0, (p.formula as string).length, c.tipo.base === "vacio" ? "Escribe una fórmula que calcule algo." : "Lee un campo del registro relacionado: relacion.campo."),
      ]);
    }
    if (p.errores.length) {
      tipos.set(k, { base: "error" });
      continue;
    }
    tipos.set(k, c.tipo);
    compilados.set(k, { coleccion: p.coleccion, campo: p.campo, formula: p.formula as string, ast: p.ast, tipo: c.tipo, dependencias: c.dependencias });
  }
  const errores = [...pendientes.values()].flatMap((p) => p.errores);
  return {
    ok: errores.length === 0,
    errores,
    esquemas,
    limites,
    compilados,
    orden: orden.filter((k) => compilados.has(k)).map((k) => ({ coleccion: pendientes.get(k)!.coleccion, campo: pendientes.get(k)!.campo })),
  };
}

export interface ResultadoFormula {
  ok: boolean;
  errores: ErrorExpr[];
  tipo?: Tipo;
  dependencias?: Dependencias;
  /** Texto del tipo, listo para mostrar en la vista previa. */
  tipoTexto?: string;
}

const PRUEBA = "\u0001prueba";

/**
 * Una fórmula suelta (vista previa, ensayo de un campo nuevo) dentro del conjunto de colecciones existente.
 * Se compila como un campo más de la colección, así ve los demás calculados y detecta los ciclos que formaría.
 */
export function compilarFormula(formula: string, coleccion: string, esquemas: Esquemas, opciones: OpcionesCompilar = {}): ResultadoFormula {
  if (!tiene(esquemas, coleccion)) return { ok: false, errores: [err("formula", `No existe la colección «${coleccion}».`, 0, 0, `Colecciones: ${Object.keys(esquemas).join(", ") || "(ninguna)"}.`)] };
  const campos = Object.create(null) as Record<string, never>;
  Object.defineProperties(campos, Object.getOwnPropertyDescriptors({ ...esquemas[coleccion]!.campos, [PRUEBA]: { tipo: "calculado", formula } }));
  const copia = Object.create(null) as Esquemas;
  Object.defineProperties(copia, Object.getOwnPropertyDescriptors({ ...esquemas, [coleccion]: { ...esquemas[coleccion], campos } }));
  const c = compilarDefiniciones(copia, opciones);
  const mios = c.errores
    .filter((e) => (e.coleccion === coleccion && e.campo === PRUEBA) || (e.codigo === "ciclo" && e.mensaje.includes(`${coleccion}.${PRUEBA}`)))
    .map(({ coleccion: _c, campo: _f, ...e }) => ({ ...e, mensaje: e.mensaje.replaceAll(`${coleccion}.${PRUEBA}`, "esta fórmula") }));
  const k = claveCampo(coleccion, PRUEBA);
  const hecho = c.compilados.get(k);
  if (!hecho) return { ok: false, errores: mios };
  return { ok: true, errores: [], tipo: hecho.tipo, dependencias: hecho.dependencias, tipoTexto: descripcionTipo(hecho.tipo) };
}
