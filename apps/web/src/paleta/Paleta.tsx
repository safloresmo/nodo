import { type KeyboardEvent, type ReactNode, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { leerFrase } from "@nodo/finanzas/frase";
import { useLocation } from "wouter";
import { accion, leer } from "../lib/api.ts";
import { taparImportes, taparKilosEnTexto } from "../lib/oculto.ts";
import { hoyLocal, pesos, pesosEnteros } from "../lib/formato.ts";
import { telefonoActual } from "../lib/telefono.ts";
import { useOculto } from "../lib/useOculto.ts";
import { useAreas } from "../marco/areas.tsx";
import { perezoso, precargarAlToque } from "../lib/perezoso.ts";
import { useSesion } from "../sesion/SesionProvider.tsx";
import { anotarReciente, recientes } from "./recientes.ts";
import { CAPTURAS, type TipoDeCaptura, esSalud } from "../salud/datos.ts";
import { useAtajoDeManifiesto } from "../recibir/atajos.ts";
import { ContextoPaleta, normalizar } from "./contexto.ts";
import "./paleta.css";

interface Opcion {
  clave: string;
  titulo: string;
  detalle?: string;
  tipo: "Página" | "Área" | "Tablero" | "Acción" | "Registro";
  /** Dónde lleva; las opciones con ruta se recuerdan en «Recientes». */
  ruta?: string;
  grupo?: string;
  /** Otras palabras con que la gente la busca (dividir, celular, invitar). */
  palabras?: string;
  ir: () => void;
}
interface Hallazgo {
  registro: string;
  coleccion: string;
  coleccion_nombre: string;
  area: string;
  area_nombre: string;
  titulo: string;
  detalle: string;
}

const ESPERA_MS = 200;

// hojas que se abren con un toque: se bajan aparte y se precargan al quedar libre la pantalla
const CrearArea = perezoso(() => import("../paginas/CrearArea.tsx").then((m) => m.CrearArea));
const Gasto = perezoso(() => import("../finanzas/Gasto.tsx").then((m) => m.Gasto));
const CapturaSalud = perezoso(() => import("../salud/Captura.tsx").then((m) => m.CapturaSalud));
const Captura = perezoso(() => import("./Captura.tsx").then((m) => m.Captura));
const ElegirColeccion = perezoso(() => import("./Captura.tsx").then((m) => m.ElegirColeccion));

/** Reúne la paleta, la lista de colecciones y la captura rápida; abre la paleta con Ctrl+K o ⌘K. */
export function PaletaProvider({ alGuardar, children }: { alGuardar: () => void; children: ReactNode }) {
  const [paleta, setPaleta] = useState(false);
  const [lista, setLista] = useState(false);
  const [captura, setCaptura] = useState<string | null>(null);
  const [gasto, setGasto] = useState<{ area: string; frase?: string; clase?: "gasto" | "ingreso" } | null>(null);
  const [salud, setSalud] = useState<{ area: string; tipo: TipoDeCaptura } | null>(null);
  const [nuevaArea, setNuevaArea] = useState(false);
  const [, irA] = useLocation();
  const { areas } = useAreas();
  useEffect(() => precargarAlToque(), []);
  const uso = useMemo(() => ({ abrir: () => setPaleta(true), capturar: () => setLista(true) }), []);
  useAtajoDeManifiesto({ buscar: () => setPaleta(true), lista: () => setLista(true), gasto: () => {
      const f = areas.find((a) => a.modulo === "finanzas" && a.nivel !== "leer");
      return f ? setGasto({ area: f.area }) : setLista(true);
    },
  });

  // el atajo debe existir cuando el botón de buscar ya se ve: un efecto normal corre después de pintar y una pulsación rápida se perdería
  useLayoutEffect(() => {
    const tecla = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaleta(true);
      }
    };
    addEventListener("keydown", tecla);
    return () => removeEventListener("keydown", tecla);
  }, []);

  return (
    <ContextoPaleta.Provider value={uso}>
      {children}
      <Paleta abierta={paleta} cerrar={() => setPaleta(false)} anadir={setCaptura} gasto={(area, frase) => setGasto({ area, frase })} nuevaArea={() => setNuevaArea(true)} salud={(area, tipo) => setSalud({ area, tipo })} />
      <Suspense fallback={null}>
      {lista && <ElegirColeccion
        abierto={lista}
        areas={areas}
        alElegir={(c) => {
          setLista(false);
          setCaptura(c);
        }}
        alGasto={areas.some((a) => a.modulo === "finanzas" && a.nivel !== "leer") ? (a, clase) => (setLista(false), setGasto({ area: a, clase })) : undefined}
        alSalud={areas.some((a) => esSalud(a) && a.nivel !== "leer") ? (area, tipo) => (setLista(false), setSalud({ area, tipo })) : undefined}
        alCerrar={() => setLista(false)}
      />}
      {salud && areas.find((a) => a.area === salud.area) && <CapturaSalud area={areas.find((a) => a.area === salud.area)!} tipo={salud.tipo} alCerrar={() => setSalud(null)} />}
      {gasto && areas.find((a) => a.area === gasto.area) && <Gasto key={gasto.frase} area={areas.find((a) => a.area === gasto.area)!} frase={gasto.frase} clase={gasto.clase} alCerrar={() => setGasto(null)} alGuardar={alGuardar} />}
      {captura && <Captura coleccion={captura} alCerrar={() => setCaptura(null)} alGuardar={alGuardar} />}
      {nuevaArea && <CrearArea abierto onCerrar={() => setNuevaArea(false)} alCrear={(a) => irA(`/a/${a}`)} />}
      </Suspense>
    </ContextoPaleta.Provider>
  );
}

