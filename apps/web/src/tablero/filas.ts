import type { BlockData } from "@nodo/blocks";

export type Peso = "ligero" | "alto" | "normal" | "fijo";

/** Cuánto ocupa un bloque a lo alto: una cifra sola o una lista corta es ligero; un calendario, un mapa o una lista larga, alto. */
export function pesoDe(foco: boolean, datos: BlockData | undefined): Peso {
  if (foco || datos?.estado !== "ok") return "fijo";
  switch (datos.tipo) {
    case "cifra": return "ligero";
    case "calendario": case "mapa": case "galeria": return "alto";
    case "lista": return datos.filas.length <= 2 ? "ligero" : datos.filas.length >= 6 ? "alto" : "normal";
    case "fichas": return datos.fichas.length >= 4 ? "alto" : "normal";
    case "composicion": return datos.partes.length <= 2 ? "ligero" : datos.partes.length >= 5 ? "alto" : "normal";
    case "barras": return datos.barras.length <= 2 ? "ligero" : datos.barras.length >= 6 ? "alto" : "normal";
    case "progreso": return (datos.filas?.length ?? 1) <= 2 ? "ligero" : "normal";
    default: return "normal";
  }
}

/** Reparte lo que falta de una fila entre sus piezas para que sume 12. */
function estirar(fila: number[]): number[] {
  const suma = fila.reduce((a, b) => a + b, 0);
  if (suma >= 12 || suma === 0) return fila;
  const nuevos = fila.map((a) => Math.floor((a * 12) / suma));
  let resto = 12 - nuevos.reduce((a, b) => a + b, 0);
  for (let i = 0; resto > 0; i = (i + 1) % nuevos.length, resto--) nuevos[i]!++;
  return nuevos;
}

/** Junta anchos en filas de hasta 12 columnas, en orden. */
function empacar(anchos: number[], indices: number[]): number[][] {
  const filas: number[][] = [];
  let fila: number[] = [];
  let suma = 0;
  for (const i of indices) {
    const w = anchos[i]!;
    if (suma + w > 12 && fila.length) {
      filas.push(fila);
      fila = [];
      suma = 0;
    }
    fila.push(i);
    suma += w;
  }
  if (fila.length) filas.push(fila);
  return filas;
}

/**
 * La presentación en escritorio: el orden y el ancho de cada pieza. Un bloque ligero no comparte fila con uno alto: se aparta
 * y se empareja con otro ligero, o queda en una fila propia justo debajo. Lo que ya está bien, las piezas fijas y las de ancho
 * completo no se mueven. Solo cambia cómo se dibuja, no lo guardado.
 */
export function acomodar(piezas: { ancho: number; peso: Peso }[]): { orden: number[]; anchos: number[] } {
  const w = piezas.map((p) => Math.min(12, Math.max(1, p.ancho)));
  const filas: number[][] = [];
  let aparte: number[] = [];
  const soltar = () => {
    filas.push(...empacar(w, aparte));
    aparte = [];
  };
  for (const fila of empacar(w, piezas.map((_, i) => i))) {
    const pesos = fila.map((i) => piezas[i]!.peso);
    if (!pesos.includes("alto") || !pesos.includes("ligero")) {
      soltar();
      filas.push(fila);
      continue;
    }
    filas.push(fila.filter((i) => piezas[i]!.peso !== "ligero"));
    aparte.push(...fila.filter((i) => piezas[i]!.peso === "ligero"));
    // un ligero solo espera a la fila mezclada que sigue, por si trae otro con quien emparejarse
    if (aparte.length > 1) soltar();
  }
  soltar();
  return { orden: filas.flat(), anchos: filas.flatMap((f) => estirar(f.map((i) => w[i]!))) };
}
