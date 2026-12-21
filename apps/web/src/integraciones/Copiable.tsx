import { useId } from "react";
import { useAviso } from "../ui/Aviso.tsx";

export function useCopiar() {
  const avisar = useAviso();
  return async (texto: string, listo: string) => {
    try {
      await navigator.clipboard.writeText(texto);
      avisar(listo);
    } catch {
      avisar("No se pudo copiar: selecciónalo y cópialo a mano");
    }
  };
}

/** Un bloque de texto para copiar tal cual (dirección o comando). */
export function Copiable({ etiqueta, texto, listo, largo }: { etiqueta: string; texto: string; listo: string; largo?: boolean }) {
  const copiar = useCopiar();
  const id = useId();
  return (
    <div className="copiable">
      <span className="copiable-etiqueta" id={id}>
        {etiqueta}
      </span>
      <pre tabIndex={0} role="group" aria-labelledby={id} className={largo ? "largo" : undefined}>{texto}</pre>
      <button type="button" className="boton" onClick={() => copiar(texto, listo)} aria-label={`Copiar ${etiqueta.toLowerCase()}`}>
        Copiar
      </button>
    </div>
  );
}
