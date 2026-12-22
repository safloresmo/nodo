// Dibujos de Cuentas entre amigos: solo SVG propio y colores del sistema (clases en amigos.css).

const color = (semilla: string) => ([...semilla].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 6) + 1;

/** La portada de una cuenta sin foto: sol, mar y arena, teñidos con uno de los colores del sistema. */
export function DibujoDeCuenta({ semilla }: { semilla: string }) {
  return (
    <svg className={`am-dibujo c${color(semilla)}`} viewBox="0 0 400 260" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <rect className="cielo" width="400" height="260" />
      <circle className="sol" cx="300" cy="82" r="34" />
      <path className="ola a" d="M0 150 Q50 128 100 150 T200 150 T300 150 T400 150 V260 H0Z" />
      <path className="ola b" d="M0 182 Q50 160 100 182 T200 182 T300 182 T400 182 V260 H0Z" />
      <path className="ola c" d="M0 214 Q50 192 100 214 T200 214 T300 214 T400 214 V260 H0Z" />
    </svg>
  );
}

/** Para quien aún no tiene cuentas: cuatro personas alrededor de una cuenta compartida. */
export function DibujoSinCuentas() {
  return (
    <svg viewBox="0 0 200 200" role="img" aria-label="Cuatro círculos unidos a una cuenta en el centro">
      <g fill="none" stroke="var(--acento)" strokeOpacity=".35" strokeWidth="2" strokeDasharray="4 6">
        <path d="M100 100 L48 48" />
        <path d="M100 100 L152 48" />
        <path d="M100 100 L48 152" />
        <path d="M100 100 L152 152" />
      </g>
      {[[48, 48], [152, 48], [48, 152], [152, 152]].map(([x, y], k) => (
        <circle key={k} cx={x} cy={y} r="19" fill="var(--suave)" stroke="var(--acento)" strokeWidth="2.5" />
      ))}
      <circle cx="100" cy="100" r="30" fill="var(--acento)" />
      <text x="100" y="111" textAnchor="middle" fontSize="32" fontWeight="600" fill="var(--sobre-acento)">
        $
      </text>
    </svg>
  );
}

/** Todo pagado: un círculo con una palomita. */
export function DibujoAMano() {
  return (
    <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <circle cx="60" cy="60" r="46" fill="var(--suave)" stroke="var(--acento)" strokeWidth="4" />
      <path d="M38 62 L54 78 L84 44" fill="none" stroke="var(--acento)" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
