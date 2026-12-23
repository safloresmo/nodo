// Los dibujos de «Lo que te toca»: de dónde sale el reparto de utilidades y cómo se parte lo que toca al irse. Solo con las variables de color.

const nombre = (pendiente?: boolean) => (pendiente ? "toca-dibujo pendiente" : "toca-dibujo");

/** Un pastel: la décima parte de lo que ganó la empresa. */
export function DibujoDeReparto({ pendiente }: { pendiente?: boolean }) {
  return (
    <svg className={nombre(pendiente)} viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <circle cx="60" cy="64" r="48" className="fondo" />
      <path d="M62 62 L96 22 A52 52 0 0 1 112 52 Z" className="c0" stroke="var(--hoja)" strokeWidth="3" strokeLinejoin="round" />
    </svg>
  );
}

/** Un círculo partido: una mitad por días, otra por sueldo. */
export function DibujoDeMitades({ pendiente }: { pendiente?: boolean }) {
  return (
    <svg className={nombre(pendiente)} viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <path d="M57 12 A48 48 0 0 0 57 108 Z" className="c0" />
      <path d="M63 12 A48 48 0 0 1 63 108 Z" className="c1" />
      <g fill="none" stroke="var(--hoja)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
        <rect x="21" y="44" width="28" height="26" rx="4" />
        <path d="M21 54 H49 M28 40 V47 M42 40 V47" />
        <ellipse cx="86" cy="50" rx="13" ry="6" />
        <path d="M73 50 V66 C73 70 79 73 86 73 C93 73 99 70 99 66 V50 M73 58 C73 62 79 65 86 65 C93 65 99 62 99 58" />
      </g>
    </svg>
  );
}

/** Dos bloques apilados (tu parte de cada mitad) o, con `barra`, una barra con un tramo por renglón. */
export function DibujoDeBloques({ pendiente, barra }: { pendiente?: boolean; barra?: { clave: string; valor: number; i: number }[] }) {
  if (barra) {
    const total = barra.reduce((a, x) => a + x.valor, 0) || 1;
    const alto = 232;
    let y = 4;
    return (
      <svg className="toca-barra-vertical" viewBox="0 0 60 240" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        {barra.map((x) => {
          const h = Math.max(6, (x.valor / total) * (alto - barra.length * 4));
          const t = (
            <rect key={x.clave} x="0" y={y} width="60" height={h} rx="6" className={`c${x.clave === "ultimo_periodo" ? 0 : x.clave === "vacaciones" ? 1 : x.clave === "prima_vacacional" ? 2 : x.clave === "aguinaldo" ? 3 : x.clave === "tres_meses" ? 4 : 5}`} />
          );
          y += h + 4;
          return t;
        })}
      </svg>
    );
  }
  return (
    <svg className={nombre(pendiente)} viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <rect x="30" y="8" width="60" height="46" rx="8" className="c1" />
      <rect x="30" y="58" width="60" height="46" rx="8" className="c0" />
      <path d="M12 110 H108" stroke="var(--borde)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
