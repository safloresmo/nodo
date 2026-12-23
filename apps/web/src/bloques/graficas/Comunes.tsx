import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { BotonAnadir } from "../Hoja.tsx";

/**
 * Qué marca de una gráfica está activa: por el cursor, el toque o el teclado (flechas, Inicio, Fin, Escape).
 * La lectura se anuncia por una región «polite»; la gráfica entera es una sola parada del tabulador.
 */
export function useActivo(n: number, paso: { horizontal: number; vertical: number } = { horizontal: 1, vertical: 1 }) {
  const [activo, setActivo] = useState<number | null>(null);
  const alTeclear = (e: KeyboardEvent) => {
    const k = e.key;
    const d = k === "ArrowRight" ? paso.horizontal : k === "ArrowLeft" ? -paso.horizontal : k === "ArrowDown" ? paso.vertical : k === "ArrowUp" ? -paso.vertical : 0;
    if (!d && k !== "Home" && k !== "End" && k !== "Escape") return;
    e.preventDefault();
    if (k === "Escape") return setActivo(null);
    setActivo((a) => (k === "Home" ? 0 : k === "End" ? n - 1 : Math.min(n - 1, Math.max(0, (a ?? (d > 0 ? -1 : n)) + d))));
  };
  /** Lo que lleva cada marca (o la gráfica entera) para reaccionar al cursor y al toque. */
  const sobre = (i: number) => ({
    onPointerEnter: () => setActivo(i),
    onPointerDown: () => setActivo(i),
    onPointerLeave: (e: { pointerType: string }) => e.pointerType === "mouse" && setActivo((a) => (a === i ? null : a)),
  });
  const lienzo = { tabIndex: 0, role: "group" as const, "aria-roledescription": "gráfica", onKeyDown: alTeclear, onBlur: () => setActivo(null) };
  return { activo, setActivo, sobre, lienzo };
}

/** La línea que dice qué marca está activa o, sin ninguna, lo principal de la gráfica. Reserva su altura para que nada salte. */
export function Lectura({ children }: { children: ReactNode }) {
  return (
    <p className="lectura" aria-live="polite">
      {children}
    </p>
  );
}

/** Lo mismo que dice la gráfica, como tabla para quien no la ve. */
export function TablaAccesible({ titulo, columnas, filas }: { titulo: string; columnas: string[]; filas: string[][] }) {
  return (
    <div className="oculto-a-la-vista">
    <table>
      <caption>{titulo}</caption>
      <thead>
        <tr>
          {columnas.map((c) => (
            <th key={c} scope="col">
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {filas.map((f, i) => (
          <tr key={i}>
            {f.map((c, j) => (j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j}>{c}</td>))}
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

const ROTULO: Record<string, string> = { area: "Área", linea: "Línea", barras: "Barras", columnas: "Columnas", filas: "Filas", dona: "Dona", apilada: "Apilada", barra: "Barra", anillo: "Anillo", anillos: "Anillos", plan_y_real: "Plan y real", medidor: "Medidor", acumulada: "Acumulado", bloques: "Bloques", vasos: "Vasos" };

/** El control discreto para cambiar la forma de una gráfica. */
export function SelectorDeForma({ formas, valor, onChange }: { formas: readonly string[]; valor: string; onChange: (f: string) => void }) {
  return (
    <div className="segmentos" role="group" aria-label="Forma de la gráfica">
      {formas.map((f) => (
        <button key={f} type="button" aria-pressed={f === valor} title={`Ver como ${(ROTULO[f] ?? f).toLowerCase()}`} onClick={() => onChange(f)}>
          {ROTULO[f] ?? f}
        </button>
      ))}
    </div>
  );
}

/** El control discreto de cada gráfica: un botón con la forma actual que abre las demás; no compite con el contenido. */
export function ControlDeForma({ formas, valor, onChange }: { formas: readonly string[]; valor: string; onChange: (f: string) => void }) {
  const [abierto, setAbierto] = useState(false);
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: PointerEvent) => !caja.current?.contains(e.target as Node) && setAbierto(false);
    const tecla = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setAbierto(false);
      caja.current?.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", fuera);
    document.addEventListener("keydown", tecla);
    return () => {
      document.removeEventListener("pointerdown", fuera);
      document.removeEventListener("keydown", tecla);
    };
  }, [abierto]);
  return (
    <div ref={caja} className="control-forma">
      <button type="button" className="forma-boton" aria-expanded={abierto} aria-haspopup="true" aria-label={`Cambiar la forma de la gráfica, ahora ${ROTULO[valor] ?? valor}`} onClick={() => setAbierto((a) => !a)}>
        {ROTULO[valor] ?? valor}
      </button>
      {abierto && (
        <div className="forma-panel">
          <SelectorDeForma
            formas={formas}
            valor={valor}
            onChange={(f) => {
              onChange(f);
              setAbierto(false);
            }}
          />
        </div>
      )}
    </div>
  );
}

/** Lo que se dice cuando la gráfica no tiene con qué dibujarse: por qué y qué falta. */
export function SinDatos({ texto, falta, coleccion }: { texto: string; falta?: string | undefined; coleccion?: string | undefined }) {
  return (
    <div className="estado sin-datos">
      <p>{texto}</p>
      {falta && <p className="pie">{falta}</p>}
      {coleccion && <BotonAnadir coleccion={coleccion} />}
    </div>
  );
}
