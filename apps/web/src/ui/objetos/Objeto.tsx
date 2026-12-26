import { type ReactNode, useEffect, useRef } from "react";
import type { NombreDeObjeto } from "./nombres.ts";
import "./objetos.css";

// Los objetos de Nodo: dibujos sencillos, de formas redondas y dos tonos por color, apoyados en una sombra de suelo. Van sueltos, sin
// cuadro teñido detrás: grandes en las losas de cada tema y medianos en las filas. Los colores salen de --obj-* (los dos temas).
// El grande se mueve un instante la primera vez que entra a la vista (la parte que lleva «mueve») y se queda quieto; tocarlo, o pasarle
// el ratón encima, lo repite. Sin movimiento si así lo pide el sistema (eso lo resuelve objetos.css).

const DIBUJOS: Record<NombreDeObjeto, ReactNode> = {
  cartera: (
    <>
      <g className="mueve">
        <rect className="a" x="15" y="12" width="26" height="18" rx="3" transform="rotate(-10 28 21)" />
        <rect className="p" x="18" y="15" width="10" height="3" rx="1.5" transform="rotate(-10 28 21)" />
        <rect className="o" x="24" y="11" width="26" height="18" rx="3" transform="rotate(8 37 20)" />
      </g>
      <rect className="v2" x="9" y="22" width="46" height="31" rx="8" />
      <rect className="v" x="9" y="26" width="46" height="27" rx="8" />
      <rect className="v2" x="36" y="32" width="21" height="14" rx="6" />
      <circle className="o" cx="44" cy="39" r="2.6" />
      <rect className="brillo" x="14" y="30" width="16" height="2.4" rx="1.2" />
    </>
  ),
  monedas: (
    <>
      <ellipse className="o2" cx="22" cy="50" rx="13" ry="4" />
      <rect className="o2" x="9" y="44" width="26" height="6" />
      <ellipse className="o" cx="22" cy="44" rx="13" ry="4" />
      <ellipse className="o2" cx="22" cy="42" rx="13" ry="4" />
      <rect className="o2" x="9" y="36" width="26" height="6" />
      <ellipse className="o" cx="22" cy="36" rx="13" ry="4" />
      <ellipse className="o2" cx="22" cy="36" rx="8" ry="2.2" />
      <g className="mueve">
        <circle className="o2" cx="45" cy="38" r="13" />
        <circle className="o" cx="43.5" cy="37" r="11.5" />
        <circle className="o2" cx="43.5" cy="37" r="7" />
        <rect className="o" x="42" y="32" width="3" height="10" rx="1.5" />
        <rect className="brillo" x="36" y="31" width="2.4" height="8" rx="1.2" />
      </g>
    </>
  ),
  casa: (
    <>
      <g className="mueve">
        <circle className="humo" cx="44" cy="10" r="3" />
        <circle className="humo" cx="47" cy="5" r="2.2" />
      </g>
      <rect className="r2" x="39" y="13" width="7" height="14" rx="1.5" />
      <rect className="p" x="14" y="27" width="36" height="27" rx="3" />
      <rect className="p2" x="40" y="27" width="10" height="27" rx="2" />
      <path className="r" d="M8 31 L30 12 Q32 10.4 34 12 L56 31 Q57.4 34 54 34 H10 Q6.6 34 8 31Z" />
      <path className="r2" d="M14 34 H50 V36 H14Z" />
      <rect className="a" x="18" y="38" width="8" height="8" rx="2" />
      <path className="c" d="M28 54 V42 Q28 37 32.5 37 Q37 37 37 42 V54Z" />
      <circle className="o" cx="34.5" cy="46.5" r="1.2" />
    </>
  ),
  taza: (
    <>
      <g className="mueve">
        <rect className="humo" x="21" y="6" width="3.4" height="11" rx="1.7" />
        <rect className="humo" x="28" y="3" width="3.4" height="13" rx="1.7" />
        <rect className="humo" x="35" y="7" width="3.4" height="10" rx="1.7" />
      </g>
      <ellipse className="p2" cx="30" cy="53" rx="22" ry="4" />
      <path className="r2" d="M44 30 h3 a7 7 0 0 1 0 14 h-3 v-4 h3 a3 3 0 0 0 0 -6 h-3z" />
      <path className="r" d="M14 22 H45 V42 Q45 52 35 52 H24 Q14 52 14 42Z" />
      <path className="r2" d="M36 22 H45 V42 Q45 52 35 52 H33 Q36 50 36 42Z" />
      <ellipse className="r2" cx="29.5" cy="22" rx="15.5" ry="3.6" />
      <ellipse className="c2" cx="29.5" cy="22.4" rx="13" ry="2.4" />
      <rect className="brillo" x="18" y="27" width="3" height="15" rx="1.5" />
    </>
  ),
  plato: (
    <>
      <g className="mueve">
        <circle className="humo" cx="24" cy="9" r="2.4" />
        <circle className="humo" cx="32" cy="5" r="2.8" />
        <circle className="humo" cx="40" cy="9" r="2.2" />
      </g>
      <circle className="v" cx="22" cy="27" r="7" />
      <circle className="o" cx="33" cy="23" r="8" />
      <circle className="r" cx="43" cy="28" r="6.4" />
      <rect className="v2" x="26" y="25" width="10" height="5" rx="2.5" />
      <path className="a" d="M6 30 H58 Q58 52 32 53 Q6 52 6 30Z" />
      <path className="a2" d="M40 30 H58 Q58 50 36 52.8 Q46 46 40 30Z" />
      <rect className="p" x="4" y="28" width="56" height="5" rx="2.5" />
      <rect className="brillo" x="12" y="36" width="12" height="2.4" rx="1.2" />
    </>
  ),
  auto: (
    <g className="mueve">
      <path className="a2" d="M15 33 L21 20 Q22.4 17 26 17 H40 Q43.6 17 45.4 20 L53 33Z" />
      <path className="p" d="M20.5 31 L24.4 22 Q25 21 26.4 21 H31.5 V31Z" />
      <path className="p" d="M34.5 21 H39.6 Q41 21 41.8 22 L48 31 H34.5Z" />
      <rect className="a" x="6" y="30" width="52" height="16" rx="7" />
      <rect className="a2" x="6" y="40" width="52" height="6" rx="3" />
      <rect className="o" x="52" y="33" width="6" height="4.4" rx="2.2" />
      <rect className="r" x="6" y="33" width="3.4" height="4.4" rx="1.7" />
      <rect className="brillo" x="13" y="34" width="20" height="2.4" rx="1.2" />
      <circle className="n" cx="18" cy="47" r="7" />
      <circle className="p2" cx="18" cy="47" r="2.8" />
      <circle className="n" cx="46" cy="47" r="7" />
      <circle className="p2" cx="46" cy="47" r="2.8" />
    </g>
  ),
  corazon: (
    <g className="mueve">
      <path className="s2" d="M33.5 54 C15 42 9.5 32 9.5 24 C9.5 15.5 15.5 10.5 22.5 10.5 C27.5 10.5 31.5 13.5 33.5 17.5 C35.5 13.5 39.5 10.5 44.5 10.5 C51.5 10.5 57.5 15.5 57.5 24 C57.5 32 52 42 33.5 54Z" />
      <path className="s" d="M31.5 51 C13.5 39.5 8 30 8 22.5 C8 14.5 13.8 9.5 20.5 9.5 C25.5 9.5 29.5 12.5 31.5 16.5 C33.5 12.5 37.5 9.5 42.5 9.5 C49.2 9.5 55 14.5 55 22.5 C55 30 49.5 39.5 31.5 51Z" />
      <rect className="p" x="29" y="22" width="5" height="15" rx="1.6" />
      <rect className="p" x="24" y="27" width="15" height="5" rx="1.6" />
      <ellipse className="brillo" cx="18" cy="18" rx="4.4" ry="2.6" transform="rotate(-35 18 18)" />
    </g>
  ),
  maletin: (
    <>
      <path className="c2" d="M24 21 V17 Q24 12 29 12 H35 Q40 12 40 17 V21 H36.6 V17.4 Q36.6 15.4 34.6 15.4 H29.4 Q27.4 15.4 27.4 17.4 V21Z" />
      <g className="mueve">
        <rect className="c" x="8" y="20" width="48" height="33" rx="7" />
        <path className="c2" d="M8 37 H56 V46 Q56 53 49 53 H15 Q8 53 8 46Z" />
        <rect className="c2" x="8" y="34" width="48" height="3.4" />
        <rect className="o" x="28" y="30" width="8" height="10" rx="2.4" />
        <rect className="brillo" x="13" y="24" width="18" height="2.4" rx="1.2" />
      </g>
    </>
  ),
  pata: (
    <g className="mueve">
      <ellipse className="c2" cx="33.5" cy="42" rx="13" ry="11" />
      <ellipse className="c" cx="32" cy="40.5" rx="12.5" ry="10.5" />
      <ellipse className="c" cx="15.5" cy="27" rx="5.4" ry="6.8" transform="rotate(-20 15.5 27)" />
      <ellipse className="c" cx="25" cy="17" rx="5.4" ry="7" transform="rotate(-6 25 17)" />
      <ellipse className="c" cx="39" cy="17" rx="5.4" ry="7" transform="rotate(6 39 17)" />
      <ellipse className="c" cx="48.5" cy="27" rx="5.4" ry="6.8" transform="rotate(20 48.5 27)" />
      <ellipse className="brillo" cx="26" cy="37" rx="4" ry="2.2" transform="rotate(-20 26 37)" />
    </g>
  ),
  maleta: (
    <g className="mueve">
      <path className="n" d="M25 19 V13 Q25 9 29 9 H35 Q39 9 39 13 V19 H35.6 V13.6 Q35.6 12.4 34.4 12.4 H29.6 Q28.4 12.4 28.4 13.6 V19Z" />
      <rect className="r" x="13" y="18" width="38" height="34" rx="7" />
      <path className="r2" d="M40 18 H44 Q51 18 51 25 V45 Q51 52 44 52 H40Z" />
      <rect className="r2" x="21" y="18" width="4" height="34" />
      <rect className="r2" x="33" y="18" width="4" height="34" />
      <circle className="o" cx="29" cy="32" r="4.4" />
      <circle className="n" cx="20" cy="55" r="3" />
      <circle className="n" cx="44" cy="55" r="3" />
    </g>
  ),
  libro: (
    <>
      <path className="l2" d="M6 22 Q6 18 10 18 H29 L32 20.4 L35 18 H54 Q58 18 58 22 V47 Q58 51 54 51 H36 L32 53.4 L28 51 H10 Q6 51 6 47Z" />
      <path className="p" d="M9 16 Q21 13 31 18.4 V48 Q21 43.4 9 46Z" />
      <path className="p2" d="M33 18.4 Q43 13 55 16 V46 Q43 43.4 33 48Z" />
      <rect className="p2" x="13" y="23" width="13" height="2.2" rx="1.1" />
      <rect className="p2" x="13" y="28.5" width="13" height="2.2" rx="1.1" />
      <rect className="p2" x="13" y="34" width="9" height="2.2" rx="1.1" />
      <path className="p mueve" d="M33 18.4 Q43 13 55 16 V46 Q43 43.4 33 48Z" />
    </>
  ),
  control: (
    <>
      <path className="l2" d="M15 27 Q19 23 25 24 H39 Q45 23 49 27 Q57 35 57 45 Q57 53 51 53 Q47 53 44 47 L42 44 H22 L20 47 Q17 53 13 53 Q7 53 7 45 Q7 35 15 27Z" />
      <path className="l" d="M15 24 Q19 20 25 21 H39 Q45 20 49 24 Q57 32 57 42 Q57 50 51 50 Q47 50 44 44 L42 41 H22 L20 44 Q17 50 13 50 Q7 50 7 42 Q7 32 15 24Z" />
      <rect className="n" x="15" y="29.3" width="11" height="3.6" rx="1.2" />
      <rect className="n" x="18.7" y="25.6" width="3.6" height="11" rx="1.2" />
      <g className="mueve">
        <circle className="o" cx="44" cy="27" r="2.5" />
        <circle className="r" cx="48.5" cy="31.2" r="2.5" />
        <circle className="a" cx="39.5" cy="31.2" r="2.5" />
        <circle className="v" cx="44" cy="35.4" r="2.5" />
      </g>
      <rect className="brillo" x="22" y="23.4" width="12" height="2" rx="1" />
    </>
  ),
  carrito: (
    <>
      <g className="mueve">
        <rect className="v" x="19" y="10" width="9" height="16" rx="2.6" />
        <rect className="v2" x="21" y="7" width="5" height="4" rx="1.4" />
        <circle className="r" cx="36" cy="19" r="6.4" />
        <ellipse className="o" cx="45" cy="21" rx="6.4" ry="4.4" transform="rotate(-25 45 21)" />
      </g>
      <rect className="n" x="4" y="18" width="11" height="4" rx="2" />
      <path className="a" d="M11 22 H55 L50 41 Q49.4 43.4 47 43.4 H20 Q17.6 43.4 17 41Z" />
      <path className="a2" d="M14.2 33 H52.2 L50 41 Q49.4 43.4 47 43.4 H20 Q17.6 43.4 17 41Z" />
      <rect className="a2" x="24" y="24" width="2.4" height="17" rx="1.2" />
      <rect className="a2" x="32" y="24" width="2.4" height="17" rx="1.2" />
      <rect className="a2" x="40" y="24" width="2.4" height="17" rx="1.2" />
      <rect className="n" x="18" y="46" width="31" height="3" rx="1.5" />
      <circle className="n" cx="22" cy="53" r="3.6" />
      <circle className="n" cx="45" cy="53" r="3.6" />
    </>
  ),
  autobus: (
    <g className="mueve">
      <rect className="o" x="5" y="13" width="54" height="35" rx="8" />
      <path className="o2" d="M5 36 H59 V40 Q59 48 51 48 H13 Q5 48 5 40Z" />
      <rect className="p" x="10" y="19" width="10" height="11" rx="2.4" />
      <rect className="p" x="23" y="19" width="10" height="11" rx="2.4" />
      <rect className="p" x="36" y="19" width="8" height="11" rx="2.4" />
      <rect className="a" x="47" y="19" width="8" height="16" rx="2.4" />
      <rect className="p" x="52" y="39" width="5" height="3.6" rx="1.8" />
      <rect className="brillo" x="10" y="33" width="30" height="2" rx="1" />
      <circle className="n" cx="17" cy="48" r="6.4" />
      <circle className="p2" cx="17" cy="48" r="2.6" />
      <circle className="n" cx="46" cy="48" r="6.4" />
      <circle className="p2" cx="46" cy="48" r="2.6" />
    </g>
  ),
  foco: (
    <>
      <g className="mueve">
        <rect className="o" x="30.8" y="1" width="2.4" height="5" rx="1.2" />
        <rect className="o" x="11" y="11" width="2.4" height="5" rx="1.2" transform="rotate(-45 12.2 13.5)" />
        <rect className="o" x="50.6" y="11" width="2.4" height="5" rx="1.2" transform="rotate(45 51.8 13.5)" />
        <rect className="o" x="4" y="27" width="5" height="2.4" rx="1.2" />
        <rect className="o" x="55" y="27" width="5" height="2.4" rx="1.2" />
      </g>
      <path className="o2" d="M33.5 12 A16 16 0 0 1 44 40 Q41 43 41 45 H27 Q27 43 24 40 A16 16 0 0 1 33.5 12Z" />
      <path className="o" d="M32 11 A15 15 0 0 1 41.4 37.6 Q38.4 40.6 38.4 43 H25.6 Q25.6 40.6 22.6 37.6 A15 15 0 0 1 32 11Z" />
      <rect className="p2" x="25" y="44" width="14" height="4" rx="2" />
      <rect className="p2" x="26" y="49" width="12" height="4" rx="2" />
      <rect className="n" x="29" y="53.4" width="6" height="3" rx="1.5" />
      <ellipse className="brillo" cx="25.5" cy="21" rx="3" ry="5" transform="rotate(25 25.5 21)" />
    </>
  ),
  nota: (
    <g className="mueve">
      <rect className="l2" x="23" y="15" width="4" height="31" rx="1.4" />
      <rect className="l2" x="45" y="10" width="4" height="31" rx="1.4" />
      <path className="l2" d="M23 15 L49 9.4 V17 L23 22.6Z" />
      <ellipse className="l" cx="18.5" cy="46" rx="8.4" ry="6.4" transform="rotate(-20 18.5 46)" />
      <ellipse className="l" cx="40.5" cy="41" rx="8.4" ry="6.4" transform="rotate(-20 40.5 41)" />
      <ellipse className="brillo" cx="15.5" cy="44" rx="2.6" ry="1.4" transform="rotate(-20 15.5 44)" />
    </g>
  ),
  portapapeles: (
    <>
      <rect className="c2" x="14" y="11" width="38" height="45" rx="6" />
      <rect className="c" x="12" y="10" width="38" height="44" rx="6" />
      <rect className="p" x="16" y="16" width="30" height="34" rx="2.4" />
      <rect className="n" x="23" y="7" width="16" height="8" rx="3" />
      <g className="mueve">
        <rect className="v" x="20" y="22" width="6" height="6" rx="1.8" />
        <rect className="v" x="20" y="31" width="6" height="6" rx="1.8" />
      </g>
      <rect className="p2" x="20" y="40" width="6" height="6" rx="1.8" />
      <rect className="p2" x="29" y="24" width="13" height="2.2" rx="1.1" />
      <rect className="p2" x="29" y="33" width="13" height="2.2" rx="1.1" />
      <rect className="p2" x="29" y="42" width="9" height="2.2" rx="1.1" />
    </>
  ),
  regalo: (
    <>
      <rect className="s" x="12" y="30" width="40" height="24" rx="3.4" />
      <rect className="s2" x="38" y="30" width="14" height="24" rx="3" />
      <rect className="o" x="29" y="30" width="6" height="24" />
      <g className="mueve">
        <ellipse className="o2" cx="25.5" cy="17" rx="7.4" ry="4.4" transform="rotate(20 25.5 17)" />
        <ellipse className="o2" cx="38.5" cy="17" rx="7.4" ry="4.4" transform="rotate(-20 38.5 17)" />
        <rect className="s2" x="9" y="21" width="46" height="11" rx="3.4" />
        <rect className="o" x="29" y="21" width="6" height="11" />
        <circle className="o" cx="32" cy="20" r="3.4" />
      </g>
    </>
  ),
  olla: (
    <>
      <g className="mueve">
        <circle className="humo" cx="25" cy="10" r="2.6" />
        <circle className="humo" cx="33" cy="6" r="3" />
        <circle className="humo" cx="40" cy="11" r="2.2" />
      </g>
      <rect className="n" x="4" y="30" width="9" height="5" rx="2.5" />
      <rect className="n" x="51" y="30" width="9" height="5" rx="2.5" />
      <path className="r" d="M10 26 H54 V43 Q54 53 44 53 H20 Q10 53 10 43Z" />
      <path className="r2" d="M42 26 H54 V43 Q54 53 44 53 H40 Q42 50 42 43Z" />
      <path className="r2" d="M8 26 Q8 17 32 17 Q56 17 56 26Z" />
      <rect className="n" x="28" y="13" width="8" height="5" rx="2.5" />
      <rect className="brillo" x="15" y="31" width="3" height="13" rx="1.5" />
    </>
  ),
  documento: (
    <>
      <path className="p2" d="M18 10 H42 L52 20 V55 Q52 58 49 58 H18 Q15 58 15 55 V13 Q15 10 18 10Z" />
      <path className="p" d="M16 8 H40 L50 18 V53 Q50 56 47 56 H16 Q13 56 13 53 V11 Q13 8 16 8Z" />
      <path className="p2" d="M40 8 V15.4 Q40 18 42.6 18 H50Z" />
      <rect className="p2" x="19" y="22" width="18" height="2.4" rx="1.2" />
      <rect className="p2" x="19" y="28" width="24" height="2.4" rx="1.2" />
      <rect className="p2" x="19" y="34" width="21" height="2.4" rx="1.2" />
      <g className="mueve">
        <circle className="r" cx="39" cy="46" r="6.4" />
        <circle className="r2" cx="39" cy="46" r="3.4" />
      </g>
    </>
  ),
  bolsa: (
    <g className="mueve">
      <path className="n" d="M23 22 V18 Q23 9 32 9 Q41 9 41 18 V22 H37.6 V18 Q37.6 12.4 32 12.4 Q26.4 12.4 26.4 18 V22Z" />
      <path className="s" d="M13 21 H51 L54 52 Q54.4 56 50.4 56 H13.6 Q9.6 56 10 52Z" />
      <path className="s2" d="M40 21 H51 L54 52 Q54.4 56 50.4 56 H42Z" />
      <circle className="n" cx="23" cy="28" r="1.8" />
      <circle className="n" cx="41" cy="28" r="1.8" />
      <rect className="brillo" x="16" y="33" width="3" height="14" rx="1.5" />
    </g>
  ),
  caja: (
    <>
      <path className="c" d="M8 24 L32 14 L56 24 V46 L32 56 L8 46Z" />
      <path className="c2" d="M32 34 L56 24 V46 L32 56Z" />
      <path className="o mueve" d="M20 19 L44 29 V36 L40 37.6 V31 L16 21Z" />
      <path className="p2" d="M8 24 L32 34 L56 24 L32 14Z" opacity="0.35" />
    </>
  ),
};

