import { Link, useLocation } from "wouter";
import { Barras } from "../bloques/Barras.tsx";
import { useAccion } from "../lib/api.ts";
import { useOculto } from "../lib/useOculto.ts";
import { type Area } from "../marco/areas.tsx";
import { Atras } from "../ui/Atras.tsx";
import { Selector } from "../ui/Campo.tsx";
import { Cargando, ErrorCarga, Vacio } from "../ui/Estados.tsx";
import { Vista, centavos, enlaceDe, frase, m, masMenos, mayuscula, mesSolo } from "./Mes.tsx";
import "./finanzas.css";

interface CierreAnio {
  anio: string;
  hoy: string;
  en_curso: boolean;
  anios: string[];
  anio_anterior: string;
  monedas: Record<string, { gasto: string; ingreso: string; quedo: string }>;
  detalle: {
    gasto: string;
    ingreso: string;
    quedo: string;
    contra_anterior: { gasto: string; ingreso: string; diferencia: string; hasta: string | null } | null;
    meses: { mes: string; gasto: string; ingreso: string }[];
    categorias: { categoria: string | null; nombre: string; gasto: string }[];
    mes_mayor: { mes: string; gasto: string } | null;
    promedio: { gasto: string; numero_de_meses: number } | null;
  } | null;
}

const diaYMes = (fecha: string) => `${Number(fecha.slice(8))} de ${mesSolo(fecha.slice(0, 7))}`;
const corto = (mes: string) => mesSolo(mes).slice(0, 3);

