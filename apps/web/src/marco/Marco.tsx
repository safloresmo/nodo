import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { AvisoDeInvitaciones } from "../compartir/Bandeja.tsx";
import { useGestos } from "../lib/useGestos.ts";
import { usePantalla } from "../lib/usePantalla.ts";
import { useScrollDeRuta } from "../lib/useScrollDeRuta.ts";
import { useSesion } from "../sesion/SesionProvider.tsx";
import { Atras } from "../ui/Atras.tsx";
import { Avatar } from "../ui/Avatar.tsx";
import { type Area, AreasProvider, acentoDe, useAreas } from "./areas.tsx";
import { finanzasQueContiene } from "./dentro-de-finanzas.ts";
import { moverUno, pasoDeTeclado, pedirFoco, useArrastre, useFocoTrasMover } from "./ordenar.ts";
import { BotonOcultar } from "./BotonOcultar.tsx";
import { BotonTema } from "./BotonTema.tsx";
import { PaletaProvider } from "../paleta/Paleta.tsx";
import { atajoDePaleta, usePaleta } from "../paleta/contexto.ts";
import { Logo } from "./Logo.tsx";
import { AlActualizarse } from "./AlActualizarse.tsx";
import { OfertaRecetario } from "./OfertaRecetario.tsx";
import { FranjaSinConexion } from "../sinconexion/Franja.tsx";
import { SinConexion } from "../sinconexion/PorEnviar.tsx";
import "./marco.css";

const HUECO = 6;

/** Una pieza del orden: el enlace al área, arrastrable con el puntero y movible con Alt+Shift+flechas. */
function EnlaceArea({ area, actual, arrastrar, tecla }: { area: Area; actual: boolean; arrastrar?: (e: PointerEvent<HTMLElement>) => void; tecla?: (e: KeyboardEvent<HTMLElement>) => void }) {
  return (
    <Link href={`/a/${area.area}`} aria-current={actual ? "page" : undefined} data-foco={area.area} draggable={false} onPointerDown={arrastrar} onKeyDown={tecla} aria-keyshortcuts="Alt+Shift+ArrowLeft Alt+Shift+ArrowRight">
      {area.nombre}
    </Link>
  );
}

/** Cuántas áreas caben en la barra: se miden de verdad (en una copia oculta) y el resto va a «Más», en el mismo orden. */
function useCaben(areas: Area[], nav: RefObject<HTMLElement | null>, medida: RefObject<HTMLElement | null>): number {
  const [caben, setCaben] = useState(areas.length);
  const claveDeAreas = areas.map((a) => a.nombre).join("\u0000");
  const calcular = useCallback(() => {
    const disponible = nav.current?.clientWidth ?? 0;
    const piezas = [...(medida.current?.children ?? [])] as HTMLElement[];
    if (!disponible || piezas.length === 0) return;
    const mas = piezas[piezas.length - 1]!.offsetWidth;
    const anchos = piezas.slice(0, -1).map((p) => p.offsetWidth);
    let usado = 0;
    let n = 0;
    for (const [i, w] of anchos.entries()) {
      usado += w + (i > 0 ? HUECO : 0);
      const reserva = i < anchos.length - 1 ? mas + HUECO : 0;
      if (usado + reserva > disponible) break;
      n = i + 1;
    }
    setCaben(n);
  }, [nav, medida]);
  useLayoutEffect(calcular, [calcular, claveDeAreas]);
  useEffect(() => {
    const ro = new ResizeObserver(calcular);
    if (nav.current) ro.observe(nav.current);
    void document.fonts?.ready.then(calcular);
    return () => ro.disconnect();
  }, [calcular, nav]);
  return caben;
}

/** Lo que la barra del teléfono necesita de la pantalla: su título, si ya salió de vista y su «‹ Padre». */
type Cabecera = { ruta: string; titulo: string; tablero: string; fuera: boolean; atras: { href: string; nombre: string } | null };
const SIN_CABECERA: Cabecera = { ruta: "", titulo: "", tablero: "", fuera: false, atras: null };

