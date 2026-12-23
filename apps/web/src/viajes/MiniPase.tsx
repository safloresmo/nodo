import { PaseDeAbordar } from "./Portada.tsx";
import type { FilaDeViaje } from "./datos.ts";

/** El pase en pequeño para la tarjeta del Inicio; se baja aparte, junto con sus dibujos. */
export default function MiniPase({ v, hoy, areaId }: { v: FilaDeViaje; hoy: string; areaId: string }) {
  return <PaseDeAbordar v={v} hoy={hoy} areaId={areaId} chico />;
}