export type { NombreDeObjeto } from "./nombres.ts";

// un solo observador para todos: «juega» se pone al entrar a la vista y «fuera» pausa lo que salga a medio gesto
let observador: IntersectionObserver | null = null;
const vigilar = () =>
  (observador ??= new IntersectionObserver(
    (entradas) => {
      for (const e of entradas) {
        e.target.classList.toggle("fuera", !e.isIntersecting);
        if (e.isIntersecting) e.target.classList.add("juega");
      }
    },
    { threshold: 0.4 },
  ));

/** Vuelve a dar el gesto, si no lo está dando ya. */
export function repetir(el: SVGSVGElement | null) {
  if (!el || el.getAnimations({ subtree: true }).some((a) => a.playState === "running")) return;
  el.classList.remove("juega");
  void el.getBoundingClientRect();
  el.classList.add("juega");
}

/** Un objeto dibujado. Es adorno: el texto de al lado dice qué es. */
export function Objeto({ que, tamano = "medio" }: { que: NombreDeObjeto; tamano?: "grande" | "medio" }) {
  const ref = useRef<SVGSVGElement>(null);
  const grande = tamano === "grande";
  useEffect(() => {
    const el = ref.current;
    if (!grande || !el || typeof IntersectionObserver === "undefined") return;
    vigilar().observe(el);
    return () => observador?.unobserve(el);
  }, [grande]);
  return (
    <svg
      ref={ref}
      className={`objeto obj-${tamano} obj-${que}`}
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
      onClick={grande ? () => repetir(ref.current) : undefined}
      onPointerEnter={grande ? (e) => e.pointerType === "mouse" && repetir(ref.current) : undefined}
    >
      <ellipse className="suelo" cx="32" cy="58.4" rx="22" ry="3.2" />
      {DIBUJOS[que]}
    </svg>
  );
}
