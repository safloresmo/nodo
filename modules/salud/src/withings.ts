import type { ContextoSync, RegistroExterno, ResultadoSync } from "@nodo/plugin-sdk";
import { type GrupoDeWithings, convertirGrupoDeWithings } from "./servicios.ts";

// La sincronización de Withings hacia Salud (conector `withings`, sincronización `pesajes`). Pide con `lastupdate`, que
// devuelve lo creado o modificado desde esa marca (https://developer.withings.com/openapi.yaml, `getmeas`): la primera
// vez, 0 (todo el historial); después, la marca de la corrida anterior. Cada grupo de medidas trae un `grpid` estable, así
// que traerlo otra vez no duplica (huella `conector:<conexión>:<grpid>`), un cambio se aplica con la versión leída y lo
// importado de la aplicación anterior (`withings|<grpid>`) se reconoce. Lo que Withings borra no se propaga: por confirmar
// cómo lo señala `getmeas`.

/** Páginas por corrida: con `more` Withings pide seguir por `offset`; si no alcanza, la corrida siguiente continúa. */
export const PAGINAS_POR_CORRIDA = 5;

interface Posicion {
  /** Marca de la última lectura completa (segundos Unix). */
  marca: number;
  /** Si una lectura quedó a medias: desde qué marca empezó y por qué `offset` sigue. */
  desde?: number;
  offset?: number;
  /** El `updatetime` de la primera respuesta de la lectura en curso: la marca que se guarda al terminar. */
  hasta?: number;
}
const posicionDe = (p: unknown): Posicion => {
  const o = (p ?? {}) as Partial<Posicion>;
  const n = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined);
  return { marca: n(o.marca) ?? 0, desde: n(o.desde), offset: n(o.offset), hasta: n(o.hasta) };
};

interface RespuestaDeMedidas {
  status?: number;
  body?: { updatetime?: number; timezone?: string; more?: number | boolean; offset?: number; measuregrps?: GrupoDeWithings[] };
}

export async function traerDeWithings(ctx: ContextoSync): Promise<ResultadoSync> {
  const p = posicionDe(ctx.posicion);
  const desde = p.desde ?? p.marca;
  let offset = p.offset ?? 0;
  let hasta = p.hasta;
  const registros: RegistroExterno[] = [];
  let quedan = false;
  for (let n = 0; n < PAGINAS_POR_CORRIDA; n++) {
    const r = (await ctx.llamar("medidas", { lastupdate: desde, offset })) as RespuestaDeMedidas;
    if (r.status !== 0) throw new Error(`Withings respondió el estado ${r.status ?? "desconocido"}`);
    const cuerpo = r.body ?? {};
    // la marca se toma de la primera página y con un margen: lo que Withings registre mientras tanto se vuelve a pedir
    if (hasta === undefined) hasta = Math.max(0, (typeof cuerpo.updatetime === "number" ? cuerpo.updatetime : Math.floor(ctx.ahora.getTime() / 1000)) - 60);
    for (const g of cuerpo.measuregrps ?? []) {
      // la zona viene una vez en la respuesta, no por grupo
      const c = convertirGrupoDeWithings({ ...g, timezone: g.timezone ?? cuerpo.timezone }, ctx.zona);
      if (c) registros.push(c);
    }
    quedan = Boolean(cuerpo.more);
    if (!quedan) break;
    offset = typeof cuerpo.offset === "number" ? cuerpo.offset : offset + (cuerpo.measuregrps?.length ?? 0);
  }
  if (quedan) return { registros, posicion: { marca: p.marca, desde, offset, hasta } satisfies Posicion };
  return { registros, posicion: { marca: hasta ?? desde } satisfies Posicion };
}
