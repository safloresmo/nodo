import { Link } from "wouter";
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
        <p className="gris" role="status" aria-busy="true">Cargando tu semana</p>
      ) : (
        <>
          <p className="gris semana-rango">{rangoTexto(datos.desde, datos.hasta)}</p>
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
        </>
      )}
    </div>
  );
}
