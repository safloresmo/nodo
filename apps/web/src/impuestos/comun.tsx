import { type ReactNode, useState } from "react";
import { conMenos, hoyLocal, montoTexto } from "../lib/formato.ts";

// Lo que comparten las pantallas nuevas de Impuestos: el ejercicio que se mira (se recuerda al cambiar de pestaña), el sello de
// «es un estimado» y las fechas dichas como las dice una persona.

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const diaMes = (iso: string) => `${Number(iso.slice(8))} ${MESES[Number(iso.slice(5, 7)) - 1]}`;
export const diaSemana = (iso: string) => new Intl.DateTimeFormat("es-MX", { weekday: "long", timeZone: "UTC" }).format(utc(iso));
export const fechaLargaConAnio = (iso: string) => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(utc(iso));
export const fechaConDia = (iso: string) => new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(utc(iso));
export const dias = (n: number) => `${n} ${n === 1 ? "día" : "días"}`;
export const plural = (n: number, uno: string, varios: string) => (n === 1 ? uno : varios);
/** «Queda 1 día» / «Quedan 5 días» (y «Falta», «Faltan»). */
export const restan = (n: number, verbo: "queda" | "falta") => `${n === 1 ? verbo : `${verbo === "queda" ? "quedan" : "faltan"}`} ${dias(n)}`;

/** El ejercicio que se mira en un área: el de hoy, o el último que se eligió en esta sesión (así no se pierde al cambiar de pestaña). */
export function useEjercicio(areaId: string): [number, (n: number) => void] {
  const clave = `nodo.impuestos.ejercicio.${areaId}`;
  const [ej, poner] = useState(() => {
    const guardado = Number(globalThis.sessionStorage?.getItem(clave));
    return guardado >= 2000 && guardado <= 2100 ? guardado : Number(hoyLocal().slice(0, 4));
  });
  return [ej, (n) => (globalThis.sessionStorage?.setItem(clave, String(n)), poner(n))];
}

/** Los años que se pueden mirar: los que tienen datos, el de hoy, el siguiente y el elegido. */
export const aniosPosibles = (conDatos: number[], elegido: number): number[] => {
  const hoy = Number(hoyLocal().slice(0, 4));
  return [...new Set([...conDatos, hoy, hoy + 1, elegido])].filter((a) => a >= 2000 && a <= 2100).sort();
};

export function Anios({ anios, valor, alCambiar }: { anios: number[]; valor: number; alCambiar: (n: number) => void }) {
  return (
    <div className="imp-anios" role="group" aria-label="Ejercicio">
      {anios.map((a) => (
        <button key={a} type="button" className="boton" aria-pressed={a === valor} onClick={() => alCambiar(a)}>
          {a}
        </button>
      ))}
    </div>
  );
}

/** La fila de arriba: el sello a la izquierda y el año a la derecha (en el teléfono, el año primero). */
export function CabeceraDeEjercicio({ anios, ejercicio, alCambiar, hoy, incompleto, alReglas }: { anios: number[]; ejercicio: number; alCambiar: (n: number) => void; hoy: string; incompleto: boolean; alReglas?: () => void }) {
  return (
    <div className="imp-fila-sello">
      <Sello ejercicio={ejercicio} hoy={hoy} incompleto={incompleto} alReglas={alReglas} />
      <Anios anios={anios} valor={ejercicio} alCambiar={alCambiar} />
    </div>
  );
}

/** «Es un estimado del ejercicio 2026, con las reglas publicadas al 22 de diciembre de 2026». */
export function Sello({ ejercicio, hoy, incompleto, alReglas }: { ejercicio: number; hoy: string; incompleto: boolean; alReglas?: () => void }) {
  return (
    <p className="imp-sello">
      <span>
        <b>Es un estimado</b> del ejercicio {ejercicio}, {incompleto ? "que todavía no tiene todas sus reglas" : "con las reglas publicadas"} al {fechaLargaConAnio(hoy)}. No es asesoría fiscal.
      </span>
      {alReglas && (
        <button type="button" className="imp-enlace" onClick={alReglas}>
          Ver reglas y fuentes
        </button>
      )}
    </p>
  );
}

export function Hoja({ titulo, extra, children, clase = "" }: { titulo?: ReactNode; extra?: ReactNode; children: ReactNode; clase?: string }) {
  return (
    <section className={`hoja imp-bloque ${clase}`}>
      {titulo && (
        <h2 className="imp-h2">
          {titulo}
          {extra && <span>{extra}</span>}
        </h2>
      )}
      {children}
    </section>
  );
}

/** «$1,250» si son pesos justos y «$1,250.40» si no; el signo menos de verdad. Tapa la cifra en modo oculto. */
export const peso = (v: string) => conMenos(montoTexto(v)).replace(/\.00$/, "");
