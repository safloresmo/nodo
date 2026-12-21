import type { FieldDef } from "@nodo/core";

/** Lo que llega por «Compartir» hacia Nodo: un texto y, si lo hay, un enlace. */
export interface Compartido {
  texto: string;
  enlace?: string;
}

const MAX = 280;
const ENLACE = /https?:\/\/[^\s<>"]+/i;

/** `?titulo=&texto=&url=` del manifiesto. Muchas aplicaciones ponen el enlace dentro del texto: se separa. */
export function leerCompartido(busqueda: string): Compartido | null {
  const q = new URLSearchParams(busqueda);
  const titulo = (q.get("titulo") ?? "").trim();
  let texto = (q.get("texto") ?? "").trim();
  let enlace = (q.get("url") ?? "").trim();
  if (!ENLACE.test(enlace)) enlace = "";
  const dentro = texto.match(ENLACE)?.[0];
  if (dentro) {
    if (!enlace) enlace = dentro;
    texto = texto.replace(dentro, "").trim();
  }
  const partes = [titulo, texto].filter((t, i, a) => t && a.indexOf(t) === i);
  const junto = partes.join(" · ").slice(0, MAX);
  if (!junto && !enlace) return null;
  return { texto: junto || enlace, ...(enlace && junto ? { enlace } : {}) };
}

/** Los valores iniciales de un formulario de captura: el texto al primer campo de texto y el enlace a uno de enlace (o al texto si no hay). */
export function rellenar(campos: [string, FieldDef][], c?: Compartido): Record<string, string> {
  if (!c) return {};
  const de = (tipo: string) => campos.filter(([, d]) => d.tipo === tipo && !d.opciones?.length).map(([k]) => k);
  const textos = de("texto");
  const enlaces = de("enlace");
  const salida: Record<string, string> = {};
  if (textos[0]) salida[textos[0]] = c.texto;
  else if (enlaces[0] && !c.enlace) salida[enlaces[0]] = c.texto;
  if (c.enlace) {
    if (enlaces[0]) salida[enlaces[0]] = c.enlace;
    else if (textos[0]) salida[textos[1] ?? textos[0]] = `${salida[textos[1] ?? textos[0]] ?? ""} ${c.enlace}`.trim();
  }
  return salida;
}
