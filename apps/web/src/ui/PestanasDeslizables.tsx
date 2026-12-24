import { type ReactNode, useEffect, useRef, useState } from "react";
import "../tablero/tablero.css";

/** Una fila de pestañas. En el teléfono desplaza: la activa queda a la vista y un desvanecido avisa de que hay más a cada lado. */
export function PestanasDeslizables({ etiqueta, clase, actual, children }: { etiqueta: string; clase: string; actual: string; children: ReactNode }) {
  const nav = useRef<HTMLElement>(null);
  const [bordes, setBordes] = useState({ izq: false, der: false });
  useEffect(() => {
    const el = nav.current;
    if (!el) return;
    const medir = () => setBordes({ izq: el.scrollLeft > 4, der: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    const activa = el.querySelector<HTMLElement>('[aria-current="page"]');
    if (activa) el.scrollLeft = activa.offsetLeft - (el.clientWidth - activa.offsetWidth) / 2;
    medir();
    el.addEventListener("scroll", medir, { passive: true });
    const o = new ResizeObserver(medir);
    o.observe(el);
    return () => {
      el.removeEventListener("scroll", medir);
      o.disconnect();
    };
  }, [actual]);
  return (
    <div className="pestanas-caja" data-izq={bordes.izq || undefined} data-der={bordes.der || undefined}>
      <nav className={clase} aria-label={etiqueta} data-pestanas ref={nav}>
        {children}
      </nav>
    </div>
  );
}
