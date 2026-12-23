import { useEffect } from "react";

// Cuántos editores de tablero hay abiertos: mientras haya uno, lo automático no toca los tableros bajo los pies de quien edita.
let abiertos = 0;
export const hayEdicion = (): boolean => abiertos > 0;
/** Marca que este editor está abierto mientras esté montado. */
export function useMarcarEdicion(): void {
  useEffect(() => {
    abiertos++;
    return () => void abiertos--;
  }, []);
}