/** Un solo lugar para todas las pantallas: el marco mira el primer h1 de main y el volver que la pantalla pone. */
function useCabecera(ruta: string, vuelta: number): Cabecera {
  const [cab, setCab] = useState(SIN_CABECERA);
  useEffect(() => {
    const main = document.getElementById("contenido");
    if (!main) return;
    let h1: Element | null = null;
    let io: IntersectionObserver | undefined;
    let fuera = false;
    const poner = () => {
      const a = main.querySelector<HTMLAnchorElement>("a.atras");
      const atras = a ? { href: a.getAttribute("href") ?? "/", nombre: (a.getAttribute("aria-label") ?? "").replace(/^Volver a /, "") } : null;
      const titulo = h1?.textContent?.trim() ?? "";
      const tablero = main.querySelector("nav[aria-label=Tableros] [aria-current]")?.textContent?.trim() ?? "";
      setCab((c) => (c.ruta === ruta && c.titulo === titulo && c.tablero === tablero && c.fuera === fuera && c.atras?.href === atras?.href && c.atras?.nombre === atras?.nombre ? c : { ruta, titulo, tablero, fuera, atras }));
    };
    const buscar = () => {
      const nuevo = main.querySelector("h1");
      if (nuevo !== h1) {
        io?.disconnect();
        h1 = nuevo;
        fuera = false;
        if (h1) {
          // la barra fija tapa los primeros 44 px: el título cuenta como fuera cuando se esconde bajo ella
          io = new IntersectionObserver(([e]) => ((fuera = !e!.isIntersecting), poner()), { rootMargin: "-44px 0px 0px 0px" });
          io.observe(h1);
        }
      }
      poner();
    };
    buscar();
    const mo = new MutationObserver(buscar);
    mo.observe(main, { childList: true, subtree: true, characterData: true });
    return () => (mo.disconnect(), io?.disconnect(), setCab(SIN_CABECERA));
  }, [ruta, vuelta]);
  return cab;
}

const RECIENTES = 3;
const claveRecientes = (usuario: string) => `nodo.recientes.${usuario}`;
type Reciente = { ruta: string; area: string; titulo?: string };
const leerRecientes = (usuario: string): Reciente[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(claveRecientes(usuario)) ?? "[]");
    return Array.isArray(v) ? v.filter((r): r is Reciente => typeof r?.ruta === "string" && typeof r?.area === "string") : [];
  } catch {
    return [];
  }
};

/** Guarda las últimas pantallas /a/... visitadas (área o tablero), la más reciente primero y sin repetir. */
function useRecientes(ruta: string, usuario: string, titulo: string) {
  const [lista, setLista] = useState<Reciente[]>(() => leerRecientes(usuario));
  useEffect(() => {
    const area = ruta.match(/^\/a\/([^/]+)/)?.[1];
    if (!area || !usuario) return setLista(leerRecientes(usuario));
    const nueva = [{ ruta, area, titulo: titulo || leerRecientes(usuario).find((r) => r.ruta === ruta)?.titulo }, ...leerRecientes(usuario).filter((r) => r.ruta !== ruta)].slice(0, RECIENTES + 4);
    try {
      localStorage.setItem(claveRecientes(usuario), JSON.stringify(nueva));
    } catch {
      // sin almacenamiento no hay recientes, y nada más falla
    }
    setLista(nueva);
  }, [ruta, usuario, titulo]);
  return lista;
}

