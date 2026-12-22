import { useEffect, useMemo, useState } from "react";
import { type ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { Selector } from "../ui/Campo.tsx";
import { type DespensaLeida, cruzarConDespensa, fraseCaduca, nombresEnCasa, ordenarPorLoQueTengo } from "./despensa.ts";
import { Rejilla } from "./Rejilla.tsx";
import type { Resumen } from "./tipos.ts";

/** Páginas que se piden en serie: el orden vale solo para lo reunido, y se dice. */
export const TOPE_DE_PAGINAS = 5;
type Reunida = Resumen & { ingredientes: string[] };

/** Pide hasta `TOPE_DE_PAGINAS` páginas, una tras otra, con los nombres de los ingredientes. */
function useReunidas(entrada: Record<string, unknown>) {
  const clave = JSON.stringify(entrada);
  const [items, setItems] = useState<Reunida[] | null>(null);
  const [revisadas, setRevisadas] = useState(0);
  const [hayMas, setHayMas] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    setItems(null);
    setError(null);
    (async () => {
      const todas: Reunida[] = [];
      let despues: string | undefined;
      let mas = false;
      for (let n = 0; n < TOPE_DE_PAGINAS; n++) {
        const p = await accion<{ recetas: Reunida[]; siguiente: string | null }>("recetario.buscar_recetas", { ...JSON.parse(clave), con_ingredientes: true, ...(despues ? { despues } : {}) });
        if (!vivo) return;
        todas.push(...p.recetas);
        despues = p.siguiente ?? undefined;
        mas = !!p.siguiente;
        if (!mas) break;
      }
      setItems(todas);
      setRevisadas(todas.length);
      setHayMas(mas);
    })().catch((e: ErrorDeAccion) => vivo && setError(e.message));
    return () => void (vivo = false);
  }, [clave]);
  return { items, setItems, revisadas, hayMas, error };
}

/** «Con lo que tengo»: las recetas de la lista (con sus filtros) ordenadas por lo que ya hay en la despensa de Casa. */
export function ConLoQueTengo({ area, entrada, casas }: { area: string; entrada: Record<string, unknown>; casas: { area: string; nombre: string }[] }) {
  const [casa, setCasa] = useState(casas[0]!.area);
  const lectura = useAccion<{ despensa: DespensaLeida }>("casa.resumen_casa", { area: casa, campos: ["despensa"] });
  const { items, setItems, revisadas, hayMas, error } = useReunidas(entrada);
  const enCasa = lectura.datos ? nombresEnCasa(lectura.datos.despensa, true).size : 0;

  const mostradas = useMemo<Resumen[] | null>(() => {
    if (!items) return null;
    if (!lectura.datos || enCasa === 0) return items;
    const despensa = lectura.datos.despensa;
    return ordenarPorLoQueTengo(items.map((receta) => ({ receta, cruce: cruzarConDespensa(receta.ingredientes, despensa) }))).map(({ receta, cruce }) => ({
      ...receta,
      extra: [`Tienes ${cruce.tienes} de ${cruce.total}`, ...(cruce.caduca ? [fraseCaduca(cruce.caduca)] : [])],
    }));
  }, [items, lectura.datos, enCasa]);

  const listado = { items: mostradas, setItems: ((f: Parameters<typeof setItems>[0] | ((a: Resumen[] | null) => Resumen[] | null)) => setItems((a) => (typeof f === "function" ? (f as (a: Resumen[] | null) => Resumen[] | null)(a) : f) as Reunida[] | null)) as never, siguiente: null, error, mas: false, cargarMas: async () => {} };
  return (
    <>
      {casas.length > 1 && (
        <Selector etiqueta="¿De qué despensa?" value={casa} onChange={(e) => setCasa(e.target.value)}>
          {casas.map((c) => (
            <option key={c.area} value={c.area}>
              {c.nombre}
            </option>
          ))}
        </Selector>
      )}
      {lectura.datos && enCasa === 0 && <p className="gris" role="status">Tu despensa está vacía o no tiene nada disponible, así que las recetas van sin ordenar.</p>}
      {lectura.error && <p className="gris" role="status">No pude leer tu despensa; las recetas van sin ordenar.</p>}
      {items && hayMas && <p className="gris" role="status">Revisé las primeras {revisadas} recetas.</p>}
      <p className="gris">Comparo nombres de ingredientes y puedo fallar. No sirve para alergias ni para saber si algo es seguro de comer.</p>
      <Rejilla area={area} listado={listado} vacio={<p className="gris">No hay recetas con esos filtros.</p>} />
    </>
  );
}
