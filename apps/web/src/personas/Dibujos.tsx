import type { CSSProperties } from "react";
import { type Persona, inicial } from "./datos.ts";

// El dibujo de Personas: tú al centro y tu gente en órbitas, una por cada ritmo. Es solo una vista de conjunto (aria-hidden): los
// nombres y todo lo que se puede tocar están en las listas. Nada de rojo ni de cuentas: a quien ya le toca, un halo; a quien lleva
// mucho sin saludarse, un halo suave y punteado. Los colores salen de las variables de @nodo/ui.

const RADIOS = [46, 80, 114, 148, 178];
const LADO = 400;

/** El disco de una persona: su inicial sobre uno de seis tonos. */
export function Disco({ p, grande = false }: { p: Pick<Persona, "nombre" | "tono">; grande?: boolean }) {
  return (
    <span className={`pe-disco t${p.tono}${grande ? " grande" : ""}`} aria-hidden="true">
      {inicial(p.nombre)}
    </span>
  );
}

export function Orbitas({ personas, className = "" }: { personas: Persona[]; className?: string }) {
  const c = LADO / 2;
  return (
    <svg className={`pe-orbitas ${className}`} viewBox={`0 0 ${LADO} ${LADO}`} aria-hidden="true" focusable="false">
      {RADIOS.map((r, i) => (
        <circle key={r} cx={c} cy={c} r={r} className={`pe-orbita${i === 4 ? " suelta" : ""}`} />
      ))}
      <circle cx={c} cy={c} r="26" className="pe-yo" />
      <text x={c} y={c + 5} className="pe-yo-letra" textAnchor="middle">
        Tú
      </text>
      {RADIOS.map((r, i) => {
        const aqui = personas.filter((p) => p.circulo === i);
        const radio = aqui.length > 14 ? 9 : aqui.length > 8 ? 11 : 13;
        return aqui.map((p, k) => {
          const a = ((-90 + (360 / aqui.length) * k + i * 37) * Math.PI) / 180;
          const x = c + r * Math.cos(a);
          const y = c + r * Math.sin(a);
          return (
            <g key={p.id} className={`pe-punto t${p.tono}${p.olvidada ? " hace-tiempo" : p.toca ? " toca" : ""}`} style={{ "--r": radio } as CSSProperties}>
              {(p.toca || p.olvidada) && <circle cx={x} cy={y} r={radio + 4} className="pe-halo" />}
              <circle cx={x} cy={y} r={radio} className="pe-bola" />
              <text x={x} y={y + radio * 0.36} textAnchor="middle" className="pe-letra" style={{ fontSize: radio * 1.05 }}>
                {inicial(p.nombre)}
              </text>
            </g>
          );
        });
      })}
    </svg>
  );
}
