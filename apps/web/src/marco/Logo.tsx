import { useEffect, useState } from "react";

let dibujado = false;

/** La marca de docs/diseno/logo/nodo.svg, en el color del texto. Se dibuja sola una vez, al abrir la aplicación. */
export function Logo() {
  const [alAbrir] = useState(!dibujado);
  useEffect(() => void (dibujado = true), []);
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={alAbrir ? "logo-se-dibuja" : undefined}>
      <g transform="translate(-1.5 -2)">
        <path d="M18 52V16M18 30a14 14 0 0 1 28 0v18" pathLength={1} fill="none" stroke="currentColor" strokeWidth="9" strokeLinecap="round" />
        <circle cx="46" cy="49.5" r="7.5" fill="currentColor" />
      </g>
    </svg>
  );
}
