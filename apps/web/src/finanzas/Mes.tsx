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
import { Objeto, type NombreDeObjeto } from "../ui/objetos/Objeto.tsx";
import "../ui/losa-areas.css";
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
    <div className="pagina estilo-losa">
      <Atras a={`/a/${area.area}`} nombre={area.nombre} />
      <div className="cab-pagina mes-cab">
        <h1 className="titulo-pagina">Cierre de mes</h1>
        {c && <Controles area={area} c={c} ir={(otro) => irA(`${ruta}?mes=${otro}`, { replace: true })} />}
      </div>
      {lectura.error && !c ? (
        <ErrorCarga que="el cierre del mes" error={lectura.error} reintentar={lectura.recargar} />
      ) : !c ? (
        <Cargando que="el cierre del mes" />
      ) : (
        <Cuerpo area={area} c={c} />
      )}
    </div>
  );
}

function Controles({ area, c, ir }: { area: Area; c: Cierre; ir: (mes: string) => void }) {
  const meses = c.meses.includes(c.mes) ? c.meses : [...c.meses, c.mes].sort();
  const opcion = (x: string | undefined) => (x ? { valor: x, texto: mayuscula(nombreDe(x)) } : undefined);
  return (
    <Periodo area={area} actual="mes" anio={c.mes.slice(0, 4)} etiqueta="Mes" valor={c.mes} opciones={[...meses].reverse().map((x) => opcion(x)!)} antes={opcion([...meses].reverse().find((x) => x < c.mes))} despues={opcion(meses.find((x) => x > c.mes))} href={(x) => `/a/${area.area}/mes?mes=${x}`} alElegir={ir} />
  );
}

