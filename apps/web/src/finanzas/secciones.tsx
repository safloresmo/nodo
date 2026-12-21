import type { BlockData, DashboardDef } from "@nodo/blocks";
import type { ReactNode } from "react";
import { SinInversiones } from "./SinInversiones.tsx";

/** Un tramo de un tablero con un título y, si no tiene datos, una frase que dice por qué y cómo empezar en lugar de sus bloques. */
export interface Seccion {
  /** Los bloques de la sección son los que su id empieza así. */
  prefijo: string;
  titulo: string | null;
  vacia: (datos: Record<string, BlockData>) => boolean;
  vacio: ReactNode;
  /** Bloques que siguen a la vista aunque la sección esté vacía: por ahí se empieza. */
  conservar?: string[];
}

const total = (d: BlockData | undefined) => (d?.estado === "ok" && d.tipo === "lista" ? d.total : null);

/** El tablero «Inversiones» junta lo que rinde con tasa, las inversiones y el retiro: se reconoce por su cifra principal. */
export const esTableroUnido = (def: DashboardDef) => def.bloques.some((b) => b.id === "crec-valor");

export function seccionesDeInversiones(areaId: string): Seccion[] {
  const sinNada = (datos: Record<string, BlockData>) => [vacioDeRendimiento, vacioDeInversiones, vacioDeRetiro].every((f) => f(datos));
  return [
    // lo que crece, arriba: sin ninguna de las tres partes no hay nada que sumar
    { prefijo: "crec-", titulo: null, vacia: sinNada, vacio: null },
    {
      prefijo: "rend-",
      titulo: "Con rendimiento",
      vacia: vacioDeRendimiento,
      conservar: ["rend-cuentas"],
      vacio: (
        <div className="estado vacio-area vacio-ancho">
          <div>
            <p className="vacio-titulo">Todavía ninguna cuenta rinde con tasa.</p>
            <p>Aquí se estima cuánto rinde cada mes una cuenta de ahorro con tasa.</p>
          </div>
          <div>
            <p>Toca abajo la cuenta que rinde y anota su tasa.</p>
          </div>
        </div>
      ),
    },
    { prefijo: "inv-", titulo: "Inversiones", vacia: vacioDeInversiones, vacio: <SinInversiones areaId={areaId} /> },
    {
      prefijo: "retiro-",
      titulo: "Retiro",
      vacia: vacioDeRetiro,
      conservar: ["retiro-cuentas"],
      vacio: (
        <div className="estado vacio-area vacio-ancho">
          <div>
            <p className="vacio-titulo">Todavía no tienes cuenta de retiro.</p>
            <p>Aquí se ve lo que aportaste a tu Afore o PPR y lo que vale hoy, siempre estimado. Sin una cuenta no hay nada que sumar.</p>
          </div>
          <div>
            <p>Añade abajo una cuenta de clase «retiro», aporta y anota el valor de tu estado de cuenta.</p>
          </div>
        </div>
      ),
    },
  ];
}

// una sección sin su bloque (o con un error en él) no se oculta: se muestra para que el error se vea
function vacioDeRendimiento(datos: Record<string, BlockData>) {
  const d = datos["rend-barras"];
  return d?.estado === "ok" && d.tipo === "barras" && d.barras.length === 0;
}
function vacioDeInversiones(datos: Record<string, BlockData>) {
  return total(datos["inv-lista"]) === 0;
}
function vacioDeRetiro(datos: Record<string, BlockData>) {
  return total(datos["retiro-lista"]) === 0;
}
