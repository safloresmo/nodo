import { type ReactNode, useEffect, useId, useRef } from "react";
import "./ui.css";

/**
 * Ficha modal sobre <dialog>: el navegador da el foco atrapado y Escape. Al cerrarse devuelve el foco
 * a quien la abrió, también si ese botón se volvió a pintar. `clase` añade la de una ficha concreta.
 */
export function Dialogo({ abierto, onCerrar, titulo, clase, area, children }: { abierto: boolean; onCerrar: () => void; titulo: ReactNode; clase?: string; /** El módulo que da acento a la ficha (la ficha vive fuera del área, en la capa superior). */ area?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const idTitulo = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d || !abierto) return;
    const anterior = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    return () => {
      d.close();
      if (anterior?.isConnected) anterior.focus();
    };
  }, [abierto]);
  return (
    <dialog
      ref={ref}
      className={clase ? `ficha ${clase}` : "ficha"}
      data-area={area}
      aria-labelledby={idTitulo}
      onCancel={(e) => {
        e.preventDefault();
        onCerrar();
      }}
      onClick={(e) => e.target === ref.current && onCerrar()}
    >
      {abierto && (
        <>
          <h2 id={idTitulo} className="ficha-titulo">
            {titulo}
          </h2>
          {children}
        </>
      )}
    </dialog>
  );
}

export function Confirmar({ abierto, titulo, texto, accion, ocupado, onConfirmar, onCerrar }: { abierto: boolean; titulo: string; texto: string; accion: string; ocupado?: boolean; onConfirmar: () => void; onCerrar: () => void }) {
  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo={titulo}>
      <p>{texto}</p>
      <div className="acciones">
        <button type="button" className="boton" onClick={onCerrar}>
          Cancelar
        </button>
        <button type="button" className="boton pri" disabled={ocupado} onClick={onConfirmar}>
          {accion}
        </button>
      </div>
    </Dialogo>
  );
}
