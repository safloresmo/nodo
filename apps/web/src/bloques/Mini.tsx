import { type RefObject, useEffect, useRef, useState } from "react";
import { animar, useAlEntrar } from "./animar.ts";

/** El ancho y el alto de la caja: la minigráfica crece hasta llenar el alto que le sobra a su hoja. */
function useTamano(ref: RefObject<HTMLElement | null>, minimo: number): [number, number] {
  const [medida, setMedida] = useState<[number, number]>([320, minimo]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const leer = (r: { width: number; height: number }) => setMedida([Math.round(r.width) || 320, Math.max(minimo, Math.round(r.height))]);
    leer(el.getBoundingClientRect());
    const o = new ResizeObserver(([e]) => e && leer(e.contentRect));
    o.observe(el);
    return () => o.disconnect();
  }, [ref, minimo]);
  return medida;
}

/** Una minigráfica sin ejes: la forma de la serie y su último punto. El texto lo dice quien la usa. */
export function Mini({ puntos, descripcion, alto: minimo = 44 }: { puntos: { fecha: string; valor: number }[]; descripcion: string; alto?: number }) {
  const caja = useRef<HTMLDivElement>(null);
  const [ancho, alto] = useTamano(caja, minimo);
  useAlEntrar(caja, (el) => animar(el.querySelector("path"), [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0)" }], 500, 200));
  if (puntos.length < 2) return null;
  const vs = puntos.map((p) => p.valor);
  const lo = Math.min(...vs);
  const hi = Math.max(...vs);
  const t0 = Date.parse(`${puntos[0]!.fecha}T00:00:00Z`);
  const lapso = Date.parse(`${puntos.at(-1)!.fecha}T00:00:00Z`) - t0 || 1;
  const x = (f: string) => 6 + ((Date.parse(`${f}T00:00:00Z`) - t0) / lapso) * (ancho - 12);
  const y = (v: number) => 6 + (alto - 12) - (hi === lo ? 0.5 : (v - lo) / (hi - lo)) * (alto - 12);
  const ultimo = puntos.at(-1)!;
  return (
    <div ref={caja} className="mini" style={{ minHeight: minimo }}>
      <svg width={ancho} height={alto} role="img" aria-label={descripcion}>
        <path d={puntos.map((p, i) => `${i ? "L" : "M"}${x(p.fecha).toFixed(1)} ${y(p.valor).toFixed(1)}`).join("")} />
        <circle cx={x(ultimo.fecha)} cy={y(ultimo.valor)} r={4} />
      </svg>
    </div>
  );
}
