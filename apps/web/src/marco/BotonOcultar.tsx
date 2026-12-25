import { useState } from "react";
import { createPortal } from "react-dom";
import { avisoPendiente, estaOculto, marcarAviso, ponerOculto } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";

const px = (puntos: readonly (readonly [number, number])[]) => puntos.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("");

const OJO = px([
  [10, 9], [11, 9], [12, 9], [13, 9],
  [8, 10], [9, 10], [14, 10], [15, 10],
  [7, 11], [16, 11],
  [6, 12], [17, 12],
  [7, 13], [16, 13],
  [8, 14], [9, 14], [14, 14], [15, 14],
  [10, 15], [11, 15], [12, 15], [13, 15],
  [11, 11], [12, 11],
  [10, 12], [11, 12], [12, 12], [13, 12],
  [11, 13], [12, 13],
]);

const TACHE = px([
  [16, 6], [15, 7], [14, 8], [13, 9], [12, 10], [11, 11], [10, 12], [9, 13], [8, 14], [7, 15], [6, 16],
  [17, 6], [16, 7], [15, 8], [14, 9], [13, 10], [12, 11], [11, 12], [10, 13], [9, 14], [8, 15], [7, 16],
]);

const NOTA_ABIERTA = "nodo:nota-ocultar-abierta";

/** Tapa o muestra el dinero y las medidas de esta pantalla. No cambia lo que se guarda. */
export function BotonOcultar() {
  const oculto = useOculto();
  // la nota abierta vive en la sesión: si la barra se vuelve a dibujar justo después del toque, no se pierde
  const [aviso, ponerAviso] = useState(() => sessionStorage.getItem(NOTA_ABIERTA) === "1");
  function setAviso(abierta: boolean) {
    if (abierta) sessionStorage.setItem(NOTA_ABIERTA, "1");
    else sessionStorage.removeItem(NOTA_ABIERTA);
    ponerAviso(abierta);
  }
  function alternar() {
    const siguiente = !estaOculto();
    ponerOculto(siguiente);
    if (siguiente && avisoPendiente()) {
      marcarAviso();
      setAviso(true);
    }
  }
  return (
    <>
      <button type="button" className="ocultar" aria-pressed={oculto} aria-label={oculto ? "Mostrar datos sensibles" : "Ocultar datos sensibles"} onClick={alternar}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d={OJO} />
          <path className="tachar" d={TACHE} />
        </svg>
      </button>
      {aviso &&
        createPortal(
          <p className="aviso-oculto" role="status">
            Solo se ocultan en esta pantalla. No cambia lo que se guarda ni lo que se envía.
            <button type="button" className="boton" onClick={() => setAviso(false)}>
              Entendido
            </button>
          </p>,
          document.body,
        )}
    </>
  );
}
