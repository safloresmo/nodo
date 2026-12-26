import { type InicioDeSemana, type Rango, type VistaDeCalendario, diasEntre, moverAncla, rangoVisible, sumarDias, tocaElRango } from "@nodo/blocks/cliente";
import { type KeyboardEvent, type PointerEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { diaMes, fechaCorta, fechaLarga, hoyLocal, mesDe } from "../lib/formato.ts";
import { useRegistros } from "../registros/contexto.ts";
import { usePedidorDeCalendarios } from "./calendarios.tsx";
import type { Ok } from "./tipos.ts";

import "../ui/calendario-de-mes.css";
import "./calendario.css";

type Datos = Ok<"calendario">;
type Evento = Datos["eventos"][number];

const NOMBRES_DE_DIA = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
/** Cuántos eventos caben en un día del mes antes del «+N más». */
const CARRILES = 3;
const VISTAS: { id: VistaDeCalendario; nombre: string }[] = [
  { id: "mes", nombre: "Mes" },
  { id: "semana", nombre: "Semana" },
  { id: "agenda", nombre: "Agenda" },
];
const SIN_MOVIMIENTO = "(prefers-reduced-motion: reduce)";

/** La hoja del mes tal como está, sin foco ni roles: es la imagen que se levanta o cae al cambiar de mes. */
function copiaDeLaHoja(el: Element): HTMLElement {
  const copia = el.cloneNode(true) as HTMLElement;
  for (const n of [copia, ...copia.querySelectorAll<HTMLElement>("*")]) for (const a of ["data-fecha", "tabindex", "role", "aria-label", "aria-selected", "aria-current"]) n.removeAttribute(a);
  const pagina = document.createElement("div");
  pagina.className = "cm-pagina";
  pagina.setAttribute("aria-hidden", "true");
  pagina.style.cssText = "position:absolute;inset:0 0 auto 0;pointer-events:none;z-index:2";
  pagina.append(copia);
  return pagina;
}

const llave = (r: Rango) => `${r.desde}|${r.hasta}`;
const mayuscula = (t: string) => t.charAt(0).toLocaleUpperCase("es-MX") + t.slice(1);

const vistaGuardada = (clave: string, inicial: VistaDeCalendario): VistaDeCalendario => {
  try {
    const v = localStorage.getItem(clave);
    return v === "mes" || v === "semana" || v === "agenda" ? v : inicial;
  } catch {
    return inicial;
  }
};
const recordarVista = (clave: string, v: VistaDeCalendario) => {
  try {
    localStorage.setItem(clave, v);
  } catch {
    // sin almacenamiento (modo privado): la elección dura lo que dure la página
  }
};

interface Opciones {
  campo_fecha: string;
  campo_hasta?: string;
  campo_titulo: string;
  semana_inicia?: "lunes" | "domingo";
  dias_de_descanso?: string[];
  vista: VistaDeCalendario;
}

/** Cada evento de una semana en su carril: los de varios días son una barra continua y los demás días de la semana quedan alineados. */
interface Colocado {
  e: Evento;
  carril: number;
  desde: number;
  hasta: number;
}
function colocar(semana: string[], eventos: Evento[]): Colocado[] {
  const colocados: Colocado[] = [];
  const ocupado: number[] = [];
  for (const e of eventos) {
    if (!tocaElRango(e, { desde: semana[0]!, hasta: semana[6]! })) continue;
    const desde = Math.max(0, diasEntre(semana[0]!, e.fecha));
    const hasta = Math.min(6, diasEntre(semana[0]!, e.hasta ?? e.fecha));
    let carril = ocupado.findIndex((fin) => fin < desde);
    if (carril < 0) carril = ocupado.length;
    ocupado[carril] = hasta;
    colocados.push({ e, carril, desde, hasta });
  }
  return colocados;
}

const DIAS_DE_LA_SEMANA = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
export function Calendario({ id, d, o, coleccion }: { id: string; d: Datos; o: Opciones; coleccion: string }) {
  const { editar, anadir, escribe } = useRegistros();
  const pedidor = usePedidorDeCalendarios();
  const inicio: InicioDeSemana = o.semana_inicia === "domingo" ? "domingo" : "lunes";
  // los días atenuados los dice el tablero (en Trabajo, el horario de la persona); sin eso, sábado y domingo
  const descanso = new Set((o.dias_de_descanso ?? ["sábado", "domingo"]).map((d) => DIAS_DE_LA_SEMANA.indexOf(d)));
  const clave = `nodo.calendario.${pedidor?.tablero ?? ""}.${id}`;
  const hoy = hoyLocal();
  const [vista, setVista] = useState<VistaDeCalendario>(() => (pedidor ? vistaGuardada(clave, o.vista) : o.vista));
  const [ancla, setAncla] = useState(hoy);
  const [dia, setDia] = useState(hoy);
  const [mostrado, setMostrado] = useState<Datos>(d);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [eligiendoMes, setEligiendoMes] = useState(false);
  const [reintento, setReintento] = useState(0);
  const cache = useRef(new Map<string, Datos>());
  const semilla = useRef<Datos | null>(null);
  const direccion = useRef(0);
  const foto = useRef<HTMLElement | null>(null);
  const primeraVez = useRef(true);
  const navegado = useRef(false);
  const enfocar = useRef(false);
  const contenido = useRef<HTMLDivElement>(null);
  const tira = useRef<HTMLDivElement>(null);
  const [aros, setAros] = useState(12);

  // abre en el mes que pide el tablero (el del próximo viaje) si no es el actual, mientras nadie haya navegado
  const abrirEn = pedidor?.abrirEn && pedidor.abrirEn.slice(0, 7) > hoy.slice(0, 7) ? pedidor.abrirEn : null;
  useLayoutEffect(() => {
    const el = tira.current;
    if (!el) return;
    // cada aro ocupa 5 px y 22 de hueco; la tira guarda 18 px a cada lado
    const medir = () => setAros(Math.max(1, Math.floor((el.clientWidth - 36 + 22) / 27)));
    medir();
    const o = new ResizeObserver(medir);
    o.observe(el);
    return () => o.disconnect();
  }, [vista]);

  useEffect(() => {
    if (!abrirEn || navegado.current) return;
    setAncla(abrirEn);
    setDia(abrirEn);
  }, [abrirEn]);

  // lo que el servidor calculó con el tablero es la primera página en caché; recargar el tablero la renueva
  if (semilla.current !== d) {
    semilla.current = d;
    cache.current = new Map([[llave(rangoVisible(o.vista, hoy, inicio).ventana), d]]);
  }

  const { periodo, ventana } = rangoVisible(vista, ancla, inicio);
  const kv = llave(ventana);

  /** Lo que ya se vio y cubre el rango, aunque se haya pedido para otra vista (la semana de un mes ya cargado no se pide). */
  const delCache = useCallback((r: Rango): Datos | undefined => {
    const exacto = cache.current.get(llave(r));
    if (exacto) return exacto;
    for (const c of cache.current.values()) {
      if (c.desde <= r.desde && c.hasta >= r.hasta) {
        // el rango pedido entró entero en una página ya cargada: sus eventos son los que tocan el rango
        return { ...c, desde: r.desde, hasta: r.hasta, eventos: c.eventos.filter((e) => tocaElRango(e, r)) };
      }
    }
    return undefined;
  }, []);

  useEffect(() => {
    const r = { desde: ventana.desde, hasta: ventana.hasta };
    const ya = delCache(r);
    if (ya) {
      setMostrado(ya);
      setError(null);
      setCargando(false);
      return;
    }
    if (!pedidor) return;
    let vigente = true;
    setCargando(true);
    setError(null);
    pedidor.pedir(id, r).then(
      (datos) => {
        cache.current.set(llave(r), datos);
        if (!vigente) return;
        setMostrado(datos);
        setCargando(false);
        // las páginas vecinas, para que seguir navegando no espere
        if (navegado.current) for (const n of [-1, 1]) {
          const vecina = rangoVisible(vista, moverAncla(vista, ancla, n), inicio).ventana;
          if (!cache.current.has(llave(vecina))) pedidor.pedir(id, vecina).then((x) => void cache.current.set(llave(vecina), x), () => undefined);
        }
      },
      (e: unknown) => {
        if (!vigente) return;
        setCargando(false);
        setError(e instanceof Error ? e.message : "No se pudo cargar este periodo.");
      },
    );
    return () => {
      vigente = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kv, pedidor, id, d, reintento]);

  // una transición breve entre páginas: solo transform y opacity, y nada con «reducir movimiento»
  useLayoutEffect(() => {
    const vieja = foto.current;
    foto.current = null;
    if (primeraVez.current) {
      primeraVez.current = false;
      return;
    }
    const el = contenido.current;
    if (!el || typeof el.animate !== "function" || window.matchMedia(SIN_MOVIMIENTO).matches) return;
    const lado = direccion.current;
    const pila = el.querySelector<HTMLElement>(".cm-pila");
    if (vista === "mes" && vieja && pila && lado !== 0) {
      // al avanzar, la hoja vieja se levanta; al volver, la nueva cae sobre la vieja (la misma técnica que el calendario de mes)
      const quitar = (...hojas: HTMLElement[]) => (e: AnimationEvent) => {
        if (e.target === hojas[hojas.length - 1] && !e.pseudoElement) for (const h of hojas) h.remove();
      };
      if (lado > 0) {
        vieja.className = "cm-pagina capa sube";
        vieja.style.zIndex = "";
        vieja.addEventListener("animationend", quitar(vieja));
        pila.append(vieja);
      } else {
        const nueva = copiaDeLaHoja(pila.querySelector(".cal-mes")!);
        nueva.className = "cm-pagina capa baja";
        nueva.style.zIndex = "";
        nueva.addEventListener("animationend", quitar(vieja, nueva));
        pila.append(vieja, nueva);
      }
      return;
    }
    el.animate(lado === 0 ? [{ opacity: 0.4 }, { opacity: 1 }] : [{ opacity: 0.2, transform: `translateX(${lado * 28}px)` }, { opacity: 1, transform: "translateX(0)" }], { duration: 200, easing: "cubic-bezier(.23, 1, .32, 1)" });
  }, [ancla, vista]);

  // antes de pintar: al cambiar de página el día enfocado se desmonta y el foco cae en el cuerpo; si el nuevo se enfoca después, una tecla pulsada en medio se pierde
  useLayoutEffect(() => {
    if (!enfocar.current) return;
    enfocar.current = false;
    document.querySelector<HTMLElement>(`[data-calendario="${id}"] [data-fecha="${dia}"]`)?.focus();
  }, [dia, id, mostrado]);

  /** Si el foco estaba en un día, sigue al día nuevo: el teclado no se pierde al cambiar de página. */
  const focoEnUnDia = () => document.activeElement?.getAttribute("role") === "gridcell" && document.activeElement.closest(`[data-calendario="${id}"]`) !== null;
  /** Al cambiar de página el día enfocado se desmonta: el foco pasa antes al contenedor, que no se desmonta, y así el teclado no cae en el cuerpo de la página. */
  const retenerFoco = () => {
    if (focoEnUnDia()) contenido.current?.focus({ preventScroll: true });
  };
  /** Guarda la hoja del mes que se ve, antes de cambiarla. */
  const fotografiar = () => {
    const mes = vista === "mes" ? contenido.current?.querySelector(".cal-mes") : null;
    foto.current = mes ? copiaDeLaHoja(mes) : null;
  };
  const ir = (n: number) => {
    fotografiar();
    navegado.current = true;
    enfocar.current = focoEnUnDia();
    retenerFoco();
    direccion.current = n;
    const nueva = moverAncla(vista, ancla, n);
    setAncla(nueva);
    const p = rangoVisible(vista, nueva, inicio).periodo;
    setDia(hoy >= p.desde && hoy <= p.hasta ? hoy : p.desde);
  };
  const irAHoy = () => {
    fotografiar();
    navegado.current = true;
    direccion.current = hoy.slice(0, 7) === ancla.slice(0, 7) ? 0 : hoy > ancla ? 1 : -1;
    setAncla(hoy);
    setDia(hoy);
  };
  const irAMes = (anio: number, mes: number) => {
    fotografiar();
    navegado.current = true;
    const f = `${String(anio).padStart(4, "0")}-${String(mes + 1).padStart(2, "0")}-01`;
    direccion.current = f.slice(0, 7) === ancla.slice(0, 7) ? 0 : f > ancla ? 1 : -1;
    setAncla(f);
    setDia(f);
    setEligiendoMes(false);
  };
  const cambiarVista = (v: VistaDeCalendario) => {
    direccion.current = 0;
    foto.current = null;
    setVista(v);
    if (pedidor) recordarVista(clave, v);
    // el día que se miraba sigue a la vista
    setAncla(dia);
  };
  /** Mueve el día enfocado; si sale del periodo que se ve, la página sigue al día. */
  const moverDia = (nuevo: string) => {
    navegado.current = true;
    enfocar.current = true;
    setDia(nuevo);
    if (nuevo < periodo.desde || nuevo > periodo.hasta) {
      fotografiar();
      retenerFoco();
      direccion.current = nuevo > periodo.hasta ? 1 : -1;
      setAncla(nuevo);
    }
  };

  const alTeclear = (ev: KeyboardEvent<HTMLElement>) => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const paso: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (ev.key in paso && vista !== "agenda") {
      ev.preventDefault();
      moverDia(sumarDias(dia, paso[ev.key]!));
    } else if (ev.key === "PageDown" || ev.key === "PageUp") {
      ev.preventDefault();
      ir(ev.key === "PageDown" ? 1 : -1);
    } else if (ev.key === "Home") {
      ev.preventDefault();
      irAHoy();
      enfocar.current = true;
    }
  };

  // deslizar con el dedo: solo con eventos de puntero táctiles y solo si el gesto es claramente horizontal; el desplazamiento vertical es del navegador
  const gesto = useRef<{ x: number; y: number; id: number; t: number } | null>(null);
  const alBajar = (ev: PointerEvent<HTMLElement>) => {
    if (ev.pointerType === "mouse" || !pedidor) return;
    gesto.current = { x: ev.clientX, y: ev.clientY, id: ev.pointerId, t: ev.timeStamp };
  };
  const alSubir = (ev: PointerEvent<HTMLElement>) => {
    const g = gesto.current;
    gesto.current = null;
    if (!g || g.id !== ev.pointerId) return;
    const dx = ev.clientX - g.x;
    const dy = ev.clientY - g.y;
    if (Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.8 && ev.timeStamp - g.t < 900) ir(dx < 0 ? 1 : -1);
  };

  const eventos = mostrado.eventos;
  const categorias = mostrado.categorias ?? [];
  const claseDe = (e: Evento): number | null => (e.categoria ? (categorias.find((c) => c.nombre === e.categoria)?.clase ?? 0) : null);
  const delDia = (f: string) => eventos.filter((e) => tocaElRango(e, { desde: f, hasta: f }));
  const abrir = (e: Evento) => {
    if (!coleccion) return;
    editar({ coleccion, registro: e.registro, version: e.version, valores: { [o.campo_fecha]: e.fecha, ...(o.campo_hasta && e.hasta ? { [o.campo_hasta]: e.hasta } : {}), [o.campo_titulo]: e.titulo } });
  };
  const nuevoEn = (f: string) => anadir(coleccion, { [o.campo_fecha]: f, ...(o.campo_hasta ? { [o.campo_hasta]: f } : {}) });

  const rotulo = vista === "mes" ? mayuscula(mesDe(periodo.desde)) : vista === "semana" ? `${diaMes(periodo.desde)} al ${diaMes(periodo.hasta)} de ${periodo.hasta.slice(0, 4)}` : `Desde el ${diaMes(periodo.desde)} de ${periodo.desde.slice(0, 4)}`;
  const unidad = vista === "mes" ? "mes" : vista === "semana" ? "semana" : "periodo";
  const nombresDeDia = inicio === "lunes" ? NOMBRES_DE_DIA : [NOMBRES_DE_DIA[6]!, ...NOMBRES_DE_DIA.slice(0, 6)];
  const semanas = useMemo(() => {
    if (vista === "agenda") return [];
    const filas: string[][] = [];
    for (let f = ventana.desde; f <= ventana.hasta; f = sumarDias(f, 7)) filas.push(Array.from({ length: 7 }, (_, i) => sumarDias(f, i)));
    return filas;
  }, [vista, ventana.desde, ventana.hasta]);

  const marca = (e: Evento) => <span className={`cal-marca cat-${claseDe(e) ?? "ninguna"}`} aria-hidden="true" />;
  const etiquetaDe = (e: Evento) => `${e.titulo}${e.categoria ? `, ${e.categoria}` : ""}${e.hasta ? `, del ${diaMes(e.fecha)} al ${diaMes(e.hasta)}` : ""}`;
  const cuenta = (f: string) => delDia(f).length;
  const aria = (f: string) => `${fechaLarga(f)}${f === hoy ? ", hoy" : ""}, ${cuenta(f) === 0 ? "sin eventos" : cuenta(f) === 1 ? "1 evento" : `${cuenta(f)} eventos`}`;

  const celda = (f: string, colocados: Colocado[], col: number) => {
    const enLaCelda = colocados.filter((c) => c.desde <= col && col <= c.hasta);
    const lleno = enLaCelda.filter((c) => c.carril < CARRILES);
    const masAlla = enLaCelda.filter((c) => c.carril >= CARRILES).length;
    const dentro = f >= periodo.desde && f <= periodo.hasta;
    const esFinDeSemana = descanso.has(new Date(`${f}T00:00:00Z`).getUTCDay());
    return (
      <div
        key={f}
        role="gridcell"
        tabIndex={f === dia ? 0 : -1}
        data-fecha={f}
        aria-label={aria(f)}
        aria-selected={f === dia}
        aria-current={f === hoy ? "date" : undefined}
        className={`cal-dia${dentro ? "" : " fuera"}${f === hoy ? " hoy" : ""}${esFinDeSemana ? " finde" : ""}${f === dia ? " elegido" : ""}`}
        onClick={() => {
          setDia(f);
          enfocar.current = false;
        }}
      >
        <span className="cal-num" aria-hidden="true">
          {Number(f.slice(8))}
        </span>
        <div className="cal-carriles" aria-hidden="true">
          {Array.from({ length: CARRILES }, (_, i) => {
            const c = lleno.find((x) => x.carril === i);
            if (!c) return <span key={i} className="cal-hueco" />;
            const izq = col > c.desde;
            const der = col < c.hasta;
            const clase = claseDe(c.e);
            return (
              <span key={i} role="presentation" className={`cal-ev cat-${clase ?? "ninguna"}${izq ? " izq" : ""}${der ? " der" : ""}${coleccion ? " toca" : ""}`} title={etiquetaDe(c.e)} onClick={(ev) => { if (coleccion) { ev.stopPropagation(); abrir(c.e); } }}>
                {!izq && marca(c.e)}
                {(!izq || col === 0) && <span className="cal-texto" title={c.e.titulo}>{c.e.titulo}</span>}
              </span>
            );
          })}
          {masAlla > 0 && <span className="cal-mas">+{masAlla} más</span>}
        </div>
        <div className="cal-puntos" aria-hidden="true">
          {enLaCelda.slice(0, 4).map((c) => (
            <span key={c.e.registro} className={`cal-punto cat-${claseDe(c.e) ?? "ninguna"}`} />
          ))}
        </div>
      </div>
    );
  };

  const delDiaElegido = delDia(dia);
  const hayEventos = eventos.length > 0;

  return (
    <div className={`cal${cargando ? " cargando" : ""}`} data-calendario={id} onKeyDown={alTeclear}>
      <div className="cal-barra">
        <div className="cal-nav" role="group" aria-label="Moverse en el calendario">
          <button type="button" className="boton cal-flecha" onClick={() => ir(-1)} disabled={!pedidor} aria-label={`${mayuscula(unidad)} anterior`}>
            ‹
          </button>
          <button type="button" className="boton cal-flecha" onClick={() => ir(1)} disabled={!pedidor} aria-label={`${mayuscula(unidad)} siguiente`}>
            ›
          </button>
          <button type="button" className="boton" onClick={irAHoy} disabled={!pedidor || (hoy >= periodo.desde && hoy <= periodo.hasta && ancla === hoy)}>
            Hoy
          </button>
        </div>
        <h3 className="cal-titulo">
          <button type="button" className="cal-rotulo" onClick={() => setEligiendoMes((x) => !x)} disabled={!pedidor} aria-haspopup="dialog" aria-expanded={eligiendoMes}>
            {rotulo}
          </button>
        </h3>
        {pedidor && (
          <div className="cal-vistas" role="group" aria-label="Vista del calendario">
            {VISTAS.map((v) => (
              <button key={v.id} type="button" className="cal-vista" aria-pressed={vista === v.id} onClick={() => cambiarVista(v.id)}>
                {v.nombre}
              </button>
            ))}
          </div>
        )}
      </div>

      {eligiendoMes && <SelectorDeMes anio={Number(ancla.slice(0, 4))} mes={Number(ancla.slice(5, 7)) - 1} alElegir={irAMes} alCerrar={() => setEligiendoMes(false)} />}

      {error && (
        <p className="cal-error" role="alert">
          {error}{" "}
          <button type="button" className="boton" onClick={() => setReintento((n) => n + 1)}>
            Reintentar
          </button>
        </p>
      )}

      <div className="cal-contenido" data-sin-gestos="" ref={contenido} tabIndex={-1} aria-busy={cargando} onPointerDown={alBajar} onPointerUp={alSubir} onPointerCancel={() => (gesto.current = null)}>
        {vista === "mes" && (
          <div className="cm-hoja cal-hoja">
            {/* el tablero puede ser muy ancho: los aros van a paso fijo y solo se dibujan los que caben */}
            <div className="cm-anillos cal-anillos" ref={tira} aria-hidden="true">
              {Array.from({ length: aros }, (_, i) => (
                <i key={i} />
              ))}
            </div>
            <div className="cm-pila">
              <div className="cm-pagina debajo">
          <div className="cal-mes" role="grid" aria-label={rotulo}>
            <div className="cal-fila cal-cabecera" role="row">
              {nombresDeDia.map((n) => (
                <span key={n} role="columnheader">
                  {n}
                </span>
              ))}
            </div>
            {semanas.map((semana) => {
              const colocados = colocar(semana, eventos);
              return (
                <div key={semana[0]} className="cal-fila" role="row">
                  {semana.map((f, i) => celda(f, colocados, i))}
                </div>
              );
            })}
          </div>
              </div>
            </div>
          </div>
        )}

        {vista === "semana" && (
          <div className="cal-semana" role="grid" aria-label={rotulo}>
            {semanas[0]?.map((f) => {
              const lista = delDia(f);
              return (
                <div key={f} role="gridcell" tabIndex={f === dia ? 0 : -1} data-fecha={f} aria-label={aria(f)} aria-selected={f === dia} aria-current={f === hoy ? "date" : undefined} className={`cal-sem-dia${f === hoy ? " hoy" : ""}${f === dia ? " elegido" : ""}`} onClick={() => setDia(f)}>
                  <p className="cal-sem-cab" aria-hidden="true">
                    <time dateTime={f}>{fechaCorta(f)}</time>
                  </p>
                  <ul>
                    {lista.map((e) => (
                      <li key={`${e.registro}:${f}`}>
                        <Fila e={e} clase={claseDe(e)} marca={marca(e)} etiqueta={etiquetaDe(e)} abrir={coleccion ? () => abrir(e) : undefined} detalle={detalleDe(e, f)} />
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            {!hayEventos && <p className="semana-libre">Semana libre: no hay nada del {diaMes(periodo.desde)} al {diaMes(periodo.hasta)}.</p>}
          </div>
        )}

        {vista === "agenda" && (
          <div className="cal-agenda" role="list" aria-label={rotulo}>
            {hayEventos ? (
              agrupar(eventos, ventana.desde).map(([f, lista]) => (
                <section key={f} role="listitem" className={`cal-ag-dia${f === hoy ? " hoy" : ""}`}>
                  <h4>
                    <time dateTime={f}>{mayuscula(fechaLarga(f))}</time>
                    {f === hoy && <span className="cal-hoy"> · hoy</span>}
                  </h4>
                  <ul>
                    {lista.map((e) => (
                      <li key={`${e.registro}:${f}`}>
                        <Fila e={e} clase={claseDe(e)} marca={marca(e)} etiqueta={etiquetaDe(e)} abrir={coleccion ? () => abrir(e) : undefined} detalle={detalleDe(e, f)} />
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            ) : (
              <p className="semana-libre">No hay nada del {diaMes(periodo.desde)} al {diaMes(periodo.hasta)}.</p>
            )}
            {escribe && coleccion && (
              <button type="button" className="boton" onClick={() => nuevoEn(hoy)}>
                Añadir
              </button>
            )}
          </div>
        )}
      </div>

      {categorias.some((c) => eventos.some((e) => e.categoria === c.nombre)) && <Leyenda categorias={categorias.filter((c) => eventos.some((e) => e.categoria === c.nombre))} />}

      {vista !== "agenda" && (
        <section className="cal-panel" aria-label={`Eventos del ${fechaLarga(dia)}`}>
          <h4>
            <time dateTime={dia}>{mayuscula(fechaLarga(dia))}</time>
            {dia === hoy && <span className="cal-hoy"> · hoy</span>}
          </h4>
          {delDiaElegido.length ? (
            <ul>
              {delDiaElegido.map((e) => (
                <li key={e.registro}>
                  <Fila e={e} clase={claseDe(e)} marca={marca(e)} etiqueta={etiquetaDe(e)} abrir={coleccion ? () => abrir(e) : undefined} detalle={detalleDe(e, dia)} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="gris">Nada este día.</p>
          )}
          {escribe && coleccion && (
            <button type="button" className="boton" onClick={() => nuevoEn(dia)}>
              Añadir en esta fecha
            </button>
          )}
        </section>
      )}
    </div>
  );
}

/** Lo que un evento dice de más en un día: «del 21 al 23» y qué día de la barra es. */
function detalleDe(e: Evento, f: string): string | null {
  if (!e.hasta) return null;
  return `del ${diaMes(e.fecha)} al ${diaMes(e.hasta)} · día ${diasEntre(e.fecha, f) + 1} de ${diasEntre(e.fecha, e.hasta) + 1}`;
}

/** Los eventos por día: uno de varios días sale en cada día que cubre dentro del rango (la agenda lee de arriba abajo). */
function agrupar(eventos: Evento[], desde: string): [string, Evento[]][] {
  const por = new Map<string, Evento[]>();
  for (const e of eventos) {
    const inicio = e.fecha < desde ? desde : e.fecha;
    por.set(inicio, [...(por.get(inicio) ?? []), e]);
  }
  return [...por].sort(([a], [b]) => (a < b ? -1 : 1));
}

function Fila({ e, clase, marca, etiqueta, abrir, detalle }: { e: Evento; clase: number | null; marca: ReactNode; etiqueta: string; abrir: (() => void) | undefined; detalle: string | null }) {
  const cuerpo = (
    <>
      {marca}
      <span className="cal-fila-texto">
        <span className="cal-fila-titulo">{e.titulo}</span>
        {(e.categoria || detalle) && <small>{[e.categoria, detalle].filter(Boolean).join(" · ")}</small>}
      </span>
    </>
  );
  return abrir ? (
    <button type="button" className={`cal-evento cat-${clase ?? "ninguna"}`} aria-label={etiqueta} onClick={abrir}>
      {cuerpo}
    </button>
  ) : (
    <div className={`cal-evento cat-${clase ?? "ninguna"}`}>{cuerpo}</div>
  );
}

/** Qué significa cada color, con su marca de forma y su nombre: el color solo no basta. */
function Leyenda({ categorias }: { categorias: { nombre: string; clase: number }[] }) {
  const grupos: { nombre: string; clase: number }[] = [];
  for (const c of categorias) {
    if (c.clase === 0) {
      if (!grupos.some((g) => g.clase === 0)) grupos.push({ nombre: categorias.filter((x) => x.clase === 0).length > 1 || c.nombre === "Otros" ? "Otros" : c.nombre, clase: 0 });
    } else grupos.push(c);
  }
  return (
    <ul className="cal-leyenda" aria-label="Leyenda de colores">
      {grupos.map((g) => (
        <li key={g.nombre}>
          <span className={`cal-marca cat-${g.clase}`} aria-hidden="true" />
          {g.nombre}
        </li>
      ))}
    </ul>
  );
}

/** Saltar a un mes concreto: el año con sus flechas y los doce meses. */
function SelectorDeMes({ anio, mes, alElegir, alCerrar }: { anio: number; mes: number; alElegir: (a: number, m: number) => void; alCerrar: () => void }) {
  const [a, setA] = useState(anio);
  const raiz = useRef<HTMLDivElement>(null);
  useEffect(() => {
    raiz.current?.querySelector<HTMLElement>("[aria-pressed='true']")?.focus();
  }, []);
  return (
    <div className="cal-selector" role="dialog" aria-label="Ir a un mes" ref={raiz} onKeyDown={(ev) => { if (ev.key === "Escape") { ev.stopPropagation(); alCerrar(); } }}>
      <div className="cal-sel-anio">
        <button type="button" className="boton cal-flecha" aria-label="Año anterior" onClick={() => setA(a - 1)}>
          ‹
        </button>
        <strong>{a}</strong>
        <button type="button" className="boton cal-flecha" aria-label="Año siguiente" onClick={() => setA(a + 1)}>
          ›
        </button>
      </div>
      <div className="cal-sel-meses">
        {MESES.map((nombre, i) => (
          <button key={nombre} type="button" className="boton" aria-pressed={a === anio && i === mes} onClick={() => alElegir(a, i)}>
            {mayuscula(nombre.slice(0, 3))}
          </button>
        ))}
      </div>
    </div>
  );
}
