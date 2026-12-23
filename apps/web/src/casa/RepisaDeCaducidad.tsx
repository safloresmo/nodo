import { useEffect } from "react";
import { useAccion } from "../lib/api.ts";
import { Frasco } from "./dibujos.tsx";
import { fechaCorta, hoyLocal } from "./fechas.ts";
import "./casa.css";

interface Lectura {
  despensa: { caduca: { registro: string; producto: string; caduca: string; dias: number; nivel: string }[] };
}

const cuando = (dias: number) => (dias < 0 ? `caducó hace ${-dias} ${dias === -1 ? "día" : "días"}` : dias === 0 ? "caduca hoy" : dias === 1 ? "caduca mañana" : `caduca en ${dias} días`);

/** Encima de «Vencimientos y despensa»: una repisa con lo que caduca, el que caduca antes primero y marcado. Avisa por `alSaber` si hay algo, para no repetirlo en la lista de abajo. */
export function RepisaDeCaducidad({ areaId, alSaber }: { areaId: string; alSaber: (hay: boolean) => void }) {
  const lectura = useAccion<Lectura>("casa.resumen_casa", { area: areaId, campos: ["despensa"] });
  const lista = lectura.datos ? [...lectura.datos.despensa.caduca].sort((a, b) => a.dias - b.dias) : null;
  const hay = !!lista?.length;
  useEffect(() => {
    if (lista) alSaber(hay);
  }, [lista, hay, alSaber]);
  if (!lista || !hay) return null;
  const hoy = hoyLocal();
  return (
    <section className="hoja casa-caduca" aria-label="Lo que caduca">
      <h2>
        Por caducar <span className="gris">{lista.length === 1 ? "1 producto" : `${lista.length} productos`}</span>
      </h2>
      <div className="casa-repisa" aria-hidden="true">
        {lista.slice(0, 6).map((x, i) => (
          <figure key={x.registro} data-primero={i === 0 || undefined}>
            <Frasco nivel={Math.max(0.1, Math.min(1, x.dias / 30))} primero={i === 0} />
            <figcaption>{x.producto}</figcaption>
          </figure>
        ))}
      </div>
      <ul className="casa-filas">
        {lista.slice(0, 6).map((x, i) => (
          <li key={x.registro}>
            <span className={i === 0 || x.dias < 0 ? "casa-texto rojo" : "casa-texto"}>
              {x.producto}
              <small>
                {cuando(x.dias)} · {fechaCorta(x.caduca, hoy)}
              </small>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
