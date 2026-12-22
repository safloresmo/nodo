import type { BlockData } from "./data.ts";
import type { DashboardDef } from "./index.ts";

// La vista de un tablero para un enlace público (docs/adr/0013): solo los bloques elegidos, con lo que ya calcularon,
// sin ids de registro ni versiones, sin autoría salvo que se elija y sin montos salvo que se elija. Lo que no está
// aquí no sale: no se manda la definición del tablero, solo las opciones que el dibujo necesita.

export const VISTA_PUBLICA_VERSION = 1;

export type DatosPublicos = BlockData | { estado: "oculto"; motivo: "montos" };

export interface BloquePublico {
  id: string;
  tipo: string;
  ancho: number;
  plegado?: boolean;
  opciones: Record<string, unknown>;
  datos: DatosPublicos;
}

export interface VistaPublica {
  v: typeof VISTA_PUBLICA_VERSION;
  titulo: string;
  actualizado: string;
  bloques: BloquePublico[];
}

export interface QueMostrar {
  montos: boolean;
  autores: boolean;
}

/** Las opciones que cambian cómo se dibuja (títulos, forma, estilo); ninguna dice de dónde salen los datos. */
const OPCIONES_DE_DIBUJO = ["titulo", "forma", "foco", "estilo", "vence", "persona", "agrupar", "vista"] as const;

function opcionesDeDibujo(o: Record<string, any>): Record<string, unknown> {
  const salida: Record<string, unknown> = {};
  for (const k of OPCIONES_DE_DIBUJO) if (o[k] !== undefined) salida[k] = o[k];
  if (o.agrupar_por?.periodo) salida.agrupar_por = { periodo: o.agrupar_por.periodo };
  return salida;
}

const MONTOS: DatosPublicos = { estado: "oculto", motivo: "montos" };

/** Lo que un bloque dice, sin lo que permitiría escribir ni lo que el enlace no incluye. */
export function limpiarDatos(d: BlockData, ver: QueMostrar): DatosPublicos {
  // sin acceso y error se dicen igual: el motivo puede nombrar campos, colecciones o áreas
  if (d.estado !== "ok") return { estado: "error", mensaje: "Este bloque no está disponible." };
  const dinero = (f: string | undefined) => f === "dinero";
  switch (d.tipo) {
    case "cifra":
    case "progreso":
    case "barras":
    case "comparacion":
    case "mapa":
      return !ver.montos && dinero(d.formato) ? MONTOS : d;
    case "linea":
      // sin el detalle de cada día: nombra a quién se le paga y de dónde llega el dinero
      return !ver.montos && dinero(d.formato) ? MONTOS : { ...d, puntos: d.puntos.map(({ detalle: _, ...p }) => p) };
    case "composicion": {
      // solo lo que el bloque muestra de entrada: los otros periodos no se eligieron al compartir
      const { periodos: _, ...resto } = d;
      // los enlaces llevan a páginas de la cuenta: no salen
      const visible = { ...resto, partes: d.partes.map(({ enlace: __, ...p }) => p) };
      return !ver.montos && dinero(d.formato) ? MONTOS : visible;
    }
    case "tira": {
      const cifras = ver.montos ? d.cifras : d.cifras.filter((c) => !dinero(c.formato));
      return cifras.length ? { ...d, cifras } : MONTOS;
    }
    case "lista": {
      const fuera = new Set(ver.montos ? [] : d.columnas.filter((c) => c.tipo === "dinero").map((c) => c.campo));
      return {
        ...d,
        columnas: d.columnas.filter((c) => !fuera.has(c.campo)),
        filas: d.filas.map((f, i) => ({
          registro: `r${i}`,
          version: 0,
          valores: Object.fromEntries(Object.entries(f.valores).filter(([k]) => !fuera.has(k))),
          ...(ver.autores && f.autor ? { autor: f.autor } : {}),
        })),
      };
    }
    case "fichas":
      return {
        ...d,
        fichas: d.fichas.map((f, i) => ({ ...f, registro: `r${i}`, version: 0, campos: ver.montos ? f.campos : f.campos.filter((c) => c.tipo !== "dinero") })),
      };
    case "galeria":
      // las fotos solo se sirven con sesión: en un enlace público la tarjeta queda con su título y sus datos
      return { ...d, tarjetas: d.tarjetas.map((t, i) => ({ ...t, registro: `r${i}`, version: 0, imagen: false, campos: ver.montos ? t.campos : t.campos.filter((c) => c.tipo !== "dinero") })) };
    case "calendario":
      return { ...d, eventos: d.eventos.map((e, i) => ({ ...e, registro: `r${i}`, version: 0 })) };
  }
}

/** Arma la vista con los bloques elegidos, en el orden del tablero; uno que ya no existe se omite. */
export function vistaPublica(titulo: string, def: DashboardDef, datos: Record<string, BlockData | undefined>, elegidos: string[], ver: QueMostrar, ahora = new Date()): VistaPublica {
  const quiere = new Set(elegidos);
  return {
    v: VISTA_PUBLICA_VERSION,
    titulo,
    actualizado: ahora.toISOString(),
    bloques: def.bloques
      .filter((b) => quiere.has(b.id))
      .map((b) => ({
        id: b.id,
        tipo: b.tipo,
        ancho: b.ancho,
        ...(b.plegado ? { plegado: true } : {}),
        opciones: opcionesDeDibujo(b.opciones),
        datos: datos[b.id] ? limpiarDatos(datos[b.id]!, ver) : ({ estado: "error", mensaje: "Este bloque no está disponible." } as const),
      })),
  };
}
