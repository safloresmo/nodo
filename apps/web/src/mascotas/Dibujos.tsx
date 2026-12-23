import { type CSSProperties, useId } from "react";
import { claveDePelo } from "./datos.ts";

// Los dibujos de Mascotas: cada animal en su cama con su plato. El plato baja con el alimento que queda (el dato real), y el pelaje es el
// color que se eligió. Sin importes: el plato habla de días y de kilos, nunca de dinero. Todo se pinta con variables de diseño.

const BOCA = "M150 112H206Q202 134 178 134Q154 134 150 112Z";
const FONDO = 134;
const ALTO = 22;

/** Un animal sentado sobre su cama, con el pelaje en la variable --pelaje del propio dibujo. */
function Animal({ especie }: { especie: string }) {
  switch (especie) {
    case "Perro":
      return (
        <g className="m-pelo">
          <path d="M58 98Q44 96 44 78Q50 80 58 90Z" />
          <ellipse cx="84" cy="97" rx="27" ry="19" />
          <rect x="92" y="62" width="20" height="14" rx="7" transform="rotate(-8 100 70)" />
          <circle cx="100" cy="70" r="16" />
          <path d="M88 58Q80 60 82 78Q90 80 94 66Z" className="m-oreja" />
          <ellipse cx="111" cy="75" rx="9" ry="6.5" className="m-hocico" />
          <circle cx="118" cy="73" r="2.4" className="m-nariz" />
          <circle cx="103" cy="66" r="2" className="m-ojo" />
          <path d="M72 112V104M96 112V104" />
        </g>
      );
    case "Gato":
      return (
        <g className="m-pelo">
          <path d="M60 104Q36 104 38 80Q40 68 50 70" fill="none" className="m-cola-borde" />
          <path d="M60 104Q36 104 38 80Q40 68 50 70" fill="none" className="m-cola" />
          <ellipse cx="84" cy="98" rx="25" ry="18" />
          <circle cx="98" cy="72" r="15" />
          <path d="M86 62L88 46L98 58ZM100 58L110 46L112 64Z" />
          <circle cx="104" cy="71" r="2" className="m-ojo" />
          <circle cx="93" cy="71" r="2" className="m-ojo" />
          <path d="M98 76L96 79M98 76L100 79M82 76L70 74M82 79L70 80M114 76L124 74M114 79L124 80" className="m-fino" />
        </g>
      );
    case "Ave":
      return (
        <g className="m-pelo">
          <path d="M60 92Q66 112 88 110Q112 108 112 82Q112 62 92 62Q74 62 68 78Z" />
          <circle cx="102" cy="64" r="12" />
          <path d="M112 62L124 66L112 70Z" className="m-pico" />
          <circle cx="104" cy="62" r="2" className="m-ojo" />
          <path d="M72 84Q86 78 92 92Q82 104 70 98Z" className="m-oreja" />
          <path d="M60 94L46 108L62 100Z" />
          <path d="M84 110V118M94 110V118" className="m-fino" />
          <path d="M70 118H108" />
        </g>
      );
    case "Conejo":
      return (
        <g className="m-pelo">
          <circle cx="58" cy="98" r="7" />
          <ellipse cx="84" cy="98" rx="25" ry="18" />
          <circle cx="102" cy="76" r="14" />
          <ellipse cx="96" cy="48" rx="5.5" ry="17" transform="rotate(-8 96 48)" />
          <ellipse cx="108" cy="49" rx="5.5" ry="17" transform="rotate(10 108 49)" />
          <circle cx="107" cy="75" r="2" className="m-ojo" />
          <circle cx="114" cy="80" r="2" className="m-nariz" />
        </g>
      );
    case "Roedor":
      return (
        <g className="m-pelo">
          <path d="M58 108Q42 108 40 94" fill="none" className="m-fino" />
          <ellipse cx="84" cy="94" rx="26" ry="21" />
          <circle cx="76" cy="76" r="7" />
          <circle cx="98" cy="76" r="7" />
          <circle cx="97" cy="90" r="2" className="m-ojo" />
          <circle cx="108" cy="97" r="2.6" className="m-nariz" />
          <path d="M104 104L98 104" className="m-fino" />
        </g>
      );
    case "Reptil":
      return (
        <g className="m-pelo">
          <path d="M40 112Q44 100 62 104Q80 108 98 100Q110 94 116 100L120 108Q108 112 96 112Q76 116 62 112Q50 110 40 112Z" />
          <path d="M40 112Q30 112 26 104" fill="none" />
          <path d="M70 104L66 96M90 102L92 94M70 112L66 118M92 110L96 118" className="m-fino" />
          <circle cx="108" cy="99" r="2" className="m-ojo" />
          <circle cx="72" cy="105" r="2.4" className="m-mancha" />
          <circle cx="84" cy="105" r="2.4" className="m-mancha" />
        </g>
      );
    case "Pez":
      return null;
    default:
      return (
        <g className="m-pelo">
          <ellipse cx="84" cy="98" rx="17" ry="14" />
          <ellipse cx="58" cy="74" rx="7" ry="10" transform="rotate(-18 58 74)" />
          <ellipse cx="76" cy="62" rx="7" ry="10" />
          <ellipse cx="94" cy="62" rx="7" ry="10" />
          <ellipse cx="110" cy="74" rx="7" ry="10" transform="rotate(18 110 74)" />
        </g>
      );
  }
}

