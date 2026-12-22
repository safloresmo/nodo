import { pesosToCents } from "@nodo/core";
import { type ReactNode, useCallback, useState } from "react";
import { useAccion } from "../lib/api.ts";
import { montoTexto } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { Dialogo } from "../ui/Dialogo.tsx";
import { FotoDeRegistro } from "../ui/FotoDeRegistro.tsx";
import type { Fila } from "./FilaDeseado.tsx";

export interface Valor {
  moneda: string;
  por_hora: string;
  jornada_horas: number;
  meses: string[];
  recibos: number;
  neto: string;
  horas: number;
  horas_de: ("turnos" | "horario" | "jornada")[];
}
interface Lectura {
  sin_trabajo: boolean;
  valores: Valor[];
  falta: "recibos" | "horas" | null;
}

const CLAVE = "nodo.deseados.horas";
const NUMEROS = ["cero", "un", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez"];

/** Ver los deseos en horas: de esta persona y de este dispositivo; encendido por omisión. */
export function useVerEnHoras(areaId: string) {
  const [activo, ponerActivo] = useState(() => localStorage.getItem(CLAVE) !== "0");
  const cambiar = useCallback((v: boolean) => (localStorage.setItem(CLAVE, v ? "1" : "0"), ponerActivo(v)), []);
  const lectura = useAccion<Lectura>("deseados.valor_de_la_hora", { area: areaId });
  return { activo, cambiar, datos: lectura.datos };
}

const cents = (monto: string) => pesosToCents(monto) ?? 0;
const redondo = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, ""));

/** Menos de una hora, en minutos; de ahí a diez, con un decimal; después, enteras. */
export function horasTexto(h: number): string {
  if (h < 1) {
    const m = Math.max(1, Math.round(h * 60));
    return m === 1 ? "1 minuto" : `${m} minutos`;
  }
  const r = h < 10 ? Math.round(h * 10) / 10 : Math.round(h);
  return r === 1 ? "1 hora" : `${redondo(r)} horas`;
}
const corto = (h: number) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : `${redondo(Math.round(h * 10) / 10)} h`);

function turnosTexto(t: number): string {
  const n = Math.round(t * 2) / 2;
  if (n === 0) return "Menos de medio turno";
  const entero = Math.floor(n);
  const medio = n % 1 !== 0;
  const palabra = entero <= 10 ? NUMEROS[entero]! : String(entero);
  const cuerpo = entero === 0 ? "medio turno" : `${palabra} ${entero === 1 && !medio ? "turno" : "turnos"}${medio ? " y medio" : ""}`;
  return cuerpo.charAt(0).toUpperCase() + cuerpo.slice(1);
}

const MES = new Intl.DateTimeFormat("es-MX", { month: "short", timeZone: "UTC" });
const mesCorto = (m: string) => MES.format(new Date(`${m}-01T00:00:00Z`)).replace(".", "");
const rango = (meses: string[]) => (meses.length === 1 ? mesCorto(meses[0]!) : `${mesCorto(meses[0]!)} a ${mesCorto(meses.at(-1)!)}`);

/** Las horas de un deseo con la hora de esa moneda; null si no hay precio o valor para esa moneda. */
export function horasDe(d: Fila, valores: Valor[] | undefined): number | null {
  const v = valores?.find((x) => x.moneda === d.moneda);
  const precio = d.precio === null ? 0 : cents(d.precio);
  return v && precio > 0 ? precio / cents(v.por_hora) : null;
}

const FALTA = {
  sin_trabajo: "Hace falta un área de Trabajo en tu espacio personal, con tus recibos de nómina.",
  recibos: "Faltan recibos de nómina de meses completos en Trabajo. Registra los de los últimos meses.",
  horas: "Faltan horas: anota tus turnos, tu horario o la jornada de tu empleo en Trabajo.",
} as const;

function Cifra({ texto }: { texto: string }) {
  return <Mascara texto={useOculto() ? PALABRA : texto} />;
}

interface HojaProps {
  datos: Lectura | undefined;
  deseo: Fila | null;
  activo: boolean;
  alCambiar: (v: boolean) => void;
  alCerrar: () => void;
}

