import { useEffect, type RefObject } from "react";

const calma = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
let reuniendo: Animation[] | null = null;

/** Anima con la API del navegador: así repetir la entrada no encima reinicios, y con «reducir movimiento» no se anima nada. */
export function animar(el: Element | null | undefined, cuadros: Keyframe[], duracion: number, retraso = 0): void {
  if (!el || calma()) return;
  const a = el.animate(cuadros, { duration: duracion, delay: retraso, easing: "cubic-bezier(.23, 1, .32, 1)", fill: "backwards" });
  reuniendo?.push(a);
}

/** Corre una animación una vez, cuando el bloque se ve: la gráfica de más abajo espera en su primer cuadro hasta que se llega a ella. */
export function useAlEntrar(ref: RefObject<Element | null>, hacer: (el: Element) => void): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mias: Animation[] = (reuniendo = []);
    hacer(el);
    reuniendo = null;
    if (!mias.length) return;
    mias.forEach((a) => a.pause());
    const o = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      o.disconnect();
      mias.forEach((a) => a.play());
    }, { rootMargin: "0px 0px -40px 0px" });
    o.observe(el);
    // al imprimir no se llega a ninguna: todas en su forma final
    const terminar = () => mias.forEach((a) => a.finish());
    addEventListener("beforeprint", terminar);
    return () => {
      o.disconnect();
      removeEventListener("beforeprint", terminar);
      mias.forEach((a) => a.cancel());
    };
    // solo al montar: los datos nuevos no vuelven a trazar la gráfica
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
