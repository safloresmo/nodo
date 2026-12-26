import { useEffect, useRef, useState } from "react";
import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA } from "../lib/oculto.ts";
import "./rodillo.css";

/** Una cifra que rueda: cada dígito es una columna de 0 a 9 que sube o baja hasta su número; lo demás (signo, coma, punto) se queda quieto.
 * Es solo dibujo (aria-hidden): quien lo use debe dar el texto aparte, por ejemplo en una región aria-live. Con movimiento reducido cambia sin rodar. */
export function Rodillo({ texto }: { texto: string }) {
  const letras = [...texto];
  return (
    <span className="rodillo" aria-hidden="true">
      {letras.map((c, i) =>
        /\d/.test(c) ? (
          // la llave cuenta desde la derecha: al cambiar de largo, cada columna sigue siendo la misma unidad, decena, centena
          <span key={letras.length - i} className="rodillo-col">
            <span className="rodillo-tira" style={{ transform: `translateY(${-Number(c) * 10}%)` }}>
              {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                <span key={d}>{d}</span>
              ))}
            </span>
          </span>
        ) : (
          <span key={letras.length - i} className="rodillo-fijo">
            {c}
          </span>
        ),
      )}
    </span>
  );
}

/** La cifra grande de una losa: la primera vez es texto llano; si luego cambia, rueda desde la anterior hasta la nueva y el lector oye
 * la nueva entera. Oculta (con el ojo) se cambia por los puntos sin rodar. */
export function CifraRodante({ texto }: { texto: string }) {
  const [mostrado, setMostrado] = useState(texto);
  const cambio = useRef(false);
  if (texto !== mostrado) cambio.current = true;
  useEffect(() => {
    if (texto === mostrado) return;
    // dos cuadros: el primero pinta la cifra vieja en columnas, el segundo la mueve a la nueva
    let id = requestAnimationFrame(() => (id = requestAnimationFrame(() => setMostrado(texto))));
    return () => cancelAnimationFrame(id);
  }, [texto, mostrado]);
  if (texto === PALABRA || mostrado === PALABRA) return <Mascara texto={texto} />;
  if (!cambio.current) return <>{texto}</>;
  return (
    <>
      <Rodillo texto={mostrado} />
      <span className="oculto-a-la-vista">{texto}</span>
    </>
  );
}
