import { type ReactNode, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { perezoso } from "../lib/perezoso.ts";
import type { Resultado } from "./Ficha.tsx";
import { ContextoRegistros, type Pedida, type UsoDeRegistros } from "./contexto.ts";
import "./registros.css";

export const Ficha = perezoso(() => import("./Ficha.tsx").then((m) => m.Ficha));

/** Reúne lo que todo bloque necesita para escribir: la ficha, el aviso con «Deshacer» y la recarga del tablero. */
export function Registros({ recargar, escribe, children }: { recargar: () => void; escribe: boolean; children: ReactNode }) {
  const [pedida, setPedida] = useState<Pedida | null>(null);
  const avisar = useAviso();
  const [ruta, irA] = useLocation();
  const busqueda = useSearch();

  // un enlace con ?registro=…&coleccion=… (el que deja la búsqueda) abre esa ficha y limpia la dirección
  useEffect(() => {
    const q = new URLSearchParams(busqueda);
    const registro = q.get("registro");
    const coleccion = q.get("coleccion");
    if (!registro || !coleccion) return;
    setPedida({ modo: "editar", coleccion, registro, version: 0, valores: {} });
    irA(ruta, { replace: true });
  }, [busqueda, ruta, irA]);

  /** «Deshacer» del aviso: revierte el renglón del libro; sin renglón no hay nada que ofrecer. */
  const deshacerDe = useCallback(
    (renglon: string | null): (() => void) | undefined =>
      renglon
        ? async () => {
            try {
              await accion("nucleo.deshacer", { renglon, motivo: "deshecho desde la web" });
              recargar();
              avisar("Cambio deshecho");
            } catch (e) {
              avisar((e as Error).message);
            }
          }
        : undefined,
    [recargar, avisar],
  );

  const uso = useMemo<UsoDeRegistros>(
    () => ({
      escribe,
      anadir: (coleccion, valores) => setPedida({ modo: "crear", coleccion, ...(valores ? { valores } : {}) }),
      editar: (r) => setPedida({ modo: "editar", ...r }),
      async cambiar({ coleccion, registro, version, campos }) {
        try {
          const hecho = await accion<{ renglon: string | null }>("nucleo.cambiar_registro", { coleccion, registro, campos, version, unidad: "pesos", motivo: "cambiado desde la web" });
          recargar();
          avisar("Registro cambiado", deshacerDe(hecho.renglon));
        } catch (e) {
          // un conflicto o un rechazo no se pierde: se avisa y el tablero se vuelve a leer
          recargar();
          avisar(e instanceof ErrorDeAccion && e.codigo === "conflicto" ? "Alguien cambió ese registro antes que tú. Ya se actualizó." : (e as Error).message);
        }
      },
    }),
    [escribe, recargar, avisar, deshacerDe],
  );

  const alHecho = (r: Resultado) => {
    setPedida(null);
    recargar();
    avisar(r.texto, deshacerDe(r.renglon));
  };

  return (
    <ContextoRegistros.Provider value={uso}>
      {children}
      {pedida && (
        <Suspense fallback={null}>
          <Ficha pedida={pedida} escribe={escribe} alHecho={alHecho} alCerrar={() => setPedida(null)} alConflicto={recargar} />
        </Suspense>
      )}
    </ContextoRegistros.Provider>
  );
}
