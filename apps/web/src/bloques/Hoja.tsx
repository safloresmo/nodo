import type { BlockData } from "@nodo/blocks";
import type { CSSProperties, ReactNode } from "react";
import { useRegistros } from "../registros/contexto.ts";

/** El botón «Añadir» de los bloques que muestran registros. */
export function BotonAnadir({ coleccion }: { coleccion: string }) {
  const { anadir, escribe } = useRegistros();
  // un bloque que lee un resumen (periodos de pago) no es una colección: no hay qué añadir
  if (!escribe || !coleccion) return null;
  return (
    <button type="button" className="boton" onClick={() => anadir(coleccion)}>
      Añadir
    </button>
  );
}

/** Lo que dice un bloque cuando está bien pero no hay nada que dibujar: por qué, y qué hacer. */
export function Vacio({ texto, coleccion, falta }: { texto: string; coleccion?: string; falta?: string }) {
  return (
    <div className="estado">
      <p>{texto}</p>
      {falta && <p className="pie">{falta}</p>}
      {coleccion && <BotonAnadir coleccion={coleccion} />}
    </div>
  );
}

interface Propiedades {
  datos: BlockData;
  titulo: string;
  indice: number;
  ancho: number;
  ordenMovil: number;
  /** La hoja principal del tablero: oscura y con su cifra en grande. */
  foco?: boolean | undefined;
  /** La hoja amarilla de una nota. */
  nota?: boolean | undefined;
  /** Esta hoja queda detrás de «Más» en el teléfono. */
  plegado?: boolean | undefined;
  /** A la derecha del título: un dato breve o el botón «Añadir». */
  encabezado?: ReactNode;
  children: ReactNode;
}

/** La hoja de un bloque, con los tres estados que comparten todos: sin acceso, error y el contenido. */
export function Hoja({ datos, titulo, indice, ancho, ordenMovil, foco, nota, plegado, encabezado, children }: Propiedades) {
  const estilo = { "--ancho": ancho, "--orden-movil": ordenMovil, "--i": Math.min(indice, 8) } as CSSProperties;
  return (
    <section className={`hoja entra bloque${foco ? " foco" : ""}${nota ? " nota" : ""}${plegado ? " plegado" : ""}`} style={estilo} aria-label={titulo || undefined}>
      {(titulo || (datos.estado === "ok" && encabezado)) && (
        <header>
          <h2 className="titulo-bloque">{titulo}</h2>
          {datos.estado === "ok" && encabezado && <div className="derecha">{encabezado}</div>}
        </header>
      )}
      {datos.estado === "sin_acceso" ? (
        <div className="estado">
          <p>No tienes acceso a los datos de este bloque.</p>
          <p className="pie">Pide acceso a quien administra el espacio.</p>
        </div>
      ) : datos.estado === "error" ? (
        <div className="estado" role="alert">
          <p className="rojo">No se pudo mostrar este bloque.</p>
          <p className="pie">{datos.mensaje}</p>
        </div>
      ) : (
        children
      )}
    </section>
  );
}
