import { useEffect, useRef, useState } from "react";

/** Cocinar: un paso a la vez, a pantalla completa y con letra grande; la pantalla no se apaga mientras se cocina. */
export function Cocinar({ nombre, pasos, ingredientes, cerrar }: { nombre: string; pasos: string[]; ingredientes: string[]; cerrar: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [n, setN] = useState(0);
  const [verIngredientes, setVer] = useState(false);
  const ultimo = n === pasos.length - 1;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const anterior = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    return () => {
      d.close();
      if (anterior?.isConnected) anterior.focus();
    };
  }, []);

  // sin soporte, o si se niega, no pasa nada
  useEffect(() => {
    let vivo = true;
    let candado: WakeLockSentinel | null = null;
    const pedir = () =>
      navigator.wakeLock
        ?.request("screen")
        .then((l) => (vivo ? (candado = l) : void l.release().catch(() => {})))
        .catch(() => {});
    void pedir();
    const alVolver = () => document.visibilityState === "visible" && void pedir();
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      vivo = false;
      document.removeEventListener("visibilitychange", alVolver);
      void candado?.release().catch(() => {});
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="rec-cocinar"
      aria-label={`Cocinar: ${nombre}`}
      onCancel={(e) => {
        e.preventDefault();
        cerrar();
      }}
    >
      <div className="rec-cocinar-barra">
        <p className="rec-cocinar-nombre">{nombre}</p>
        <button type="button" className="boton" onClick={cerrar}>
          Cerrar
        </button>
      </div>
      {verIngredientes ? (
        <section className="rec-cocinar-cuerpo" aria-label="Ingredientes">
          <h2>Ingredientes</h2>
          <ul className="rec-cocinar-ings">
            {ingredientes.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ul>
        </section>
      ) : (
        <section className="rec-cocinar-cuerpo">
          <h2 aria-live="polite">
            Paso {n + 1} de {pasos.length}
          </h2>
          <p className="rec-cocinar-paso">{pasos[n]}</p>
        </section>
      )}
      <div className="rec-cocinar-pie">
        <button type="button" className="boton" aria-expanded={verIngredientes} onClick={() => setVer((v) => !v)}>
          {verIngredientes ? "Volver al paso" : "Ver ingredientes"}
        </button>
        <div className="rec-cocinar-nav">
          <button type="button" className="boton" disabled={n === 0} onClick={() => (setVer(false), setN(n - 1))}>
            Anterior
          </button>
          <button type="button" className="boton pri" onClick={() => (ultimo ? cerrar() : (setVer(false), setN(n + 1)))}>
            {ultimo ? "Terminar" : "Siguiente"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
