import type { ReactNode } from "react";
import { claveDeDibujo } from "./claves.ts";

export { claveDeDibujo };

// Una familia chica de dibujos genéricos para una idea sin foto, elegida por una palabra de su nombre. Sin marcas ni fotos; los colores
// salen de clases del CSS (tono de la persona, tinta y hoja), nunca escritos aquí. Sin coincidencia se dibuja un regalo envuelto.
const sombra = (rx = 62) => <ellipse className="sombra" cx="120" cy="162" rx={rx} ry="6" />;

const DIBUJOS: Record<string, { dibujo: () => ReactNode }> = {
  teclado: {
    dibujo: () => (
      <>
        {sombra(84)}
        <rect className="d-t" x="30" y="76" width="180" height="70" rx="12" />
        {[0, 1, 2].map((f) => [0, 1, 2, 3, 4, 5, 6].map((c) => <rect key={`${f}-${c}`} className="d-c" x={42 + c * 23} y={86 + f * 18} width="18" height="13" rx="3" />))}
        <rect className="d-c" x="76" y="122" width="88" height="13" rx="3" />
      </>
    ),
  },
  monitor: {
    dibujo: () => (
      <>
        {sombra(60)}
        <rect className="d-o" x="30" y="24" width="180" height="106" rx="10" />
        <rect className="d-c" x="38" y="32" width="164" height="88" rx="5" />
        <path className="d-t" d="M104 32H202V120H150Z" opacity=".5" />
        <rect className="d-p" x="112" y="130" width="16" height="16" />
        <rect className="d-t" x="84" y="146" width="72" height="10" rx="5" />
      </>
    ),
  },
  computadora: {
    dibujo: () => (
      <>
        {sombra(88)}
        <rect className="d-o" x="54" y="30" width="132" height="92" rx="8" />
        <rect className="d-c" x="62" y="38" width="116" height="76" rx="4" />
        <path className="d-t" d="M24 126H216L204 150H36Z" />
        <rect className="d-c" x="102" y="132" width="36" height="6" rx="3" />
      </>
    ),
  },
  telefono: {
    dibujo: () => (
      <>
        {sombra(40)}
        <rect className="d-o" x="80" y="14" width="80" height="148" rx="16" />
        <rect className="d-c" x="87" y="28" width="66" height="112" rx="6" />
        <rect className="d-t" x="94" y="36" width="52" height="30" rx="5" />
        <circle className="d-c" cx="120" cy="150" r="5" />
      </>
    ),
  },
  silla: {
    dibujo: () => (
      <>
        {sombra(56)}
        <rect className="d-o" x="82" y="20" width="76" height="62" rx="14" />
        <rect className="d-t" x="70" y="88" width="100" height="18" rx="8" />
        <rect className="d-p" x="113" y="106" width="14" height="32" />
        <path className="d-p" d="M120 134L72 156H84L120 144L156 156H168Z" />
        <circle className="d-o" cx="72" cy="158" r="6" />
        <circle className="d-o" cx="168" cy="158" r="6" />
      </>
    ),
  },
  escritorio: {
    dibujo: () => (
      <>
        {sombra(90)}
        <rect className="d-t" x="24" y="64" width="192" height="16" rx="5" />
        <rect className="d-o" x="38" y="80" width="12" height="76" rx="3" />
        <rect className="d-o" x="190" y="80" width="12" height="76" rx="3" />
        <rect className="d-o" x="128" y="80" width="56" height="44" rx="5" />
        <rect className="d-c" x="144" y="98" width="24" height="7" rx="3" />
        <rect className="d-p" x="62" y="38" width="44" height="26" rx="3" />
      </>
    ),
  },
  lampara: {
    dibujo: () => (
      <>
        {sombra(48)}
        <path className="d-t" d="M80 34H160L178 92H62Z" />
        <rect className="d-p" x="114" y="92" width="12" height="52" />
        <ellipse className="d-o" cx="120" cy="148" rx="36" ry="9" />
        <circle className="d-c" cx="120" cy="102" r="7" />
      </>
    ),
  },
  tenis: {
    dibujo: () => (
      <>
        {sombra(84)}
        <path className="d-t" d="M32 126C32 104 54 100 72 88L86 66H112C120 90 150 100 190 108C212 112 214 132 200 134H32Z" />
        <rect className="d-c" x="28" y="130" width="176" height="14" rx="7" />
        <path className="d-c" d="M92 78L104 88M104 70L116 80M116 66L128 76" />
        <rect className="d-c" x="92" y="76" width="28" height="6" rx="3" transform="rotate(28 92 76)" />
        <rect className="d-c" x="106" y="92" width="28" height="6" rx="3" transform="rotate(28 106 92)" />
        <rect className="d-o" x="38" y="108" width="40" height="10" rx="5" />
      </>
    ),
  },
  reloj: {
    dibujo: () => (
      <>
        {sombra(38)}
        <rect className="d-o" x="100" y="10" width="40" height="150" rx="12" />
        <circle className="d-t" cx="120" cy="86" r="48" />
        <circle className="d-c" cx="120" cy="86" r="37" />
        <rect className="d-o" x="117" y="60" width="6" height="30" rx="3" />
        <rect className="d-o" x="120" y="83" width="26" height="6" rx="3" />
        <circle className="d-t" cx="120" cy="86" r="5" />
      </>
    ),
  },
  bicicleta: {
    dibujo: () => (
      <>
        {sombra(92)}
        <circle className="d-o sl" cx="60" cy="116" r="34" strokeWidth="7" />
        <circle className="d-o sl" cx="180" cy="116" r="34" strokeWidth="7" />
        <path className="d-t sl" d="M60 116L98 64H152L180 116M98 64L118 116H60M118 116L152 64" strokeWidth="6" strokeLinejoin="round" strokeLinecap="round" style={{ stroke: "var(--tono)" }} />
        <path className="d-o sl" d="M152 64L144 46H164M88 56H112" strokeWidth="7" strokeLinecap="round" />
      </>
    ),
  },
  videojuego: {
    dibujo: () => (
      <>
        {sombra(84)}
        <path className="d-t" d="M64 56H176C206 56 222 108 206 134C196 148 180 144 172 130L166 120H74L68 130C60 144 44 148 34 134C18 108 34 56 64 56Z" />
        <rect className="d-c" x="60" y="80" width="30" height="9" rx="3" />
        <rect className="d-c" x="70.5" y="69.5" width="9" height="30" rx="3" />
        <circle className="d-c" cx="160" cy="76" r="7" />
        <circle className="d-c" cx="178" cy="92" r="7" />
        <circle className="d-o" cx="106" cy="104" r="8" />
        <circle className="d-o" cx="134" cy="104" r="8" />
      </>
    ),
  },
  camara: {
    dibujo: () => (
      <>
        {sombra(80)}
        <rect className="d-o" x="82" y="34" width="56" height="24" rx="7" />
        <rect className="d-t" x="28" y="52" width="184" height="102" rx="16" />
        <circle className="d-o" cx="120" cy="104" r="38" />
        <circle className="d-c" cx="120" cy="104" r="27" />
        <circle className="d-o" cx="120" cy="104" r="13" />
        <rect className="d-c" x="44" y="64" width="26" height="12" rx="4" />
        <circle className="d-c" cx="190" cy="72" r="5" />
      </>
    ),
  },
  herramienta: {
    dibujo: () => (
      <>
        {sombra(60)}
        <g transform="rotate(-38 120 92)">
          <rect className="d-o" x="108" y="46" width="24" height="112" rx="9" />
          <rect className="d-t" x="70" y="26" width="100" height="36" rx="9" />
          <rect className="d-c" x="76" y="32" width="20" height="8" rx="4" />
        </g>
      </>
    ),
  },
  cama: {
    dibujo: () => (
      <>
        {sombra(96)}
        <rect className="d-o" x="26" y="40" width="14" height="112" rx="5" />
        <rect className="d-t" x="26" y="98" width="188" height="38" rx="9" />
        <rect className="d-c" x="48" y="80" width="52" height="24" rx="11" />
        <rect className="d-o" x="106" y="90" width="108" height="46" rx="9" />
        <rect className="d-o" x="200" y="104" width="14" height="48" rx="5" />
      </>
    ),
  },
  cocina: {
    dibujo: () => (
      <>
        {sombra(78)}
        <rect className="d-o" x="26" y="94" width="30" height="12" rx="6" />
        <rect className="d-o" x="184" y="94" width="30" height="12" rx="6" />
        <path className="d-t" d="M56 78H184V140C184 154 172 158 160 158H80C68 158 56 154 56 140Z" />
        <rect className="d-o" x="48" y="66" width="144" height="16" rx="7" />
        <circle className="d-o" cx="120" cy="58" r="9" />
        <path className="d-c" d="M72 100H92M72 114H86" />
      </>
    ),
  },
  libro: {
    dibujo: () => (
      <>
        {sombra(60)}
        <g transform="rotate(-6 120 90)">
          <path className="d-p" d="M72 16H172A4 4 0 0 1 176 20V158H76Z" />
          <rect className="d-t" x="66" y="14" width="102" height="146" rx="4" />
          <rect className="d-o" x="66" y="14" width="12" height="146" rx="3" />
          <rect className="d-c" x="92" y="48" width="58" height="8" rx="3" />
          <rect className="d-c" x="92" y="66" width="40" height="8" rx="3" />
          <circle className="d-c" cx="121" cy="112" r="16" />
        </g>
      </>
    ),
  },
  planta: {
    dibujo: () => (
      <>
        {sombra(42)}
        <path className="d-v" d="M118 104C112 72 84 66 70 44C100 40 122 62 122 92Z" />
        <path className="d-v" d="M122 104C126 66 158 60 172 34C140 32 118 60 118 92Z" />
        <path className="d-v" d="M118 104C104 82 78 88 58 80C74 66 108 70 120 98Z" />
        <path className="d-v" d="M122 104C136 84 160 92 182 84C166 68 132 72 120 98Z" />
        <path className="d-v" d="M120 104C112 66 118 40 122 12C134 40 132 72 122 104Z" />
        <path className="d-t" d="M84 102H156L148 166H92Z" />
        <rect className="d-o" x="80" y="98" width="80" height="14" rx="3" />
      </>
    ),
  },
  tetera: {
    dibujo: () => (
      <>
        {sombra(66)}
        <path className="d-o sl" d="M168 82C200 70 206 122 164 128" strokeWidth="10" />
        <path className="d-t" d="M74 104C56 100 50 82 34 74L28 82C40 92 46 128 78 134Z" />
        <path className="d-t" d="M66 106C66 78 90 66 120 66S174 78 174 106C174 136 152 156 120 156S66 136 66 106Z" />
        <path className="d-o" d="M88 70C92 58 148 58 152 70C140 76 100 76 88 70Z" />
        <circle className="d-o" cx="120" cy="53" r="8" />
      </>
    ),
  },
  taza: {
    dibujo: () => (
      <>
        {sombra(58)}
        <path className="d-o sl" d="M164 88C196 84 196 132 160 132" strokeWidth="9" />
        <path className="d-t" d="M70 80H168V122C168 146 150 160 120 160S70 146 70 122Z" />
        <rect className="d-o" x="70" y="80" width="98" height="12" rx="4" />
        <path className="d-o sl" d="M100 62C92 52 108 44 100 32M126 62C118 52 134 44 126 32" strokeWidth="5" strokeLinecap="round" />
      </>
    ),
  },
  ropa: {
    dibujo: () => (
      <>
        {sombra(64)}
        <path className="d-t" d="M82 34L50 54L66 84L88 74V156H152V74L174 84L190 54L158 34C152 50 136 56 120 56S88 50 82 34Z" />
        <path className="d-o" d="M82 34C88 50 104 56 120 56S152 50 158 34C150 42 136 46 120 46S90 42 82 34Z" />
        <rect className="d-c" x="88" y="108" width="64" height="8" rx="3" />
        <rect className="d-c" x="88" y="126" width="64" height="8" rx="3" />
      </>
    ),
  },
  audifonos: {
    dibujo: () => (
      <>
        {sombra(56)}
        <path className="d-o sl" d="M62 112V96C62 56 86 34 120 34S178 56 178 96V112" strokeWidth="12" strokeLinecap="round" />
        <rect className="d-t" x="46" y="96" width="38" height="62" rx="14" />
        <rect className="d-t" x="156" y="96" width="38" height="62" rx="14" />
        <rect className="d-c" x="56" y="110" width="18" height="34" rx="8" />
        <rect className="d-c" x="166" y="110" width="18" height="34" rx="8" />
      </>
    ),
  },
  juego: {
    dibujo: () => (
      <>
        {sombra(56)}
        <rect className="d-t" x="62" y="62" width="100" height="100" rx="16" transform="rotate(-8 112 112)" />
        <g className="d-c" transform="rotate(-8 112 112)">
          <circle cx="86" cy="86" r="8" />
          <circle cx="138" cy="86" r="8" />
          <circle cx="112" cy="112" r="8" />
          <circle cx="86" cy="138" r="8" />
          <circle cx="138" cy="138" r="8" />
        </g>
        <rect className="d-o" x="136" y="30" width="52" height="52" rx="10" transform="rotate(14 162 56)" />
        <g className="d-c" transform="rotate(14 162 56)">
          <circle cx="150" cy="44" r="5" />
          <circle cx="174" cy="68" r="5" />
        </g>
      </>
    ),
  },
  mochila: {
    dibujo: () => (
      <>
        {sombra(56)}
        <path className="d-o sl" d="M98 34C98 8 142 8 142 34" strokeWidth="7" />
        <path className="d-t" d="M72 66C72 36 96 26 120 26S168 36 168 66V152A12 12 0 0 1 156 164H84A12 12 0 0 1 72 152Z" />
        <rect className="d-o" x="84" y="106" width="72" height="48" rx="8" />
        <rect className="d-c" x="108" y="44" width="24" height="12" rx="3" />
        <rect className="d-c" x="114" y="120" width="12" height="10" rx="3" />
      </>
    ),
  },
  joya: {
    dibujo: () => (
      <>
        {sombra(50)}
        <circle className="d-o" cx="120" cy="116" r="40" />
        <circle className="d-c" cx="120" cy="116" r="28" />
        <path className="d-t" d="M96 62L108 40H132L144 62L120 92Z" />
        <path className="d-c" d="M108 62H132L120 92Z" />
      </>
    ),
  },
  comida: {
    dibujo: () => (
      <>
        {sombra(40)}
        <rect className="d-o" x="108" y="14" width="24" height="24" rx="4" />
        <path className="d-t" d="M110 36H130V56C130 66 158 72 158 98V150A12 12 0 0 1 146 162H94A12 12 0 0 1 82 150V98C82 72 110 66 110 56Z" />
        <rect className="d-c" x="88" y="100" width="64" height="40" rx="6" />
        <rect className="d-t" x="100" y="112" width="40" height="6" rx="3" />
        <rect className="d-t" x="106" y="124" width="28" height="6" rx="3" />
      </>
    ),
  },
  boleto: {
    dibujo: () => (
      <>
        {sombra(66)}
        <g transform="rotate(-8 120 90)">
          <path className="d-t" d="M40 58H200V84A12 12 0 0 0 200 108V134H40V108A12 12 0 0 0 40 84Z" />
          <rect className="d-o" x="154" y="58" width="4" height="76" />
          <rect className="d-c" x="60" y="76" width="64" height="8" rx="3" />
          <rect className="d-c" x="60" y="94" width="44" height="8" rx="3" />
          <circle className="d-c" cx="178" cy="96" r="10" />
        </g>
      </>
    ),
  },
  caja: {
    dibujo: () => (
      <>
        {sombra(64)}
        <rect className="d-t" x="64" y="82" width="112" height="74" rx="6" />
        <rect className="d-o" x="56" y="62" width="128" height="28" rx="6" />
        <rect className="d-c" x="109" y="62" width="22" height="94" />
        <path className="d-p sl" d="M120 62C98 62 78 52 84 38C92 24 116 40 120 62ZM120 62C142 62 162 52 156 38C148 24 124 40 120 62Z" />
        <circle className="d-t" cx="120" cy="62" r="7" />
      </>
    ),
  },
};

export const CLAVES_DE_DIBUJO = Object.keys(DIBUJOS);

export function DibujoDeIdea({ nombre, tono }: { nombre: string; tono: string }) {
  const clave = claveDeDibujo(nombre);
  return (
    <svg className={`cosa-dibujo ${tono}`} viewBox="0 0 240 180" aria-hidden="true" data-dibujo={clave}>
      {DIBUJOS[clave]!.dibujo()}
    </svg>
  );
}
