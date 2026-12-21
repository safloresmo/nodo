import type { Almacen } from "../sinconexion/almacen.ts";

// El trabajador de servicio deja aquí lo que trae un aviso tocado (las cifras que no se ven con el teléfono bloqueado)
// y la página lo muestra al abrir. Es de una sola vez y caduca: un aviso de ayer no se enseña mañana. Lleva la persona a quien
// llegó (el servidor la manda cifrada con el aviso): en un teléfono compartido, quien entra después no ve lo de quien se fue.

export interface AvisoAbierto {
  tag: string;
  detalle: string;
  ruta: string;
  persona: string;
  cuando: number;
}
export const VIGENCIA_MS = 3_600_000;

/**
 * Lo último que se tocó, si es reciente y es de `persona` (quien tiene la sesión abierta); lo quita para no enseñarlo dos veces.
 * Sin sesión no se toca: espera a su dueña. Lo que es de otra persona, o no dice de quién es, se descarta sin enseñarse.
 */
export async function tomarDetalle(alm: Almacen, ahora: number, persona: string | null): Promise<AvisoAbierto | undefined> {
  if (!persona) return undefined;
  const a = await alm.ver<AvisoAbierto>("avisos", "ultimo");
  if (!a) return undefined;
  await alm.quitar("avisos", "ultimo");
  return ahora - a.cuando <= VIGENCIA_MS && a.detalle && a.persona === persona ? a : undefined;
}

const oyentes = new Set<(ruta: string) => void>();
/** La página ya estaba abierta y el trabajador de servicio avisa que tocaron un aviso. */
export const alAbrirAviso = (f: (ruta: string) => void): (() => void) => (oyentes.add(f), () => void oyentes.delete(f));
export const avisoAbierto = (ruta: string): void => oyentes.forEach((f) => f(ruta));
