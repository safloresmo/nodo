import { type CSSProperties } from "react";
import { Mascara } from "../../lib/Mascara.tsx";
import { type FilaDeCuarto, cosasTexto, dinero0, pisos } from "./datos.ts";
import { cuartoSvg, muroDe } from "./dibujos.ts";

/** La casa dibujada: un techo y los cuartos que la persona usa, repartidos en pisos de hasta tres. Cada cuarto es un botón. */
export interface NotaDeCuarto {
  texto: string;
  etiqueta: string;
  atrasado: boolean;
}

/** `notas` cambia lo que dice cada cuarto (por ejemplo, los quehaceres que le tocan) y marca los atrasados. */
export function Casita({ cuartos, elegido, alElegir, notas }: { cuartos: FilaDeCuarto[]; elegido: string | null; alElegir?: ((cuarto: string) => void) | undefined; notas?: Record<string, NotaDeCuarto> | undefined }) {
  const filas = pisos(cuartos.length);
  const span: number[] = filas.flatMap((n) => Array.from({ length: n }, () => 6 / n));
  return (
    <div className="casa" data-n={cuartos.length}>
      <svg className="techo" viewBox="0 0 700 74" preserveAspectRatio="none" aria-hidden="true">
        <path d="M536 4H584V60H536Z" className="chimenea" />
        <path d="M0 74L58 12H642L700 74Z" className="tejas" />
        <path d="M36 36H664M16 57H684" stroke="black" strokeOpacity=".16" strokeWidth="2" />
      </svg>
      <div className="cuartos" role="group" aria-label="Los cuartos de tu casa">
        {cuartos.map((c, i) => {
          const nota = notas?.[c.cuarto];
          const etiqueta = nota ? `${c.cuarto}, ${nota.etiqueta}` : `${c.cuarto}, ${cosasTexto(c.cosas)}${c.cosas ? `, ${dinero0(c.total)}` : ""}`;
          const contenido = (
            <>
              <span className="dibujo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: cuartoSvg(c.cuarto, c.tipo) }} />
              <span className="rotulo">
                <b>{c.cuarto}</b>
                <small>{nota ? nota.texto : c.cosas === 0 ? "Sin cosas" : <Mascara texto={dinero0(c.total)} />}</small>
              </span>
            </>
          );
          const estilo = { "--muro": muroDe(c.cuarto, c.tipo), "--span": span[i] } as CSSProperties;
          return alElegir ? (
            <button key={`${i}-${c.cuarto}`} type="button" className="cuarto" data-atrasado={nota?.atrasado || undefined} style={estilo} aria-pressed={elegido === c.cuarto} aria-label={etiqueta} onClick={() => alElegir(c.cuarto)}>
              {contenido}
            </button>
          ) : (
            <div key={`${i}-${c.cuarto}`} className="cuarto" data-atrasado={nota?.atrasado || undefined} style={estilo} role="img" aria-label={etiqueta}>
              {contenido}
            </div>
          );
        })}
      </div>
    </div>
  );
}
