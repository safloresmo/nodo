// Los dibujos del cotejo, en SVG propio. Ninguno copia un formato, escudo o marca oficial. Los colores salen de clases (variables del tema).

/** Una hoja con la esquina doblada y una etiqueta: lo que la persona baja. */
export function DibujoDeArchivo({ sigla }: { sigla: string }) {
  return (
    <svg className="cot-dibujo" viewBox="0 0 150 170" aria-hidden="true" focusable="false">
      <path className="cot-sombra" d="M27 13h72l32 32v114H27z" />
      <path className="cot-hoja-d" d="M22 8h72l32 32v114H22z" />
      <path className="cot-doblez" d="M94 8v32h32z" />
      <path className="cot-contorno" d="M22 8h72l32 32v114H22z" />
      <path className="cot-renglon" d="M36 40h48M36 56h70M36 72h62" />
      <rect className="cot-etiqueta-d" x="10" y="92" width="86" height="38" rx="8" />
      <text className="cot-sigla" x="53" y="118" textAnchor="middle">
        {sigla}
      </text>
    </svg>
  );
}

/** Una libreta con dos cifras y un lápiz: escribirlo a mano. */
export function DibujoDeLibreta() {
  return (
    <svg className="cot-dibujo" viewBox="0 0 150 170" aria-hidden="true" focusable="false">
      <path className="cot-sombra" d="M27 18h100v141H27z" />
      <rect className="cot-libreta" x="22" y="13" width="100" height="141" rx="6" />
      <path className="cot-linea-libreta" d="M22 40h100" />
      <path className="cot-espiral" d="M34 6v16M54 6v16M74 6v16M94 6v16M110 6v16" />
      <g className="cot-cifras">
        <text x="34" y="68">$22,500</text>
        <text x="34" y="92">$4,000</text>
      </g>
      <path className="cot-raya-libreta" d="M34 112h42" />
      <g transform="rotate(38 104 112)">
        <rect className="cot-lapiz" x="97" y="62" width="15" height="70" />
        <rect className="cot-goma" x="97" y="54" width="15" height="12" rx="4" />
        <path className="cot-madera" d="M97 132h15l-7.500 18z" />
        <path className="cot-punta" d="M102 144h5l-2.500 6z" />
      </g>
    </svg>
  );
}