/** La hoja con la explicación: cuántas horas son, de dónde sale el valor de la hora y el interruptor de esta persona. */
export function HojaDeHoras({ datos, deseo, activo, alCambiar, alCerrar }: HojaProps) {
  const moneda = deseo?.moneda ?? datos?.valores[0]?.moneda ?? "MXN";
  const v = datos?.valores.find((x) => x.moneda === moneda) ?? null;
  const horas = deseo && horasDe(deseo, datos?.valores);
  const precio = deseo?.precio ?? null;
  const dinero = (monto: string) => montoTexto(monto, moneda);
  const faltante = !datos ? null : datos.sin_trabajo ? FALTA.sin_trabajo : datos.falta ? FALTA[datos.falta] : !v ? `Tus recibos están en ${datos.valores.map((x) => x.moneda).join(" y ")}; este deseo está en ${moneda} y no se comparan.` : null;
  const turnos = v && horas ? horas / v.jornada_horas : null;
  const cajas = turnos !== null && turnos <= 14 ? Array.from({ length: Math.max(1, Math.ceil(turnos - 1e-9)) }, (_, i) => Math.min(1, turnos - i)) : [];
  const apartado = deseo?.ahorrado && cents(deseo.ahorrado) > 0 ? cents(deseo.ahorrado) : 0;
  const falta = v && deseo?.falta && apartado > 0 ? cents(deseo.falta) / cents(v.por_hora) : null;
  const Fila = ({ rotulo, valor }: { rotulo: ReactNode; valor: ReactNode }) => (
    <div>
      <dt>{rotulo}</dt>
      <dd>{valor}</dd>
    </div>
  );
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Cuánto trabajo es" clase="ficha-horas" area="deseados">
      <button type="button" className="boton cerrar-arriba" onClick={alCerrar}>
        Cerrar
      </button>
      {deseo && (
        <div className={`deseo-grande${deseo.con_foto ? "" : " sin-foto"}`}>
          {deseo.con_foto && <FotoDeRegistro registro={deseo.deseado} campo="foto" alt={deseo.cosa} version={deseo.version} puedeReintentar={false} proporcion="1 / 1" ajuste="contain" />}
          <div>
            <h3>{deseo.cosa}</h3>
            {horas !== null && v ? (
              <>
                <p className="cifra">
                  <Cifra texto={horasTexto(horas)} />
                </p>
                <p>
                  {turnosTexto(turnos!)}, a <Mascara texto={precio ? dinero(precio) : ""} />
                </p>
              </>
            ) : (
              <p>{precio ? <Mascara texto={dinero(precio)} /> : "Sin precio"}</p>
            )}
          </div>
        </div>
      )}
      {cajas.length > 0 && v && (
        <div className="turnos" role="img" aria-label={`${turnosTexto(turnos!)} de ${corto(v.jornada_horas)}`}>
          {cajas.map((parte, i) => (
            <i key={i} style={parte < 1 ? ({ "--l": `${Math.round(parte * 100)}%` } as React.CSSProperties) : undefined}>
              <em style={parte < 1 ? { right: `${Math.round((1 - parte) * 100)}%` } : undefined}>{corto(v.jornada_horas * parte)}</em>
            </i>
          ))}
        </div>
      )}
      {faltante && <p className="gris" role="status">{faltante}</p>}
      {v && (
        <dl className="cuenta">
          <Fila rotulo="Te deja cada hora, ya con descuentos" valor={<Cifra texto={dinero(v.por_hora)} />} />
          <Fila rotulo="De dónde sale" valor={`Recibos de ${rango(v.meses)}`} />
          {v.horas_de.includes("jornada") && <Fila rotulo="Cómo se cuentan las horas" valor="Tu jornada, de lunes a viernes" />}
          {apartado > 0 && falta !== null && <Fila rotulo={<>Ya apartaste <Mascara texto={dinero(deseo!.ahorrado!)} /></>} valor={falta > 0 ? <>Te faltan <Cifra texto={horasTexto(falta)} /></> : "Ya lo juntaste"} />}
        </dl>
      )}
      <button type="button" className="interruptor" aria-pressed={activo} onClick={() => alCambiar(!activo)}>
        <span>
          Ver mis deseos en horas
          <small>Solo lo ves tú, aunque compartas la lista</small>
        </span>
        <i aria-hidden="true" />
      </button>
    </Dialogo>
  );
}
