import { celdaCsv } from "@nodo/core";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { fechaLarga, hoyLocal } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { type Area } from "../marco/areas.tsx";
import { Registros } from "../registros/Registros.tsx";
import { useRegistros } from "../registros/contexto.ts";
import { useNivel } from "../tablero/nivel.ts";
import { Atras } from "../ui/Atras.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Cargando, ErrorCarga, Vacio } from "../ui/Estados.tsx";
import { LogoDeMarca } from "../ui/LogoDeMarca.tsx";
import { Objeto } from "../ui/objetos/Objeto.tsx";
import { objetoDeMovimiento } from "../ui/objetos/nombres.ts";
import { importe } from "./comun.tsx";
import { CalendarioDeGasto, FraseDeGasto, useGastoPorDia } from "./MovCalendario.tsx";
import "./finanzas.css";

interface Mov {
  registro: string;
  version: number;
  fecha: string;
  concepto: string;
  importe: string;
  moneda: string;
  cuenta: string;
  cuenta_nombre: string | null;
  categoria: string | null;
  categoria_nombre: string | null;
  clase: string;
  foto: boolean;
  en_operacion: boolean;
  logo: string | null;
}
interface Respuesta {
  total: number;
  totales: Record<string, { gasto: string; ingreso: string }>;
  movimientos: Mov[];
  siguiente: string | null;
}

const PERIODOS = [
  ["mes", "Este mes"],
  ["pasado", "Mes pasado"],
  ["3m", "3 meses"],
  ["anio", "Este año"],
  ["todo", "Todo"],
  ["fechas", "Fechas"],
] as const;
type Periodo = (typeof PERIODOS)[number][0];
const CLASES = [
  ["gasto", "Gastos"],
  ["ingreso", "Ingresos"],
  ["traspasos", "Traspasos y pagos"],
] as const;
const MAXIMO_CSV = 5000;

interface Filtros {
  q: string;
  periodo: Periodo;
  desde: string;
  hasta: string;
  cuenta: string;
  categoria: string;
  clase: string;
  min: string;
  max: string;
}
const VACIOS: Filtros = { q: "", periodo: "mes", desde: "", hasta: "", cuenta: "", categoria: "", clase: "", min: "", max: "" };

function leerFiltros(busqueda: string): Filtros {
  const p = new URLSearchParams(busqueda);
  const periodo = p.get("periodo");
  return {
    q: p.get("q") ?? "",
    periodo: PERIODOS.some(([k]) => k === periodo) ? (periodo as Periodo) : "mes",
    desde: p.get("desde") ?? "",
    hasta: p.get("hasta") ?? "",
    cuenta: p.get("cuenta") ?? "",
    categoria: p.get("categoria") ?? "",
    clase: p.get("clase") ?? "",
    min: p.get("min") ?? "",
    max: p.get("max") ?? "",
  };
}
function escribirFiltros(f: Filtros): string {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.periodo !== "mes") p.set("periodo", f.periodo);
  if (f.periodo === "fechas") {
    if (f.desde) p.set("desde", f.desde);
    if (f.hasta) p.set("hasta", f.hasta);
  }
  for (const k of ["cuenta", "categoria", "clase", "min", "max"] as const) if (f[k]) p.set(k, f[k]);
  return p.toString();
}

