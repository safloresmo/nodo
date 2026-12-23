import { FotoDeRegistro } from "../ui/FotoDeRegistro.tsx";
import { type FilaProyecto, tonoDe } from "./logica.ts";
import { Obra } from "./Obra.tsx";

/** La portada de un proyecto: su imagen, o su inicial grande sobre un color que sale del nombre. Del tamaño de la tarjeta, no un icono. */
export function Portada({ p, escribe, proporcion = "17 / 7", version }: { p: FilaProyecto; escribe: boolean; proporcion?: string; version?: number }) {
  if (p.con_portada) {
    return (
      <span className="foto-mini proy-portada">
        <FotoDeRegistro registro={p.proyecto} campo="portada" alt="" version={version ?? p.version} puedeReintentar={escribe} proporcion={proporcion} />
      </span>
    );
  }
  return (
    <span className="proy-portada proy-marcador" style={{ aspectRatio: proporcion, ["--c" as string]: `var(--cat-${tonoDe(p.nombre)})` }} aria-hidden="true">
      <Obra etapa={p.etapa} />
    </span>
  );
}