function Cuerpo({ area, c }: { area: Area; c: Cierre }) {
  const d = c.detalle;
  const otras = Object.entries(c.monedas).filter(([moneda]) => moneda !== "MXN");
  return !d && otras.length === 0 ? (
    <div className="mes-pagina">
      <section className="mes-ticket vacio" data-area="finanzas" aria-label={`Sin movimientos en ${nombreDe(c.mes)}`}>
        <header>
          <h2>{c.en_curso ? `Va ${mesSolo(c.mes)}` : mayuscula(nombreDe(c.mes))}</h2>
        </header>
        <dl className="tk-cuentas">
          <div><dt>Entró</dt><dd>—</dd></div>
          <div><dt>Salió</dt><dd>—</dd></div>
          <div className="tk-total"><dt>Quedó</dt><dd>—</dd></div>
        </dl>
        <p className="tk-pie">Sin movimientos en {nombreDe(c.mes)}. Elige otro mes con las flechas o el selector, o registra tu primer movimiento.</p>
        <Link className="boton pri" href={`/a/${area.area}/movimientos`}>Ir a movimientos</Link>
      </section>
    </div>
  ) : (
    <div className="mes-pagina">
      {d && <Principal c={c} d={d} />}
      {d && d.categorias.length > 0 && <Categorias area={area} c={c} d={d} />}
      {d && d.mayores.length > 0 && <Mayores area={area} d={d} />}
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
              <li key={moneda}>{frase(x.gasto, x.ingreso, x.quedo, moneda)}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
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
  const ahorro = centavos(d.apartado.traspasos);
  const deuda = centavos(d.apartado.deuda_bajada);
  const aparte: Renglon[] = [
    ...(ahorro > 0 ? [{ nombre: "Apartaste en ahorro, inversión o retiro", valor: m(d.apartado.traspasos) }] : ahorro < 0 ? [{ nombre: "Sacaste de ahorro, inversión o retiro", valor: m(d.apartado.traspasos) }] : []),
    ...(deuda > 0 ? [{ nombre: "Bajaste de tus deudas", valor: m(d.apartado.deuda_bajada) }] : []),
  ];
  const pat = d.patrimonio;
  return (
    <Ticket
      objeto="documento"
      titulo={c.en_curso ? `Va ${mesSolo(c.mes)}` : mayuscula(nombreDe(c.mes))}
      subtitulo={c.en_curso ? `Del 1 al ${c.dia} de ${mesSolo(c.mes)}` : undefined}
      dicho={frase(d.gasto, d.ingreso, d.quedo)}
      entro={d.ingreso}
      salio={d.gasto}
      quedo={d.quedo}
      pie={k && <>{centavos(k.diferencia) === 0 ? "Gastaste igual que " : <>Gastaste {masMenos(k.diferencia)} que </>}{cuando} ({m(k.gasto)}).</>}
      aparte={[
        ...aparte,
        ...(pat ? [{ nombre: `Patrimonio ${c.en_curso ? "hoy" : "al cierre"}`, valor: <Mascara texto={importe(pat.cierre)} /> }, { nombre: `Contra ${nombreDe(c.mes_anterior)}`, valor: masMenos(pat.diferencia) }] : []),
      ]}
    />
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

/** «Mes | Año» con las flechas y el selector del periodo, en una sola fila a la derecha del título. */
export function Periodo({ area, actual, anio, etiqueta, valor, opciones, antes, despues, href, alElegir }: { area: Area; actual: "mes" | "anio"; anio: string; etiqueta: string; valor: string; opciones: { valor: string; texto: string }[]; antes: { valor: string; texto: string } | undefined; despues: { valor: string; texto: string } | undefined; href: (valor: string) => string; alElegir: (valor: string) => void }) {
  const flecha = (x: { valor: string; texto: string } | undefined, signo: string, nombre: string) =>
    x ? (
      <Link replace className="boton mes-flecha" href={href(x.valor)} aria-label={`${nombre}: ${x.texto}`}>
        <span aria-hidden="true">{signo}</span>
      </Link>
    ) : (
      <span className="boton mes-flecha" aria-hidden="true" data-quieta />
    );
  return (
    <div className="mes-controles">
      <Vista area={area} actual={actual} anio={anio} />
      <div className="mes-selector" role="group" aria-label={`Elegir ${etiqueta.toLowerCase()}`}>
        {flecha(antes, "‹", actual === "mes" ? "Mes anterior" : "Año anterior")}
        <Selector etiqueta={etiqueta} value={valor} onChange={(e) => alElegir(e.target.value)}>
          {opciones.map((x) => (
            <option key={x.valor} value={x.valor}>
              {x.texto}
            </option>
          ))}
        </Selector>
        {flecha(despues, "›", actual === "mes" ? "Mes siguiente" : "Año siguiente")}
      </div>
    </div>
  );
}

export interface Renglon {
  nombre: string;
  /** El monto sin signo, ya con su máscara. */
  valor: ReactNode;
  /** «salió»: lleva el signo menos; «malo»: va en rojo. */
  resta?: boolean;
  malo?: boolean;
}
/** El resumen de un periodo como un ticket de papel de borde dentado: lo que entró, lo que salió, lo que quedó y lo demás en renglones. */
export function Ticket({ objeto, titulo, subtitulo, entro, salio, quedo, aparte = [], pie, dicho }: { objeto?: NombreDeObjeto; titulo: string; subtitulo?: string | undefined; entro: string; salio: string; quedo: string; aparte?: Renglon[]; pie?: ReactNode; dicho?: ReactNode }) {
  const oculto = useOculto();
  const ent = centavos(entro);
  const sal = centavos(salio);
  const sobra = centavos(quedo);
  // la barra es lo que salió de lo que entró; con importes ocultos no dice cuánto
  const parte = oculto ? 60 : ent > 0 ? Math.min(100, (sal / ent) * 100) : sal > 0 ? 100 : 0;
  return (
    <section className="mes-ticket" data-area="finanzas" aria-label="Resumen">
      <header>
        <div>
          <h2>{titulo}</h2>
          {subtitulo && <p className="gris">{subtitulo}</p>}
        </div>
        {objeto && <Objeto que={objeto} tamano="grande" />}
      </header>
      {dicho && <p className="tk-solo">{dicho}</p>}
      <dl className="tk-cuentas">
        <div><dt>Entró</dt><dd>{m(entro)}</dd></div>
        <div><dt>Salió</dt><dd>{sal === 0 ? m(salio) : <>−{m(salio)}</>}</dd></div>
        <div className={`tk-total${sobra < 0 ? " malo" : ""}`}><dt>{sobra < 0 ? "Faltó" : "Quedó"}</dt><dd>{m(quedo)}</dd></div>
      </dl>
      <div className={`tk-barra${sal > ent ? " pasado" : ""}`} aria-hidden="true"><i style={{ width: `${parte}%` }} /></div>
      {pie && <p className="tk-pie">{pie}</p>}
      {aparte.length > 0 && (
        <dl className="tk-aparte">
          {aparte.map((r) => (
            <div key={r.nombre} className={r.malo ? "malo" : undefined}><dt>{r.nombre}</dt><dd>{r.resta && "−"}{r.valor}</dd></div>
          ))}
        </dl>
      )}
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
