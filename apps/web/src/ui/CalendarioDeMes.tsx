import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState } from "react";
import { mesMas, semanasDelMes } from "../lib/calendario-mes.ts";
import "./calendario-de-mes.css";

const DIAS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];
const fmt = (o: Intl.DateTimeFormatOptions, fecha: string) => new Intl.DateTimeFormat("es-MX", { ...o, timeZone: "UTC" }).format(new Date(`${fecha}T00:00:00Z`));
/** «diciembre» de «2026-12». */
export const nombreDelMes = (mes: string) => fmt({ month: "long" }, `${mes}-01`);
export const tituloDelMes = (mes: string) => `${nombreDelMes(mes)} ${mes.slice(0, 4)}`;
const sinMovimiento = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export interface DiaDelCalendario {
  fecha: string;
  /** El número del día, por si solo se quiere ponerle algo alrededor. */
  numero: ReactNode;
  delMes: boolean;
  hoy: boolean;
  elegido: boolean;
}

export interface CalendarioDeMesProps {
  /** El mes que se ve, «AAAA-MM». Lo manda quien lo usa: así el resto de la pantalla (cifras, listas) cambia con él. */
  mes: string;
  alCambiarMes: (mes: string) => void;
  hoy: string;
  /** Primer y último mes a los que se puede ir; sin límite si faltan. */
  desde?: string;
  hasta?: string;
  /** Lo que se dibuja en cada día; sin esto, el número. Va dentro de la celda (aria-hidden): lo que se lee en voz alta es `etiquetaDeDia`. */
  dia?: (d: DiaDelCalendario) => ReactNode;
  /** Lo que lee el lector de pantalla de un día («2 de diciembre: Netflix, $200.00»); sin texto, el día no dice nada. */
  etiquetaDeDia?: (fecha: string) => string;
  /** Con esto cada día se vuelve un botón (de al menos 44 px de alto en teléfono) y se marca el elegido. */
  elegido?: string | null;
  alElegir?: (fecha: string) => void;
  /** Semanas que se dibujan siempre (ninguna por omisión: solo las que el mes necesita). */
  filas?: number;
}

type Volteo = { dir: "sig" | "ant"; de: string };

/**
 * Un mes dibujado como calendario de escritorio, con argollas. Al pasar de mes (flechas, deslizar o AvPág/RePág) la hoja se
 * levanta desde su borde de arriba y deja ver la otra; al volver, la anterior cae encima. Con «reducir movimiento» el mes
 * cambia sin más. La tabla es una cuadrícula con su nombre; los días con contenido lo dicen con `etiquetaDeDia`.
 */
export function CalendarioDeMes({ mes, alCambiarMes, hoy, desde, hasta, dia, etiquetaDeDia, elegido = null, alElegir, filas = 0 }: CalendarioDeMesProps) {
  const [volteo, setVolteo] = useState<Volteo | null>(null);
  const toque = useRef<{ x: number; y: number } | null>(null);
  const puedeIr = (paso: 1 | -1) => {
    const nuevo = mesMas(mes, paso);
    return !(paso < 0 && desde && nuevo < desde) && !(paso > 0 && hasta && nuevo > hasta);
  };
  function ir(paso: 1 | -1) {
    if (volteo || !puedeIr(paso)) return;
    if (!sinMovimiento()) setVolteo({ dir: paso > 0 ? "sig" : "ant", de: mes });
    alCambiarMes(mesMas(mes, paso));
  }
  const suelta = (e: PointerEvent) => {
    const t = toque.current;
    toque.current = null;
    if (!t) return;
    const dx = e.clientX - t.x;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(e.clientY - t.y) * 1.5) ir(dx < 0 ? 1 : -1);
  };
  const teclas = (e: KeyboardEvent) => {
    if (e.key === "PageDown") (e.preventDefault(), ir(1));
    else if (e.key === "PageUp") (e.preventDefault(), ir(-1));
  };

  const pagina = (m: string, clase: string, alTerminar?: () => void) => (
    <div key={clase ? `capa-${m}` : m} className={`cm-pagina ${clase}`} onAnimationEnd={alTerminar}>
      <h3 className="cm-mes">
        {nombreDelMes(m)} <span>{m.slice(0, 4)}</span>
      </h3>
      <table className="cm-tabla" aria-label={tituloDelMes(m)}>
        <thead>
          <tr>
            {DIAS.map((d) => (
              <th key={d} scope="col">
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {semanasDelMes(m, filas).map((semana) => (
            <tr key={semana[0]!.fecha}>
              {semana.map(({ fecha, delMes }) => {
                const info: DiaDelCalendario = { fecha, delMes, hoy: fecha === hoy, elegido: fecha === elegido, numero: <span className="cm-num">{Number(fecha.slice(8))}</span> };
                const dicho = delMes ? (etiquetaDeDia?.(fecha) ?? "") : "";
                const texto = `${Number(fecha.slice(8))} de ${nombreDelMes(m)}${info.hoy ? ", hoy" : ""}${dicho ? `: ${dicho}` : ""}`;
                const dibujo = dia ? dia(info) : info.numero;
                return (
                  <td key={fecha} className={`cm-dia${delMes ? "" : " fuera"}${info.hoy ? " hoy" : ""}${info.elegido ? " elegido" : ""}`} aria-current={info.hoy ? "date" : undefined}>
                    {alElegir && delMes ? (
                      <button type="button" className="cm-boton" aria-label={texto} aria-pressed={info.elegido} onClick={() => alElegir(fecha)}>
                        <span className="cm-celda" aria-hidden="true">
                          {dibujo}
                        </span>
                      </button>
                    ) : (
                      <>
                        {dicho || info.hoy ? <span className="solo-lectores">{texto}</span> : null}
                        <span className="cm-celda" aria-hidden="true">
                          {dibujo}
                        </span>
                      </>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="cm-hoja" data-sin-gestos onKeyDown={teclas} onPointerDown={(e) => (toque.current = { x: e.clientX, y: e.clientY })} onPointerUp={suelta} onPointerCancel={() => (toque.current = null)}>
      <div className="cm-anillos" aria-hidden="true">
        {Array.from({ length: 12 }, (_, i) => (
          <i key={i} />
        ))}
      </div>
      <div className="cm-nav">
        <button type="button" className="cm-flecha" aria-label="Mes anterior" disabled={!puedeIr(-1)} onClick={() => ir(-1)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" />
          </svg>
        </button>
        <button type="button" className="cm-flecha" aria-label="Mes siguiente" disabled={!puedeIr(1)} onClick={() => ir(1)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
      </div>
      <div className="cm-pila">
        {/* debajo queda la hoja que se descubre; encima, la que se levanta (al avanzar) o la que cae (al volver) */}
        {pagina(volteo?.dir === "ant" ? volteo.de : mes, volteo ? "debajo" : "")}
        {volteo && pagina(volteo.dir === "sig" ? volteo.de : mes, `capa ${volteo.dir === "sig" ? "sube" : "baja"}`, () => setVolteo(null))}
      </div>
    </div>
  );
}
