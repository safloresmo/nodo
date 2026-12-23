// Dibujos de «Lo que te cuesta cada cosa»: un ticket por cosa, tan largo como lo que costó, con un tramo por cada mes en que se gastó. Arriba lleva
// lo que es. Con los importes ocultos todos miden lo mismo y no dicen nada.

const ANCHO = 88;
const CABEZA = 62;
const LARGO = 150;

/** La cosa, dibujada sobre un cuadro de 40 × 40. */
function Silueta({ modulo }: { modulo: string }) {
  if (modulo === "casa") return <g><path className="cx-lleno" d="M8 20V36H32V20Z" /><path className="cx-trazo" d="M4 21L20 6L36 21" /><path className="cx-papel-solo" d="M17 26H23V36H17Z" /></g>;
  if (modulo === "salud") return <path className="cx-lleno" d="M20 35C4 24 4 8 13 7C17 7 19 10 20 12C21 10 23 7 27 7C36 8 36 24 20 35Z" />;
  if (modulo === "viajes") return <g><rect className="cx-lleno" x="5" y="14" width="30" height="21" rx="4" /><path className="cx-trazo" d="M15 14V7H25V14" /><path className="cx-raya" d="M13 14V35M27 14V35" /></g>;
  if (modulo === "auto") return <g><path className="cx-lleno" d="M4 30V22L9 20L13 11H27L32 20L36 22V30Z" /><path className="cx-papel-solo" d="M13 20L16 14H24L28 20Z" /><circle className="cx-trazo cx-llanta" cx="12" cy="31" r="4" /><circle className="cx-trazo cx-llanta" cx="28" cy="31" r="4" /></g>;
  if (modulo === "mascotas") return <g className="cx-lleno"><ellipse cx="20" cy="27" rx="9" ry="7.5" /><ellipse cx="8" cy="18" rx="3.6" ry="4.8" /><ellipse cx="15.5" cy="10.5" rx="3.6" ry="5" /><ellipse cx="24.5" cy="10.5" rx="3.6" ry="5" /><ellipse cx="32" cy="18" rx="3.6" ry="4.8" /></g>;
  return <g><path className="cx-lleno" d="M7 14H33L30 36H10Z" /><path className="cx-trazo" d="M14 18V11Q14 5 20 5Q26 5 26 11V18" /></g>;
}

const borde = (alto: number): string => {
  // el papel, cortado abajo en picos
  const picos = Array.from({ length: 8 }, (_, i) => `L${ANCHO - 6 - ((i + 1) * (ANCHO - 12)) / 8} ${alto - (i % 2 ? 0 : 7)}`).join("");
  return `M6 6H${ANCHO - 6}V${alto}${picos}Z`;
};

/** `tramos`: lo de cada mes, en orden; `parte`: cuánto es frente a la que más costó, de 0 a 1. */
export function Ticket({ modulo, tramos, parte, oculto = false }: { modulo: string; tramos: number[]; parte: number; oculto?: boolean }) {
  const largo = oculto ? LARGO * 0.5 : Math.max(10, LARGO * Math.min(1, Math.max(0, parte)));
  const alto = CABEZA + largo + 14;
  const suma = tramos.reduce((s, t) => s + Math.max(0, t), 0);
  let y = CABEZA;
  return (
    <svg className={`cx-ticket${suma <= 0 && !oculto ? " cx-sin" : ""}`} viewBox={`0 0 ${ANCHO} ${alto + 3}`} aria-hidden="true" focusable="false">
      <path className="cx-papel" d={borde(alto)} />
      <g transform={`translate(${ANCHO / 2 - 20} 13)`}>
        <Silueta modulo={modulo} />
      </g>
      {oculto
        ? [0, 1, 2].map((i) => <path key={i} className="cx-renglon-ticket" d={`M18 ${CABEZA + 12 + i * 18}H${ANCHO - 18}`} />)
        : tramos.map((t, i) => {
            if (t <= 0 || suma <= 0) return null;
            const h = (t / suma) * largo;
            const de = y;
            y += h;
            return <rect key={i} className={i % 2 ? "cx-mes cx-mes-par" : "cx-mes"} x="16" y={de} width={ANCHO - 32} height={Math.max(1.5, h - (h > 5 ? 2.5 : 0.5))} rx={Math.min(3, h / 2)} />;
          })}
    </svg>
  );
}

/** Sin nada conectado: dos tickets del mismo gasto, uno en su área y otro en Finanzas, unidos. */
export function DosTickets() {
  return (
    <svg className="cx-dos" viewBox="0 0 260 180" aria-hidden="true" focusable="false">
      <g data-area="viajes">
        <g transform="translate(14 14) rotate(-5 44 70)">
          <path className="cx-papel" d={borde(140)} />
          <g transform="translate(24 13)">
            <Silueta modulo="viajes" />
          </g>
          <path className="cx-renglon-ticket" d="M18 76H70M18 94H70M18 112H46" />
        </g>
      </g>
      <g data-area="finanzas">
        <g transform="translate(158 20) rotate(5 44 70)">
          <path className="cx-papel" d={borde(140)} />
          <circle className="cx-lleno" cx="44" cy="33" r="17" />
          <path className="cx-raya" d="M44 23V43M49 27Q44 23 40 27Q39 32 44 33Q50 34 48 39Q44 43 39 39" />
          <path className="cx-renglon-ticket" d="M18 76H70M18 94H70M18 112H46" />
        </g>
        <path className="cx-hilo" d="M100 96Q130 126 162 98" />
      </g>
    </svg>
  );
}
