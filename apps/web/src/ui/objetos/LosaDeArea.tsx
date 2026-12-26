import type { ReactNode } from "react";
import { Link } from "wouter";
import { CifraRodante } from "../Rodillo.tsx";
import { Objeto } from "./Objeto.tsx";
import type { NombreDeObjeto } from "./nombres.ts";

export interface FilaDeLosa {
  clave?: string;
  texto: ReactNode;
  valor?: ReactNode;
  /** Con enlace o con acción, toda la fila se toca y lleva «›». */
  href?: string;
  alTocar?: () => void;
}

/** La losa de la portada de un área: su objeto, una cifra grande, la acción y, abajo, lo demás en filas. Va con la clase `estilo-losa` en la página. */
export function LosaDeArea({
  objeto,
  titulo,
  rotulo,
  cifra,
  unidad,
  frase,
  acciones,
  filas,
  hijos,
  etiqueta,
  tag: Etiqueta = "section",
  clase,
  h1,
}: {
  objeto: NombreDeObjeto;
  titulo: ReactNode;
  /** Lo que va sobre el título, en chico («Tu próximo viaje»). */
  rotulo?: string;
  cifra?: string;
  unidad?: string;
  frase?: ReactNode;
  acciones?: ReactNode;
  filas?: FilaDeLosa[];
  hijos?: ReactNode;
  etiqueta?: string;
  tag?: "section" | "article";
  clase?: string;
  /** El título es el de la página. */
  h1?: boolean;
}) {
  const Titulo = h1 ? "h1" : "h2";
  return (
    <Etiqueta className={`hoja pat losa-area${filas && filas.length > 0 ? "" : " losa-sola"}${clase ? ` ${clase}` : ""}`} aria-label={etiqueta}>
      <div className="losa-texto">
        <div className="pat-cab">
          <div className="losa-cab-texto">
            {rotulo && <p className="losa-rotulo">{rotulo}</p>}
            <Titulo className="pat-titulo">{titulo}</Titulo>
          </div>
          <Objeto que={objeto} tamano="grande" />
        </div>
        {cifra !== undefined && (
          <p className="losa-cifra">
            <span className="num">
              <CifraRodante texto={cifra} />
            </span>
            {unidad && <small>{unidad}</small>}
          </p>
        )}
        {frase && <p className="losa-frase">{frase}</p>}
        {acciones && <div className="losa-acciones">{acciones}</div>}
        {hijos}
      </div>
      {filas && filas.length > 0 && (
        <ul className="losa-filas">
          {filas.map((f, i) => {
            const dentro = (
              <>
                <span className="losa-fila-texto">{f.texto}</span>
                {f.valor !== undefined && <span className="losa-fila-valor">{f.valor}</span>}
                {(f.href || f.alTocar) && <span className="losa-fila-ir" aria-hidden="true">›</span>}
              </>
            );
            return (
              <li key={f.clave ?? i}>
                {f.href ? (
                  <Link href={f.href} className="losa-fila">
                    {dentro}
                  </Link>
                ) : f.alTocar ? (
                  <button type="button" className="losa-fila" onClick={f.alTocar}>
                    {dentro}
                  </button>
                ) : (
                  <div className="losa-fila">{dentro}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Etiqueta>
  );
}
