import { ErrorDeAccion, accion } from "../lib/api.ts";

/** Qué acción pone al día los tableros de cada módulo; los demás usan la de la plantilla. Proyectos y Casa suman antes sus campos nuevos. */
const PROPIA: Record<string, string> = { salud: "salud.actualizar_salud", finanzas: "finanzas.actualizar_area", trabajo: "trabajo.actualizar_trabajo", impuestos: "impuestos.actualizar_impuestos", auto: "auto.actualizar_auto", mascotas: "mascotas.actualizar_mascotas", estudio: "estudio.actualizar_estudio", ver: "ver.actualizar_ver" };
const ANTES: Record<string, string> = { proyectos: "proyectos.actualizar_proyectos", casa: "casa.actualizar_casa" };

type Resultado = { tableros_cambiados?: string[]; reemplazados?: string[]; anadidos?: string[]; creadas?: string[]; campos_anadidos?: Record<string, string[]> };

/** Los tableros que cambió una respuesta, sea cual sea la acción. */
const contar = (r: Resultado): number => (r.reemplazados || r.anadidos ? (r.reemplazados?.length ?? 0) + (r.anadidos?.length ?? 0) : (r.tableros_cambiados ?? []).length);

/**
 * Pone al día un área con lo del módulo: lo que falta se añade y los tableros sin editar se reemplazan. La usan el botón del menú del área
 * (que además deja el tablero nuevo aparte si editaste el tuyo) y la puesta al día automática (`automatico`: lo editado o archivado se respeta).
 * `tableros` es lo que cambió en los tableros; `algo`, si cambió cualquier cosa.
 */
export async function ponerAlDiaElArea(modulo: string, area: string, { automatico = false }: { automatico?: boolean } = {}): Promise<{ tableros: number; algo: boolean }> {
  const extra = automatico ? { automatico: true } : {};
  const de = automatico ? "puesta al día al actualizarse la app" : null;
  let algo = false;
  const antes = ANTES[modulo];
  if (antes) {
    const r = await accion<Resultado>(antes, { area, motivo: de ?? "área puesta al día desde la web", ...extra });
    algo = contar(r) > 0 || (r.creadas?.length ?? 0) > 0 || Object.keys(r.campos_anadidos ?? {}).length > 0;
  }
  const entrada = { area, motivo: de ?? "tableros puestos al día desde la web", ...extra };
  // Viajes: el área del módulo se pone al día con su acción; la de la plantilla de antes (responde «invalido») sigue por la general
  const r = await (modulo === "viajes"
    ? accion<Resultado>("viajes.actualizar_viajes", entrada).catch((e) => {
        if (e instanceof ErrorDeAccion && e.codigo === "invalido") return accion<Resultado>("nucleo.actualizar_tableros_de_plantilla", entrada);
        throw e;
      })
    : modulo === "estudio"
      ? // el área de la plantilla de antes no tiene tableros que poner al día hasta que se active el librero
        accion<Resultado>("estudio.actualizar_estudio", entrada).catch((e) => {
          if (e instanceof ErrorDeAccion && e.codigo === "invalido") return {} as Resultado;
          throw e;
        })
    : accion<Resultado>(PROPIA[modulo] ?? "nucleo.actualizar_tableros_de_plantilla", entrada));
  const tableros = contar(r);
  return { tableros, algo: algo || tableros > 0 || (r.creadas?.length ?? 0) > 0 || Object.keys(r.campos_anadidos ?? {}).length > 0 };
}
