import type { CSSProperties } from "react";
import { type Libro, altoDeLomo, anchoDeLomo, claveDeLomo } from "./datos.ts";

/**
 * El librero: un lomo por libro, del ancho de sus páginas. Lo leído lo pinta desde abajo; lo que falta queda en un tono suave. El título va
 * en una etiqueta, así se lee sobre cualquier color. Cada lomo es un botón que abre su hoja. No usa portadas (docs/estudio.md).
 */
export function Librero({ libros, alAbrir }: { libros: Libro[]; alAbrir: (l: Libro) => void }) {
  return (
    <ul className="e-librero" aria-label="Tus libros">
      {libros.map((l) => (
        <li key={l.id} style={{ "--ancho": `${anchoDeLomo(l.paginas)}px` } as CSSProperties}>
          <button
            type="button"
            className={`e-lomo e-${l.estado === "Leído" ? "leido" : l.estado === "Abandonado" ? "dejado" : l.estado === "Leyendo" ? "leyendo" : "porleer"}`}
            style={{ "--color": claveDeLomo(l.color), "--alto": `${altoDeLomo(l.id)}px`, "--leido": `${l.estado === "Leído" ? 100 : l.porcentaje}%` } as CSSProperties}
            onClick={() => alAbrir(l)}
            aria-label={`${l.titulo}${l.autor ? `, de ${l.autor}` : ""}: ${l.estado === "Leído" ? "leído" : `${l.porcentaje}% leído`}`}
          >
            <span className="e-etiqueta">{l.titulo}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
