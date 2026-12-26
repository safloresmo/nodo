import { Link } from "wouter";
import { Cargando } from "../ui/Estados.tsx";
import { useAccion } from "../lib/api.ts";
import { pesos } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA, estaOculto, taparImportes, taparKilosEnTexto } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { acentoDe } from "../marco/areas.tsx";
import "./paginas.css";

interface Renglon {
  texto: string;
  valor?: string;
  dinero?: number;
  antes?: number;
  nota?: string;
  enlace: string;
}
interface Lectura {
  desde: string;
  hasta: string;
  areas: { area: string; nombre: string; modulo: string; renglones: Renglon[] }[];
}

/** «15 al 21 de diciembre»; si cruza de mes, «29 de noviembre al 5 de diciembre». */
export function rangoTexto(desde: string, hasta: string): string {
  const f = (iso: string, opciones: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("es-MX", { ...opciones, timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
  const completo = (iso: string) => f(iso, { day: "numeric", month: "long" });
  return desde.slice(0, 7) === hasta.slice(0, 7) ? `${f(desde, { day: "numeric" })} al ${completo(hasta)}` : `${completo(desde)} al ${completo(hasta)}`;
}

/** «$300.00 menos que la semana anterior»: sin juicios, solo la cuenta. Con los importes ocultos no se dice. */
export function comparacionTexto(dinero: number, antes?: number): string | null {
  if (estaOculto() || antes === undefined) return null;
  const dif = dinero - antes;
  return dif === 0 ? "Igual que la semana anterior" : `${pesos(Math.abs(dif))} ${dif > 0 ? "más" : "menos"} que la semana anterior`;
}

/** Los siete días del repaso como una tira de fechas. */
function TiraDeDias({ desde }: { desde: string }) {
  const hoy = new Intl.DateTimeFormat("en-CA").format(new Date());
  return (
    <ol className="semana-tira" aria-hidden="true">
      {Array.from({ length: 7 }, (_, i) => {
        const d = new Date(`${desde}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + i);
        const iso = d.toISOString().slice(0, 10);
        return (
          <li key={iso} className={iso === hoy ? "hoy" : iso > hoy ? "falta" : undefined}>
            <span>{new Intl.DateTimeFormat("es-MX", { weekday: "short", timeZone: "UTC" }).format(d).replace(".", "")}</span>
            <b>{d.getUTCDate()}</b>
          </li>
        );
      })}
    </ol>
  );
}

/** Esta semana contra la anterior, a la misma escala: con los importes ocultos las barras son iguales. */
function BarrasContra({ dinero, antes }: { dinero: number; antes: number }) {
  const m = Math.max(dinero, antes, 1);
  const oculto = estaOculto();
  const w = (v: number) => (oculto ? 50 : Math.max(3, (v / m) * 100));
  return (
    <svg className="semana-barras" viewBox="0 0 100 14" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <rect x="0" y="0" width={w(dinero)} height="6" rx="3" className="ahora" />
      <rect x="0" y="8" width={w(antes)} height="6" rx="3" className="antes" />
    </svg>
  );
}

/** Un repaso de los últimos 7 días de todas las áreas, en una sola página. */
export function Semana() {
  const lectura = useAccion<Lectura>("nucleo.semana", {});
  useOculto();
  const { datos } = lectura;

  return (
    <div className="pagina semana">
      <h1 className="titulo-pagina">Tu semana</h1>
      {lectura.error ? (
        <p role="alert">
          No se pudo leer tu semana.{" "}
          <button type="button" className="boton texto" onClick={lectura.recargar}>
            Reintentar
          </button>
        </p>
      ) : !datos ? (
        <Cargando que="tu semana" />
      ) : (
        <>
          <p className="gris semana-rango">{rangoTexto(datos.desde, datos.hasta)}</p>
          <TiraDeDias desde={datos.desde} />
          {datos.areas.length === 0 ? (
            <p className="gris">Aún no hay nada de esta semana.</p>
          ) : (
            <div className="semana-areas">
              {datos.areas.map((a) => (
                <section key={a.area} className="hoja semana-area" data-area={acentoDe(a.modulo)} aria-labelledby={`semana-${a.area}`}>
                  <h2 id={`semana-${a.area}`}>
                    <Link href={`/a/${a.area}`}>{a.nombre}</Link>
                  </h2>
                  <ul>
                    {a.renglones.map((r, i) => (
                      <li key={i}>
                        <Link href={r.enlace} className="semana-enlace">
                          <span className="semana-texto">{taparImportes(r.texto)}</span>
                          <strong>
                            {r.valor !== undefined && taparKilosEnTexto(r.valor)}
                            {r.valor !== undefined && r.dinero !== undefined && " · "}
                            {r.dinero !== undefined && <Mascara texto={estaOculto() ? PALABRA : pesos(r.dinero)} />}
                          </strong>
                          {r.dinero !== undefined && r.antes !== undefined && <BarrasContra dinero={r.dinero} antes={r.antes} />}
                          {r.dinero !== undefined && comparacionTexto(r.dinero, r.antes) && <small>{comparacionTexto(r.dinero, r.antes)}</small>}
                          {r.nota && <small>{taparKilosEnTexto(r.nota)}</small>}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
          <p className="semana-ir">
            <Link href="/anio" className="boton enlace-boton sobre-mesa">
              Tu año
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
