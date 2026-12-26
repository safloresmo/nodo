import type { ReactNode } from "react";
import { ErrorDeAccion, type Lectura } from "../lib/api.ts";
import { MENSAJE_DE_TOPE, esTopeDeMinuto } from "../lib/reintento.ts";
import "./ui.css";

/** Esqueleto con la forma de una lista; el texto queda solo para el lector de pantalla. */
export function Cargando({ que }: { que: string }) {
  return (
    <div className="estado cargando" role="status" aria-busy="true">
      <span className="oculto-a-la-vista">Cargando {que}…</span>
      <i />
      <i />
      <i />
    </div>
  );
}

export function ErrorCarga({ que, error, reintentar }: { que: string; error: Error; reintentar: () => void }) {
  const detalle = error instanceof ErrorDeAccion ? error.message : "Ocurrió un error inesperado.";
  // El tope ya se reintentó solo: aquí queda la frase clara, sin «no se pudo cargar».
  if (error instanceof ErrorDeAccion && error.codigo === "limite" && esTopeDeMinuto(detalle)) {
    return (
      <div className="estado" role="alert">
        <p>{MENSAJE_DE_TOPE}</p>
        <button type="button" className="boton" onClick={reintentar}>
          Reintentar
        </button>
      </div>
    );
  }
  // «las llaves» o «tus áreas» piden el verbo en plural
  const verbo = /^(las|los|tus|sus|mis)\s/.test(que) ? "No se pudieron cargar" : "No se pudo cargar";
  return (
    <div className="estado" role="alert">
      {/* El espacio va en el texto: si no, las dos líneas se leen pegadas, «frase.Causa». */}
      <p>
        {verbo} {que}.{" "}
      </p>
      <p>{detalle}</p>
      <button type="button" className="boton" onClick={reintentar}>
        Reintentar
      </button>
    </div>
  );
}

/**
 * Mientras una lectura espera a que se libere el tope. El texto en vivo no lleva el número:
 * si lo llevara, el lector lo anunciaría cada segundo.
 */
export function EsperaDeTope({ segundos, ahora }: { segundos: number; ahora: () => void }) {
  return (
    <div className="estado espera-tope">
      <p aria-live="polite" className="oculto-a-la-vista">
        Hay muchas peticiones a la vez. Reintentando.
      </p>
      <p aria-hidden="true">Hay muchas peticiones a la vez. Reintentando en {segundos} s…</p>
      <button type="button" className="boton" onClick={ahora}>
        Reintentar ahora
      </button>
    </div>
  );
}

export function Vacio({ titulo, children }: { titulo: string; children?: ReactNode }) {
  return (
    <div className="estado">
      <p className="estado-titulo">{titulo}</p>
      {children}
    </div>
  );
}

/** Resuelve carga y error de una lectura; con datos, pinta `children`. */
export function Cargable<T>({ lectura, que, children }: { lectura: Lectura<T>; que: string; children: (datos: T) => ReactNode }) {
  if (lectura.espera != null) return <EsperaDeTope segundos={lectura.espera} ahora={lectura.reintentarAhora ?? lectura.recargar} />;
  if (lectura.error) return <ErrorCarga que={que} error={lectura.error} reintentar={lectura.recargar} />;
  if (lectura.datos === undefined) return <Cargando que={que} />;
  return <>{children(lectura.datos)}</>;
}
