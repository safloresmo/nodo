import { useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Frasco } from "./dibujos.tsx";
import { Miniatura } from "./Miniatura.tsx";

export interface Existencia {
  registro: string;
  producto: string;
  cantidad: number;
  minimo: number | null;
  foto_de?: { registro: string; version: number } | null;
}

/** La despensa: lo que falta arriba y, plegada, la lista completa; − y + ajustan lo que queda de a uno. */
export function Despensa({ areaId, falta, todos, escribe, pasar, ocupado, alCambiar }: { areaId: string; falta: Existencia[]; todos: Existencia[]; escribe: boolean; pasar: () => void; ocupado: boolean; alCambiar: () => void }) {
  const avisar = useAviso();
  const [ajustando, setAjustando] = useState<string | null>(null);

  async function ajustar(x: Existencia, cambio: number) {
    setAjustando(x.registro);
    try {
      await accion("casa.ajustar_despensa", { area: areaId, producto: x.registro, cambio, motivo: "desde Casa" });
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");
    } finally {
      setAjustando(null);
      alCambiar();
    }
  }
  const fila = (x: Existencia) => (
    <li key={x.registro}>
      {x.foto_de && <Miniatura registro={x.foto_de.registro} version={x.foto_de.version} />}
      <span className="casa-texto despensa-nombre">
        {x.producto}
        <small>{x.cantidad === 0 ? "se acabó" : `quedan ${x.cantidad}`}</small>
      </span>
      {escribe && (
        <span className="despensa-ajuste">
          <button type="button" className="boton despensa-boton" aria-label={`Quitar uno de ${x.producto}`} disabled={x.cantidad === 0 || ajustando !== null} onClick={() => void ajustar(x, -1)}>
            −
          </button>
          <button type="button" className="boton despensa-boton" aria-label={`Sumar uno a ${x.producto}`} disabled={ajustando !== null} onClick={() => void ajustar(x, 1)}>
            +
          </button>
        </span>
      )}
    </li>
  );
  if (!todos.length && !falta.length) return null;
  // el que se acaba antes va primero: lo que ya está bajo su mínimo, luego lo que menos alcanza
  const nivel = (x: Existencia) => x.cantidad / Math.max(1, (x.minimo ?? 1) * 2);
  const repisa = [...todos.length ? todos : falta].sort((a, b) => nivel(a) - nivel(b)).slice(0, 5);
  return (
    <div className="hoja casa-bloque casa-despensa">
      <h2>
        Despensa <span className="gris">{falta.length ? `${falta.length} por acabarse` : "nada por acabarse"}</span>
      </h2>
      <div className="casa-repisa" aria-hidden="true">
        {repisa.map((x, i) => (
          <figure key={x.registro} data-primero={(i === 0 && falta.length > 0) || undefined}>
            <Frasco nivel={nivel(x)} primero={i === 0 && falta.length > 0} />
            <figcaption>{x.producto}</figcaption>
          </figure>
        ))}
      </div>
      {falta.length > 0 && <ul className="casa-filas">{falta.map(fila)}</ul>}
      {escribe && falta.length > 0 && (
        <button type="button" className="boton pri" disabled={ocupado} onClick={pasar}>
          Pasar al súper
        </button>
      )}
      {todos.length > 0 && (
        <details className="despensa-todo">
          <summary>Toda la despensa ({todos.length})</summary>
          <ul className="casa-filas">{todos.map(fila)}</ul>
        </details>
      )}
    </div>
  );
}
