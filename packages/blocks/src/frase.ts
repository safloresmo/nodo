import type { BlockData } from "./data.ts";

// La frase de una hoja principal: un texto con huecos que se llenan con los datos del propio tablero.
// Puro: la fecha de hoy y el formato de las cifras llegan como argumentos.

type Datos = Record<string, BlockData>;

export interface OpcionesFrase {
  /** La cifra de esta hoja, ya con su formato. */
  valor: string | null;
  datos: Datos;
  /** AAAA-MM-DD en la zona de quien mira. */
  hoy: string;
  /** Una cifra de otro bloque, con su formato (dinero, número). */
  formato: (valor: number | null, formato: "dinero" | "numero" | "porcentaje", moneda?: string) => string;
  /** Una fecha como la dice la persona: «mar 15». */
  fecha: (iso: string) => string;
}

const dias = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

function cuando(fecha: string, hoy: string, corta: (iso: string) => string): string {
  const d = dias(fecha, hoy);
  return d === 0 ? "hoy" : d === 1 ? "mañana" : d === -1 ? "ayer" : d < 0 ? `hace ${-d} días` : `el ${corta(fecha)}`;
}

const ES_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** El valor de «bloque.cosa»; undefined si ese bloque no lo tiene. */
function leer(d: BlockData | undefined, cosa: string, o: OpcionesFrase): string | number | undefined {
  if (!d || d.estado !== "ok") return undefined;
  if (d.tipo === "cifra") return cosa === "valor" ? (d.valor === null ? undefined : o.formato(d.valor, d.formato, d.moneda)) : undefined;
  if (d.tipo === "lista") {
    if (cosa === "total") return d.total;
    const fila = cosa === "segundo" ? d.filas[1] : d.filas[0];
    if (!fila) return undefined;
    if (cosa === "cuando") {
      const f = d.columnas.map((c) => fila.valores[c.campo]).find((v): v is string => typeof v === "string" && ES_FECHA.test(v));
      return f ? cuando(f, o.hoy, o.fecha) : undefined;
    }
    const principal = d.columnas.find((c) => c.tipo !== "booleano" && c.tipo !== "fecha") ?? d.columnas[0];
    const v = principal ? fila.valores[principal.campo] : undefined;
    return typeof v === "string" && v ? v : undefined;
  }
  if (d.tipo === "tira") {
    const c = d.cifras[{ primero: 0, segundo: 1, tercero: 2 }[cosa] ?? -1];
    return c ? o.formato(c.valor, c.formato, c.moneda) : undefined;
  }
  if (d.tipo === "fichas") {
    if (cosa === "total") return d.total;
    const t = (cosa === "segundo" ? d.fichas[1] : d.fichas[0])?.titulo;
    return t || undefined;
  }
  return undefined;
}

/**
 * Llena los huecos de la frase: «{valor}» es la cifra de la hoja; «{id.total}», «{id.valor}», «{id.primero}»,
 * «{id.segundo}» y «{id.cuando}» leen otro bloque por su id (en una tira, «primero», «segundo» y «tercero» son sus cifras); «{id.total?uno|otros}» elige la palabra por el número.
 * Si a algún hueco le falta el dato, devuelve null y quien la muestra usa la frase «sin» o ninguna.
 */
export function resolverFrase(texto: string, o: OpcionesFrase): string | null {
  let falta = false;
  const lleno = texto.replace(/\{([a-z0-9_-]+(?:\.[a-z]+)?)(?:\?([^|}]*)\|([^}]*))?\}/g, (_, clave: string, uno?: string, otros?: string) => {
    const [id, cosa] = clave.includes(".") ? (clave.split(".") as [string, string]) : [undefined, clave];
    const v = id === undefined ? (cosa === "valor" ? (o.valor ?? undefined) : undefined) : leer(o.datos[id], cosa, o);
    if (v === undefined) {
      falta = true;
      return "";
    }
    if (uno !== undefined) return Number(v) === 1 ? uno : (otros ?? "");
    return String(v);
  });
  return falta ? null : lleno;
}
