import { useId } from "react";

// El frasco del fondo: un renglón por mes del ciclo, de abajo hacia arriba, hasta el mes en que se entrega. Cada renglón se parte en
// lo tuyo y lo de la empresa según lo que dicen los recibos. Sin datos son los huecos vacíos; con los importes ocultos, renglones
// iguales de un solo tono, para que la forma no delate cantidades. Solo con las variables de color.

export interface MesDelFrasco {
  /** Cuántos centavos puso cada quien ese mes. */
  tuyo: number;
  empresa: number;
}

const CUERPO = "M30 40Q30 34 36 34H134Q140 34 140 40V196Q140 212 124 212H46Q30 212 30 196Z";
const X0 = 38;
const ANCHO = 94;
const Y0 = 44;
const ALTO = 160;

export function Frasco({ meses, oculto }: { /** Del primer mes del ciclo (abajo) al de la entrega (arriba). */ meses: (MesDelFrasco | null)[]; oculto: boolean }) {
  const id = useId();
  const n = Math.max(1, meses.length);
  const paso = ALTO / n;
  const alto = Math.max(4, paso - 3);
  const mayor = Math.max(1, ...meses.map((m) => (m ? m.tuyo + m.empresa : 0)));
  return (
    <svg className="fondo-frasco" viewBox="0 0 170 224" aria-hidden="true" focusable="false">
      <clipPath id={id}>
        <path d={CUERPO} />
      </clipPath>
      <path className="f-vidrio" d={CUERPO} />
      <g clipPath={`url(#${id})`}>
        {meses.map((m, i) => {
          const y = Y0 + ALTO - (i + 1) * paso + 1.5;
          if (!m || m.tuyo + m.empresa <= 0) return <rect key={i} className="f-hueco" x={X0} y={y} width={ANCHO} height={alto} rx="3" />;
          const h = oculto ? alto : Math.max(alto * 0.4, (alto * (m.tuyo + m.empresa)) / mayor);
          const yy = y + alto - h;
          if (oculto) return <rect key={i} className="f-neutro" x={X0} y={yy} width={ANCHO} height={h} rx="3" />;
          const w = Math.max(6, Math.min(ANCHO - 6, (ANCHO * m.tuyo) / (m.tuyo + m.empresa)));
          const soloTuyo = m.empresa <= 0;
          return (
            <g key={i}>
              <rect className="f-tuyo" x={X0} y={yy} width={soloTuyo ? ANCHO : w} height={h} rx="3" />
              {!soloTuyo && <rect className="f-empresa" x={X0 + w} y={yy} width={ANCHO - w} height={h} rx="3" />}
            </g>
          );
        })}
      </g>
      <path className="f-borde" d={CUERPO} />
      <rect className="f-tapa" x="46" y="12" width="78" height="16" rx="6" />
      <path className="f-borde" d="M54 34V28M116 34V28" />
    </svg>
  );
}

/** Una moneda cayendo a la ranura: la invitación cuando aún no hay nada que mostrar. */
export function FrascoVacio() {
  return <Frasco meses={Array.from({ length: 12 }, () => null)} oculto={false} />;
}
