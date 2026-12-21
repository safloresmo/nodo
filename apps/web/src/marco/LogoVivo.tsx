import { useEffect, useRef } from "react";
import { cuadro, duracion, ENTRADA, VUELTA } from "./trazos.ts";

/** El logotipo que pasa por barras, línea y dona antes de quedar en la marca: una vez al entrar o, con `espera`, en vueltas mientras algo carga. */
export function LogoVivo({ espera = false }: { espera?: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  const secuencia = espera ? VUELTA : ENTRADA;
  const total = duracion(secuencia);
  useEffect(() => {
    const trazos = svg.current!.querySelectorAll("path");
    const pintar = (ms: number) => {
      cuadro(secuencia, ms).forEach((t, i) => {
        trazos[i]!.setAttribute("d", t.d);
        trazos[i]!.setAttribute("stroke-width", String(t.grosor));
        trazos[i]!.setAttribute("stroke-opacity", String(t.tono ?? 1));
      });
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return pintar(total);
    let id = 0;
    let inicio: number | null = null;
    let pausado = 0;
    const paso = (ahora: number) => {
      const ms = ahora - (inicio ??= ahora);
      pintar(espera ? ms % total : Math.min(ms, total));
      if (espera || ms < total) id = requestAnimationFrame(paso);
    };
    // con la pestaña oculta no se pinta; al volver sigue donde iba
    const visible = () => {
      if (document.hidden) {
        cancelAnimationFrame(id);
        pausado = performance.now();
      } else if (inicio !== null && pausado) {
        inicio += performance.now() - pausado;
        pausado = 0;
        id = requestAnimationFrame(paso);
      }
    };
    document.addEventListener("visibilitychange", visible);
    id = requestAnimationFrame(paso);
    return () => {
      cancelAnimationFrame(id);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [espera, secuencia, total]);
  return (
    <svg ref={svg} viewBox="0 0 64 64" aria-hidden="true" className="logo-vivo" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      {cuadro(secuencia, 0).map((t, i) => (
        <path key={i} d={t.d} strokeWidth={t.grosor} strokeLinecap={i < 3 ? "butt" : undefined} />
      ))}
    </svg>
  );
}
