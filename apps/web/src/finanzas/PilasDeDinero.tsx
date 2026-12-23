import type { CSSProperties } from "react";
import { pesosEnteros } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useOculto } from "../lib/useOculto.ts";
import "./pilas.css";

export interface Pila {
  id: string;
  nombre: string;
  /** Lo que se puso, en centavos. */
  base: number;
  /** Lo que ganó (o perdió, si es negativo), en centavos; null si no se sabe. */
  extra: number | null;
}

/** Una pila por cuenta con dos capas: lo que pusiste y lo que ganó. Lo perdido se ve como una franja rayada dentro de lo puesto. */
export function PilasDeDinero({ pilas, capaBase, capaExtra, etiqueta }: { pilas: Pila[]; capaBase: string; capaExtra: string; etiqueta: string }) {
  const oculto = useOculto();
  const tope = Math.max(1, ...pilas.map((p) => p.base + Math.max(p.extra ?? 0, 0)));
  const pct = (v: number) => (oculto ? 0 : Math.max(v > 0 ? 3 : 0, (v / tope) * 100));
  return (
    <div className="pil" role="group" aria-label={etiqueta}>
      <ul className="pil-columnas" style={{ "--n": pilas.length } as CSSProperties}>
        {pilas.map((p) => {
          const gana = p.extra !== null && p.extra > 0 ? p.extra : 0;
          const pierde = p.extra !== null && p.extra < 0 ? Math.min(-p.extra, p.base) : 0;
          return (
            <li key={p.id}>
              <div className="pil-tubo" aria-hidden="true">
                {oculto ? (
                  <>
                    <i className="base" style={{ height: "55%" }} />
                    <i className="gana" style={{ height: "25%" }} />
                  </>
                ) : (
                  <>
                    <i className="base" style={{ height: `${pct(p.base - pierde)}%` }} />
                    {gana > 0 && <i className="gana" style={{ height: `${pct(gana)}%` }} />}
                    {pierde > 0 && <i className="pierde" style={{ height: `${pct(pierde)}%` }} />}
                  </>
                )}
              </div>
              <span className="pil-nombre">{p.nombre}</span>
              <small>
                Pusiste <Mascara texto={pesosEnteros(p.base)} />
              </small>
              <small className={p.extra !== null && p.extra < 0 ? "neg" : undefined}>
                {p.extra === null ? "sin valor anotado" : <>{p.extra < 0 ? "Perdió" : "Ganó"} <Mascara texto={pesosEnteros(Math.abs(p.extra))} /></>}
              </small>
            </li>
          );
        })}
      </ul>
      <p className="pil-leyenda" aria-hidden="true">
        <span><i className="base" /> {capaBase}</span>
        <span><i className="gana" /> {capaExtra}</span>
        <span><i className="pierde" /> Lo perdido</span>
      </p>
    </div>
  );
}
