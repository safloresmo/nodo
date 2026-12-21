import { useEffect, useState } from "react";
import { useAviso } from "../ui/Aviso.tsx";
import { abrirHoja, actualizarVersion, renovar, useSinConexion } from "./motor.ts";
import { hace } from "./lecturas.ts";
import { NOVEDADES, hayNovedadSinVer, leerVistas, totalDePuntos } from "../novedades.ts";
import { CLAVE_NOVEDADES, NovedadesDialogo } from "../NovedadesDialogo.tsx";
import "./sinconexion.css";

/** Lo que la persona debe saber sin buscarlo: sin red, datos guardados, envíos pendientes y una versión nueva. */
export function FranjaSinConexion() {
  const e = useSinConexion();
  const avisar = useAviso();
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const [verNovedades, setVerNovedades] = useState(false);
  const [aviso, setAviso] = useState(() => hayNovedadSinVer(NOVEDADES, leerVistas(NOVEDADES, localStorage.getItem(CLAVE_NOVEDADES))));
  useEffect(() => {
    // la primera vez se anota en cuanto se muestra, para que el aviso no vuelva
    if (localStorage.getItem(CLAVE_NOVEDADES) === null) localStorage.setItem(CLAVE_NOVEDADES, String(totalDePuntos(NOVEDADES)));
  }, []);
  function marcarVistas() {
    localStorage.setItem(CLAVE_NOVEDADES, String(totalDePuntos(NOVEDADES)));
    setAviso(false);
  }
  const porEnviar = e.renglones.filter((r) => r.estado === "pendiente").length;
  const decidir = e.renglones.length - porEnviar;
  const edad = e.datosDe === null ? "" : hace(ahora - e.datosDe);
  const actualizando = !e.sinRed && e.datosDe === null && e.actualizandoDe !== null;
  if (!e.sinRed && e.datosDe === null && !actualizando && !e.renglones.length && !e.versionNueva && !aviso) return null;

  return (
    <div className="franja" role="status">
      {e.sinRed && <p className="franja-fila"><span>Sin conexión{edad && ` · datos de ${edad}`}</span></p>}
      {actualizando && <p className="franja-fila"><span>Actualizando · datos de {hace(ahora - e.actualizandoDe!)}</span></p>}
      {!e.sinRed && e.datosDe !== null && (
        <p className="franja-fila">
          <span>Estos datos son de {edad}.</span>
          <button type="button" className="boton" onClick={() => renovar() || avisar("Termina lo que estás escribiendo y vuelve a tocar «Actualizar».")}>
            Actualizar
          </button>
        </p>
      )}
      {e.renglones.length > 0 && (
        <p className="franja-fila">
          <span>
            {porEnviar > 0 && `Por enviar: ${porEnviar}`}
            {porEnviar > 0 && decidir > 0 && " · "}
            {decidir > 0 && (decidir === 1 ? "1 necesita tu decisión" : `${decidir} necesitan tu decisión`)}
          </span>
          <button type="button" className="boton" onClick={() => abrirHoja(true)} aria-haspopup="dialog">
            Ver
          </button>
        </p>
      )}
      {e.versionNueva && (
        <p className="franja-fila">
          <span>
            Hay una versión nueva.{" "}
            <button type="button" className="enlace" onClick={() => setVerNovedades(true)} aria-haspopup="dialog">
              Qué hay de nuevo
            </button>
          </span>
          <button type="button" className="boton pri" onClick={() => actualizarVersion() || avisar("Termina lo que estás escribiendo y vuelve a tocar «Actualizar».")}>
            Actualizar
          </button>
        </p>
      )}
      {aviso && !e.versionNueva && (
        <p className="franja-fila">
          <span>
            Nodo se actualizó ·{" "}
            <button type="button" className="enlace" onClick={() => setVerNovedades(true)} aria-haspopup="dialog">
              Qué hay de nuevo
            </button>
          </span>
          <button type="button" className="boton" onClick={marcarVistas}>
            Cerrar
          </button>
        </p>
      )}
      {verNovedades && (
        <NovedadesDialogo
          abierto
          deLaNueva={e.versionNueva}
          onCerrar={() => {
            setVerNovedades(false);
            setAviso(false);
          }}
        />
      )}
    </div>
  );
}
