import { useLayoutEffect, useRef } from "react";
import { animar } from "../bloques/animar.ts";

let atras = false;
addEventListener("popstate", () => (atras = true));

/** Al cambiar de pantalla el contenido entra con un fundido y un leve desplazamiento; al volver, solo el fundido. */
export function usePantalla(ruta: string) {
  const primera = useRef(true);
  useLayoutEffect(() => {
    if (primera.current) return void (primera.current = false);
    const volvio = atras;
    atras = false;
    animar(document.getElementById("contenido"), [{ opacity: 0, transform: volvio ? "none" : "translateX(14px)" }, { opacity: 1, transform: "none" }], 220);
  }, [ruta]);
}
