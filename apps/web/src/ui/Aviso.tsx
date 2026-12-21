import { type ReactNode, createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import "./ui.css";

type Avisar = (texto: string, deshacer?: () => void) => void;
const Contexto = createContext<Avisar>(() => {});
const ContextoCerrar = createContext<() => void>(() => {});

const SEGUNDOS = 5;

/**
 * El aviso flotante: dura 5 s y, si trae `deshacer`, ofrece «Deshacer». Se queda montado
 * para salir con la misma transición con la que entra; oculto, no recibe foco (`inert`).
 */
export function AvisoProvider({ children }: { children: ReactNode }) {
  const [aviso, setAviso] = useState<{ texto: string; deshacer?: () => void; ver: boolean }>({ texto: "", ver: false });
  const reloj = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(reloj.current), []);
  const cerrar = useCallback(() => setAviso((a) => ({ ...a, ver: false })), []);
  const emitido = useRef(0);
  const avisar = useCallback<Avisar>(
    (texto, deshacer) => {
      emitido.current = performance.now();
      setAviso({ texto, deshacer, ver: true });
      clearTimeout(reloj.current);
      reloj.current = window.setTimeout(cerrar, SEGUNDOS * 1000);
    },
    [cerrar],
  );
  // un aviso viejo no sigue en otra página; el que se emite justo al navegar (por ejemplo «Se creó el tablero») sí
  const [ruta] = useLocation();
  useEffect(() => {
    if (performance.now() - emitido.current > 300) cerrar();
  }, [ruta, cerrar]);
  return (
    <Contexto.Provider value={avisar}>
      <ContextoCerrar.Provider value={cerrar}>{children}</ContextoCerrar.Provider>
      <div className={`aviso${aviso.ver ? " ver" : ""}`} role="status" aria-live="polite" inert={!aviso.ver}>
        <span>{aviso.texto}</span>
        {aviso.deshacer && (
          <button
            type="button"
            className="boton"
            onClick={() => {
              aviso.deshacer?.();
              cerrar();
            }}
          >
            Deshacer
          </button>
        )}
      </div>
    </Contexto.Provider>
  );
}

export const useAviso = (): Avisar => useContext(Contexto);
/** Cierra ya el aviso que esté a la vista. */
export const useCerrarAviso = (): (() => void) => useContext(ContextoCerrar);
