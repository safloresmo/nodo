import { useOculto } from "../lib/useOculto.ts";

/** Un frasco que se llena con lo apartado de lo que cuestan tus deseos. Con los importes ocultos se queda a media altura. */
export function Frasco({ parte }: { parte: number }) {
  const oculto = useOculto();
  const lleno = oculto ? 0.5 : Math.min(1, Math.max(0, parte));
  const alto = 78 * lleno;
  return (
    <svg className="des-frasco" viewBox="0 0 80 110" aria-hidden="true" focusable="false">
      <clipPath id="des-frasco-hueco">
        <path d="M18 26 H62 V94 Q62 102 54 102 H26 Q18 102 18 94 Z" />
      </clipPath>
      <rect x="18" y={102 - alto} width="44" height={alto} className="liquido" clipPath="url(#des-frasco-hueco)" />
      <path d="M18 26 H62 V94 Q62 102 54 102 H26 Q18 102 18 94 Z" className="vidrio" />
      <rect x="14" y="12" width="52" height="14" rx="5" className="tapa" />
      {[0.25, 0.5, 0.75].map((m) => (
        <path key={m} d={`M18 ${102 - 78 * m} h8`} className="marca" />
      ))}
    </svg>
  );
}
