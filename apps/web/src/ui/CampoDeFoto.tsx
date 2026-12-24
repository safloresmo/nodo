import { useRef, useState } from "react";
import { reducirFoto, vistaPrevia } from "../lib/fotoDeTicket.ts";
import "./foto.css";

/** Elegir una foto propia (cámara o galería) para guardarla al terminar el formulario. Muestra la vista previa ya reducida. */
export function CampoDeFoto({ etiqueta, archivo, alElegir, actual }: { etiqueta: string; archivo: File | null; alElegir: (f: File | null) => void; actual?: string | null }) {
  const entrada = useRef<HTMLInputElement>(null);
  const [vista, setVista] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function elegir(f: File | undefined) {
    if (!f) return;
    setError(null);
    try {
      setVista(await vistaPrevia(await reducirFoto(f)));
      alElegir(f);
    } catch (x) {
      setError(x instanceof Error ? x.message : "No se pudo abrir esa imagen.");
    }
  }
  const mostrada = vista ?? actual ?? null;
  return (
    <div className="campo-foto">
      <span>{etiqueta}</span>
      <div className="campo-foto-fila">
        {mostrada && <img src={mostrada} alt="Vista previa de la foto" />}
        <button type="button" className="boton" onClick={() => entrada.current?.click()}>
          {mostrada ? "Cambiar foto" : "Elegir una foto"}
        </button>
        {archivo && (
          <button type="button" className="boton" onClick={() => { alElegir(null); setVista(null); if (entrada.current) entrada.current.value = ""; }}>
            Quitar
          </button>
        )}
        <input ref={entrada} type="file" accept="image/*" hidden onChange={(e) => void elegir(e.currentTarget.files?.[0])} />
      </div>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
