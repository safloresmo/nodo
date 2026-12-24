import { type Dispatch, type SetStateAction, useCallback, useEffect, useState } from "react";
import { type ErrorDeAccion, accion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { rutas } from "./datos.ts";
import { Tarjeta } from "./Tarjeta.tsx";
import type { Resumen } from "./tipos.ts";

interface Pagina {
  recetas: Resumen[];
  siguiente: string | null;
}

/** Lee la búsqueda de 24 en 24; `entrada` es lo que pide `recetario.buscar_recetas` (sin «despues»). */
export function useListado(entrada: Record<string, unknown>) {
  const clave = JSON.stringify(entrada);
  const [items, setItems] = useState<Resumen[] | null>(null);
  const [siguiente, setSiguiente] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mas, setMas] = useState(false);

  useEffect(() => {
    let vivo = true;
    setItems(null);
    setError(null);
    accion<Pagina>("recetario.buscar_recetas", JSON.parse(clave))
      .then((p) => vivo && (setItems(p.recetas), setSiguiente(p.siguiente)))
      .catch((e: ErrorDeAccion) => vivo && setError(e.message));
    return () => void (vivo = false);
  }, [clave]);

  const cargarMas = useCallback(async () => {
    if (!siguiente) return;
    setMas(true);
    try {
      const p = await accion<Pagina>("recetario.buscar_recetas", { ...JSON.parse(clave), despues: siguiente });
      setItems((a) => [...(a ?? []), ...p.recetas]);
      setSiguiente(p.siguiente);
    } catch (e) {
      setError((e as ErrorDeAccion).message);
    }
    setMas(false);
  }, [clave, siguiente]);

  return { items, setItems, siguiente, error, mas, cargarMas };
}

/** Las tarjetas y «Cargar más»; guardar una receta cambia solo esa tarjeta. */
export function Rejilla<T extends Resumen>({ area, listado, vacio, propias }: { area: string; /** Una lista de recetas tuyas: no llevan «Guardar». */ propias?: boolean; listado: Omit<ReturnType<typeof useListado>, "items" | "setItems"> & { items: T[] | null; setItems: Dispatch<SetStateAction<T[] | null>> }; vacio: React.ReactNode }) {
  const { items, setItems, siguiente, error, mas, cargarMas } = listado;
  const avisar = useAviso();
  const [ocupadas, setOcupadas] = useState<Set<string>>(new Set());

  async function guardar(r: Resumen) {
    setOcupadas((s) => new Set(s).add(r.id));
    try {
      const x = await accion<{ guardada: boolean }>("recetario.guardar_receta", { receta: r.id, guardada: !r.guardada });
      setItems((a) => a?.map((i) => (i.id === r.id ? { ...i, guardada: x.guardada, guardadas: i.guardadas + (x.guardada ? 1 : -1) } : i)) ?? null);
    } catch (e) {
      avisar((e as ErrorDeAccion).message ?? "No se pudo guardar.");
    }
    setOcupadas((s) => (s.delete(r.id), new Set(s)));
  }

  if (error)
    return (
      <p className="error-formulario" role="alert">
        {error}
      </p>
    );
  if (!items)
    return (
      <p className="gris" role="status">
        Cargando recetas…
      </p>
    );
  if (!items.length) return <>{vacio}</>;
  return (
    <>
      <ul className="rec-rejilla">
        {items.map((r) => (
          <Tarjeta key={r.id} r={r} href={rutas(area).ficha(r.id)} ocupada={ocupadas.has(r.id)} alGuardar={propias && r.mia ? null : () => void guardar(r)} />
        ))}
      </ul>
      {siguiente && (
        <div className="rec-mas">
          <button type="button" className="boton" disabled={mas} onClick={() => void cargarMas()}>
            Cargar más
          </button>
        </div>
      )}
    </>
  );
}
