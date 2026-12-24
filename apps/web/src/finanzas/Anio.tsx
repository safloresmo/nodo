import { Link, useLocation } from "wouter";
import { useAccion } from "../lib/api.ts";
import { useOculto } from "../lib/useOculto.ts";
import { type Area } from "../marco/areas.tsx";
import { Atras } from "../ui/Atras.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { Periodo, Ticket, centavos, enlaceDe, frase, m, masMenos, mayuscula, mesSolo } from "./Mes.tsx";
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
      <div className="cab-pagina mes-cab">
        <h1 className="titulo-pagina">Cierre del año</h1>
        {c && <Controles area={area} c={c} ir={(otro) => irA(`/a/${area.area}/mes?anio=${otro}`, { replace: true })} />}
      </div>
      {lectura.error && !c ? (
        <ErrorCarga que="el cierre del año" error={lectura.error} reintentar={lectura.recargar} />
      ) : !c ? (
        <Cargando que="el cierre del año" />
      ) : (
        <Cuerpo area={area} c={c} />
      )}
    </div>
  );
}

function Controles({ area, c, ir }: { area: Area; c: CierreAnio; ir: (anio: string) => void }) {
  const anios = c.anios.includes(c.anio) ? c.anios : [...c.anios, c.anio].sort();
  const opcion = (x: string | undefined) => (x ? { valor: x, texto: x } : undefined);
  return <Periodo area={area} actual="anio" anio={c.anio} etiqueta="Año" valor={c.anio} opciones={[...anios].reverse().map((x) => opcion(x)!)} antes={opcion([...anios].reverse().find((x) => x < c.anio))} despues={opcion(anios.find((x) => x > c.anio))} href={(x) => `/a/${area.area}/mes?anio=${x}`} alElegir={ir} />;
}

function Cuerpo({ area, c }: { area: Area; c: CierreAnio }) {
  const d = c.detalle;
  const otras = Object.entries(c.monedas).filter(([moneda]) => moneda !== "MXN");
  if (!d && otras.length === 0) {
    return (
      <div className="mes-pagina">
        <section className="mes-ticket vacio" data-area="finanzas" aria-label={`Sin movimientos en ${c.anio}`}>
          <header>
            <h2>{c.anio}</h2>
          </header>
          <dl className="tk-cuentas">
            <div><dt>Entró</dt><dd>—</dd></div>
            <div><dt>Salió</dt><dd>—</dd></div>
            <div className="tk-total"><dt>Quedó</dt><dd>—</dd></div>
          </dl>
          <p className="tk-pie">Sin movimientos en {c.anio}. Elige otro año con las flechas o el selector, o registra tu primer movimiento.</p>
          <Link className="boton pri" href={`/a/${area.area}/movimientos`}>Ir a movimientos</Link>
        </section>
      </div>
    );
  }
  return (
    <div className="mes-pagina anio">
      {d && <Principal c={c} d={d} />}
      {d && <PorMes area={area} d={d} />}
      {d && d.categorias.length > 0 && <Categorias area={area} c={c} d={d} />}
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
  );
}

type Detalle = NonNullable<CierreAnio["detalle"]>;

function Principal({ c, d }: { c: CierreAnio; d: Detalle }) {
  const k = d.contra_anterior;
  const mayor = d.mes_mayor;
  const p = d.promedio;
  return (
    <Ticket
      titulo={c.en_curso ? `Va ${c.anio}` : c.anio}
      subtitulo={c.en_curso ? `Del 1 de enero al ${diaYMes(c.hoy)}` : undefined}
      dicho={frase(d.gasto, d.ingreso, d.quedo)}
      entro={d.ingreso}
      salio={d.gasto}
      quedo={d.quedo}
      pie={k && <>{centavos(k.diferencia) === 0 ? "Gastaste igual que " : <>Gastaste {masMenos(k.diferencia)} que </>}en {c.anio_anterior}{k.hasta ? ` al ${diaYMes(k.hasta)}` : ""} ({m(k.gasto)}).</>}
      aparte={[
        ...(p ? [{ nombre: `Gastas al mes, en promedio (${p.numero_de_meses === 1 ? "1 mes" : `${p.numero_de_meses} meses`})`, valor: m(p.gasto) }] : []),
        ...(mayor ? [{ nombre: `El mes de más gasto: ${mesSolo(mayor.mes)}`, valor: m(mayor.gasto) }] : []),
      ]}
    />
  );
}

function PorMes({ area, d }: { area: Area; d: Detalle }) {
  const oculto = useOculto();
  const tope = Math.max(1, ...d.meses.map((x) => Math.max(centavos(x.gasto), centavos(x.ingreso))));
  return (
    <section className="hoja mes-bloque mes-tiras" data-area="finanzas" aria-label="Mes por mes">
      <h3>Mes por mes</h3>
      <p className="gris mes-nota">Cada tira mide lo que gastaste; la raya marca lo que recibiste. Toca un mes para ver su cierre.</p>
      <ul className="mes-lista">
        {d.meses.map((x) => {
          const sal = centavos(x.gasto);
          const ent = centavos(x.ingreso);
          const vacio = sal === 0 && ent === 0;
          const largo = oculto ? 60 : (sal / tope) * 100;
          const marca = oculto ? 80 : (ent / tope) * 100;
          const cuerpo = (
            <>
              <span className="tira-mes">{mayuscula(corto(x.mes))}</span>
              <span className={`tira-papel${vacio ? " vacia" : ""}${ent > 0 && sal > ent ? " pasado" : ""}`} aria-hidden="true">
                {!vacio && <i style={{ width: `${largo}%` }} />}
                {ent > 0 && <b style={{ left: `${marca}%` }} />}
              </span>
              <span className="tira-gasto">{vacio ? "—" : <>{m(x.gasto)}<small className="gris">entró {m(x.ingreso)}</small></>}</span>
            </>
          );
          return <li key={x.mes}>{vacio ? <div className="mes-fila mes-tira">{cuerpo}</div> : <Link className="mes-fila mes-tira" href={`/a/${area.area}/mes?mes=${x.mes}`}>{cuerpo}</Link>}</li>;
        })}
      </ul>
    </section>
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
