import { avisoAbierto } from "../avisos/detalle.ts";
import { anunciarVersion } from "./motor.ts";
import { hayAlgoSinGuardar } from "./sinGuardar.ts";

/**
 * Registra el trabajador de servicio (solo compilado). Una versión nueva se instala y espera: la franja dice
 * «Hay una versión nueva» y la recarga ocurre cuando la persona toca «Actualizar» o, sin nada escrito a medias,
 * al salir de la aplicación. Nunca recarga una pantalla con un formulario a medias.
 */
export function registrarTrabajador(): void {
  if (!("serviceWorker" in navigator) || !import.meta.env.PROD) return;
  const sw = navigator.serviceWorker;
  // la primera instalación toma el control sin que haya nada que recargar
  let habiaControl = !!sw.controller;
  let recargando = false;

  sw.addEventListener("controllerchange", () => {
    if (!habiaControl) {
      habiaControl = true; // desde aquí, el siguiente cambio ya es una versión nueva
      return;
    }
    if (recargando) return;
    // otra pestaña con algo escrito no se recarga sola: sigue con su versión hasta que se cierre o la persona la recargue
    if (hayAlgoSinGuardar()) return;
    recargando = true;
    location.reload();
  });
  sw.addEventListener("message", (e: MessageEvent) => {
    if (e.data?.tipo === "aviso") avisoAbierto(typeof e.data.ruta === "string" ? e.data.ruta : "/");
  });

  void sw.register("/sw.js", { scope: "/", updateViaCache: "none" }).then((reg) => {
    const esperar = (w: ServiceWorker) => {
      const activar = () => w.postMessage({ tipo: "activar" });
      anunciarVersion(activar);
      // al salir de la aplicación con todo guardado, se aplica sin molestar
      document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && !hayAlgoSinGuardar() && activar(), { once: true });
    };
    if (reg.waiting && sw.controller) esperar(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const w = reg.installing;
      w?.addEventListener("statechange", () => w.state === "installed" && sw.controller && esperar(w));
    });
    const buscar = () => void reg.update().catch(() => {});
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && buscar());
    setInterval(buscar, 3_600_000);
  });
}