const dos = (n: number) => String(n).padStart(2, "0");
const finDeMes = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** Las fechas que cubre un periodo, contadas desde hoy. «Todo» no pone límite. */
export function rangoDe(f: Pick<Filtros, "periodo" | "desde" | "hasta">, hoy: string): { desde?: string; hasta?: string } {
  const y = Number(hoy.slice(0, 4));
  const m = Number(hoy.slice(5, 7));
  const mes = (anio: number, n: number) => ({ y: n < 1 ? anio - 1 : anio, m: n < 1 ? n + 12 : n });
  const fin = (a: number, n: number) => `${a}-${dos(n)}-${dos(finDeMes(a, n))}`;
  if (f.periodo === "mes") return { desde: `${y}-${dos(m)}-01`, hasta: fin(y, m) };
  if (f.periodo === "pasado") {
    const p = mes(y, m - 1);
    return { desde: `${p.y}-${dos(p.m)}-01`, hasta: fin(p.y, p.m) };
  }
  if (f.periodo === "3m") {
    const p = mes(y, m - 2);
    return { desde: `${p.y}-${dos(p.m)}-01`, hasta: fin(y, m) };
  }
  if (f.periodo === "anio") return { desde: `${y}-01-01`, hasta: `${y}-12-31` };
  if (f.periodo === "fechas") return { ...(f.desde ? { desde: f.desde } : {}), ...(f.hasta ? { hasta: f.hasta } : {}) };
  return {};
}

const MONTO = /^\d+(\.\d{1,2})?$/;
const limpio = (v: string) => v.replace(/[$,\s]/g, "");
const montoValido = (v: string) => v === "" || MONTO.test(limpio(v));

function entradaDe(area: string, f: Filtros, hoy: string) {
  return {
    area,
    ...(f.q.trim() ? { texto: f.q.trim() } : {}),
    ...(f.cuenta ? { cuenta: f.cuenta } : {}),
    ...(f.categoria ? { categoria: f.categoria } : {}),
    ...(f.clase ? { clase: f.clase } : {}),
    ...rangoDe(f, hoy),
    ...(f.min && montoValido(f.min) ? { minimo: limpio(f.min) } : {}),
    ...(f.max && montoValido(f.max) ? { maximo: limpio(f.max) } : {}),
  };
}

const NUMERO = /^[-+]?\d+(\.\d+)?$/;
/** El CSV de lo filtrado: con BOM para Excel, importes con punto decimal y nunca una fórmula (el texto que empieza con = + - @ lleva una comilla). */
export function csvDeMovimientos(filas: Mov[]): string {
  const texto = (v: string | null) => celdaCsv(v ?? "", !NUMERO.test(v ?? ""));
  const lineas = [["Fecha", "Concepto", "Importe", "Moneda", "Cuenta", "Categoría", "Clase"].map((t) => celdaCsv(t)).join(",")];
  for (const m of filas) lineas.push([texto(m.fecha), texto(m.concepto), celdaCsv(m.importe, false), texto(m.moneda), texto(m.cuenta_nombre), texto(m.categoria_nombre), texto(m.clase)].join(","));
  return `﻿${lineas.join("\r\n")}\r\n`;
}

const claveDe = (c: string | undefined) => c ?? "";

