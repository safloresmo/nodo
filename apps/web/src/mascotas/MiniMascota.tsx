import { EscenaDeMascota } from "./Portada.tsx";
import type { FilaDeMascota } from "./datos.ts";

/** La mascota en pequeño para la tarjeta de Inicio: su dibujo con su plato. */
export default function MiniMascota({ mascota }: { mascota: FilaDeMascota }) {
  return (
    <div className="m-mini">
      <EscenaDeMascota m={mascota} />
    </div>
  );
}
