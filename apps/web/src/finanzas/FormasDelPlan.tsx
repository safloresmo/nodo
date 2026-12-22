import { pesosToCents } from "@nodo/core";
import { useState } from "react";
import { TablaAccesible } from "../bloques/graficas/Comunes.tsx";
import { useAccion } from "../lib/api.ts";
import { conMenos, mesDe, numero, pesos, pesosEnteros } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";

export const c = (monto: string | null) => pesosToCents(monto ?? "0") ?? 0;
/** Pesos sin centavos cuando son redondos: «$8,000»; con centavos, «$8,000.50». */
export const m = (centavos: number) => (centavos % 100 === 0 ? pesosEnteros(centavos) : pesos(centavos));
export const dinero = (monto: string | null) => m(c(monto));

export interface RitmoWeb {
  por_dia: string;
  dia_final: number;
}
/** Una parte del plan, en centavos, lista para cualquiera de las formas. */
export interface PartePlan {
  clave: string;
  nombre: string;
  /** Lo que te toca del ingreso, si el plan es por porcentajes. */
  porcentaje?: number | undefined;
  llevas: number;
  meta: number | null;
  ahorra: boolean;
  gasto?: string | undefined;
  ritmo?: RitmoWeb | null | undefined;
}

/** Lo que dice cada parte: «Te quedan», «Te pasaste» (también en texto, no solo en rojo), o en ahorro lo que falta. */
export function estadoDeParte({ llevas, meta, ahorra, gasto }: Pick<PartePlan, "llevas" | "meta" | "ahorra" | "gasto">) {
  const dif = meta === null ? null : meta - llevas;
  const pasado = !ahorra && dif !== null && dif < 0;
  const estado = dif === null ? null : ahorra ? (llevas < 0 ? `Sacaste ${m(-llevas)}` : dif > 0 ? `Faltan ${m(dif)}` : "Ya llegaste") : pasado ? `Te pasaste ${m(-dif)}${gasto ? ` en ${gasto}` : ""}` : `Te quedan ${m(dif!)}`;
  return { estado, pasado };
}

export const rotulo = (p: Pick<PartePlan, "nombre" | "porcentaje">) => (p.porcentaje === undefined ? p.nombre : `${p.nombre} · ${p.porcentaje} %`);

export function Ritmo({ ritmo }: { ritmo: RitmoWeb | null | undefined }) {
  if (!ritmo) return null;
  return (
    <p className="gris fin-plan-det">
      Tu tope: <Mascara texto={m(c(ritmo.por_dia))} /> al día hasta el {ritmo.dia_final}.
    </p>
  );
}

export type Forma = "barras" | "anillos" | "plan_y_real";
const CLAVE = "nodo.plan.forma";

/** La forma elegida se recuerda en este dispositivo; si ya no es una de las que ofrece el plan, vale «Barras». */
export function useForma(ofrecidas: readonly Forma[]): [Forma, (f: Forma) => void] {
  const [guardada, setGuardada] = useState<string | null>(() => {
    try {
      return localStorage.getItem(CLAVE);
    } catch {
      return null;
    }
  });
  const forma = ofrecidas.find((f) => f === guardada) ?? "barras";
  const elegir = (f: Forma) => {
    setGuardada(f);
    try {
      localStorage.setItem(CLAVE, f);
    } catch {
      // sin almacenamiento (modo privado): la elección dura lo que dure la página
    }
  };
  return [forma, elegir];
}

