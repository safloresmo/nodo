import { useEffect, useRef } from "react";
import { ponerAlDiaLasAreas, versionDeLaApp } from "../editor/alActualizarse.ts";
import { useSesion } from "../sesion/SesionProvider.tsx";
import { verEstado } from "../sinconexion/motor.ts";
import { useAreas } from "./areas.tsx";

/** Sin pantalla: al abrir la app con una versión que esa área aún no vio, la pone al día en segundo plano, una área a la vez y sin avisos. */
export function AlActualizarse() {
  const { sesion } = useSesion();
  const { areas } = useAreas();
  const usuario = sesion.estado === "dentro" ? sesion.yo.usuario : null;
  const areasRef = useRef(areas);
  areasRef.current = areas;
  const usuarioRef = useRef(usuario);
  usuarioRef.current = usuario;
  // una sola pasada por arranque, aunque la lista de áreas se vuelva a leer
  const pasada = useRef<string | null>(null);

  useEffect(() => {
    const version = versionDeLaApp();
    if (!usuario || !version || pasada.current === usuario) return;
    pasada.current = usuario;
    let id: number | undefined;
    // después del primer pintado y cuando el navegador no tiene nada mejor que hacer
    const espera = window.setTimeout(() => {
      const correr = () =>
        void ponerAlDiaLasAreas({ areas: () => areasRef.current, usuario, version, sigue: () => usuarioRef.current === usuario, enLinea: () => navigator.onLine && !verEstado().sinRed });
      if ("requestIdleCallback" in window) id = window.requestIdleCallback(correr, { timeout: 10_000 });
      else correr();
    }, 2000);
    return () => {
      window.clearTimeout(espera);
      if (id !== undefined) window.cancelIdleCallback(id);
    };
  }, [usuario]);
  return null;
}
