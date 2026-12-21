import { type FormEvent, useState } from "react";
import { ErrorDeAccion } from "../lib/api.ts";
import { Campo } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import "../paginas/archivadas.css";
import "./integraciones.css";

/** Confirmación fuerte de eliminar: qué se borra, qué se conserva y el nombre escrito a mano. `onConfirmar` lanza si algo falla. */
export function EliminarFuerte({ abierto, nombre, titulo, borra, conserva, boton, onCerrar, onConfirmar }: { abierto: boolean; nombre: string; titulo: string; borra: string[]; conserva: string[]; boton: string; onCerrar: () => void; onConfirmar: () => Promise<void> }) {
  const [escrito, setEscrito] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const igual = escrito.trim().toLowerCase() === nombre.trim().toLowerCase();

  const cerrar = () => {
    setEscrito("");
    setError(null);
    onCerrar();
  };
  async function eliminar(ev: FormEvent) {
    ev.preventDefault();
    if (!igual) return;
    setOcupado(true);
    setError(null);
    try {
      await onConfirmar();
      setEscrito("");
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo eliminar.");
    }
    setOcupado(false);
  }

  return (
    <Dialogo abierto={abierto} onCerrar={cerrar} titulo={titulo} clase="eliminar-area">
      <form onSubmit={eliminar} noValidate>
        <p className="advertencia">No se puede deshacer.</p>
        <h3 className="sub-eliminar">Se borra</h3>
        <ul className="consecuencias">
          {borra.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <h3 className="sub-eliminar">Se conserva</h3>
        <ul className="consecuencias">
          {conserva.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <Campo etiqueta={`Escribe «${nombre}» para confirmar`} value={escrito} onChange={(e) => setEscrito(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={200} error={error} />
        <div className="acciones">
          {!igual && (
            <p className="porque" id="porque-eliminar">
              El botón se enciende al escribir el nombre exacto.
            </p>
          )}
          <button type="button" className="boton" onClick={cerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton peligro" disabled={ocupado || !igual} aria-describedby={igual ? undefined : "porque-eliminar"}>
            {boton}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}
