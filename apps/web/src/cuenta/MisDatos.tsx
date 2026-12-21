import { Link } from "wouter";
import { BorrarCuenta } from "./BorrarCuenta.tsx";
import { Exportar } from "./Exportar.tsx";

export function MisDatos() {
  return (
    <>
      <p className="gris">
        Qué guarda Nodo de ti, dónde y quién puede verlo está en el <Link href="/privacidad" className="enlace-texto">aviso de privacidad</Link>.
      </p>
      <div className="dos-columnas">
        <div className="columna">
          <Exportar />
        </div>
        <div className="columna">
          <BorrarCuenta />
        </div>
      </div>
    </>
  );
}
