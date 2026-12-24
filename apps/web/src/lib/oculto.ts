// El formateador es una función suelta: este estado tiene que estar puesto antes de pintar, no en un efecto.

export const PALABRA = "oculto";
export const PUNTOS = "•••••";

const CLAVE = "nodo.oculto";
const CLAVE_AVISO = "nodo.oculto.aviso";

const oyentes = new Set<() => void>();

function leerGuardado(clave: string): string | null {
  try {
    return localStorage.getItem(clave);
  } catch {
    return null;
  }
}

function leer(): boolean {
  try {
    if (document.documentElement.dataset.oculto === "si") return true;
  } catch {
    // sin documento (las pruebas): sigue el almacenamiento, si es que hay
  }
  return leerGuardado(CLAVE) === "1";
}

let oculto = leer();
let avisoVisto = leerGuardado(CLAVE_AVISO) === "1";
let avisoEnMemoria = avisoVisto;

export function estaOculto(): boolean {
  return oculto;
}

export function ponerOculto(valor: boolean): void {
  oculto = valor;
  try {
    if (valor) document.documentElement.dataset.oculto = "si";
    else delete document.documentElement.dataset.oculto;
  } catch {
    // sin documento
  }
  try {
    if (valor) localStorage.setItem(CLAVE, "1");
    else localStorage.removeItem(CLAVE);
  } catch {
    // dura esta visita
  }
  for (const o of oyentes) o();
}

export function suscribirOculto(oyente: () => void): () => void {
  oyentes.add(oyente);
  return () => oyentes.delete(oyente);
}

/** Importes ya escritos en una frase («$1,234.56», «−$540.00»). Lo demás se queda. */
const IMPORTE = /[-−]?\$\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?(?:\s*[A-Z]{3})?/g;

/** Lo que toma la persona, sus documentos, sus regalos y cómo se siente es sensible: con «ocultar datos» no se lee en Hoy ni en Tu día. */
export const esDeMedicinas = (clave: string | undefined, tipo?: string): boolean => (clave ? /^(salud:(toma|surtir|animo)|documentos|regalos|personas):/.test(clave) : tipo === "toma" || tipo === "surtir" || tipo === "nota_del_dia" || tipo === "documento" || tipo === "regalo" || tipo === "persona_cumple" || tipo === "persona_saludar");
export function taparAviso(texto: string, clave: string | undefined, tipo?: string): string {
  return oculto && esDeMedicinas(clave, tipo) ? PALABRA : taparImportes(texto);
}

export function taparImportes(texto: string): string {
  if (!oculto) return texto;
  return texto.replace(IMPORTE, PALABRA);
}

/** Kilos escritos dentro de un nombre («Bajar de 80 a 70 kg»). Sin «kg», no se toca. */
export function taparKilosEnTexto(texto: string): string {
  if (!oculto || !/\bkg\b/i.test(texto)) return texto;
  return texto.replace(/\d+(?:[.,]\d+)?(?:\s*kg\b)?/gi, PALABRA);
}

export function avisoPendiente(): boolean {
  return !avisoVisto && !avisoEnMemoria;
}

export function marcarAviso(): void {
  avisoVisto = true;
  avisoEnMemoria = true;
  try {
    localStorage.setItem(CLAVE_AVISO, "1");
  } catch {
    // esta visita ya lo vio
  }
}
