import { useSyncExternalStore } from "react";
import { estaOculto, suscribirOculto } from "./oculto.ts";

export function useOculto(): boolean {
  return useSyncExternalStore(suscribirOculto, estaOculto, () => false);
}
