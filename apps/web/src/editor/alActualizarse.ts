import { ErrorDeAccion } from "../lib/api.ts";
import { hayEdicion } from "./enEdicion.ts";
import { ponerAlDiaElArea } from "./ponerAlDia.ts";

/** Se emite con el id del área cuando la puesta al día automática cambió algo en ella. */
export const EVENTO_AREA_AL_DIA = "nodo:area-al-dia";

/** Avisa cuando la puesta al día automática cambia algo en esa área; devuelve cómo dejar de oír. */
export function oirAreaAlDia(area: string, alDia: () => void, destino: EventTarget = window): () => void {
  const oye = (e: Event) => (e as CustomEvent<string>).detail === area && alDia();
  destino.addEventListener(EVENTO_AREA_AL_DIA, oye);
  return () => destino.removeEventListener(EVENTO_AREA_AL_DIA, oye);
}

/** La versión de la app que corre: el nombre con hash del script de entrada (`index-*.js`). Null en desarrollo, donde no hay hash. */
export function versionDeLaApp(scripts: Iterable<{ src: string }> = document.scripts): string | null {
  for (const s of scripts) {
    const nombre = /\/(index-[\w-]+\.js)(?:[?#]|$)/.exec(s.src)?.[1];
    if (nombre) return nombre;
  }
  return null;
}

const clave = (usuario: string) => `nodo.alDia:${usuario}`;
type Almacen = Pick<Storage, "getItem" | "setItem">;

/** La versión con la que ya se puso al día esta área para esta cuenta. */
export function versionHecha(usuario: string, area: string, almacen: Almacen = localStorage): string | null {
  try {
    return (JSON.parse(almacen.getItem(clave(usuario)) ?? "{}") as Record<string, string>)[area] ?? null;
  } catch {
    return null;
  }
}
export function marcarHecha(usuario: string, area: string, version: string, almacen: Almacen = localStorage): void {
  try {
    const hechas = JSON.parse(almacen.getItem(clave(usuario)) ?? "{}") as Record<string, string>;
    almacen.setItem(clave(usuario), JSON.stringify({ ...hechas, [area]: version }));
  } catch {
    // sin almacenamiento no se recuerda: se volverá a intentar en el siguiente arranque
  }
}

export interface AreaPorPoner {
  area: string;
  modulo: string;
  nivel: string;
}

/** Las áreas que pide poner al día la app de esta versión: donde se define (como el botón del menú) y que no sean libres. */
export const pendientesDe = (areas: AreaPorPoner[], usuario: string, version: string, almacen?: Almacen): AreaPorPoner[] =>
  areas.filter((a) => a.nivel === "definicion" && a.modulo !== "libre" && versionHecha(usuario, a.area, almacen) !== version);

const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Pone al día, de una en una y sin avisar, las áreas pendientes. Se calla si algo falla (se reintenta en el siguiente arranque) y
 * marca como hecha solo la que salió bien. Un tablero en edición lo espera. `sigue` dice si la sesión sigue siendo la misma.
 */
export async function ponerAlDiaLasAreas(o: { areas: () => AreaPorPoner[]; usuario: string; version: string; sigue: () => boolean; enLinea: () => boolean; almacen?: Almacen; pausa?: number }): Promise<void> {
  const pendientes = pendientesDe(o.areas(), o.usuario, o.version, o.almacen);
  for (const a of pendientes) {
    while (hayEdicion() && o.sigue()) await esperar(1000);
    if (!o.sigue() || !o.enLinea()) return;
    try {
      const { algo } = await ponerAlDiaElArea(a.modulo, a.area, { automatico: true });
      marcarHecha(o.usuario, a.area, o.version, o.almacen);
      if (algo) window.dispatchEvent(new CustomEvent(EVENTO_AREA_AL_DIA, { detail: a.area }));
    } catch (e) {
      if (!(e instanceof ErrorDeAccion)) continue;
      // «invalido»: el módulo no tiene nada que poner al día en esa área; repetirlo en cada arranque no sirve de nada
      if (e.codigo === "invalido") marcarHecha(o.usuario, a.area, o.version, o.almacen);
      else if (["no_disponible", "sin_sesion", "limite"].includes(e.codigo)) return;
    }
    await esperar(o.pausa ?? 400);
  }
}
