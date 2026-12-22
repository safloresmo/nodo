import { type ReactNode } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { PaginaAnio } from "./Anio.tsx";
import { useAccion } from "../lib/api.ts";
import { diaMes, mesDe } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { type Area } from "../marco/areas.tsx";
import { Atras } from "../ui/Atras.tsx";
import { Selector } from "../ui/Campo.tsx";
import { Cargando, ErrorCarga, Vacio } from "../ui/Estados.tsx";
import { importe } from "./comun.tsx";
import "./finanzas.css";

interface Categoria {
  categoria: string | null;
  nombre: string;
  gasto: string;
  antes: string;
  diferencia: string;
}
interface Cierre {
  mes: string;
  en_curso: boolean;
  dia: number | null;
  meses: string[];
  mes_anterior: string;
  monedas: Record<string, { gasto: string; ingreso: string; quedo: string }>;
  detalle: {
    gasto: string;
    ingreso: string;
    quedo: string;
    contra_anterior: { gasto: string; diferencia: string; hasta_el_dia: number | null } | null;
    categorias: Categoria[];
    mayores: { registro: string; fecha: string; concepto: string; importe: string; categoria: string | null; a_meses: number | null }[];
    apartado: { traspasos: string; deuda_bajada: string };
    patrimonio: { cierre: string; anterior: string; diferencia: string } | null;
    sin_categoria: { cantidad: number; monto: string } | null;
  } | null;
}

export const centavos = (monto: string) => Math.round(Number(monto) * 100);
const sinSigno = (monto: string) => monto.replace("-", "");
export const nombreDe = (mes: string) => mesDe(`${mes}-01`);
export const mayuscula = (t: string) => t.charAt(0).toLocaleUpperCase("es-MX") + t.slice(1);
export const mesSolo = (mes: string) => nombreDe(mes).replace(/ de \d+$/, "");
export const finDeMes = (mes: string) => `${mes}-${String(new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5)), 0)).getUTCDate()).padStart(2, "0")}`;
export const m = (monto: string, moneda?: string) => <Mascara texto={importe(sinSigno(monto), moneda)} />;
/** «$100 más», «$50 menos» o «igual»: la dirección va en palabras, no solo en color. */
export const masMenos = (dif: string, moneda?: string): ReactNode => (centavos(dif) === 0 ? "igual" : <>{m(dif, moneda)} {centavos(dif) > 0 ? "más" : "menos"}</>);

/** «Cierre de mes»: cómo fue un mes, de solo lectura. El mes vive en la dirección (?mes=AAAA-MM). */
export function PaginaMes({ area }: { area: Area }) {
  const busqueda = new URLSearchParams(useSearch());
  const anio = busqueda.get("anio");
  if (anio !== null) return <PaginaAnio area={area} anio={/^\d{4}$/.test(anio) ? anio : undefined} />;
  return <PaginaDelMes area={area} pedido={busqueda.get("mes")} />;
}

