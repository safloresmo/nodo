import { Escena } from "./Dibujo.tsx";
import type { FilaDeAuto } from "./datos.ts";

/** El auto en pequeño para la tarjeta de Inicio: su dibujo o su foto sobre su color. Nunca lleva la placa. */
export default function MiniAuto({ auto }: { auto: FilaDeAuto }) {
  return <Escena auto={auto} clase="auto-mini" />;
}
