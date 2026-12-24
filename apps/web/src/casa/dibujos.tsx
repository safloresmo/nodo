// Los dibujos de Casa hechos con los datos de la persona: cada uno dice lo mismo que el texto de al lado y va con aria-hidden.

/** Una canasta con un lugar por cosa de la lista: lleno lo ya marcado, punteado lo que falta. */
export function Canasta({ marcadas, total }: { marcadas: number; total: number }) {
  const lugares = Math.min(Math.max(total, 1), 12);
  const llenos = total > 12 ? Math.round((marcadas / total) * 12) : Math.min(marcadas, lugares);
  return (
    <svg className="casa-canasta" viewBox="0 0 160 120" aria-hidden="true" focusable="false">
      <path className="cc-asa" d="M42 52C42 14 118 14 118 52" />
      {Array.from({ length: lugares }, (_, i) => {
        const fila = Math.floor(i / 4);
        const col = i % 4;
        const x = 48 + col * 22 + (fila % 2) * 6;
        const y = 56 - fila * 17;
        return <circle key={i} className="cc-cosa" data-lleno={i < llenos || undefined} cx={x} cy={y} r="8" />;
      })}
      <path className="cc-cuerpo" d="M20 56H140L128 104Q127 110 120 110H40Q33 110 32 104Z" />
      <path className="cc-tejido" d="M28 74H132M32 92H128M60 56L56 110M80 56V110M100 56L104 110" />
    </svg>
  );
}

/** Un frasco con su nivel: `nivel` de 0 a 1. */
export function Frasco({ nivel, primero }: { nivel: number; primero?: boolean }) {
  const n = Math.max(0, Math.min(1, nivel));
  const alto = 54 * n;
  return (
    <svg className="casa-frasco" data-primero={primero || undefined} viewBox="0 0 48 72" aria-hidden="true" focusable="false">
      <rect className="cf-tapa" x="10" y="2" width="28" height="9" rx="3" />
      <rect className="cf-lleno" x="8" y={64 - alto} width="32" height={alto} rx="3" />
      <rect className="cf-vidrio" x="8" y="10" width="32" height="54" rx="8" />
    </svg>
  );
}

/** Dos platos de balanza: el que puso más baja. `a` y `b` son lo que puso cada quien; sin datos, quedan parejos. */
export function Balanza({ a, b }: { a: number; b: number }) {
  const total = a + b;
  const grados = total > 0 ? Math.max(-14, Math.min(14, ((a - b) / total) * 24)) : 0;
  return (
    <svg className="casa-balanza" viewBox="0 0 240 150" aria-hidden="true" focusable="false">
      <path className="cb-pie" d="M120 40V128M84 128H156" />
      <g className="cb-brazo" style={{ transform: `rotate(${grados}deg)`, transformOrigin: "120px 40px" }}>
        <path className="cb-viga" d="M30 40H210" />
        <g className="cb-plato" style={{ transform: `rotate(${-grados}deg)`, transformOrigin: "30px 40px" }}>
          <path d="M30 40L8 92M30 40L52 92M4 92H56Q52 108 30 108Q8 108 4 92Z" />
        </g>
        <g className="cb-plato" style={{ transform: `rotate(${-grados}deg)`, transformOrigin: "210px 40px" }}>
          <path d="M210 40L188 92M210 40L232 92M184 92H236Q232 108 210 108Q188 108 184 92Z" />
        </g>
      </g>
      <circle className="cb-eje" cx="120" cy="40" r="7" />
    </svg>
  );
}

/** Un medidor con su aguja: `nivel` de 0 a 1 es cuánto marca el último periodo contra el mayor que se ve. */
export function Medidor({ nivel }: { nivel: number }) {
  const n = Math.max(0, Math.min(1, nivel));
  return (
    <svg className="casa-medidor" viewBox="0 0 120 80" aria-hidden="true" focusable="false">
      <path className="cm-arco" d="M14 68A46 46 0 0 1 106 68" />
      <path className="cm-marcas" d="M14 68H22M106 68H98M60 22V30M27 35L33 41M93 35L87 41" />
      <g className="cm-aguja" style={{ transform: `rotate(${-80 + n * 160}deg)`, transformOrigin: "60px 68px" }}>
        <path d="M60 68V30" />
      </g>
      <circle className="cm-eje" cx="60" cy="68" r="5" />
    </svg>
  );
}
