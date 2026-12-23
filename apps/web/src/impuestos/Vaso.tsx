import { useId } from "react";

// Un vaso por tope: el borde es el tope, el agua es lo que llevas. Lleno, parcial, vacío, y con «?» cuando no hay tope o no se sabe.

const VASO = "M16 14L24 132Q25 142 35 142H85Q95 142 96 132L104 14Z";
const SUBE = 128;

export type EstadoDeVaso = "vacio" | "parcial" | "lleno" | "sin_tope" | "no_se_sabe";

export function Vaso({ estado, nivel }: { estado: EstadoDeVaso; nivel: number }) {
  const id = useId();
  const sin = estado === "sin_tope" || estado === "no_se_sabe";
  // el agua llega a la boca (y=14) con el vaso lleno y al fondo (y=142) con el vacío; la ola sube y baja 4 px
  const y = 142 - SUBE * Math.max(0, Math.min(1, nivel));
  const ola = (dy: number, signo: number) => `M0 ${y + dy}q15 ${7 * signo} 30 0t30 0t30 0t30 0V154H0Z`;
  return (
    <svg className={`imp-vaso${sin ? " sin" : ""}`} viewBox="0 0 120 154" aria-hidden="true" focusable="false">
      <clipPath id={id}>
        <path d={VASO} />
      </clipPath>
      <path className="v-vidrio" d={VASO} />
      {!sin && estado !== "vacio" && (
        <g clipPath={`url(#${id})`}>
          <path className="v-agua2" d={ola(-2, -1)} />
          <path className="v-agua" d={ola(2, 1)} />
        </g>
      )}
      {!sin && (
        <>
          <path className="v-raya" d="M21.7 104h11" />
          <path className="v-raya" d="M19.8 76h11" />
          <path className="v-raya" d="M17.9 48h11" />
        </>
      )}
      {sin && (
        <text x="60" y="94" textAnchor="middle" className="v-duda" fontSize="38">
          ?
        </text>
      )}
      <path className="v-borde" d={VASO} />
      <path className="v-boca" d="M12 14H108" />
    </svg>
  );
}
