import { useEffect } from "react";

/**
 * Los atajos del manifiesto abren la aplicación con `?buscar`, `?capturar` o `?capturar=gasto|lista`. Se atienden una vez
 * y se quitan de la dirección para que recargar no los repita. (Safari del iPhone no admite atajos del manifiesto.)
 */
export function useAtajoDeManifiesto(acciones: { buscar: () => void; gasto: () => void; lista: () => void }): void {
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (!q.has("buscar") && !q.has("capturar")) return;
    const capturar = q.get("capturar");
    history.replaceState(history.state, "", location.pathname + location.hash);
    if (q.has("buscar")) acciones.buscar();
    else if (capturar === "gasto") acciones.gasto();
    else acciones.lista();
    // solo al abrir
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
