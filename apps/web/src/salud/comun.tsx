import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useOculto } from "../lib/useOculto.ts";

export const PAGINAS = [
  ["hoy", "Hoy"],
  ["peso", "Peso"],
  ["entrenos", "Entrenos"],
  ["alimentacion", "Alimentación"],
  ["habitos", "Hábitos"],
  ["agenda", "Agenda"],
  ["conexiones", "Conexiones"],
] as const;

/** Las pestañas del área: desplazan en el teléfono, la activa queda a la vista y un desvanecido avisa de que hay más. */
export function Pestanas({ areaId, actual }: { areaId: string; actual: string }) {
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
      <nav className="pestanas" aria-label="Páginas de Salud" data-pestanas ref={nav}>
        {PAGINAS.map(([id, nombre]) => (
          <Link key={id} replace href={`/a/${areaId}/salud/${id}`} aria-current={id === actual ? "page" : undefined}>
            {nombre}
          </Link>
        ))}
      </nav>
    </div>
  );
}

/** Un anillo de avance: el trazo dice cuánto, el texto de en medio lo dice con palabras (nunca solo el color). */
export function Anillo({ valor, total, etiqueta, centro }: { valor: number; total: number; etiqueta: string; centro?: ReactNode }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  const parte = total > 0 ? Math.max(0, Math.min(1, valor / total)) : 0;
  return (
    <span className="sal-anillo" role="img" aria-label={etiqueta}>
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <circle className="sal-anillo-fondo" cx="32" cy="32" r={r} />
        <circle className="sal-anillo-trazo" cx="32" cy="32" r={r} strokeDasharray={`${c * parte} ${c}`} />
      </svg>
      <span className="sal-anillo-centro">{centro ?? `${valor}/${total}`}</span>
    </span>
  );
}

/** Una cifra con su etiqueta y una frase corta debajo; `onClick` la vuelve un botón de captura. */
export function Cifra({ etiqueta, valor, unidad, nota, tono }: { etiqueta: string; valor: ReactNode; unidad?: string; nota?: ReactNode; tono?: "aviso" }) {
  // con los datos ocultos los kilos no llevan unidad: «oculto kg» se lee raro
  const sinKilos = useOculto() && unidad === "kg";
  return (
    <div className="sal-cifra" data-tono={tono}>
      <span className="sal-etiqueta">{etiqueta}</span>
      <strong>
        {valor}
        {unidad && !sinKilos && <span className="sal-unidad"> {unidad}</span>}
      </strong>
      {nota && <small>{nota}</small>}
    </div>
  );
}

export function Seccion({ titulo, derecha, children }: { titulo: string; derecha?: ReactNode; children: ReactNode }) {
  return (
    <section className="sal-seccion">
      <header>
        <h2>{titulo}</h2>
        {derecha}
      </header>
      {children}
    </section>
  );
}