function PaginaDelMes({ area, pedido }: { area: Area; pedido: string | null }) {
  useOculto();
  const [ruta, irA] = useLocation();
  const mes = pedido && /^\d{4}-(0[1-9]|1[0-2])$/.test(pedido) ? pedido : undefined;
  const lectura = useAccion<Cierre>("finanzas.cierre_de_mes", { area: area.area, ...(mes ? { mes } : {}) });
  const c = lectura.datos;
  return (
    <div className="pagina">
      <Atras a={`/a/${area.area}`} nombre={area.nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Cierre de mes</h1>
      </div>
      {lectura.error && !c ? (
        <ErrorCarga que="el cierre del mes" error={lectura.error} reintentar={lectura.recargar} />
      ) : !c ? (
        <Cargando que="el cierre del mes" />
      ) : (
        <Cuerpo area={area} c={c} ir={(otro) => irA(`${ruta}?mes=${otro}`, { replace: true })} />
      )}
    </div>
  );
}

function Cuerpo({ area, c, ir }: { area: Area; c: Cierre; ir: (mes: string) => void }) {
  const meses = c.meses.includes(c.mes) ? c.meses : [...c.meses, c.mes].sort();
  const antes = [...meses].reverse().find((x) => x < c.mes);
  const despues = meses.find((x) => x > c.mes);
  const base = `/a/${area.area}/mes`;
  const d = c.detalle;
  const otras = Object.entries(c.monedas).filter(([moneda]) => moneda !== "MXN");
  return (
    <>
      <Vista area={area} actual="mes" anio={c.mes.slice(0, 4)} />
      <section className="hoja mes-selector" data-area="finanzas" aria-label="Elegir mes">
        {antes ? (
          <Link replace className="boton mes-flecha" href={`${base}?mes=${antes}`} aria-label={`Mes anterior: ${nombreDe(antes)}`}>
            <span aria-hidden="true">‹</span>
          </Link>
        ) : (
          <span className="boton mes-flecha" aria-hidden="true" data-quieta />
        )}
        <Selector etiqueta="Mes" value={c.mes} onChange={(e) => ir(e.target.value)}>
          {[...meses].reverse().map((x) => (
            <option key={x} value={x}>
              {mayuscula(nombreDe(x))}
            </option>
          ))}
        </Selector>
        {despues ? (
          <Link replace className="boton mes-flecha" href={`${base}?mes=${despues}`} aria-label={`Mes siguiente: ${nombreDe(despues)}`}>
            <span aria-hidden="true">›</span>
          </Link>
        ) : (
          <span className="boton mes-flecha" aria-hidden="true" data-quieta />
        )}
      </section>

      <h2 className="mes-titulo">{c.en_curso ? `Va ${mesSolo(c.mes)}` : mayuscula(nombreDe(c.mes))}</h2>

      {!d && otras.length === 0 ? (
        <Vacio titulo={`Sin movimientos en ${nombreDe(c.mes)}`}>
          <p className="gris">Elige otro mes con las flechas o el selector.</p>
        </Vacio>
      ) : (
        <div className="mes-rejilla">
          {d && <Principal c={c} d={d} />}
          {d && d.categorias.length > 0 && <Categorias area={area} c={c} d={d} />}
          {d && d.mayores.length > 0 && <Mayores area={area} d={d} />}
          {d && <Apartado d={d} />}
          {d?.patrimonio && (
            <section className="hoja mes-bloque" data-area="finanzas" aria-label="Patrimonio">
              <h3>Patrimonio</h3>
              <p>
                {c.en_curso ? "Va en" : "Cerró en"} <b><Mascara texto={importe(d.patrimonio.cierre)} /></b>, {masMenos(d.patrimonio.diferencia)} que al cierre de {nombreDe(c.mes_anterior)}. Cuenta solo tus cuentas en pesos.
              </p>
            </section>
          )}
          {d?.sin_categoria && (
            <section className="hoja mes-bloque" data-area="finanzas" aria-label="Sin categoría">
              <h3>Sin categoría</h3>
              <Link className="mes-fila" href={enlaceDe(area, `${c.mes}-01`, finDeMes(c.mes), "sin categoría")}>
                <span>{d.sin_categoria.cantidad === 1 ? "1 gasto" : `${d.sin_categoria.cantidad} gastos`} sin categoría</span>
                <b>{m(d.sin_categoria.monto)}</b>
              </Link>
            </section>
          )}
          {otras.length > 0 && (
            <section className="hoja mes-bloque" data-area="finanzas" aria-label="Otras monedas">
              <h3>Otras monedas</h3>
              <ul className="mes-lista">
                {otras.map(([moneda, x]) => (
                  <li key={moneda}>
                    {frase(x.gasto, x.ingreso, x.quedo, moneda)}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </>
  );
}

export const enlaceDe = (area: Area, desde: string, hasta: string, categoria: string) => `/a/${area.area}/movimientos?${new URLSearchParams({ periodo: "fechas", desde, hasta, categoria, clase: "gasto" })}`;

/** «Gastaste $X y recibiste $Y: te quedaron $Z», sin juicios. */
export function frase(gasto: string, ingreso: string, quedo: string, moneda?: string): ReactNode {
  if (centavos(ingreso) === 0) return <>Gastaste {m(gasto, moneda)} y no registraste ingresos.</>;
  if (centavos(gasto) === 0) return <>Recibiste {m(ingreso, moneda)} y no gastaste nada: te quedaron {m(quedo, moneda)}.</>;
  return centavos(quedo) >= 0 ? (
    <>Gastaste {m(gasto, moneda)} y recibiste {m(ingreso, moneda)}: te quedaron {m(quedo, moneda)}.</>
  ) : (
    <>Gastaste {m(gasto, moneda)} y recibiste {m(ingreso, moneda)}: gastaste {m(quedo, moneda)} más de lo que recibiste.</>
  );
}

function Principal({ c, d }: { c: Cierre; d: NonNullable<Cierre["detalle"]> }) {
  const k = d.contra_anterior;
  const cuando = c.en_curso ? `el mes pasado al día ${k?.hasta_el_dia}` : nombreDe(c.mes_anterior);
  return (
    <section className="hoja mes-bloque mes-principal" data-area="finanzas" aria-label="Resumen del mes">
      <p className="mes-frase">{frase(d.gasto, d.ingreso, d.quedo)}</p>
      {k && (
        <p className="gris">
          {centavos(k.diferencia) === 0 ? "Gastaste igual que " : <>Gastaste {masMenos(k.diferencia)} que </>}
          {cuando} ({m(k.gasto)}).
        </p>
      )}
    </section>
  );
}

function Categorias({ area, c, d }: { area: Area; c: Cierre; d: NonNullable<Cierre["detalle"]> }) {
  return (
    <section className="hoja mes-bloque" data-area="finanzas" aria-label="En qué se fue">
      <h3>En qué se fue</h3>
      <p className="gris mes-nota">Contra {c.en_curso ? "el mes pasado a esta fecha" : nombreDe(c.mes_anterior)}.</p>
      <ul className="mes-lista">
        {d.categorias.map((x) => (
          <li key={x.categoria ?? "sin"}>
            <Link className="mes-fila" href={enlaceDe(area, `${c.mes}-01`, finDeMes(c.mes), x.categoria ?? "sin categoría")}>
              <span className="mes-nombre">
                {x.nombre}
                <small className="gris">{centavos(x.antes) === 0 && centavos(x.diferencia) > 0 ? "Sin gasto antes" : masMenos(x.diferencia)}</small>
              </span>
              <b>{m(x.gasto)}</b>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Mayores({ area, d }: { area: Area; d: NonNullable<Cierre["detalle"]> }) {
  const coleccion = area.colecciones.find((x) => x.clave === "movimientos")?.coleccion;
  return (
    <section className="hoja mes-bloque" data-area="finanzas" aria-label="Los gastos más grandes">
      <h3>Los gastos más grandes</h3>
      <ul className="mes-lista">
        {d.mayores.map((x) => {
          const cuerpo = (
            <>
              <span className="mes-nombre">
                {x.concepto}
                <small className="gris">
                  {diaMes(x.fecha)}
                  {x.categoria ? ` · ${x.categoria}` : ""}
                  {x.a_meses ? ` · a ${x.a_meses} meses` : ""}
                </small>
              </span>
              <b>{m(x.importe)}</b>
            </>
          );
          return <li key={x.registro}>{coleccion ? <Link className="mes-fila" href={`/a/${area.area}?registro=${x.registro}&coleccion=${coleccion}`}>{cuerpo}</Link> : <div className="mes-fila">{cuerpo}</div>}</li>;
        })}
      </ul>
    </section>
  );
}

function Apartado({ d }: { d: NonNullable<Cierre["detalle"]> }) {
  const ahorro = centavos(d.apartado.traspasos);
  const deuda = centavos(d.apartado.deuda_bajada);
  if (ahorro === 0 && deuda === 0) return null;
  return (
    <section className="hoja mes-bloque" data-area="finanzas" aria-label="Lo apartado y las deudas">
      <h3>Lo que apartaste</h3>
      <ul className="mes-lista">
        {ahorro !== 0 && <li className="mes-texto">{ahorro > 0 ? <>Apartaste <b>{m(d.apartado.traspasos)}</b> en ahorro, inversión o retiro.</> : <>Sacaste <b>{m(d.apartado.traspasos)}</b> de tu ahorro, inversión o retiro.</>}</li>}
        {deuda > 0 && <li className="mes-texto">Bajaste <b>{m(d.apartado.deuda_bajada)}</b> de tus deudas.</li>}
      </ul>
    </section>
  );
}

/** «Mes | Año»: las dos vistas de la misma página; el año va en la dirección (?anio=AAAA). */
export function Vista({ area, actual, anio }: { area: Area; actual: "mes" | "anio"; anio: string }) {
  const [, irA] = useLocation();
  const base = `/a/${area.area}/mes`;
  return (
    <div className="segmentos mes-vista" role="group" aria-label="Ver por">
      <button type="button" aria-pressed={actual === "mes"} onClick={() => actual !== "mes" && irA(base, { replace: true })}>Mes</button>
      <button type="button" aria-pressed={actual === "anio"} onClick={() => actual !== "anio" && irA(`${base}?anio=${anio}`, { replace: true })}>Año</button>
    </div>
  );
}