function Pecera() {
  return (
    <g>
      <path d="M44 62Q40 128 84 128Q128 128 124 62Z" className="m-vidrio" />
      <path d="M45 78Q86 70 123 78Q124 128 84 128Q44 128 45 78Z" className="m-agua" />
      <g className="m-pelo">
        <ellipse cx="86" cy="100" rx="17" ry="10" />
        <path d="M69 100L58 91V109Z" />
        <circle cx="95" cy="98" r="2" className="m-ojo" />
      </g>
      <path d="M104 86a2 2 0 1 1 .1 0M110 76a2.6 2.6 0 1 1 .1 0" className="m-fino" />
      <path d="M44 62H124" />
    </g>
  );
}

/**
 * La escena de una mascota. `resta` (0 a 1) es lo que queda del costal; `plato` dice qué se pinta en él: sin dato (contorno punteado que
 * invita a anotarlo), con alimento (nivel real) o vacío.
 */
export function Escena({ especie, color, resta, plato, titulo, solo = false, className = "" }: { especie: string; color: string | null; resta: number; plato: "sin" | "con"; titulo?: string; /** Solo el plato, sin el animal ni su cama. */ solo?: boolean; className?: string }) {
  const id = useId();
  const nivel = Math.max(0, Math.min(1, resta));
  const y = FONDO - ALTO * nivel;
  return (
    <svg className={`m-escena ${className}`.trim()} viewBox={solo ? "142 78 72 62" : "0 0 240 150"} style={{ "--pelaje": claveDePelo(color) } as CSSProperties} role={titulo ? "img" : undefined} aria-label={titulo} aria-hidden={titulo ? undefined : true} focusable="false">
      {!solo && <rect className="m-piso" x="0" y="124" width="240" height="26" />}
      {solo ? null : especie === "Pez" ? (
        <Pecera />
      ) : (
        <>
          <ellipse className="m-cama" cx="84" cy="116" rx="62" ry="11" />
          <path className="m-borde" d="M22 116Q22 127 84 127Q146 127 146 116" />
          <Animal especie={especie} />
        </>
      )}
      <clipPath id={id}>
        <path d={BOCA} />
      </clipPath>
      {plato === "sin" ? (
        <path className="m-plato-sin" d={BOCA} />
      ) : (
        <>
          <path className="m-plato-fondo" d={BOCA} />
          {nivel > 0 && (
            <g clipPath={`url(#${id})`}>
              <rect className="m-comida" x="148" y={y} width="60" height={FONDO - y + 2} />
              <path className="m-comida-tope" d={`M148 ${y}Q163 ${y - 5} 178 ${y}T208 ${y}`} />
            </g>
          )}
          <path className="m-plato" d={BOCA} />
        </>
      )}
      <path className="m-plato" d="M150 112H206" />
      {plato === "sin" && !solo && (
        <text className="m-duda" x="178" y="104" textAnchor="middle" fontSize="20">
          ?
        </text>
      )}
    </svg>
  );
}
