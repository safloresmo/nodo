import type { CSSProperties } from "react";
import { cifraTexto } from "../lib/formato.ts";
import type { Ok } from "./tipos.ts";
import { Numero, Tendencia } from "./Cifra.tsx";
import { Riel } from "./Riel.tsx";

/** De 2 a 4 cifras en una sola hoja, separadas por rayas finas. Una cifra con su aclaración la dice debajo; con «meta», muestra qué parte de ella es. */
export function Tira({ d }: { d: Ok<"tira"> }) {
  return (
    <div className="tira" style={{ "--n": d.cifras.length } as CSSProperties}>
      {d.cifras.map((c, i) => {
        const parte = c.meta !== undefined && c.meta > 0 && c.valor !== null ? Math.max(0, Math.round((c.valor / c.meta) * 100)) : null;
        return (
          <div key={i} className="tira-cifra">
            <p className="tira-titulo">{c.titulo}</p>
            <p className="tira-valor">
              <Numero valor={c.valor} formato={c.formato} moneda={c.moneda} />
            </p>
            {c.nota && <p className="tira-nota">{c.nota}</p>}
            {c.serie && <Tendencia serie={c.serie} formato={c.formato} moneda={c.moneda} titulo={c.titulo} />}
            {parte !== null && (
              <div className="tira-parte">
                <Riel valor={c.valor!} meta={c.meta!} etiqueta={c.titulo} texto={`${parte} % de ${cifraTexto(c.meta!, c.formato, c.moneda)}`} />
                <p className="tira-nota">{parte} % de {cifraTexto(c.meta!, c.formato, c.moneda)}</p>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
