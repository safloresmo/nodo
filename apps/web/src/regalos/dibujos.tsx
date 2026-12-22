import type { ReactNode } from "react";

// Una familia chica de dibujos genéricos para una idea sin foto, elegida por una palabra de su nombre. Sin marcas ni fotos; los colores
// salen de clases del CSS (tono de la persona, tinta y hoja), nunca escritos aquí. Sin coincidencia se dibuja un regalo envuelto.
const sombra = (rx = 62) => <ellipse className="sombra" cx="120" cy="162" rx={rx} ry="6" />;

const DIBUJOS: Record<string, { palabras: RegExp; dibujo: () => ReactNode }> = {
  libro: {
    palabras: /libro|novela|cuaderno|revista|agenda|diario|manga|comic/,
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
    palabras: /planta|maceta|flor|cactus|suculent|ramo|orquidea|helecho|bonsai/,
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
    palabras: /tetera|\bte\b|infusion|barro/,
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
    palabras: /taza|cafe|vaso|termo|jarra|cafetera|chocolate caliente|mug/,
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
    palabras: /bufanda|camisa|playera|camiseta|sudadera|sueter|chamarra|abrigo|gorro|guante|calcet|pantal|vestido|zapat|tenis|ropa|bata|pijama|falda|chaleco|cobija/,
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
    palabras: /audifon|bocina|auricular|parlante|radio|musica|vinil|disco|microfono|bluetooth/,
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
    palabras: /juego|consola|videojuego|rompecabez|lego|carta|ajedrez|dado|domino|puzzle|control/,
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
    palabras: /mochila|bolsa|cartera|bolso|maleta|backpack|monedero|portafolio|lonchera|paraguas/,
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
    palabras: /anillo|collar|pulsera|arete|joya|reloj|cadena|dije|diamante|broche/,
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
    palabras: /vino|cerveza|pastel|galleta|dulce|comida|botella|licor|queso|mermelada|miel|tequila|whisky|canasta|chocolate|cena|pan\b/,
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
    palabras: /boleto|entrada|concierto|viaje|cine|teatro|experiencia|spa|curso|vuelo|pase|masaje|clase|suscripcion|membresia/,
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
    palabras: /$^/,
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

const sinAcentos = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** La clave del dibujo de una idea: la primera familia cuya palabra aparece en el nombre; «caja» si ninguna. */
export function claveDeDibujo(nombre: string): string {
  const n = sinAcentos(nombre);
  return Object.entries(DIBUJOS).find(([k, d]) => k !== "caja" && d.palabras.test(n))?.[0] ?? "caja";
}
export const CLAVES_DE_DIBUJO = Object.keys(DIBUJOS);

export function DibujoDeIdea({ nombre, tono }: { nombre: string; tono: string }) {
  const clave = claveDeDibujo(nombre);
  return (
    <svg className={`cosa-dibujo ${tono}`} viewBox="0 0 240 180" aria-hidden="true" data-dibujo={clave}>
      {DIBUJOS[clave]!.dibujo()}
    </svg>
  );
}
