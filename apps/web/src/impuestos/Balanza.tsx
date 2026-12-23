import { useOculto } from "../lib/useOculto.ts";
import { inclinacion } from "./balanza.ts";

const PIVOTE = { x: 110, y: 42 };
const BRAZO = 78;

/** Una balanza entre lo que ya te quitaron (izquierda) y lo que te toca pagar (derecha), inclinada según el resultado. */
export function Balanza({ quitaron, toca }: { quitaron: number; toca: number }) {
  const oculto = useOculto();
  const a = oculto ? 0 : inclinacion(quitaron, toca);
  const r = (a * Math.PI) / 180;
  const izq = { x: PIVOTE.x - BRAZO * Math.cos(r), y: PIVOTE.y - BRAZO * Math.sin(r) };
  const der = { x: PIVOTE.x + BRAZO * Math.cos(r), y: PIVOTE.y + BRAZO * Math.sin(r) };
  const plato = (p: { x: number; y: number }, clase: string) => (
    <g className={clase}>
      <path className="b-cuerda" d={`M${p.x} ${p.y}L${p.x - 28} ${p.y + 52}M${p.x} ${p.y}L${p.x + 28} ${p.y + 52}`} />
      <path className="b-plato" d={`M${p.x - 34} ${p.y + 52}H${p.x + 34}A34 20 0 0 1 ${p.x - 34} ${p.y + 52}Z`} />
    </g>
  );
  return (
    <figure className="imp-balanza">
      <svg viewBox="0 0 220 160" aria-hidden="true" focusable="false">
        <path className="b-base" d="M110 42V138M72 140H148" />
        <path className="b-brazo" d={`M${izq.x} ${izq.y}L${der.x} ${der.y}`} />
        {plato(izq, "quitaron")}
        {plato(der, "toca")}
        <circle className="b-pivote" cx={PIVOTE.x} cy={PIVOTE.y} r="6" />
      </svg>
      <figcaption>
        <span>Lo que ya te quitaron</span>
        <span>Lo que te toca pagar</span>
      </figcaption>
    </figure>
  );
}
