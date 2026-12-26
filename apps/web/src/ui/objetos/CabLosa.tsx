import type { ReactNode } from "react";
import { type NombreDeObjeto, Objeto } from "./Objeto.tsx";
import "./losa-areas.css";

/** La cabecera de una losa de área: el título a la izquierda y su objeto grande a la derecha. La losa lleva la clase «losa». */
export function CabLosa({ titulo, extra, que, id }: { id?: string; titulo: ReactNode; extra?: ReactNode; que: NombreDeObjeto }) {
  return (
    <div className="losa-cab">
      <h2 id={id}>
        {titulo}
        {extra && <span className="gris">{extra}</span>}
      </h2>
      <Objeto que={que} tamano="grande" />
    </div>
  );
}
