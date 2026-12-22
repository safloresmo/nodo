import { useSyncExternalStore } from "react";
import { PUNTOS } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { DibujoDeIdea } from "./dibujos.tsx";

// Las fotos de regalos solo las ve quien las puso; se piden sin caché larga y se vuelven a pedir cuando cambian.
let revision = 0;
const oyentes = new Set<() => void>();
export const huboCambioDeFoto = () => {
  revision++;
  for (const o of oyentes) o();
};
const suscribir = (o: () => void) => (oyentes.add(o), () => oyentes.delete(o));
const useRevision = () => useSyncExternalStore(suscribir, () => revision, () => 0);
export const direccionDeFoto = (id: string, rev: number) => `/api/regalo-foto/${id}?v=${rev}`;

/** El círculo de una persona: su foto si la puso y, si no, su inicial. Con «ocultar datos» ni foto ni inicial. */
export function Circulo({ id, tono, nombre, foto, tamano = "" }: { id: string; tono: number; nombre: string; foto: boolean; tamano?: "" | "grande" | "enorme" }) {
  const oculto = useOculto();
  const rev = useRevision();
  const inicial = oculto ? "•" : (nombre.match(/[\p{L}\p{N}]/u)?.[0]?.toLocaleUpperCase() ?? "?");
  return (
    <span className={`per t${tono} ${tamano}`} aria-hidden="true">
      {inicial}
      {foto && !oculto && <img src={direccionDeFoto(id, rev)} alt="" loading="lazy" onError={(e) => (e.currentTarget.hidden = true)} />}
    </span>
  );
}

/** La foto de una idea o, sin ella, un regalo dibujado. */
export function FotoDeIdea({ id, nombre, foto, tono }: { id: string; nombre: string; foto: boolean; tono: string }) {
  const oculto = useOculto();
  const rev = useRevision();
  return (
    <div className={`cosa-foto${foto && !oculto ? "" : " dib"}`}>
      {foto && !oculto ? <img src={direccionDeFoto(id, rev)} alt={`Foto de ${nombre}`} loading="lazy" /> : <DibujoDeIdea nombre={nombre} tono={tono} />}
    </div>
  );
}

export const textoOculto = (oculto: boolean, t: string): string => (oculto ? PUNTOS : t);

export { DibujoDeIdea as DibujoDeRegalo } from "./dibujos.tsx";
