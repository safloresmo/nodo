import { type FormEvent, useEffect, useRef, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";

/** Pide solo el nombre: el tablero nace sin bloques y se llena después. */
export function CrearTablero({ areaId, alCrear, alCerrar }: { areaId: string; alCrear: (tablero: string) => void; alCerrar: () => void }) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [nombre, setNombre] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    const d = dialogo.current!;
    const anterior = document.activeElement as HTMLElement | null;
    d.showModal();
    return () => {
      d.close();
      if (anterior?.isConnected) anterior.focus();
    };
  }, []);

  async function crear(ev: FormEvent) {
    ev.preventDefault();
    if (!nombre.trim()) return setError("Escribe un nombre para el tablero.");
    setEnviando(true);
    setError(null);
    try {
      const r = await accion<{ tablero: string }>("nucleo.crear_tablero", { area: areaId, nombre: nombre.trim(), definicion: { bloques: [] }, motivo: "creado desde la web" });
      alCrear(r.tablero);
    } catch (e) {
      setEnviando(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo crear el tablero.");
    }
  }

  return (
    <dialog ref={dialogo} className="ficha ficha-registro" aria-labelledby="titulo-nuevo-tablero" onClose={() => !dialogo.current?.open && alCerrar()} onClick={(e) => e.target === dialogo.current && dialogo.current.close()}>
      <h2 id="titulo-nuevo-tablero" className="titulo-ficha">
        Crear tablero
      </h2>
      <form onSubmit={crear} noValidate>
        <label className={`campo${error ? " con-error" : ""}`}>
          <span>Nombre</span>
          <input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={80} autoComplete="off" aria-invalid={error ? true : undefined} aria-describedby="nombre-tablero-nota" />
          <small id="nombre-tablero-nota">{error ?? "Por ejemplo, «Hoy» o «Resumen»."}</small>
        </label>
        <div className="acciones">
          <button type="button" className="boton" onClick={() => dialogo.current?.close()}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={enviando}>
            {enviando ? "Creando…" : "Crear"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
