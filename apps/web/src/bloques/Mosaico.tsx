import { useOculto } from "../lib/useOculto.ts";
import type { Ok } from "./tipos.ts";
import { corto, porciento } from "./graficas/util.ts";
import { mosaico } from "./mosaico.ts";

type Parte = Ok<"composicion">["partes"][number];

/** Cada parte es un bloque cuya área es lo que pesa: se comparan de un vistazo. Con importes ocultos, todos pesan igual. */
export function Mosaico({ d, activo, sobre }: { d: Ok<"composicion">; activo: number | null; sobre: (i: number) => object }) {
  const oculto = useOculto();
  const partes: Parte[] = d.partes;
  const cajas = mosaico(partes.map((p) => (oculto ? 1 : p.valor)), 100, 100);
  const sinNombre = partes.filter((_, i) => !(cajas[i]!.w > 26 && cajas[i]!.h > 20));
  return (
    <>
    <div className="mosaico" role="presentation">
      {cajas.map((c, i) => {
        const p = partes[i]!;
        const grande = c.w * c.h > 900;
        return (
          <div key={p.etiqueta} className={`mosaico-caja cat-fondo-${(i % 6) + 1}${activo === i ? " activa" : activo !== null ? " apagada" : ""}`} style={{ left: `${c.x}%`, top: `${c.y}%`, width: `${c.w}%`, height: `${c.h}%` }} title={`${p.etiqueta}: ${corto(p.valor, d.formato, d.moneda)} · ${porciento(p.valor, d.total)}`} {...sobre(i)}>
            {c.w > 26 && c.h > 20 && (
              <span className="mosaico-texto">
                <b>{p.etiqueta}</b>
                {grande && <small>{oculto ? corto(p.valor, d.formato, d.moneda) : porciento(p.valor, d.total)}</small>}
              </span>
            )}
          </div>
        );
      })}
    </div>
    {sinNombre.length > 0 && (
      <p className="mosaico-resto" aria-hidden="true">
        Más chicos: {sinNombre.map((p) => `${p.etiqueta} ${oculto ? "" : porciento(p.valor, d.total)}`.trim()).join(" · ")}
      </p>
    )}
    </>
  );
}