function Barra({ areaActual, ruta, cab }: { areaActual: string | null; ruta: string; cab: Cabecera }) {
  const { enBarra: areas, ordenar } = useAreas();
  const { sesion } = useSesion();
  const nav = useRef<HTMLElement>(null);
  const medida = useRef<HTMLDivElement>(null);
  const filaBarra = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const mas = useRef<HTMLDetailsElement>(null);
  const caben = useCaben(areas, nav, medida);
  const visibles = areas.slice(0, caben);
  const resto = areas.slice(caben);
  const { abrir } = usePaleta();
  const usuario = sesion.estado === "dentro" ? sesion.yo.nombre_de_usuario : "";
  const todos = areas.map((a) => a.area);
  useFocoTrasMover(areas);

  const guardar = (ids: string[], movida: string) => {
    const a = areas.find((x) => x.area === movida)!;
    ordenar(ids, `${a.nombre}, posición ${ids.indexOf(movida) + 1} de ${ids.length}`);
  };
  const alSoltarBarra = (ids: string[], movida: string) => guardar([...ids, ...resto.map((a) => a.area)], movida);
  const alSoltarMenu = (ids: string[], movida: string) => guardar([...visibles.map((a) => a.area), ...ids], movida);
  const arrastrarBarra = useArrastre(filaBarra, "x", alSoltarBarra);
  const arrastrarMenu = useArrastre(menu, "y", alSoltarMenu);
  const teclado = (id: string) => (e: KeyboardEvent<HTMLElement>) => {
    const paso = pasoDeTeclado(e);
    const nueva = paso && moverUno(todos, id, paso);
    if (!nueva) return;
    e.preventDefault();
    pedirFoco(id);
    guardar(nueva, id);
  };
  // «Fijar»: sube el área al último lugar de la barra; la que ocupaba ese lugar pasa a «Más»
  const alaBarra = (id: string) => {
    const nueva = todos.filter((x) => x !== id);
    nueva.splice(Math.max(0, caben - 1), 0, id);
    pedirFoco(id);
    guardar(nueva, id);
    if (mas.current) mas.current.open = false;
  };
  useEffect(() => {
    const cerrar = (e: Event) => {
      if (mas.current?.open && !(e.target instanceof Node && mas.current.contains(e.target))) mas.current.open = false;
    };
    const esc = (e: KeyboardEvent | globalThis.KeyboardEvent) => e.key === "Escape" && mas.current?.open && ((mas.current.open = false), mas.current.querySelector("summary")?.focus());
    document.addEventListener("pointerdown", cerrar);
    document.addEventListener("keydown", esc);
    return () => (document.removeEventListener("pointerdown", cerrar), document.removeEventListener("keydown", esc));
  }, []);

  return (
    <header className={`barra-superior con-titulo${cab.fuera && cab.titulo ? " titulo-fuera" : ""}`}>
      {cab.atras && <Atras a={cab.atras.href} nombre={cab.atras.nombre} />}
      <Link href="/" className="marca" aria-label="nodo, inicio" aria-current={ruta === "/" ? "page" : undefined}>
        <Logo />
        <span className="marca-texto">nodo</span>
      </Link>
      <span className="titulo-compacto" aria-hidden="true">
        {cab.titulo}
      </span>
      <nav className="areas" aria-label="Áreas" ref={nav}>
        <div className="areas-visibles" ref={filaBarra}>
          {visibles.map((a) => (
            <span key={a.area} className="elemento" data-orden={a.area}>
              <EnlaceArea area={a} actual={a.area === areaActual} arrastrar={arrastrarBarra(a.area)} tecla={teclado(a.area)} />
            </span>
          ))}
        </div>
        {resto.length > 0 && (
          <details className="mas" ref={mas}>
            <summary data-foco-mas aria-current={resto.some((a) => a.area === areaActual) ? "page" : undefined}>
              {visibles.length ? "Más" : "Áreas"}
            </summary>
            <div className="menu-mas">
              <div className="menu-mas-lista" ref={menu}>
                {resto.map((a) => (
                  <div key={a.area} className="fila-mas" data-orden={a.area}>
                    <EnlaceArea area={a} actual={a.area === areaActual} arrastrar={arrastrarMenu(a.area)} tecla={teclado(a.area)} />
                    {caben > 0 && (
                      <button type="button" className="a-la-barra" aria-label={`Poner ${a.nombre} en la barra`} onClick={() => alaBarra(a.area)}>
                        A la barra
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <p className="pista-orden">Arrastra para ordenar. Con teclado: Alt+Mayús+flechas.</p>
            </div>
          </details>
        )}
        <div className="areas-medida" ref={medida} aria-hidden="true">
          {areas.map((a) => (
            <span key={a.area} className="medida-enlace">
              {a.nombre}
            </span>
          ))}
          <span className="medida-enlace">Más</span>
        </div>
      </nav>
      <button type="button" className="buscar" onClick={abrir} aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K">
        <span>Buscar o hacer algo</span>
        <kbd>{atajoDePaleta()}</kbd>
      </button>
      <div className="derecha">
        <BotonOcultar />
        <BotonTema />
        <Link href="/integraciones" className="enlace-integraciones" aria-current={ruta.startsWith("/integraciones") ? "page" : undefined}>
          Integraciones
        </Link>
        <Link href="/yo" className="usuario" aria-current={ruta === "/yo" ? "page" : undefined}>
          {sesion.estado === "dentro" && <><Avatar usuario={sesion.yo.usuario} nombre={sesion.yo.nombre} tamano="chico" />{usuario}</>}
        </Link>
      </div>
    </header>
  );
}

/** Los glifos de la barra de abajo: de línea, sin fondo; el texto de debajo es el nombre. */
const GLIFOS = {
  inicio: <path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" />,
  areas: <path d="M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6zM13.5 13.5h6v6h-6z" />,
  buscar: <path d="M10.5 4.5a6 6 0 1 1 0 12 6 6 0 0 1 0-12zM15 15l4.5 4.5" />,
  yo: <path d="M12 4.5a3.75 3.75 0 1 1 0 7.5 3.75 3.75 0 0 1 0-7.5zM5 20c.6-3.6 3.4-5.6 7-5.6s6.4 2 7 5.6" />,
};
const Glifo = ({ de }: { de: keyof typeof GLIFOS }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {GLIFOS[de]}
  </svg>
);

function BarraInferior({ areaActual, ruta, abrirAreas }: { areaActual: string | null; ruta: string; abrirAreas: () => void }) {
  const { abrir, capturar } = usePaleta();
  // la píldora de la pestaña elegida se desliza de una a otra; sin pestaña elegida se apaga donde estaba
  const barra = useRef<HTMLElement>(null);
  const [pildora, setPildora] = useState<{ x: number; w: number; ver: boolean } | null>(null);
  useLayoutEffect(() => {
    const medir = () => {
      const el = barra.current?.querySelector<HTMLElement>("[aria-current]");
      setPildora((p) => (el ? { x: el.offsetLeft, w: el.offsetWidth, ver: true } : p && { ...p, ver: false }));
    };
    medir();
    addEventListener("resize", medir);
    return () => removeEventListener("resize", medir);
  }, [ruta, areaActual]);
  return (
    <nav className="abajo" aria-label="Principal" ref={barra}>
      {pildora && (
        <span
          className={pildora.ver ? "abajo-pildora" : "abajo-pildora apagada"}
          style={{ "--x": `${pildora.x}px`, "--w": `${pildora.w}px` } as CSSProperties}
          aria-hidden="true"
        />
      )}
      <Link href="/" aria-current={ruta === "/" ? "page" : undefined}>
        <Glifo de="inicio" />
        Inicio
      </Link>
      <button type="button" onClick={abrirAreas} aria-current={areaActual ? "page" : undefined} aria-haspopup="dialog">
        <Glifo de="areas" />
        Áreas
      </button>
      <button type="button" className="captura" onClick={capturar} aria-label="Captura rápida" aria-haspopup="dialog">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
      <button type="button" onClick={abrir} aria-haspopup="dialog">
        <Glifo de="buscar" />
        Buscar
      </button>
      <Link href="/yo" aria-current={ruta === "/yo" ? "page" : undefined}>
        <Glifo de="yo" />
        Yo
      </Link>
    </nav>
  );
}

/** Las pantallas con la misma base (los tableros de un área) no mueven el foco al cambiar entre sí. */
const baseDeRuta = (ruta: string) => ruta.replace(/^(\/a\/[^/]+)\/(?!notas$|colecciones$|vence$).+$/, "$1");

/**
 * Al cambiar de pantalla, el título de la pestaña dice cuál es y el foco pasa al contenido: sin esto, quien navega
 * con teclado o lector se queda en el enlace de la barra y no se entera de que la página cambió.
 */
function useAnunciarPantalla(ruta: string) {
  const primera = useRef(true);
  useEffect(() => {
    const main = document.getElementById("contenido");
    if (!main) return;
    const titular = () => {
      const h1 = main.querySelector("h1")?.textContent?.trim();
      document.title = h1 ? `${h1} · nodo` : "nodo";
    };
    titular();
    const observador = new MutationObserver(titular);
    observador.observe(main, { childList: true, subtree: true, characterData: true });
    return () => observador.disconnect();
  }, [ruta]);
  const base = baseDeRuta(ruta);
  useEffect(() => {
    if (primera.current) return void (primera.current = false);
    document.getElementById("contenido")?.focus({ preventScroll: true });
  }, [base]);
}

/** Enlace para quien navega con teclado: salta la barra de áreas. */
const Saltar = () => (
  <a className="saltar" href="#contenido">
    Saltar al contenido
  </a>
);

/** Pantalla completa con todas las áreas, para el teléfono. «Ordenar» cambia los enlaces por filas con asa, «Subir» y «Bajar». */
function ListaAreas({ areaActual, recientes, abierta, cerrar }: { areaActual: string | null; recientes: Reciente[]; abierta: boolean; cerrar: () => void }) {
  const { enBarra: areas, ordenar, anuncio } = useAreas();
  const ref = useRef<HTMLDialogElement>(null);
  const lista = useRef<HTMLUListElement>(null);
  const [ordenando, setOrdenando] = useState(false);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (abierta && !d.open) d.showModal();
    if (!abierta && d.open) d.close();
    if (!abierta) setOrdenando(false);
  }, [abierta]);
  useFocoTrasMover(areas);
  const visibles = recientes
    .filter((r) => r.area !== areaActual)
    .flatMap((r) => {
      const a = areas.find((x) => x.area === r.area);
      return a ? [{ r, a }] : [];
    })
    .slice(0, RECIENTES);
  const ids = areas.map((a) => a.area);
  const guardar = (nueva: string[], movida: string) => {
    const a = areas.find((x) => x.area === movida)!;
    ordenar(nueva, `${a.nombre}, posición ${nueva.indexOf(movida) + 1} de ${nueva.length}`);
  };
  const arrastrar = useArrastre(lista, "y", guardar, ref);
  const mover = (id: string, paso: -1 | 1) => {
    const nueva = moverUno(ids, id, paso);
    if (!nueva) return;
    pedirFoco(id);
    guardar(nueva, id);
  };
  const tecla = (id: string) => (e: KeyboardEvent<HTMLElement>) => {
    const paso = pasoDeTeclado(e);
    if (!paso) return;
    e.preventDefault();
    mover(id, paso);
  };
  return (
    <dialog ref={ref} className="lista-areas" aria-label="Áreas" onClose={cerrar} onClick={(e) => e.target === ref.current && cerrar()}>
      <div className="lista-areas-cab">
        <h2>Áreas</h2>
        <div className="lista-areas-acciones">
          {areas.length > 1 && (
            <button type="button" className="boton" aria-pressed={ordenando} onClick={() => setOrdenando(!ordenando)}>
              {ordenando ? "Listo" : "Ordenar"}
            </button>
          )}
          <button type="button" className="boton" onClick={cerrar}>
            Cerrar
          </button>
        </div>
      </div>
      {areas.length === 0 && <p className="gris">Todavía no tienes áreas. Crea la primera desde Inicio.</p>}
      {ordenando && <p className="gris pista-orden">Arrastra el asa, o usa Subir y Bajar. Tu orden vale en todos tus dispositivos.</p>}
      {!ordenando && visibles.length > 0 && (
        <section className="recientes" aria-label="Recientes">
          <h3>Recientes</h3>
          <ul>
            {visibles.map(({ r, a }) => (
              <li key={r.ruta}>
                <Link href={r.ruta} onClick={cerrar}>
                  {a.nombre}
                  <span>{r.titulo || `Área · ${a.espacio}`}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!ordenando && visibles.length > 0 && <h3 className="todas-t">Todas</h3>}
      <ul ref={lista} className={ordenando ? "en-orden" : undefined}>
        {areas.map((a, i) =>
          ordenando ? (
            <li key={a.area} className="fila-orden" data-orden={a.area}>
              <button type="button" className="asa" data-foco={a.area} aria-label={`Mover ${a.nombre}`} aria-keyshortcuts="Alt+Shift+ArrowUp Alt+Shift+ArrowDown" onPointerDown={arrastrar(a.area)} onKeyDown={tecla(a.area)} />
              <span className="nombre-orden">
                {a.nombre}
                <span>{`Área · ${a.espacio}`}</span>
              </span>
              <button type="button" className="boton chico" disabled={i === 0} aria-label={`Subir ${a.nombre}`} onClick={() => mover(a.area, -1)}>
                Subir
              </button>
              <button type="button" className="boton chico" disabled={i === areas.length - 1} aria-label={`Bajar ${a.nombre}`} onClick={() => mover(a.area, 1)}>
                Bajar
              </button>
            </li>
          ) : (
            <li key={a.area}>
              <Link href={`/a/${a.area}`} onClick={cerrar} aria-current={a.area === areaActual ? "page" : undefined}>
                {a.nombre}
                <span>{`Área · ${a.espacio}`}</span>
              </Link>
            </li>
          ),
        )}
      </ul>
      {!ordenando && <OfertaRecetario alActivar={cerrar} />}
      <div className="anuncio" role="status" aria-live="polite">
        {abierta ? anuncio : ""}
      </div>
    </dialog>
  );
}

function Estructura({ children }: { children: ReactNode }) {
  const [ruta] = useLocation();
  const { areas, anuncio, fallo } = useAreas();
  const [abierta, setAbierta] = useState(false);
  // al guardar una captura, la pantalla actual vuelve a leer sus datos
  const [vuelta, setVuelta] = useState(0);
  const areaDeRuta = ruta.match(/^\/a\/([^/]+)/)?.[1] ?? null;
  // Impuestos dentro de Finanzas: la barra marca Finanzas y el acento es el suyo
  const laDeRuta = areas.find((a) => a.area === areaDeRuta);
  const areaActual = (laDeRuta && finanzasQueContiene(areas, laDeRuta)?.area) ?? areaDeRuta;
  const modulo = acentoDe(areas.find((a) => a.area === areaActual)?.modulo);
  useAnunciarPantalla(ruta);
  useGestos(ruta);
  useScrollDeRuta(ruta);
  usePantalla(ruta);
  const volver = useCallback(() => setVuelta((n) => n + 1), []);
  const cab = useCabecera(ruta, vuelta);
  const { sesion } = useSesion();
  const recientes = useRecientes(ruta, sesion.estado === "dentro" ? sesion.yo.usuario : "", cab.ruta === ruta ? cab.tablero : "");
  return (
    <PaletaProvider alGuardar={volver}>
      <div className="marco" data-area={modulo}>
        <Saltar />
        <Barra areaActual={areaActual} ruta={ruta} cab={cab} />
        <main className="contenido" id="contenido" tabIndex={-1} key={vuelta}>
          <FranjaSinConexion />
          {fallo && (
            <p className="aviso-orden" role="alert">
              {fallo}
            </p>
          )}
          <AvisoDeInvitaciones />
          {children}
        </main>
        <BarraInferior areaActual={areaActual} ruta={ruta} abrirAreas={() => setAbierta(true)} />
        <ListaAreas areaActual={areaActual} recientes={recientes} abierta={abierta} cerrar={() => setAbierta(false)} />
        <SinConexion volver={volver} />
        <div className="anuncio" role="status" aria-live="polite">
          {anuncio}
        </div>
      </div>
    </PaletaProvider>
  );
}

export function Marco({ children }: { children: ReactNode }) {
  return (
    <AreasProvider marco={(c) => <MarcoPublico>{c}</MarcoPublico>}>
      <AlActualizarse />
      <Estructura>{children}</Estructura>
    </AreasProvider>
  );
}

/** Marco de las pantallas sin sesión: solo la marca y el botón de tema. */
export function MarcoPublico({ children }: { children: ReactNode }) {
  const [ruta] = useLocation();
  useAnunciarPantalla(ruta);
  return (
    <div className="marco">
      <Saltar />
      <header className="barra-superior">
        <Link href="/" className="marca" aria-label="nodo, inicio" aria-current={ruta === "/" ? "page" : undefined}>
          <Logo />
          nodo
        </Link>
        <div className="derecha">
          <BotonOcultar />
          <BotonTema />
        </div>
      </header>
      <main className="contenido" id="contenido" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
