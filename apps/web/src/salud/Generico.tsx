import { useState } from "react";
import { consultar } from "../lib/consulta.ts";

interface Medicina {
  generico: string;
  clases: string[];
}

/** Sugiere el nombre genérico y la clase de una medicina por su nombre (RxNorm, de EE. UU.); solo informa, quien decide es la persona. */
export function SugerirGenerico({ nombre, alAnotar }: { nombre: string; alAnotar: (linea: string) => void }) {
  const [buscando, setBuscando] = useState(false);
  const [dato, setDato] = useState<Medicina | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const limpio = nombre.replace(/\d+([.,]\d+)?\s*(mg|mcg|g|ml|ui)\b/gi, "").trim();
  async function buscar() {
    setBuscando(true);
    setMensaje(null);
    setDato(null);
    const r = await consultar<Medicina>("medicina", { nombre: limpio });
    setBuscando(false);
    if (!r.ok) return setMensaje(r.error);
    if (!r.datos) return setMensaje("No encontré ese nombre. Puede que aquí se llame distinto.");
    setDato(r.datos);
  }
  if (limpio.length < 3) return null;
  const linea = dato ? `Genérico (EE. UU.): ${dato.generico}${dato.clases.length ? `. Clase: ${dato.clases.join(", ")}` : ""}` : "";
  return (
    <div className="medicina-generico">
      <button type="button" className="boton" disabled={buscando} onClick={() => void buscar()}>
        {buscando ? "Buscando…" : "¿Cuál es su genérico?"}
      </button>
      {mensaje && (
        <small className="gris" role="status">
          {mensaje}
        </small>
      )}
      {dato && (
        <p role="status">
          <b>{dato.generico}</b>
          {dato.clases.length > 0 && <small className="gris"> · {dato.clases.join(", ")}</small>}{" "}
          <button type="button" className="boton" onClick={() => alAnotar(linea)}>
            Anotar en la nota
          </button>
          <small className="gris">Nombre en inglés, del catálogo de EE. UU.; no es consejo médico. Este producto usa datos públicos de la Biblioteca Nacional de Medicina de EE. UU. (NLM); la NLM no responde por el producto ni lo recomienda.</small>
        </p>
      )}
    </div>
  );
}