/** Un anillo concéntrico por parte (el primero, afuera), lleno según lo que llevas contra tu meta. Al centro, lo que te queda por gastar, ya sin lo que falta clasificar. */
export function Anillos({ partes, porClasificar = 0 }: { partes: PartePlan[]; porClasificar?: number }) {
  const ancho = partes.length > 4 ? 9 : 11;
  const paso = partes.length > 4 ? 12 : 15;
  const queda = partes.reduce((a, p) => (!p.ahorra && p.meta !== null ? a + p.meta - p.llevas : a), -Math.max(0, porClasificar));
  return (
    <div className="fin-anillos">
      <div className="fin-anillos-lienzo">
        <svg viewBox="-100 -100 200 200" aria-hidden="true">
          <g transform="rotate(-90)">
            {partes.map((p, i) => {
              const r = 94 - i * paso;
              const largo = 2 * Math.PI * r;
              const lleno = p.meta ? Math.min(1, Math.max(0, p.llevas / p.meta)) : 0;
              const pasado = estadoDeParte(p).pasado;
              return (
                <g key={p.clave}>
                  <circle r={r} className="fin-anillo-pista" strokeWidth={ancho} />
                  {lleno > 0 && <circle r={r} className={`fin-anillo fin-t${i + 1}${pasado ? " pasado" : ""}`} strokeWidth={ancho} strokeDasharray={`${lleno * largo} ${largo}`} />}
                </g>
              );
            })}
          </g>
        </svg>
        <p className="fin-anillos-centro">
          <span>{queda < 0 ? "Te pasaste" : "Te quedan"}</span>
          <b className={queda < 0 ? "neg" : undefined}>
            <Mascara texto={m(Math.abs(queda))} />
          </b>
        </p>
      </div>
      <ul className="fin-leyenda">
        {partes.map((p, i) => {
          const { estado, pasado } = estadoDeParte(p);
          return (
            <li key={p.clave}>
              <i className={`fin-marca fin-c${i + 1}`} aria-hidden="true" />
              <div className="fin-plan-parte">
                <div className="fin-plan-cab">
                  <strong>{rotulo(p)}</strong>
                  {estado && <Mascara className={pasado ? "neg" : undefined} texto={estado} />}
                </div>
                <p className="gris fin-plan-det">{p.meta === null ? <Mascara texto={`Llevas ${m(p.llevas)}`} /> : <Mascara texto={`${m(p.llevas)} de ${m(p.meta)}`} />}</p>
                <Ritmo ritmo={p.ritmo} />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

interface Segmento {
  clave: string;
  nombre: string;
  /** Lugar en la paleta; null en «Por clasificar» y «Sin usar», que tienen su propio trazo. */
  i: number | null;
  tipo: "parte" | "clasificar" | "sin_usar";
  llevas: number;
  pct: number;
}
const porciento = (n: number) => `${conMenos(numero(Math.round(n * 10) / 10))} %`;

/** Cómo va de verdad el mes contra lo que ingresó: cada parte, lo por clasificar y lo que no se usó. Si llevas más que el ingreso, el cien es lo que llevas. */
function reparto(partes: { clave: string; nombre: string; llevas: number }[], base: number, porClasificar: number) {
  const reales = [...partes.map((p, i): Omit<Segmento, "pct"> => ({ clave: p.clave, nombre: p.nombre, i, tipo: "parte", llevas: p.llevas })), ...(porClasificar > 0 ? [{ clave: "por_clasificar", nombre: "Por clasificar", i: null, tipo: "clasificar" as const, llevas: porClasificar }] : [])];
  const usado = reales.reduce((a, s) => a + Math.max(0, s.llevas), 0);
  const total = Math.max(base, usado);
  const segmentos: Segmento[] = [...reales, { clave: "sin_usar", nombre: "Sin usar", i: null, tipo: "sin_usar" as const, llevas: Math.max(0, base - usado) }].map((s) => ({ ...s, pct: total > 0 ? (s.llevas / total) * 100 : 0 }));
  return { segmentos, excede: usado > base };
}

const claseDe = (s: Pick<Segmento, "tipo" | "i">) => (s.tipo === "parte" ? `fin-c${s.i! + 1}` : s.tipo === "clasificar" ? "fin-sc" : "fin-su");

function BarraApilada({ etiqueta, segmentos }: { etiqueta?: string; segmentos: { clave: string; nombre: string; pct: number; clase: string }[] }) {
  return (
    <div className="fin-apilada-fila">
      {etiqueta && <span className="fin-apilada-etiqueta">{etiqueta}</span>}
      <div className="fin-apilada" aria-hidden="true">
        {segmentos.map((s) => (s.pct > 0 ? <i key={s.clave} className={s.clase} style={{ flexGrow: s.pct }} title={`${s.nombre}: ${porciento(s.pct)}`} /> : null))}
      </div>
    </div>
  );
}

/** Dos barras al cien por ciento de tu ingreso: el reparto del plan y cómo va de verdad. Una tabla dice lo mismo con palabras. */
export function PlanYReal({ partes, porcentajes, base, porClasificar }: { partes: PartePlan[]; porcentajes: number[]; base: number; porClasificar: number }) {
  const { segmentos, excede } = reparto(partes, base, porClasificar);
  const delPlan = partes.map((p, i) => ({ clave: p.clave, nombre: p.nombre, pct: porcentajes[i]!, clase: `fin-c${i + 1}` }));
  const conRitmo = partes.filter((p) => p.ritmo);
  return (
    <div className="fin-plan-y-real">
      <div className="fin-plan-barras">
        <BarraApilada etiqueta="Plan" segmentos={delPlan} />
        <BarraApilada etiqueta="Real" segmentos={segmentos.map((s) => ({ ...s, clase: claseDe(s) }))} />
        {excede && <p className="gris fin-plan-det">Llevas más de lo que ingresó este mes: los porcentajes se miden contra lo que llevas.</p>}
      </div>
      <table className="fin-tabla-real">
        <caption className="oculto-a-la-vista">Plan y real, como porcentaje de tu ingreso del mes</caption>
        <thead>
          <tr>
            <th scope="col">Parte</th>
            <th scope="col">Plan</th>
            <th scope="col">Real</th>
          </tr>
        </thead>
        <tbody>
          {segmentos.map((s) => (
            <tr key={s.clave}>
              <th scope="row">
                <i className={`fin-marca ${claseDe(s)}`} aria-hidden="true" />
                {s.nombre}
              </th>
              <td>{s.tipo === "parte" ? porciento(porcentajes[s.i!]!) : "—"}</td>
              <td>
                <Mascara texto={m(s.llevas)} /> · {porciento(s.pct)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {conRitmo.map((p) => (
        <div key={p.clave} className="fin-plan-parte">
          <strong>{rotulo(p)}</strong>
          <Ritmo ritmo={p.ritmo} />
        </div>
      ))}
    </div>
  );
}

interface MesWeb {
  mes: string;
  sin_ingreso: boolean;
  base: string;
  renglones: { clave: string; nombre: string; porcentaje: number; meta: string | null; llevas: string; cumple: boolean | null }[];
  por_clasificar: { llevas: string } | null;
  cumple: boolean | null;
}

function ResultadoDelMes({ mes }: { mes: MesWeb }) {
  const partes = mes.renglones.map((r) => ({ clave: r.clave, nombre: r.nombre, llevas: c(r.llevas) }));
  const { segmentos } = reparto(partes, c(mes.base), mes.por_clasificar ? c(mes.por_clasificar.llevas) : 0);
  const fallas = mes.renglones.filter((r) => r.cumple === false).map((r) => r.nombre);
  return (
    <li className="fin-mes">
      <div className="fin-plan-cab">
        <strong>{mesDe(`${mes.mes}-01`)}</strong>
        {mes.sin_ingreso ? <span className="gris">Sin ingreso anotado</span> : <span className={mes.cumple === false ? "neg" : undefined}>{mes.cumple === null ? "Falta clasificar para saber" : mes.cumple ? "Cumpliste tu plan" : `No cumpliste: ${fallas.join(", ")}`}</span>}
      </div>
      {!mes.sin_ingreso && (
        <>
          <BarraApilada segmentos={segmentos.map((s) => ({ ...s, clase: claseDe(s) }))} />
          <p className="gris fin-plan-det">
            Ingresó <Mascara texto={dinero(mes.base)} />
          </p>
          <ul className="fin-mes-partes">
            {segmentos
              .filter((s) => s.tipo === "parte" || s.llevas > 0)
              .map((s) => (
                <li key={s.clave}>
                  <i className={`fin-marca ${claseDe(s)}`} aria-hidden="true" />
                  {s.nombre} {porciento(s.pct)}
                  {s.tipo === "parte" && ` de ${porciento(mes.renglones[s.i!]!.porcentaje)}`}
                </li>
              ))}
          </ul>
        </>
      )}
    </li>
  );
}

/** Hasta seis meses anteriores con las reglas del plan de hoy. Se pide solo al abrir. */
export function MesesAnteriores({ area, plan, alCerrar }: { area: string; plan: string; alCerrar: () => void }) {
  const lectura = useAccion<{ aplica: boolean; meses: MesWeb[] }>("finanzas.plan_meses_anteriores", { area });
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo="Meses anteriores" area="finanzas">
      <Cargable lectura={lectura} que="los meses anteriores">
        {(d) =>
          !d.aplica || d.meses.length === 0 ? (
            <p className="gris">{d.aplica ? "Aún no hay meses anteriores con movimientos." : "Los meses anteriores se ven con los planes por porcentajes."}</p>
          ) : (
            <>
              <p className="gris">Con tu plan de hoy ({plan}): cuánto fue a cada parte, como porcentaje de lo que ingresaste cada mes.</p>
              <ul className="fin-meses">
                {d.meses.map((x) => (
                  <ResultadoDelMes key={x.mes} mes={x} />
                ))}
              </ul>
              <TablaAccesible titulo="Meses anteriores con tu plan de hoy" columnas={["Mes", "Ingresó", ...d.meses[0]!.renglones.map((r) => `${r.nombre} (meta ${r.porcentaje} %)`), "Por clasificar", "Sin usar", "Cumpliste"]} filas={d.meses.map((x) => filaDeTabla(x))} />
            </>
          )
        }
      </Cargable>
      <div className="acciones">
        <button type="button" className="boton" onClick={alCerrar}>
          Cerrar
        </button>
      </div>
    </Dialogo>
  );
}

function filaDeTabla(x: MesWeb): string[] {
  const etiqueta = mesDe(`${x.mes}-01`);
  if (x.sin_ingreso) return [etiqueta, "Sin ingreso anotado", ...x.renglones.map(() => "—"), "—", "—", "—"];
  const { segmentos } = reparto(x.renglones.map((r) => ({ clave: r.clave, nombre: r.nombre, llevas: c(r.llevas) })), c(x.base), x.por_clasificar ? c(x.por_clasificar.llevas) : 0);
  const de = (clave: string) => segmentos.find((s) => s.clave === clave);
  return [etiqueta, dinero(x.base), ...x.renglones.map((r) => `${porciento(de(r.clave)!.pct)}${r.cumple === null ? ", falta clasificar" : r.cumple ? ", cumplida" : ", no cumplida"}`), x.por_clasificar ? porciento(de("por_clasificar")?.pct ?? 0) : "—", porciento(de("sin_usar")!.pct), x.cumple === null ? "Falta clasificar" : x.cumple ? "Sí" : "No"];
}
