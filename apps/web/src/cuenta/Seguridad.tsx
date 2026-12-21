import { Contrasena } from "./Contrasena.tsx";
import { DosPasos } from "./DosPasos.tsx";
import { Passkeys } from "./Passkeys.tsx";
import { Sesiones } from "./Sesiones.tsx";

export function Seguridad() {
  return (
    <div className="dos-columnas">
      <div className="columna">
        <Contrasena />
        <DosPasos />
      </div>
      <div className="columna">
        <Passkeys />
        <Sesiones />
      </div>
    </div>
  );
}
