import { useRef } from "react";
import { animar, useAlEntrar } from "./animar.ts";

/** El riel de avance hacia una meta. Se llena al entrar; en rojo solo cuando se pasó del tope. */
export function Riel({ valor, meta, etiqueta, texto }: { valor: number; meta: number; etiqueta: string; texto: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const proporcion = meta > 0 ? Math.min(Math.max(valor / meta, 0), 1) : 0;
  useAlEntrar(ref, (el) => animar(el.firstElementChild, [{ transform: "scaleX(.2)" }, { transform: "none" }], 450, 300));
  const tapado = texto.includes("oculto");
  return (
    <div ref={ref} className={`riel${valor > meta ? " pasado" : ""}`} role="progressbar" aria-label={etiqueta} aria-valuemin={tapado ? undefined : 0} aria-valuemax={tapado ? undefined : meta} aria-valuenow={tapado ? undefined : Math.max(valor, 0)} aria-valuetext={texto}>
      <i style={{ width: `${proporcion * 100}%` }} />
    </div>
  );
}