/** «Cierre del año», de solo lectura. El año vive en la dirección (?anio=AAAA). */
export function PaginaAnio({ area, anio }: { area: Area; anio: string | undefined }) {
  useOculto();
  const [, irA] = useLocation();
  const lectura = useAccion<CierreAnio>("finanzas.cierre_del_anio", { area: area.area, ...(anio ? { anio } : {}) });
  const c = lectura.datos;
  return (
    <div className="pagina">
      <Atras a={`/a/${area.area}`} nombre={area.nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Cierre del año</h1>
      </div>
      {lectura.error && !c ? (
        <ErrorCarga que="el cierre del año" error={lectura.error} reintentar={lectura.recargar} />
      ) : !c ? (
        <Cargando que="el cierre del año" />
      ) : (
        <Cuerpo area={area} c={c} ir={(otro) => irA(`/a/${area.area}/mes?anio=${otro}`, { replace: true })} />
      )}
    </div>
  );
}

function Cuerpo({ area, c, ir }: { area: Area; c: CierreAnio; ir: (anio: string) => void }) {
  const anios = c.anios.includes(c.anio) ? c.anios : [...c.anios, c.anio].sort();
  const antes = [...anios].reverse().find((x) => x < c.anio);
  const despues = anios.find((x) => x > c.anio);
  const base = `/a/${area.area}/mes`;
  const d = c.detalle;
  const otras = Object.entries(c.monedas).filter(([moneda]) => moneda !== "MXN");
  return (
    <>
      <Vista area={area} actual="anio" anio={c.anio} />
      <section className="hoja mes-selector" data-area="finanzas" aria-label="Elegir año">
        {antes ? (
          <Link replace className="boton mes-flecha" href={`${base}?anio=${antes}`} aria-label={`Año anterior: ${antes}`}>
            <span aria-hidden="true">‹</span>
          </Link>
        ) : (
          <span className="boton mes-flecha" aria-hidden="true" data-quieta />
        )}
        <Selector etiqueta="Año" value={c.anio} onChange={(e) => ir(e.target.value)}>
          {[...anios].reverse().map((x) => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </Selector>
        {despues ? (
          <Link replace className="boton mes-flecha" href={`${base}?anio=${despues}`} aria-label={`Año siguiente: ${despues}`}>
            <span aria-hidden="true">›</span>
          </Link>
        ) : (
          <span className="boton mes-flecha" aria-hidden="true" data-quieta />
        )}
      </section>

      <h2 className="mes-titulo">{c.en_curso ? `Va ${c.anio}` : c.anio}</h2>
      {c.en_curso && <p className="gris mes-nota">Del 1 de enero al {diaYMes(c.hoy)}.</p>}

      {!d && otras.length === 0 ? (
        <Vacio titulo={`Sin movimientos en ${c.anio}`}>
          <p className="gris">Elige otro año con las flechas o el selector.</p>
        </Vacio>
      ) : (
        <div className="mes-rejilla">
          {d && <Principal c={c} d={d} />}
          {d && <PorMes area={area} d={d} />}
          {d && d.categorias.length > 0 && <Categorias area={area} c={c} d={d} />}
          {d && (d.mes_mayor || d.promedio) && <Datos area={area} c={c} d={d} />}
          {otras.length > 0 && (
            <section className="hoja mes-bloque" data-area="finanzas" aria-label="Otras monedas">
              <h3>Otras monedas</h3>
              <ul className="mes-lista">
                {otras.map(([moneda, x]) => (
                  <li key={moneda}>{frase(x.gasto, x.ingreso, x.quedo, moneda)}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </>
  );
}

type Detalle = NonNullable<CierreAnio["detalle"]>;

function Principal({ c, d }: { c: CierreAnio; d: Detalle }) {
  const k = d.contra_anterior;
  return (
    <section className="hoja mes-bloque mes-principal" data-area="finanzas" aria-label="Resumen del año">
      <p className="mes-frase">{frase(d.gasto, d.ingreso, d.quedo)}</p>
      {k && (
        <p className="gris">
          {centavos(k.diferencia) === 0 ? "Gastaste igual que " : <>Gastaste {masMenos(k.diferencia)} que </>}
          en {c.anio_anterior}
          {k.hasta ? ` al ${diaYMes(k.hasta)}` : ""} ({m(k.gasto)}).
        </p>
      )}
    </section>
  );
}

function PorMes({ area, d }: { area: Area; d: Detalle }) {
  const barras = (campo: "gasto" | "ingreso") => ({ estado: "ok" as const, tipo: "barras" as const, formato: "dinero" as const, moneda: "MXN", barras: d.meses.map((x) => ({ etiqueta: corto(x.mes), valor: centavos(x[campo]) })) });
  return (
    <>
      <section className="hoja mes-bloque" data-area="finanzas" aria-label="Gasto por mes">
        <h3>Lo que gastaste por mes</h3>
        <Barras d={barras("gasto")} titulo="Gasto por mes" coleccion="" forma="columnas" vacio={{ texto: "No hay gasto en estos meses.", falta: "" }} />
      </section>
      <section className="hoja mes-bloque" data-area="finanzas" aria-label="Ingreso por mes">
        <h3>Lo que recibiste por mes</h3>
        <Barras d={barras("ingreso")} titulo="Ingreso por mes" coleccion="" forma="columnas" vacio={{ texto: "No hay ingresos en estos meses.", falta: "" }} />
      </section>
      <section className="hoja mes-bloque" data-area="finanzas" aria-label="Mes por mes">
        <h3>Mes por mes</h3>
        <p className="gris mes-nota">Toca un mes para ver su cierre.</p>
        <ul className="mes-lista">
          {d.meses.filter((x) => centavos(x.gasto) !== 0 || centavos(x.ingreso) !== 0).map((x) => (
            <li key={x.mes}>
              <Link className="mes-fila" href={`/a/${area.area}/mes?mes=${x.mes}`}>
                <span className="mes-nombre">
                  {mayuscula(mesSolo(x.mes))}
                  <small className="gris">Recibiste {m(x.ingreso)}</small>
                </span>
                <b>{m(x.gasto)}</b>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function Categorias({ area, c, d }: { area: Area; c: CierreAnio; d: Detalle }) {
  const hasta = c.en_curso ? c.hoy : `${c.anio}-12-31`;
  return (
    <section className="hoja mes-bloque" data-area="finanzas" aria-label="En qué se fue">
      <h3>En qué se fue</h3>
      <ul className="mes-lista">
        {d.categorias.map((x) => {
          const cuerpo = (
            <>
              <span className="mes-nombre">{x.nombre}</span>
              <b>{m(x.gasto)}</b>
            </>
          );
          return (
            <li key={x.categoria ?? "sin"}>
              {x.categoria === "otras" ? <div className="mes-fila">{cuerpo}</div> : <Link className="mes-fila" href={enlaceDe(area, `${c.anio}-01-01`, hasta, x.categoria ?? "sin categoría")}>{cuerpo}</Link>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Datos({ area, c, d }: { area: Area; c: CierreAnio; d: Detalle }) {
  const k = d.mes_mayor;
  const p = d.promedio;
  return (
    <section className="hoja mes-bloque" data-area="finanzas" aria-label="Datos del año">
      <h3>Lo destacado</h3>
      <ul className="mes-lista">
        {k && (
          <li>
            <Link className="mes-fila" href={`/a/${area.area}/mes?mes=${k.mes}`}>
              <span>El mes de más gasto: {mesSolo(k.mes)}</span>
              <b>{m(k.gasto)}</b>
            </Link>
          </li>
        )}
        {p && (
          <li className="mes-texto">
            Gastas en promedio <b>{m(p.gasto)}</b> al mes, contando {p.numero_de_meses === 1 ? "1 mes completo" : `${p.numero_de_meses} meses completos`} con movimientos{c.en_curso ? "; el mes en curso no cuenta" : ""}.
          </li>
        )}
      </ul>
    </section>
  );
}