/** «Movimientos»: encontrar y sumar lo ya anotado. Los filtros viven en la dirección: se puede volver atrás y compartirla. */
export function PaginaMovimientos({ area }: { area: Area }) {
  return (
    <div className="pagina estilo-losa">
      <Atras a={`/a/${area.area}`} nombre={area.nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">Movimientos</h1>
      </div>
      <Cuerpo area={area} />
    </div>
  );
}

function Cuerpo({ area }: { area: Area }) {
  useOculto();
  const { escribe } = useNivel(area.area);
  const avisar = useAviso();
  const busqueda = useSearch();
  const [ruta, irA] = useLocation();
  const filtros = leerFiltros(busqueda);
  const hoy = hoyLocal();
  const entradaBase = entradaDe(area.area, filtros, hoy);
  // un día tocado en el calendario acota la lista; el calendario sigue mostrando todo el periodo
  const [dia, setDia] = useState<string | null>(null);
  const claveBase = JSON.stringify(entradaBase);
  const [baseVista, setBaseVista] = useState(claveBase);
  if (baseVista !== claveBase) {
    setBaseVista(claveBase);
    setDia(null);
  }
  const entrada = dia ? { ...entradaBase, desde: dia, hasta: dia } : entradaBase;
  const clave = JSON.stringify(entrada);
  const gasto = useGastoPorDia(entradaBase);

  const [cursores, setCursores] = useState<string[]>([]);
  const [paginas, setPaginas] = useState<Record<string, Mov[]>>({});
  const [cabecera, setCabecera] = useState<Pick<Respuesta, "total" | "totales" | "siguiente"> | null>(null);
  const [vista, setVista] = useState(clave);
  if (vista !== clave) {
    setVista(clave);
    setCursores([]);
    setPaginas({});
    setCabecera(null);
  }
  const cursor = cursores.at(-1);
  const lectura = useAccion<Respuesta>("finanzas.movimientos", { ...entrada, ...(cursor ? { cursor } : {}) });
  useEffect(() => {
    const d = lectura.datos;
    if (!d) return;
    setPaginas((p) => ({ ...p, [claveDe(cursor)]: d.movimientos }));
    setCabecera({ total: d.total, totales: d.totales, siguiente: d.siguiente });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lectura.datos]);

  const filas = [undefined, ...cursores].flatMap((c) => paginas[claveDe(c)] ?? []);
  const cargandoMas = cursor !== undefined && !lectura.datos && !lectura.error;

  // la espera de lo escrito dispara después: debe partir de los filtros de ese momento, no de los de cuando se escribió
  const ultimos = useRef({ filtros, ruta });
  ultimos.current = { filtros, ruta };
  const poner = (cambios: Partial<Filtros>, reemplazar = false) => {
    const s = escribirFiltros({ ...ultimos.current.filtros, ...cambios });
    irA(`${ultimos.current.ruta}${s ? `?${s}` : ""}`, { replace: reemplazar });
  };

  // lo escrito se manda a la dirección con una espera corta; al volver atrás la dirección manda
  const [borrador, setBorrador] = useState({ q: filtros.q, min: filtros.min, max: filtros.max });
  const enviado = useRef({ q: filtros.q, min: filtros.min, max: filtros.max });
  useEffect(() => {
    const actual = { q: filtros.q, min: filtros.min, max: filtros.max };
    if (JSON.stringify(actual) !== JSON.stringify(enviado.current)) {
      enviado.current = actual;
      setBorrador(actual);
    }
  }, [filtros.q, filtros.min, filtros.max]);
  useEffect(() => {
    if (JSON.stringify(borrador) === JSON.stringify(enviado.current)) return;
    const t = setTimeout(() => {
      enviado.current = borrador;
      poner(borrador, true);
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [borrador]);

  const recargar = () => {
    setCursores([]);
    setPaginas({});
    lectura.recargar();
  };

  const opciones = useAccion<{ cuentas: { cuenta: string; nombre: string; tanda?: boolean }[]; categorias_disponibles: { categoria: string; nombre: string }[] }>("finanzas.resumen", { area: area.area, campos: ["cuentas", "categorias_disponibles"] });
  const [bajando, setBajando] = useState(false);
  async function descargar() {
    setBajando(true);
    try {
      const todo: Mov[] = [];
      let siguiente: string | null = null;
      do {
        const r: Respuesta = await accion<Respuesta>("finanzas.movimientos", { ...entrada, limite: 200, ...(siguiente ? { cursor: siguiente } : {}) });
        todo.push(...r.movimientos);
        siguiente = r.siguiente;
      } while (siguiente && todo.length < MAXIMO_CSV);
      const url = URL.createObjectURL(new Blob([csvDeMovimientos(todo.slice(0, MAXIMO_CSV))], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `movimientos-${hoy}.csv`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      avisar(todo.length > MAXIMO_CSV || siguiente ? `Se descargaron los primeros ${MAXIMO_CSV.toLocaleString("es-MX")} movimientos.` : "Listo: el archivo se descargó.");
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo descargar. Revisa tu conexión e inténtalo otra vez.");
    } finally {
      setBajando(false);
    }
  }

  const activos = [filtros.cuenta, filtros.categoria, filtros.clase, filtros.min, filtros.max].filter(Boolean).length;
  const cuentas = (opciones.datos?.cuentas ?? []).filter((c) => !c.tanda);
  const categorias = opciones.datos?.categorias_disponibles ?? [];
  const nombreDeCategoria = filas.find((m) => m.categoria === filtros.categoria)?.categoria_nombre ?? "Otra categoría";

  return (
    <Registros recargar={recargar} escribe={escribe}>
      <section className="hoja mov" data-area="finanzas" aria-label="Buscar movimientos">
        <Campo
          etiqueta="Buscar"
          type="search"
          placeholder="Concepto, nota, categoría o cuenta"
          value={borrador.q}
          onChange={(e) => setBorrador((b) => ({ ...b, q: e.target.value }))}
        />
        <div className="mov-periodos" role="group" aria-label="Periodo">
          {PERIODOS.map(([k, nombre]) => (
            <button key={k} type="button" className="boton" aria-pressed={filtros.periodo === k} onClick={() => poner({ periodo: k, ...(k === "fechas" ? {} : { desde: "", hasta: "" }) })}>
              {nombre}
            </button>
          ))}
        </div>
        {filtros.periodo === "fechas" && (
          <div className="mov-fechas">
            <Campo etiqueta="Desde" type="date" value={filtros.desde} onChange={(e) => poner({ desde: e.target.value }, true)} />
            <Campo etiqueta="Hasta" type="date" value={filtros.hasta} onChange={(e) => poner({ hasta: e.target.value }, true)} />
          </div>
        )}
        <details className="mov-filtros">
          <summary>Filtros{activos > 0 ? ` · ${activos}` : ""}</summary>
          <div className="mov-campos">
            <Selector etiqueta="Cuenta" value={filtros.cuenta} onChange={(e) => poner({ cuenta: e.target.value })}>
              <option value="">Todas</option>
              {cuentas.map((c) => (
                <option key={c.cuenta} value={c.cuenta}>
                  {c.nombre}
                </option>
              ))}
              {filtros.cuenta && !cuentas.some((c) => c.cuenta === filtros.cuenta) && <option value={filtros.cuenta}>Otra cuenta</option>}
            </Selector>
            <Selector etiqueta="Categoría" value={filtros.categoria} onChange={(e) => poner({ categoria: e.target.value })}>
              <option value="">Todas</option>
              <option value="sin categoría">Sin categoría</option>
              {categorias.map((c) => (
                <option key={c.categoria} value={c.categoria}>
                  {c.nombre}
                </option>
              ))}
              {filtros.categoria && filtros.categoria !== "sin categoría" && !categorias.some((c) => c.categoria === filtros.categoria) && <option value={filtros.categoria}>{nombreDeCategoria}</option>}
            </Selector>
            <Selector etiqueta="Clase" value={filtros.clase} onChange={(e) => poner({ clase: e.target.value })}>
              <option value="">Todas</option>
              {CLASES.map(([k, nombre]) => (
                <option key={k} value={k}>
                  {nombre}
                </option>
              ))}
            </Selector>
            <Campo etiqueta="Monto desde" inputMode="decimal" placeholder="0.00" value={borrador.min} error={montoValido(borrador.min) ? null : "Escribe un monto, como 500 o 120.50."} onChange={(e) => setBorrador((b) => ({ ...b, min: e.target.value }))} />
            <Campo etiqueta="Monto hasta" inputMode="decimal" placeholder="0.00" value={borrador.max} error={montoValido(borrador.max) ? null : "Escribe un monto, como 500 o 120.50."} onChange={(e) => setBorrador((b) => ({ ...b, max: e.target.value }))} />
          </div>
        </details>
      </section>

      <div className={`mov-cuerpo${filtros.q.trim() || activos > 0 ? " buscando" : ""}`}>
      <Calendario filtros={filtros} hoy={hoy} gasto={gasto} dia={dia} alElegir={setDia} alCambiarMes={(m) => poner({ periodo: "fechas", desde: `${m}-01`, hasta: `${m}-${dos(finDeMes(Number(m.slice(0, 4)), Number(m.slice(5, 7))))}` })} />
      <section className="hoja mov-resultado mov-hoja-lista" data-area="finanzas" aria-label="Resultado">
        {lectura.error && !cabecera ? (
          <ErrorCarga que="los movimientos" error={lectura.error} reintentar={lectura.recargar} />
        ) : !cabecera ? (
          <Cargando que="los movimientos" />
        ) : (
          <>
            <div className="mov-cabecera">
              <p className="mov-resumen" role="status">
                <Resumen cabecera={cabecera} />
              </p>
              {cabecera.total > 0 && (
                <button type="button" className="boton" disabled={bajando} onClick={() => void descargar()}>
                  {bajando ? "Preparando…" : "Descargar CSV"}
                </button>
              )}
            </div>
            {cabecera.total === 0 ? (
              <SinResultados filtros={filtros} alQuitar={(c) => poner(c)} />
            ) : (
              <>
                <Lista area={area} filas={filas} hoy={hoy} />
                {lectura.error && <ErrorCarga que="más movimientos" error={lectura.error} reintentar={lectura.recargar} />}
                {cabecera.siguiente && !lectura.error && (
                  <div className="mov-mas">
                    <p className="gris">
                      Mostrando {filas.length.toLocaleString("es-MX")} de {cabecera.total.toLocaleString("es-MX")}
                    </p>
                    <button type="button" className="boton" disabled={cargandoMas} onClick={() => setCursores((c) => [...c, cabecera.siguiente!])}>
                      {cargandoMas ? "Cargando…" : "Ver más"}
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </section>
      </div>
    </Registros>
  );
}

function Calendario({ filtros, hoy, gasto, dia, alElegir, alCambiarMes }: { filtros: Filtros; hoy: string; gasto: ReturnType<typeof useGastoPorDia>; dia: string | null; alElegir: (d: string | null) => void; alCambiarMes: (mes: string) => void }) {
  const rango = rangoDe(filtros, hoy);
  const fechas = gasto.porDia ? [...gasto.porDia.keys()].sort() : [];
  const desde = rango.desde ?? fechas[0] ?? hoy;
  const hasta = rango.hasta ?? (fechas.at(-1) && fechas.at(-1)! > hoy ? fechas.at(-1)! : hoy);
  return (
    <section className="hoja movcal-hoja" data-area="finanzas" aria-label="El periodo, día por día">
      {gasto.porDia ? <FraseDeGasto desde={desde} hasta={hasta} hoy={hoy} porDia={gasto.porDia} /> : <p className="movcal-frase gris">Sumando los días…</p>}
      <CalendarioDeGasto desde={desde} hasta={hasta} porDia={gasto.porDia} completo={gasto.completo} elegido={dia} alElegir={alElegir} hoy={hoy} alCambiarMes={alCambiarMes} />
      <div className="movcal-leyenda" aria-hidden="true">
        menos
        {[0, 1, 2, 3, 4].map((n) => <i key={n} className={`movcal-dia n${n}`} />)}
        más
      </div>
      {dia && (
        <p className="movcal-elegido">
          <span>Solo el {diaLegible(dia, hoy)}</span>
          <button type="button" className="boton" onClick={() => alElegir(null)}>Ver todo el periodo</button>
        </p>
      )}
      {gasto.porDia && !gasto.completo && <p className="movcal-aviso" id="movcal-aviso">Son muchos movimientos: el calendario cuenta los primeros 2,000.</p>}
    </section>
  );
}

/** «23 movimientos · gastaste $4,500.00 · recibiste $0.00»: cada moneda aparte, nunca sumadas. */
function Resumen({ cabecera }: { cabecera: Pick<Respuesta, "total" | "totales"> }) {
  const monedas = Object.entries(cabecera.totales);
  const partes: ReactNode[] = [`${cabecera.total.toLocaleString("es-MX")} ${cabecera.total === 1 ? "movimiento" : "movimientos"}`];
  for (const [moneda, t] of monedas) {
    partes.push(
      <span key={moneda}>
        {monedas.length > 1 && `${moneda}: `}gastaste <Mascara className="mov-cifra" texto={importe(t.gasto, moneda)} /> · recibiste <Mascara className="mov-cifra" texto={importe(t.ingreso, moneda)} />
      </span>,
    );
  }
  return (
    <>
      {partes.map((p, i) => (
        <span key={i}>
          {i > 0 && " · "}
          {p}
        </span>
      ))}
    </>
  );
}

function SinResultados({ filtros, alQuitar }: { filtros: Filtros; alQuitar: (c: Partial<Filtros>) => void }) {
  const quitar: [string, Partial<Filtros>][] = [];
  if (filtros.q.trim()) quitar.push([`la búsqueda «${filtros.q.trim()}»`, { q: "" }]);
  if (filtros.periodo !== "todo") quitar.push(["el periodo (elige «Todo»)", { periodo: "todo", desde: "", hasta: "" }]);
  if (filtros.cuenta) quitar.push(["la cuenta", { cuenta: "" }]);
  if (filtros.categoria) quitar.push(["la categoría", { categoria: "" }]);
  if (filtros.clase) quitar.push(["la clase", { clase: "" }]);
  if (filtros.min || filtros.max) quitar.push(["el monto", { min: "", max: "" }]);
  return (
    <Vacio titulo="No hay movimientos con estos filtros.">
      {quitar.length > 0 ? <p>Prueba quitando {quitar.map(([t]) => t).join(", ").replace(/, ([^,]*)$/, " o $1")}.</p> : <p>Todavía no hay movimientos anotados en esta área.</p>}
      {quitar.length > 1 && (
        <button type="button" className="boton" onClick={() => alQuitar({ ...VACIOS, periodo: "todo" })}>
          Quitar todos los filtros
        </button>
      )}
    </Vacio>
  );
}

const diaLegible = (fecha: string, hoy: string) => `${fechaLarga(fecha)}${fecha.slice(0, 4) === hoy.slice(0, 4) ? "" : ` de ${fecha.slice(0, 4)}`}`;

function Lista({ area, filas, hoy }: { area: Area; filas: Mov[]; hoy: string }) {
  const { editar } = useRegistros();
  const coleccion = area.colecciones.find((c) => c.clave === "movimientos")?.coleccion;
  const dias: { fecha: string; filas: Mov[] }[] = [];
  for (const m of filas) {
    const ultimo = dias.at(-1);
    if (ultimo?.fecha === m.fecha) ultimo.filas.push(m);
    else dias.push({ fecha: m.fecha, filas: [m] });
  }
  return (
    <div className="mov-lista">
      {dias.map((d) => (
        <section key={d.fecha} aria-label={diaLegible(d.fecha, hoy)}>
          <h2 className="mov-dia">
            <time dateTime={d.fecha}>{diaLegible(d.fecha, hoy)}</time>
          </h2>
          <ul>
            {d.filas.map((m) => (
              <li key={m.registro}>
                <button type="button" className="mov-fila" disabled={!coleccion} onClick={() => coleccion && editar({ coleccion, registro: m.registro, version: m.version, valores: {} })}>
                  {m.logo ? <LogoDeMarca clave={m.logo} nombre={m.concepto} tamano="grande" /> : <Objeto que={objetoDeMovimiento(m.categoria_nombre, m.concepto)} />}
                  <span className="mov-texto">
                    <span className="mov-concepto">{m.concepto}</span>
                    <span className="mov-sub">
                      {m.categoria_nombre ? `${m.categoria_nombre} · ` : m.en_operacion ? "" : "Sin categoría · "}{m.cuenta_nombre ?? "Cuenta"}
                      {m.foto && " · Con foto"}
                      {m.en_operacion && " · Operación"}
                    </span>
                  </span>
                  <Mascara className={Number(m.importe) > 0 ? "mov-importe cobro" : "mov-importe"} texto={importe(m.importe, m.moneda)} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