function Paleta({ abierta, cerrar, anadir, gasto, nuevaArea, salud }: { abierta: boolean; cerrar: () => void; anadir: (coleccion: string) => void; gasto: (area: string, frase?: string) => void; nuevaArea: () => void; salud: (area: string, tipo: TipoDeCaptura) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const idLista = useId();
  const [, irA] = useLocation();
  const { areas } = useAreas();
  const { cerrarSesion, sesion } = useSesion();
  const usuario = sesion.estado === "dentro" ? sesion.yo.usuario : "";
  const [vistos, setVistos] = useState<ReturnType<typeof recientes>>([]);
  const oculto = useOculto();
  const [texto, setTexto] = useState("");
  const [elegida, setActiva] = useState(0);
  const [tableros, setTableros] = useState<Record<string, { tablero: string; nombre: string }[]>>({});
  const [hallazgos, setHallazgos] = useState<Hallazgo[]>([]);
  const [cuentas, setCuentas] = useState<{ cuenta: string; nombre: string }[]>([]);
  const finanzas = areas.find((a) => a.modulo === "finanzas" && a.nivel !== "leer");

  // al abrir: foco guardado, campo vacío y los tableros al día; al cerrar el foco vuelve a donde estaba
  useEffect(() => {
    const d = ref.current;
    if (!d || !abierta) return;
    const anterior = document.activeElement as HTMLElement | null;
    let vigente = true;
    setTexto("");
    setActiva(0);
    setHallazgos([]);
    setVistos(recientes(usuario));
    if (!d.open) d.showModal();
    // las cuentas solo sirven para nombrar la de la frase; sin ellas la hoja las lee sola
    if (finanzas) leer<{ cuentas: { cuenta: string; nombre: string; tanda?: boolean }[] }>("finanzas.resumen", { area: finanzas.area, campos: ["cuentas"] }).then((r) => vigente && setCuentas(r.cuentas.filter((c) => !c.tanda)), () => {});
    Promise.all(areas.map((a) => leer<{ tableros: { tablero: string; nombre: string }[] }>("nucleo.listar_tableros", { area: a.area }).then((r) => [a.area, r.tableros] as const, () => [a.area, []] as const))).then((pares) => vigente && setTableros(Object.fromEntries(pares)));
    return () => {
      vigente = false;
      d.close();
      if (anterior?.isConnected) anterior.focus();
    };
    // las áreas no cambian mientras la paleta está abierta
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta]);

  // los registros: con una espera corta, y una respuesta vieja nunca pisa a una nueva
  const buscado = texto.trim();
  useEffect(() => {
    if (!abierta || buscado.length < 2) return setHallazgos([]);
    let vigente = true;
    const reloj = setTimeout(() => {
      accion<{ resultados: Hallazgo[] }>("nucleo.buscar", { texto: buscado }).then(
        (r) => vigente && setHallazgos(r.resultados),
        () => vigente && setHallazgos([]),
      );
    }, ESPERA_MS);
    return () => {
      vigente = false;
      clearTimeout(reloj);
    };
  }, [abierta, buscado]);

  const opciones = useMemo<Opcion[]>(() => {
    const q = normalizar(buscado);
    const coincide = (t: string) => normalizar(t).includes(q);
    // el inicio es una página de la aplicación, no un área: un área que se llame «Inicio» sale aparte, con su marca «Área»
    const ir = (ruta: string) => () => irA(ruta);
    const todas: Opcion[] = [{ clave: "inicio", titulo: "Inicio", tipo: "Página", ruta: "/", ir: ir("/") }];
    for (const a of areas) {
      todas.push({ clave: `a:${a.area}`, titulo: a.nombre, detalle: a.espacio, tipo: "Área", ruta: `/a/${a.area}`, ir: ir(`/a/${a.area}`) });
      if (a.modulo === "deseados") todas.push({ clave: `regalar:${a.area}`, titulo: "Para regalar", detalle: a.nombre, tipo: "Página", ruta: `/a/${a.area}/regalar`, ir: ir(`/a/${a.area}/regalar`) });
      // sin texto solo van las áreas; los tableros salen al buscar
      if (q) for (const t of tableros[a.area] ?? []) todas.push({ clave: `t:${t.tablero}`, titulo: `${a.nombre} · ${t.nombre}`, tipo: "Tablero", ruta: `/a/${a.area}/${t.tablero}`, ir: ir(`/a/${a.area}/${t.tablero}`) });
    }
    todas.push(
      { clave: "nueva-area", titulo: "Nueva área", tipo: "Acción", ir: nuevaArea },
      { clave: "espacios", titulo: "Mis espacios", tipo: "Acción", ir: () => irA("/espacios") },
      { clave: "planear-dia", titulo: "Planea tu día", tipo: "Acción", ir: () => irA("/tu-dia") },
      { clave: "cerrar-dia", titulo: "Cierra tu día", tipo: "Acción", ir: () => irA("/tu-dia/cierre") },
      { clave: "documentos", titulo: "Mis documentos", tipo: "Acción", ir: () => irA("/documentos") },
      { clave: "personas", titulo: "Personas: mi gente", tipo: "Acción", ir: () => irA("/personas") },
      { clave: "recuerdos", titulo: "Recuerdos: un día como hoy", tipo: "Acción", ir: () => irA("/recuerdos") },
      // el botón ya sabe cambiarlo, y el de ocultar enseña la nota la primera vez
      { clave: "tema", titulo: "Cambiar tema", tipo: "Acción", ir: () => setTimeout(() => document.querySelector<HTMLButtonElement>("button.tema")?.click(), 0) },
      { clave: "ocultar", titulo: oculto ? "Mostrar datos sensibles" : "Ocultar datos sensibles", tipo: "Acción", ir: () => setTimeout(() => document.querySelector<HTMLButtonElement>("button.ocultar")?.click(), 0) },
      { clave: "salir", titulo: "Cerrar sesión", tipo: "Acción", ir: () => void cerrarSesion().then(() => irA("/entrar")) },
    );
    // la misma hoja del botón «+», vacía, para quien está en computadora y no tiene ese botón
    const deFinanzas = areas.filter((a) => a.modulo === "finanzas" && a.nivel !== "leer");
    for (const a of deFinanzas) todas.push({ clave: `g:${a.area}`, titulo: deFinanzas.length > 1 ? `Anotar gasto o ingreso en ${a.nombre}` : "Anotar gasto o ingreso", detalle: a.nombre, tipo: "Acción", ir: () => gasto(a.area) });
    for (const a of areas.filter((y) => y.modulo === "finanzas")) todas.push({ clave: `amigos:${a.area}`, titulo: "Cuentas entre amigos", detalle: a.nombre, tipo: "Página", palabras: "dividir gastos compartir viaje cena", ruta: `/a/${a.area}/finanzas/amigos`, ir: ir(`/a/${a.area}/finanzas/amigos`) });
    if (telefonoActual()) for (const a of deFinanzas) todas.push({ clave: `tel:${a.area}`, titulo: telefonoActual() === "android" ? "Pagos del teléfono: Google Pay" : "Pagos del teléfono: agregar atajo de Apple Pay", detalle: a.nombre, tipo: "Página", palabras: "celular telefono pagos", ruta: `/a/${a.area}/finanzas/telefono`, ir: ir(`/a/${a.area}/finanzas/telefono`) });
    // las páginas que se buscan por lo que hacen, no por su nombre; sin texto no se listan
    if (q) {
      const pagina = (clave: string, titulo: string, ruta: string, palabras: string, detalle?: string) => todas.push({ clave, titulo, ...(detalle ? { detalle } : {}), tipo: "Página", ruta, palabras, ir: ir(ruta) });
      for (const a of areas.filter((y) => y.modulo === "finanzas")) {
        const f = (x: string) => `/a/${a.area}/finanzas/${x}`;
        if (!telefonoActual()) pagina(`tel2:${a.area}`, "Pagos con el celular", f("telefono"), "apple pay google pay telefono tarjeta atajo", a.nombre);
        pagina(`tan:${a.area}`, "Tandas", f("tandas"), "cundina", a.nombre);
        pagina(`sus:${a.area}`, "Suscripciones", f("suscripciones"), "cargos fijos", a.nombre);
        pagina(`deu:${a.area}`, "Deudas", f("deudas"), "pagar tarjeta prestamo", a.nombre);
      }
      for (const a of areas.filter((y) => esSalud(y))) {
        const s = (x: string) => `/a/${a.area}/salud/${x}`;
        pagina(`bot:${a.area}`, "Mi botiquín", s("botiquin"), "curaciones termometro", a.nombre);
        pagina(`med:${a.area}`, "Medicinas", s("medicinas"), "pastillas surtir", a.nombre);
        pagina(`cita:${a.area}`, "Resumen para tu cita", `/a/${a.area}/resumen-cita`, "doctor medico consulta", a.nombre);
      }
      for (const a of areas.filter((y) => y.modulo === "trabajo")) pagina(`fon:${a.area}`, "Tu fondo de ahorro", `/a/${a.area}/trabajo/fondo`, "retencion 10 % ahorro nomina descuento sueldo entrega fin de año", a.nombre);
      for (const a of areas.filter((y) => y.modulo === "casa")) pagina(`inv:${a.area}`, "Inventario de la casa", `/a/${a.area}/casa/inventario`, "recibo manual garantia aparatos", a.nombre);
      todas.push(
        { clave: "semana", titulo: "Tu semana", tipo: "Página", ruta: "/semana", ir: ir("/semana") },
        { clave: "anio", titulo: "Tu año", tipo: "Página", ruta: "/anio", palabras: "resumen del año", ir: ir("/anio") },
        { clave: "invitar", titulo: "Invitar a alguien", tipo: "Página", ruta: "/espacios", palabras: "compartir espacio pareja familia", ir: ir("/espacios") },
        { clave: "integraciones", titulo: "Integraciones", tipo: "Página", ruta: "/integraciones", palabras: "asistentes llaves", ir: ir("/integraciones") },
        { clave: "widgets", titulo: "Widgets", tipo: "Página", ruta: "/integraciones/widgets", palabras: "pantalla del telefono", ir: ir("/integraciones/widgets") },
        { clave: "enlaces", titulo: "Enlaces públicos", tipo: "Página", ruta: "/integraciones/enlaces", palabras: "compartir tablero", ir: ir("/integraciones/enlaces") },
      );
    }
    // la captura rápida de Salud va por su nombre, sin pasar por las colecciones
    const dePersona = areas.filter((a) => esSalud(a) && a.nivel !== "leer");
    for (const a of dePersona) for (const c of CAPTURAS) todas.push({ clave: `s:${a.area}:${c.tipo}`, titulo: dePersona.length > 1 ? `${c.nombre} en ${a.nombre}` : c.nombre, detalle: a.nombre, tipo: "Acción", ir: () => salud(a.area, c.tipo) });
    if (buscado.length >= 2) {
      for (const a of areas) for (const c of a.colecciones) todas.push({ clave: `c:${c.coleccion}`, titulo: `Añadir a ${c.nombre}`, detalle: a.nombre, tipo: "Acción", ir: () => anadir(c.coleccion) });
    }
    const decir = (t: string) => taparKilosEnTexto(taparImportes(t));
    if (!q) {
      const ya = new Set(vistos.map((v) => v.clave));
      const recientes: Opcion[] = vistos.map((v) => ({ clave: `reciente:${v.clave}`, titulo: decir(v.titulo), ...(v.detalle ? { detalle: decir(v.detalle) } : {}), tipo: v.tipo as Opcion["tipo"], ruta: v.ruta, grupo: "Recientes", ir: ir(v.ruta) }));
      const resto = todas.filter((o) => !ya.has(o.clave)).map((o) => ({ ...o, grupo: o.ruta ? "Áreas" : "Acciones" }));
      return [...recientes, ...resto];
    }
    const comandos = todas.filter((o) => coincide(`${o.titulo} ${o.palabras ?? ""}`));
    // una frase con un solo monto claro («súper 350 nu») ofrece anotarla, y abre la hoja ya llena
    const frase = finanzas && buscado.length >= 3 ? leerFrase(buscado, { hoy: hoyLocal(), cuentas, categorias: [], movimientos: [] }) : null;
    if (finanzas && frase?.monto && frase.concepto && frase.dudas.length === 0) {
      const cuenta = cuentas.find((c) => c.cuenta === frase.cuenta)?.nombre;
      const dinero = frase.monto % 100 === 0 ? pesosEnteros(frase.monto) : pesos(frase.monto);
      comandos.unshift({ clave: "frase", titulo: `Anotar ${frase.clase}: ${[frase.concepto, dinero, cuenta].filter(Boolean).join(", ")}`, tipo: "Acción", ir: () => gasto(finanzas.area, buscado) });
    }
    const registros: Opcion[] = hallazgos.map((h) => {
      // el subtítulo es la colección y el área; el detalle del servidor ya no trae ids
      const ruta = `/a/${h.area}?registro=${h.registro}&coleccion=${h.coleccion}`;
      return { clave: `r:${h.registro}`, titulo: decir(h.titulo), detalle: decir([h.coleccion_nombre, h.area_nombre].filter(Boolean).join(" · ")), tipo: "Registro", ruta, ir: ir(ruta) };
    });
    return [...comandos, ...(buscado.length >= 2 ? registros : [])];
  }, [areas, tableros, hallazgos, buscado, vistos, irA, nuevaArea, anadir, salud, cerrarSesion, oculto, finanzas, cuentas, gasto]);

  // los tableros y los registros llegan después de abrir: crecer la lista no debe devolver la selección al principio
  const activa = Math.min(elegida, Math.max(0, opciones.length - 1));
  useEffect(() => {
    ref.current?.querySelector(`[id="${idLista}-${activa}"]`)?.scrollIntoView({ block: "nearest" });
  }, [activa, idLista]);

  const elegir = (o: Opcion | undefined) => {
    if (!o) return;
    // el registro se guarda con su texto sin tapar: al mostrarlo se vuelve a tapar según el modo
    if (o.ruta && usuario) {
      const h = o.tipo === "Registro" ? hallazgos.find((x) => `r:${x.registro}` === o.clave) : undefined;
      const clave = o.clave.replace(/^reciente:/, "");
      const previo = vistos.find((v) => v.clave === clave);
      anotarReciente(usuario, h ? { clave, titulo: h.titulo, detalle: [h.coleccion_nombre, h.area_nombre].filter(Boolean).join(" · "), tipo: o.tipo, ruta: o.ruta } : previo ?? { clave, titulo: o.titulo, ...(o.detalle ? { detalle: o.detalle } : {}), tipo: o.tipo, ruta: o.ruta });
    }
    cerrar();
    o.ir();
  };

  function teclas(e: KeyboardEvent) {
    const n = opciones.length;
    if (e.key === "ArrowDown" && n) setActiva((activa + 1) % n);
    else if (e.key === "ArrowUp" && n) setActiva((activa - 1 + n) % n);
    else if (e.key === "Home" && n) setActiva(0);
    else if (e.key === "End" && n) setActiva(n - 1);
    else if (e.key === "Enter") elegir(opciones[activa]);
    else return;
    e.preventDefault();
  }

  return (
    <dialog
      ref={ref}
      className="paleta"
      aria-label="Buscar o hacer algo"
      onCancel={(e) => {
        e.preventDefault();
        cerrar();
      }}
      onClick={(e) => e.target === ref.current && cerrar()}
    >
      {abierta && (
        <>
          <div className="paleta-campo">
            <input
              type="text"
              role="combobox"
              aria-label="Buscar o hacer algo"
              aria-expanded="true"
              aria-controls={idLista}
              aria-activedescendant={opciones.length ? `${idLista}-${activa}` : undefined}
              aria-autocomplete="list"
              autoComplete="off"
              spellCheck={false}
              placeholder="Buscar o hacer algo"
              value={texto}
              onChange={(e) => (setTexto(e.target.value), setActiva(0))}
              onKeyDown={teclas}
              autoFocus
            />
            <button type="button" className="boton paleta-cerrar" onClick={cerrar}>
              Cerrar
            </button>
          </div>
          <ul id={idLista} role="listbox" aria-label="Resultados">
            {opciones.map((o, i) => [
              o.grupo && o.grupo !== opciones[i - 1]?.grupo ? (
                <li key={`g:${o.grupo}`} role="presentation" className="paleta-grupo">
                  {o.grupo}
                </li>
              ) : null,
              <li key={o.clave} id={`${idLista}-${i}`} role="option" aria-selected={i === activa} onMouseMove={() => i !== activa && setActiva(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => elegir(o)}>
                <span className="paleta-texto">
                  <span className="paleta-titulo">{o.titulo}</span>
                  {o.detalle && <span className="paleta-detalle">{o.detalle}</span>}
                </span>
                <span className="paleta-tipo">{o.tipo}</span>
              </li>,
            ])}
          </ul>
          {opciones.length === 0 && <p className="paleta-nada">Nada coincide con «{buscado}».</p>}
          <p className="oculto-a-la-vista" role="status">
            {opciones.length} resultados
          </p>
        </>
      )}
    </dialog>
  );
}
