import type { CSSProperties, ReactNode } from "react";
import { type FormatoCifra, cambioDeSerie, cifraTexto, dinero, fechaCorta, numero } from "../lib/formato.ts";
import { PALABRA } from "../lib/oculto.ts";
import { Mascara } from "../lib/Mascara.tsx";
import type { Ok } from "./tipos.ts";
import { Mini } from "./Mini.tsx";
import { Riel } from "./Riel.tsx";

/** Un número que nunca se parte: si no cabe, se encoge según sus dígitos (cada hoja da el ancho con `cqi`). */
const Cuerpo = ({ texto }: { texto: string }) => (
  <span className="num" style={{ "--dig": texto.length } as CSSProperties}>
    {texto}
  </span>
);

/** Un número con su unidad: la moneda va más chica, al lado. */
export function Numero({ valor, formato, moneda }: { valor: number | null; formato: FormatoCifra; moneda?: string | undefined }) {
  if (valor === null) return <span className="sin-registrar">Sin registrar</span>;
  if (formato === "porcentaje") return <>{numero(valor)} %</>;
  if (formato === "medida") return <Mascara texto={cifraTexto(valor, "medida")} />;
  if (formato === "dinero") {
    const d = dinero(valor, moneda);
    if (d.monto === PALABRA) return <Mascara texto={PALABRA} />;
    return (
      <>
        <Cuerpo texto={d.monto} />
        <wbr />
        <small className="moneda">{d.moneda}</small>
      </>
    );
  }
  return <Cuerpo texto={numero(valor)} />;
}

/** La frase por omisión de una hoja principal sin la suya: la tendencia dicha en una línea (la meta ya la dice su barra). */
function fraseAuto(d: Ok<"cifra">): string | null {
  const frase = d.serie ? cambioDeSerie(d.serie, d.formato, d.moneda) : null;
  return frase && `${frase}.`;
}

/** `frase`: lo que dice la hoja principal (ya armado con los datos del tablero); `accion`: el botón de apoyo, como «Hecho». */
export function Cifra({ d, titulo, foco, frase, pie, accion }: { d: Ok<"cifra">; titulo: string; foco?: boolean; frase?: string | null; pie?: string | null; accion?: ReactNode }) {
  const meta = d.meta;
  const dicha = foco ? (frase ?? fraseAuto(d)) : null;
  return (
    <div className="cifra-caja">
      {dicha && <p className="frase">{dicha}</p>}
      <p className={foco && d.valor !== null && d.valor < 0 ? "cifra-valor negativo" : "cifra-valor"}>
        <Numero valor={d.valor} formato={d.formato} moneda={d.moneda} />
      </p>
      {meta !== undefined && d.valor !== null && <Avance valor={d.valor} meta={meta} formato={d.formato} moneda={d.moneda} titulo={titulo} />}
      {d.serie && <Tendencia serie={d.serie} formato={d.formato} moneda={d.moneda} titulo={titulo} alto={foco ? 72 : 44} conFrase={!foco} />}
      {(accion || pie) && (
        <div className="cifra-accion">
          {accion}
          {pie && <span className="pie">{pie}</span>}
        </div>
      )}
    </div>
  );
}

/** La minigráfica bajo una cifra, con lo que dice para quien no la ve. */
export function Tendencia({ serie, formato, moneda, titulo, alto, conFrase = true }: { conFrase?: boolean; serie: { fecha: string; valor: number }[]; formato: FormatoCifra; moneda: string | undefined; titulo: string; alto?: number }) {
  if (serie.length < 2) return null;
  const primero = serie[0]!;
  const ultimo = serie.at(-1)!;
  const frase = cambioDeSerie(serie, formato, moneda);
  return (
    <div className="tendencia">
      <Mini puntos={serie} alto={alto} descripcion={`${titulo}: de ${cifraTexto(primero.valor, formato, moneda)} el ${fechaCorta(primero.fecha)} a ${cifraTexto(ultimo.valor, formato, moneda)} el ${fechaCorta(ultimo.fecha)}.`} />
      {conFrase && frase && <p className="pie">{frase}.</p>}
    </div>
  );
}

/** «de $X» con su riel; si se pasó, lo dice con cuánto. */
export function Avance({ valor, meta, formato, moneda, titulo }: { valor: number; meta: number; formato: FormatoCifra; moneda: string | undefined; titulo: string }) {
  const pasado = valor > meta;
  const porcentaje = meta > 0 ? Math.round((valor / meta) * 100) : 0;
  const texto = `${porcentaje} % de ${cifraTexto(meta, formato, moneda)}`;
  return (
    <div className="avance">
      <p className="avance-texto">
        <span>de {cifraTexto(meta, formato, moneda)}</span>
        <span className={pasado ? "rojo" : undefined}>{porcentaje} %</span>
      </p>
      <Riel valor={valor} meta={meta} etiqueta={titulo} texto={texto} />
      {pasado && <p className="rojo avance-pasado">Pasa de la meta por {cifraTexto(valor - meta, formato, moneda)}.</p>}
    </div>
  );
}
