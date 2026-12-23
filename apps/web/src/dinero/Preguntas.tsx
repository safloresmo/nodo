import { type ReactNode, useEffect, useState } from "react";
import { type ErrorDeAccion, atenderPreguntas } from "../lib/api.ts";
import { montoTexto, pesos } from "../lib/formato.ts";
import { Dialogo } from "../ui/Dialogo.tsx";
import "./dinero.css";

// Lo que el servidor pregunta antes de escribir en los dos lados de un gasto: qué hacer con el otro al quitar uno, y la confirmación de lo
// que mueve $5,000 o más en Finanzas. Se contesta aquí, una vez para todas las pantallas, y la acción se repite con la respuesta.

interface Ligado { area: string; modulo: string; concepto: string; monto: string; moneda: string }
type Pregunta = { clase: "ligado"; ligado: Ligado } | { clase: "monto"; monto: number; confirmacion: string };

function preguntaDe(e: ErrorDeAccion): Pregunta | null {
  const d = e.detalle as { ligado?: Ligado; conexion?: boolean; confirmacion?: string; monto?: number } | undefined;
  if (d?.ligado) return { clase: "ligado", ligado: d.ligado };
  if (d?.conexion && d.confirmacion) return { clase: "monto", monto: d.monto ?? 0, confirmacion: d.confirmacion };
  return null;
}

export function PreguntasDeDinero(): ReactNode {
  const [abierta, setAbierta] = useState<{ p: Pregunta; responder: (r: Record<string, unknown> | null) => void } | null>(null);
  useEffect(
    () =>
      atenderPreguntas((e) => {
        const p = preguntaDe(e);
        return p && new Promise((resolver) => setAbierta({ p, responder: (r) => (setAbierta(null), resolver(r)) }));
      }),
    [],
  );
  if (!abierta) return null;
  const { p, responder } = abierta;
  if (p.clase === "monto") {
    return (
      <Dialogo abierto onCerrar={() => responder(null)} titulo="Confirma el gasto" area="finanzas">
        <p>{`Son ${pesos(p.monto)} en Finanzas. ¿Lo anoto?`}</p>
        <div className="acciones">
          <button type="button" className="boton" onClick={() => responder(null)}>
            Cancelar
          </button>
          <button type="button" className="boton pri" onClick={() => responder({ confirmacion: p.confirmacion })}>
            Sí, anotar
          </button>
        </div>
      </Dialogo>
    );
  }
  const l = p.ligado;
  return (
    <Dialogo abierto onCerrar={() => responder(null)} titulo={`También está en ${l.area}`} clase="cx-pregunta" area={l.modulo}>
      <p>{`«${l.concepto}», ${montoTexto(l.monto, l.moneda)}. ¿Lo quito también de ahí?`}</p>
      <div className="acciones">
        <button type="button" className="boton" onClick={() => responder(null)}>
          Cancelar
        </button>
        <button type="button" className="boton" onClick={() => responder({ ligado: "solo_este" })}>
          Solo de aquí
        </button>
        <button type="button" className="boton pri" onClick={() => responder({ ligado: "los_dos" })}>
          De los dos
        </button>
      </div>
    </Dialogo>
  );
}
