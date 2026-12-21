import { useEffect, useState } from "react";
import { pesos } from "../lib/formato.ts";
import { PALABRA, estaOculto, taparImportes, taparKilosEnTexto } from "../lib/oculto.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { DetalleDeAviso } from "../avisos/DetalleDeAviso.tsx";
import { useAreas } from "../marco/areas.tsx";
import type { Renglon } from "./cola.ts";
import { precalentar } from "./precalentar.ts";
import { abrirHoja, alEnviarCola, alVolverALeer, confirmarRenglon, enviarAhora, quitarRenglon, reintentarRenglon, useSinConexion } from "./motor.ts";
import "./sinconexion.css";

const ETIQUETA = { pendiente: "Por enviar", confirmar: "Pide tu confirmación", rechazado: "Rechazado" } as const;

function Fila({ r }: { r: Renglon }) {
  const [seguro, setSeguro] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const corre = async (f: () => Promise<void>) => {
    setOcupado(true);
    try {
      await f();
    } finally {
      setOcupado(false);
    }
  };
  return (
    <li>
      <div className="por-enviar-cab">
        <strong>{taparKilosEnTexto(taparImportes(r.resumen.titulo))}</strong>
        {r.resumen.monto !== undefined && <span>{estaOculto() ? PALABRA : <>{r.resumen.monto < 0 ? "−" : ""}{pesos(Math.abs(r.resumen.monto))}</>}</span>}
      </div>
      <small>
        {ETIQUETA[r.estado]}
        {r.resumen.detalle && ` · ${taparKilosEnTexto(taparImportes(r.resumen.detalle))}`}
      </small>
      {r.mensaje && r.estado !== "pendiente" && <p className={r.estado === "rechazado" ? "error-formulario" : undefined}>{r.mensaje}</p>}
      <div className="acciones-fila">
        {r.estado === "confirmar" && (
          <button type="button" className="boton pri" disabled={ocupado} onClick={() => corre(() => confirmarRenglon(r.id))}>
            Confirmar
          </button>
        )}
        {r.estado === "rechazado" && (
          <button type="button" className="boton" disabled={ocupado} onClick={() => corre(() => reintentarRenglon(r.id))}>
            Reintentar
          </button>
        )}
        <button type="button" className="boton" disabled={ocupado} onClick={() => (seguro ? void corre(() => quitarRenglon(r.id)) : setSeguro(true))} onBlur={() => setSeguro(false)}>
          {seguro ? "¿Descartar?" : "Descartar"}
        </button>
      </div>
    </li>
  );
}

/** Lo que espera a enviarse y lo que el servidor no aceptó, para decidir renglón por renglón. Nada sale de aquí sin que la persona lo descarte. */
function HojaPorEnviar() {
  const e = useSinConexion();
  const hayPendientes = e.renglones.some((r) => r.estado === "pendiente");
  useEffect(() => {
    if (e.hoja && !e.renglones.length) abrirHoja(false);
  }, [e.hoja, e.renglones.length]);
  return (
    <Dialogo abierto={e.hoja && e.renglones.length > 0} onCerrar={() => abrirHoja(false)} titulo="Por enviar">
      <p>Esto está guardado solo en este teléfono y se manda solo cuando haya conexión. Para cerrar sesión, envía o descarta lo que quede.</p>
      <ul className="por-enviar">
        {e.renglones.map((r) => (
          <Fila key={r.id} r={r} />
        ))}
      </ul>
      <div className="acciones">
        <button type="button" className="boton" onClick={() => abrirHoja(false)}>
          Cerrar
        </button>
        {hayPendientes && (
          <button type="button" className="boton pri" disabled={e.enviando} onClick={() => void enviarAhora(true)}>
            {e.enviando ? "Enviando…" : "Enviar ahora"}
          </button>
        )}
      </div>
    </Dialogo>
  );
}

/** El marco lo monta una vez: la hoja, el detalle de un aviso tocado y el aviso de «se envió» con lectura nueva. */
export function SinConexion({ volver }: { volver: () => void }) {
  const avisar = useAviso();
  const { areas } = useAreas();
  useEffect(() => {
    const t = setTimeout(() => void precalentar(areas), 2_000);
    return () => clearTimeout(t);
  }, [areas]);
  useEffect(() => {
    alVolverALeer(volver);
    const quitar = alEnviarCola((n) => {
      avisar(n === 1 ? "Se envió 1 pendiente" : `Se enviaron ${n} pendientes`);
      volver();
    });
    return () => {
      quitar();
      alVolverALeer(null);
    };
  }, [avisar, volver]);
  return (
    <>
      <HojaPorEnviar />
      <DetalleDeAviso />
    </>
  );
}
