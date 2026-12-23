import { readFileSync } from "node:fs";
import { join } from "node:path";

// El guion de Scriptable no puede leer CSS: sus colores se sacan de packages/ui/src/tokens.css al servirlo,
// así el widget cambia con el sistema de diseño y no lleva ningún color escrito a mano.

type Tabla = Record<string, string>;
export interface Colores {
  claro: Tabla;
  oscuro: Tabla;
  areas: Record<string, { claro: Tabla; oscuro: Tabla }>;
}

const USADOS = ["hoja", "tinta", "gris", "raya", "rojo", "acento", "suave"];

export function coloresDeTokens(css: string): Colores {
  const reglas = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, cuerpo]) => ({
    sel: sel!.trim().replace(/\s+/g, " "),
    vars: Object.fromEntries([...cuerpo!.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{3,8})\s*;/g)].map((m) => [m[1]!, m[2]!])),
  }));
  const de = (sel: string) => reglas.find((r) => r.sel === sel)?.vars ?? {};
  const solo = (t: Tabla) => Object.fromEntries(USADOS.filter((k) => t[k]).map((k) => [k, t[k]!]));
  const claro = de(":root");
  const oscuro = { ...claro, ...de('[data-tema="oscuro"]') };
  const areas: Colores["areas"] = {};
  for (const { sel } of reglas) {
    const a = /^\[data-area="([a-z]+)"\]$/.exec(sel)?.[1];
    if (a) areas[a] = { claro: solo({ ...claro, ...de(sel) }), oscuro: solo({ ...oscuro, ...de(`[data-tema="oscuro"] ${sel}`) }) };
  }
  return { claro: solo(claro), oscuro: solo(oscuro), areas };
}

const aqui = import.meta.dirname;
let servido: string | null = null;

/** El guion vigente con los colores puestos; se arma una vez por proceso. */
export function guionScriptable(): string {
  if (!servido) {
    const css = readFileSync(join(aqui, "..", "..", "..", "packages", "ui", "src", "tokens.css"), "utf8");
    // los dibujos se comparten con la vista previa de la web: en el guion van pegados, sin sus `export`
    const dibujos = readFileSync(join(aqui, "..", "..", "..", "packages", "ui", "src", "widgets-dibujos.js"), "utf8").replace(/^export /gm, "");
    servido = readFileSync(join(aqui, "scriptable", "widget.js"), "utf8")
      .replace("__COLORES__", () => JSON.stringify(coloresDeTokens(css)))
      .replace("__DIBUJOS__", () => dibujos);
  }
  return servido;
}
