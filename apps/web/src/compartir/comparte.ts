import { useAreas } from "../marco/areas.tsx";
import { useYo } from "../sesion/SesionProvider.tsx";
import { usePendientes } from "./Bandeja.tsx";

const llave = (usuario: string) => `nodo.comparte.${usuario}`;

/** Anota que esta persona ya mandó una invitación, aunque nadie la haya aceptado todavía. */
export function marcarComparte(usuario: string) {
  try {
    localStorage.setItem(llave(usuario), "1");
  } catch {
    // sin almacenamiento: lo de compartir se ve hasta que alguien acepte
  }
}

/**
 * Si algo de compartir tiene sentido para esta persona: ya comparte un espacio o un área,
 * tiene invitaciones por contestar o ya mandó alguna. Si no, esas partes se esconden.
 */
export function useComparte(): boolean {
  const { areas, espacios } = useAreas();
  const yo = useYo();
  const pendientes = usePendientes();
  let mandada = false;
  try {
    mandada = localStorage.getItem(llave(yo.usuario)) === "1";
  } catch {
    // sin almacenamiento
  }
  return mandada || pendientes > 0 || espacios.some((e) => e.tipo === "compartido") || areas.some((a) => a.compartida);
}
