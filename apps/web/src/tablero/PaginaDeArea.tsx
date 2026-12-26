import type { BlockData, DashboardDef } from "@nodo/blocks";
import { Atras } from "../ui/Atras.tsx";
import { type CSSProperties, type ReactNode, Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { Bloque } from "../bloques/Bloque.tsx";
import { BotonAnadir } from "../bloques/Hoja.tsx";
import { vacioDe } from "../bloques/vacios.ts";
import { acomodar, pesoDe } from "./filas.ts";
import type { BloqueDef, Ok } from "../bloques/tipos.ts";
import { ProveedorDeCalendarios } from "../bloques/calendarios.tsx";
import { BotonCompartir } from "../compartir/Compartir.tsx";
import { PanelCasa } from "../casa/PanelCasa.tsx";
import { DineroDeCasa } from "../casa/DineroDeCasa.tsx";
import { RepisaDeCaducidad } from "../casa/RepisaDeCaducidad.tsx";
import { PanelNomina } from "../trabajo/PanelNomina.tsx";
import { PanelPagos } from "../trabajo/PanelPagos.tsx";
import { PanelEtapas } from "../proyectos/PanelEtapas.tsx";
import { PanelTrabajo } from "../trabajo/PanelTrabajo.tsx";
import { PanelDeseados } from "../deseados/PanelDeseados.tsx";
import { PestanasDeDeseados } from "../regalos/Pestanas.tsx";
import { PanelFinanzas } from "../finanzas/PanelFinanzas.tsx";
import { PortadaDelDinero, sePuedeJuntar } from "../finanzas/PortadaDelDinero.tsx";
import { Declaracion } from "../impuestos/Declaracion.tsx";
import { Cotejo } from "../impuestos/Cotejo.tsx";
import { enOrdenDeImpuestos } from "../impuestos/cotejoOrden.ts";
import { FechasYTopes } from "../impuestos/FechasYTopes.tsx";
import { PanelImpuestos } from "../impuestos/PanelImpuestos.tsx";
import { PanelProyectos } from "../proyectos/PanelProyectos.tsx";
import { useAccion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { finanzasQueContiene, impuestosDe } from "../marco/dentro-de-finanzas.ts";
import { esSalud } from "../salud/datos.ts";
import { useCerrarAviso } from "../ui/Aviso.tsx";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { PestanasDeslizables } from "../ui/PestanasDeslizables.tsx";
import { ProveedorDeFormas } from "../bloques/forma.tsx";
import { EditorTablero } from "../editor/EditorTablero.tsx";
import { MenuArea } from "../editor/MenuArea.tsx";
import { Ficha, Registros } from "../registros/Registros.tsx";
// la ficha viaja con la página del área: si llegara después, se abriría encima de otra hoja ya abierta
import "../registros/Ficha.tsx";
import { CrearTablero } from "./CrearTablero.tsx";
import { EmpezarConLista } from "./EmpezarConLista.tsx";
import { SinInversiones } from "../finanzas/SinInversiones.tsx";
import { type Seccion, esTableroUnido, seccionesDeInversiones } from "../finanzas/secciones.tsx";
import { useEstudioPropio } from "../estudio/propio.ts";
import { useProximaSalida, useViajesPropio } from "../viajes/propio.ts";
import { useNivel } from "./nivel.ts";
import { Objeto } from "../ui/objetos/Objeto.tsx";

// Auto se baja solo al abrir un área de Auto: el resto de las áreas no lo carga
const PanelAuto = lazy(() => import("../auto/Portada.tsx").then((m) => ({ default: m.PanelAuto })));
const BotonesDeAuto = lazy(() => import("../auto/Portada.tsx").then((m) => ({ default: m.BotonesDeAuto })));
const PanelViajes = lazy(() => import("../viajes/Portada.tsx").then((m) => ({ default: m.PanelViajes })));
const BotonesDeViajes = lazy(() => import("../viajes/Portada.tsx").then((m) => ({ default: m.BotonesDeViajes })));
const PanelMascotas = lazy(() => import("../mascotas/Portada.tsx").then((m) => ({ default: m.PanelMascotas })));
const BotonesDeMascotas = lazy(() => import("../mascotas/Portada.tsx").then((m) => ({ default: m.BotonesDeMascotas })));
const PanelEstudio = lazy(() => import("../estudio/Portada.tsx").then((m) => ({ default: m.PanelEstudio })));
const BotonesDeEstudio = lazy(() => import("../estudio/Portada.tsx").then((m) => ({ default: m.BotonesDeEstudio })));
const PanelVer = lazy(() => import("../ver/Portada.tsx").then((m) => ({ default: m.PanelVer })));
const BotonesDeVer = lazy(() => import("../ver/Portada.tsx").then((m) => ({ default: m.BotonesDeVer })));
import "./tablero.css";

void Ficha.precargar().catch(() => {});

/** Las áreas que ya dibujan sus losas (estilo-losa-b2). */
const LOSAS_B2 = ["trabajo", "proyectos", "estudio", "impuestos", "deseados"];

/** Los tableros de Finanzas que tienen su página para capturar y ver el detalle. */
const PAGINA_DE_TABLERO: Record<string, string> = { Inversiones: "inversiones", Deudas: "deudas", Ingresos: "ingresos", Proyecciones: "proyecciones" };

/** Un área de Impuestos de antes recibe sus pestañas nuevas al final: aquí van en su orden, y las propias de la persona después. */

interface Resumen {
  tablero: string;
  nombre: string;
}
export interface Vista {
  version: number;
  tablero: string;
  nombre: string;
  definicion: DashboardDef;
  datos: Record<string, BlockData>;
}

/** La página de un área: sus tableros como pestañas y, debajo, la rejilla de bloques del tablero elegido. */
// los módulos que tienen su propia portada; el área que no es de ninguno es una área libre
const MODULOS_CONOCIDOS = ["finanzas", "casa", "salud", "trabajo", "auto", "mascotas", "viajes", "estudio", "ver", "proyectos", "deseados", "recetario", "impuestos", "documentos", "personas", "recuerdos"];

export function PaginaDeArea({ areaId, tableroId }: { areaId: string; tableroId?: string }) {
  const [, irA] = useLocation();
  const [creando, setCreando] = useState(false);
  const [conLista, setConLista] = useState(false);
  const [editando, setEditando] = useState<false | "anadir" | true>(false);
  // quien no puede definir en el área no vuelve a ver «Editar tablero»; se recuerda mientras dure la sesión de la página
  const [sinPermiso, setSinPermiso] = useState(false);
  // un área de Proyectos con solo proyectos (nada de tareas, hitos ni notas) no tiene qué contar en su primer tablero
  const [proySinTrabajo, setProySinTrabajo] = useState(false);
  // el panel propio del área no se pudo pintar: los bloques que él repetiría se quedan a la vista
  const [sinPanel, setSinPanel] = useState(false);
  const [dineroVacio, setDineroVacio] = useState(false);
  const [conRepisa, setConRepisa] = useState(false);
  const cerrarAviso = useCerrarAviso();
  const areas = useAreas();
  const area = areas.areas.find((a) => a.area === areaId);
  const finanzasDelEspacio = area && finanzasQueContiene(areas.areas, area);
  const tableros = useAccion<{ tableros: Resumen[] }>(area ? "nucleo.listar_tableros" : null, { area: areaId });
  // Impuestos se ve sin salir de Finanzas: su título y sus pestañas siguen arriba, y las de Impuestos van en su propia fila
  const tablerosDeFinanzas = useAccion<{ tableros: Resumen[] }>(finanzasDelEspacio ? "nucleo.listar_tableros" : null, { area: finanzasDelEspacio?.area });
  // en Trabajo con sueldo fijo y sin turnos, el tablero de horas de fábrica no se muestra
  const sinHoras = useAccion<{ tableros_sin_horas?: string[] }>(area?.modulo === "trabajo" ? "trabajo.resumen_trabajo" : null, { area: areaId, campos: ["empleos"] });
  const sinOrden = tableros.datos?.tableros.filter((t) => t.tablero === tableroId || !sinHoras.datos?.tableros_sin_horas?.includes(t.tablero));
  const lista = area?.modulo === "impuestos" && sinOrden ? enOrdenDeImpuestos(sinOrden) : sinOrden;
  const actual = tableroId ?? lista?.[0]?.tablero;
  const accionDeVista = actual && area ? (["finanzas", "casa", "trabajo", "proyectos", "deseados", "impuestos", "auto", "mascotas"].includes(area.modulo) ? `${area.modulo}.ver_tablero_${area.modulo}` : esSalud(area) ? "salud.ver_tablero_salud" : "nucleo.ver_tablero") : null;
  const vista = useAccion<Vista>(accionDeVista, { tablero: actual });
  const panelFinanzas = area?.modulo === "finanzas" && actual === lista?.[0]?.tablero && <PanelFinanzas area={area} />;
  const conPatrimonio = vista.datos?.definicion.bloques.some((b) => b.id === PATRIMONIO[0]);
  // en el teléfono los botones de Auto van en su propia fila bajo el título, a todo el ancho
  const ancha = useSyncExternalStore(
    (avisar) => {
      const m = window.matchMedia("(min-width: 701px)");
      m.addEventListener("change", avisar);
      return () => m.removeEventListener("change", avisar);
    },
    () => window.matchMedia("(min-width: 701px)").matches,
    () => true,
  );
  const conBotonesDeAuto = area?.modulo === "auto" && actual === lista?.[0]?.tablero;
  // las áreas de Viajes de la plantilla de antes siguen con sus tableros; las del módulo abren con su portada
  const viajesPropio = useViajesPropio(areaId, area?.modulo);
  const proximaSalida = useProximaSalida(areaId, area?.modulo);
  const conPanelDeViajes = viajesPropio === true && actual === lista?.[0]?.tablero;
  const conPanelDeMascotas = area?.modulo === "mascotas" && actual === lista?.[0]?.tablero;
  // las áreas de Estudio de la plantilla de antes siguen con sus tableros y ofrecen activar el librero; las del módulo abren con su portada
  const estudioPropio = useEstudioPropio(areaId, area?.modulo);
  const conPanelDeEstudio = area?.modulo === "estudio" && actual === lista?.[0]?.tablero;
  const conPanelDeVer = area?.modulo === "ver" && actual === lista?.[0]?.tablero;
  const nombreActual = lista?.find((t) => t.tablero === actual)?.nombre ?? "";
  const nivel = useNivel(areaId);
  const puedeDefinir = nivel.define && !sinPermiso;

  useEffect(() => setEditando(false), [actual]);
  // un aviso de lo que se hizo antes no debe quedar encima de la otra pantalla
  // (no al montar: la página se vuelve a montar cuando se recargan las áreas y se llevaría el aviso recién emitido)
  const anterior = useRef(editando);
  useEffect(() => {
    if (anterior.current !== editando) cerrarAviso();
    anterior.current = editando;
  }, [editando, cerrarAviso]);

  const falla = tableros.error;
  const sinArea = !area;
  const areaLibre = !!area && !MODULOS_CONOCIDOS.includes(area.modulo);

  return (
    <div className={area?.modulo === "finanzas" || area?.modulo === "casa" || (area && (["ver", "viajes", "mascotas", "auto"].includes(area.modulo) || areaLibre)) ? `pagina-area estilo-losa${areaLibre ? " area-libre" : ""}` : LOSAS_B2.includes(area?.modulo ?? "") ? "pagina-area estilo-losa estilo-losa-b2" : "pagina-area"}>
      {area && esSalud(area) && <Atras a={`/a/${areaId}/salud/hoy`} nombre={area.nombre} />}
      <div className="cab-area">
        <h1 className="titulo-pagina">{finanzasDelEspacio?.nombre ?? area?.nombre ?? (sinArea ? "Área" : "")}</h1>
        {area?.modulo === "casa" && <Objeto que="casa" tamano="grande" />}
        {finanzasDelEspacio ? (
          <Pestanas areaId={finanzasDelEspacio.area} lista={tablerosDeFinanzas.datos?.tableros ?? []} actual={areaId} otras={impuestosDe(areas.areas, finanzasDelEspacio)} />
        ) : (
          lista && lista.length > 0 && <Pestanas areaId={areaId} lista={lista} actual={actual} otras={area?.modulo === "finanzas" ? impuestosDe(areas.areas, area) : []} />
        )}
        {area && (
          <div className="acciones-area">
            {area.modulo === "finanzas" && (
              <Link href={`/a/${areaId}/vence`} className="boton enlace-boton">
                Lo que vence
              </Link>
            )}
            {conPanelDeMascotas && ancha && (
              <Suspense fallback={null}>
                <BotonesDeMascotas areaId={areaId} />
              </Suspense>
            )}
            {conPanelDeEstudio && ancha && (
              <Suspense fallback={null}>
                <BotonesDeEstudio areaId={areaId} />
              </Suspense>
            )}
            {conPanelDeVer && ancha && (
              <Suspense fallback={null}>
                <BotonesDeVer areaId={areaId} />
              </Suspense>
            )}
            {conBotonesDeAuto && ancha && (
              <Suspense fallback={null}>
                <BotonesDeAuto areaId={areaId} />
              </Suspense>
            )}
            {conPanelDeViajes && ancha && (
              <Suspense fallback={null}>
                <BotonesDeViajes areaId={areaId} />
              </Suspense>
            )}
            <BotonCompartir areaId={areaId} />
            <MenuArea
              areaId={areaId}
              nombre={area.nombre}
              version={area.version}
              modulo={area.modulo}
              define={puedeDefinir}
              alCambiar={() => {
                areas.recargar();
                tableros.recargar();
                vista.recargar();
              }}
              antes={
                <>
                  {area.modulo === "finanzas" && <Link href={`/a/${areaId}/movimientos`}>Movimientos</Link>}
                  {area.modulo === "finanzas" && PAGINA_DE_TABLERO[nombreActual] && <Link href={`/a/${areaId}/finanzas/${PAGINA_DE_TABLERO[nombreActual]}`}>Administrar {nombreActual.toLowerCase()}</Link>}
                  {area.modulo === "finanzas" && <Link href={`/a/${areaId}?ver=mas`}>Más de Finanzas</Link>}
                  {area.modulo === "finanzas" && <Link href={`/a/${areaId}/finanzas/telefono`}>Pagos desde el teléfono</Link>}
                  <Link href={`/a/${areaId}/notas`}>Notas</Link>
                </>
              }
              organizar={
                <>
                  {actual && vista.datos && puedeDefinir && !editando && (
                    <button type="button" onClick={() => setEditando(true)}>
                      Editar tablero
                    </button>
                  )}
                  {puedeDefinir && (
                    <>
                      <Link href={`/a/${areaId}/colecciones`}>Colecciones</Link>
                      <button type="button" onClick={() => setCreando(true)}>
                        Nuevo tablero
                      </button>
                    </>
                  )}
                </>
              }
            />
          </div>
        )}
      </div>
      {finanzasDelEspacio && lista && lista.length > 0 && (
        <PestanasDeslizables etiqueta="Impuestos" clase="pestanas-dentro" actual={`${actual}|${lista.length}`}>
          {lista.map((t) => (
            <Link key={t.tablero} replace href={`/a/${areaId}/${t.tablero}`} aria-current={t.tablero === actual ? "page" : undefined}>
              {t.nombre}
            </Link>
          ))}
        </PestanasDeslizables>
      )}
      {area?.modulo === "deseados" && <PestanasDeDeseados areaId={areaId} actual="mi" />}
      {sinPermiso && <p className="pie aviso-permiso">No tienes permiso para editar los tableros de esta área. Pídeselo a quien administra el espacio.</p>}

      {sinArea ? (
        <div className="estado">
          <p className="estado-titulo">Esta área no existe o no tienes acceso a ella.</p>
          <Link href="/" className="boton enlace-boton">
            Ir al inicio
          </Link>
        </div>
      ) : falla ? (
        <ErrorCarga que="los tableros del área" error={falla} reintentar={tableros.recargar} />
      ) : !lista ? (
        <Cargando que="los tableros del área" />
      ) : lista.length === 0 && !tableroId ? (
        // sin tableros no hay dónde abrir un registro: la búsqueda lo abre igual, en su ficha
        <Registros recargar={tableros.recargar} escribe={nivel.escribe}>
        <div className="estado vacio-area">
          <p className="vacio-titulo">Esta área aún no tiene tableros.</p>
          <p>Un tablero es una pantalla de esta área: reúne en una rejilla los datos que quieres ver, como cifras, listas, gráficas y un calendario.</p>
          {puedeDefinir ? (
            <div className="acciones-estado">
              <button type="button" className="boton pri" onClick={() => setConLista(true)}>
                Empezar con una lista
              </button>
              <button type="button" className="boton" onClick={() => setCreando(true)}>
                Crear tablero en blanco
              </button>
            </div>
          ) : (
            <p>Quien administra el espacio puede armar los tableros de esta área.</p>
          )}
        </div>
        </Registros>
      ) : vista.error ? (
        <ErrorCarga que="el tablero" error={vista.error} reintentar={vista.recargar} />
      ) : !vista.datos ? (
        <Cargando que="el tablero" />
      ) : editando ? (
        // los bloques piden el contexto de registros aunque aquí no se pueda usar: están inertes
        <Registros recargar={vista.recargar} escribe={nivel.escribe}>
        <EditorTablero
          areaId={areaId}
          vista={vista.datos}
          colecciones={area?.colecciones ?? []}
          recargar={vista.recargar}
          abrirAnadir={editando === "anadir"}
          alSalir={() => setEditando(false)}
          alSinPermiso={() => {
            setSinPermiso(true);
            setEditando(false);
          }}
        />
        </Registros>
      ) : (
        <Registros recargar={vista.recargar} escribe={nivel.escribe}>
          {area?.modulo === "casa" && actual === lista?.[0]?.tablero && <PanelCasa areaId={areaId} alCambiar={vista.recargar} alFaltar={setSinPanel} />}
          {area?.modulo === "casa" && nombreActual === "Vencimientos y despensa" && <RepisaDeCaducidad areaId={areaId} alSaber={setConRepisa} />}
          {area?.modulo === "casa" && nombreActual === "Dinero de la casa" && <DineroDeCasa areaId={areaId} alSaber={setDineroVacio} />}
          {area?.modulo === "trabajo" && actual === lista?.[0]?.tablero && <PanelTrabajo areaId={areaId} alCambiar={() => { vista.recargar(); sinHoras.recargar(); }} alCambiarTableros={tableros.recargar} />}
          {area?.modulo === "trabajo" && nombreActual === "Horas y pago" && <PanelPagos areaId={areaId} />}
          {area?.modulo === "trabajo" && nombreActual === "Nómina" && <PanelNomina areaId={areaId} alCambiar={vista.recargar} />}
          {area?.modulo === "proyectos" && nombreActual === "Por etapas" && <PanelEtapas areaId={areaId} alCambiar={vista.recargar} alFaltar={setSinPanel} />}
          {area?.modulo === "proyectos" && actual === lista?.[0]?.tablero && <PanelProyectos areaId={areaId} alCambiar={vista.recargar} alSaber={setProySinTrabajo} alFaltar={setSinPanel} />}
          {area?.modulo === "deseados" && actual === lista?.[0]?.tablero && <PanelDeseados areaId={areaId} alCambiar={vista.recargar} />}
          {conPanelDeMascotas && !ancha && (
            <div className="m-botones-fila">
              <Suspense fallback={null}>
                <BotonesDeMascotas areaId={areaId} />
              </Suspense>
            </div>
          )}
          {conPanelDeVer && !ancha && (
            <div className="v-botones-fila">
              <Suspense fallback={null}>
                <BotonesDeVer areaId={areaId} />
              </Suspense>
            </div>
          )}
          {conPanelDeEstudio && estudioPropio === true && !ancha && (
            <div className="e-botones-fila">
              <Suspense fallback={null}>
                <BotonesDeEstudio areaId={areaId} />
              </Suspense>
            </div>
          )}
          {conBotonesDeAuto && !ancha && (
            <div className="auto-botones-fila">
              <Suspense fallback={null}>
                <BotonesDeAuto areaId={areaId} />
              </Suspense>
            </div>
          )}
          {conPanelDeViajes && !ancha && (
            <div className="vj-botones-fila">
              <Suspense fallback={null}>
                <BotonesDeViajes areaId={areaId} />
              </Suspense>
            </div>
          )}
          {conPanelDeViajes && (
            <Suspense fallback={<Cargando que="tus viajes" />}>
              <PanelViajes areaId={areaId} />
            </Suspense>
          )}
          {conBotonesDeAuto && (
            <Suspense fallback={<Cargando que="tus autos" />}>
              <PanelAuto areaId={areaId} />
            </Suspense>
          )}
          {conPanelDeMascotas && (
            <Suspense fallback={<Cargando que="tus mascotas" />}>
              <PanelMascotas areaId={areaId} />
            </Suspense>
          )}
          {conPanelDeEstudio && (
            <Suspense fallback={<Cargando que="tu estudio" />}>
              <PanelEstudio areaId={areaId} />
            </Suspense>
          )}
          {conPanelDeVer && (
            <Suspense fallback={<Cargando que="tus títulos" />}>
              <PanelVer areaId={areaId} />
            </Suspense>
          )}
          {!conPatrimonio && panelFinanzas}
          {area?.modulo === "impuestos" && actual === lista?.[0]?.tablero && <PanelImpuestos areaId={areaId} alCambiar={vista.recargar} />}
          {area?.modulo === "impuestos" && nombreActual === "Cotejo" && <Cotejo areaId={areaId} alCambiar={vista.recargar} alDeclaracion={() => { const d = lista?.find((t) => t.nombre === "Declaración"); if (d) irA(`/a/${areaId}/${d.tablero}`); }} />}
          {area?.modulo === "impuestos" && nombreActual === "Fechas y topes" && <FechasYTopes areaId={areaId} />}
          {area?.modulo === "impuestos" && nombreActual === "Declaración" && <Declaracion areaId={areaId} alCambiar={vista.recargar} />}
          <ProveedorDeFormas tablero={vista.datos.tablero} version={vista.datos.version} puedeDefinir={puedeDefinir} recargar={vista.recargar}>
            {area?.modulo === "finanzas" && sinInversiones(vista.datos) ? (
              <SinInversiones areaId={areaId} />
            ) : (area?.modulo === "proyectos" && actual === lista?.[0]?.tablero && proySinTrabajo) || (area?.modulo === "casa" && nombreActual === "Dinero de la casa" && dineroVacio) || (area?.modulo === "impuestos" && nombreActual === "Cotejo") || (conPanelDeViajes && sinLoDelPanelDeViajes(vista.datos).definicion.bloques.length === 0) || (area?.modulo === "auto" && actual === lista?.[0]?.tablero && sinAutoRestante(vista.datos)) || (conPanelDeMascotas && sinMascotasRestante(vista.datos)) || (conPanelDeVer && !(vista.datos.datos.ratos as { filas?: unknown[] } | undefined)?.filas?.length) ? null : (
              <ProveedorDeCalendarios accion={accionDeVista} tablero={vista.datos.tablero} abrirEn={conPanelDeViajes ? proximaSalida : null}>
                <Rejilla key={vista.datos.tablero} vista={conPanelDeViajes ? sinLoDelPanelDeViajes(vista.datos) : conPanelDeMascotas ? sinLoDelPanel(vista.datos, DEL_PANEL_DE_MASCOTAS) : conPanelDeEstudio && estudioPropio === true ? sinLoDelPanel(vista.datos, DEL_PANEL_DE_ESTUDIO) : area?.modulo === "auto" && actual === lista?.[0]?.tablero ? sinLoDelPanel(vista.datos) : area?.modulo === "casa" && actual === lista?.[0]?.tablero && !sinPanel ? sinLoDelPanelDeCasa(vista.datos) : area?.modulo === "casa" && nombreActual === "Vencimientos y despensa" && conRepisa ? sinLoDelPanelDeCasa(vista.datos, { "caduca-pronto": "Por caducar" }) : area?.modulo === "proyectos" && nombreActual === "Por etapas" && !sinPanel ? sinLoDelPanel(vista.datos, DEL_PANEL_DE_ETAPAS) : vista.datos} alAnadir={!puedeDefinir ? undefined : () => setEditando("anadir")} secciones={area?.modulo === "finanzas" && esTableroUnido(vista.datos.definicion) ? seccionesDeInversiones(areaId) : undefined} trasPatrimonio={conPatrimonio ? panelFinanzas : undefined} ocultos={area?.modulo === "proyectos" && actual === lista?.[0]?.tablero && !sinPanel ? DEL_PANEL_DE_PROYECTOS : undefined} colecciones={area?.colecciones} />
              </ProveedorDeCalendarios>
            )}
          </ProveedorDeFormas>
        </Registros>
      )}

      <EmpezarConLista
        areaId={areaId}
        abierto={conLista}
        alCerrar={() => setConLista(false)}
        alCrear={(id) => {
          setConLista(false);
          tableros.recargar();
          irA(`/a/${areaId}/${id}`);
        }}
      />
      {creando && (
        <CrearTablero
          areaId={areaId}
          alCerrar={() => setCreando(false)}
          alCrear={(id) => {
            setCreando(false);
            tableros.recargar();
            irA(`/a/${areaId}/${id}`);
          }}
        />
      )}
    </div>
  );
}

/** Lo que ya dice la portada de Auto: sus bloques no se repiten debajo. Lo demás del primer tablero sigue como lo dejó la persona. */
const DEL_PANEL_DE_AUTO = ["este-mes", "por-km", "km", "conceptos", "sigue", "cargas"];
const DEL_PANEL_DE_PROYECTOS = ["proximas", "atrasadas"];
const DEL_PANEL_DE_ETAPAS = ["etapas", "fichas"];
const sinLoDelPanel = (v: Vista, ids: string[] = DEL_PANEL_DE_AUTO): Vista => ({ ...v, definicion: { ...v.definicion, bloques: v.definicion.bloques.filter((b) => !ids.includes(b.id)) } });
/** Lo que ya dice el panel de Casa: sus bloques de fábrica (mismo título que traen) no se repiten debajo; si la persona los cambió, se quedan. */
const DEL_PANEL_DE_CASA: Record<string, string> = { toca: "Hoy te toca", quehaceres: "Quehaceres por urgencia", super: "Lista del súper", "te-toca": "Lo tuyo hoy", falta: "Falta en la despensa" };
const sinLoDelPanelDeCasa = (v: Vista, de: Record<string, string> = DEL_PANEL_DE_CASA): Vista => {
  const fuera = (b: { id: string; opciones?: unknown }) => (b.opciones as { titulo?: string } | undefined)?.titulo === de[b.id];
  const bloques = v.definicion.bloques.filter((b) => !fuera(b));
  const quitados = v.definicion.bloques.filter(fuera).map((b) => b.id);
  return { ...v, definicion: { ...v.definicion, bloques, orden_movil: (v.definicion.orden_movil ?? []).filter((x) => !quitados.includes(x)) } };
};
/** Lo que ya dice la portada de Viajes (sus viajes y lo que sigue): solo queda debajo el calendario del itinerario y lo que la persona añadió. */
const DEL_PANEL_DE_VIAJES = ["viajes", "sigue"];
const sinLoDelPanelDeViajes = (v: Vista): Vista => ({ ...v, definicion: { ...v.definicion, bloques: v.definicion.bloques.filter((b) => !DEL_PANEL_DE_VIAJES.includes(b.id)), orden_movil: (v.definicion.orden_movil ?? []).filter((x) => !DEL_PANEL_DE_VIAJES.includes(x)) } });
const sinAutoRestante = (v: Vista) => sinLoDelPanel(v).definicion.bloques.length === 0;
/** Lo que la portada de Estudio ya dice con sus cursos y su «Lo que viene». */
const DEL_PANEL_DE_ESTUDIO = ["pendientes", "proximas", "materias"];
const DEL_PANEL_DE_MASCOTAS = ["toca", "anio", "n", "lista", "comida", "pesos"];
const sinMascotasRestante = (v: Vista) => sinLoDelPanel(v, DEL_PANEL_DE_MASCOTAS).definicion.bloques.length === 0;

/** El tablero «Inversiones» de antes de juntarlo con rendimientos y retiro (uno editado que se quedó así), sin una sola posición. */
const sinInversiones = (v: Vista) => {
  const lista = v.datos["inv-lista"];
  return !esTableroUnido(v.definicion) && lista?.estado === "ok" && lista.tipo === "lista" && lista.total === 0;
};

const ESCRITORIO = "(min-width: 1101px)";
const useEscritorio = () => useSyncExternalStore(
  (avisar) => {
    const m = window.matchMedia(ESCRITORIO);
    m.addEventListener("change", avisar);
    return () => m.removeEventListener("change", avisar);
  },
  () => window.matchMedia(ESCRITORIO).matches,
  () => false,
);

/** Lo que abre Finanzas: el patrimonio neto y, si va enseguida, lo que tienes y debes. El plan y lo demás de la página van después. */
const PATRIMONIO = ["patrimonio", "desglose"];

/** Un aviso de Inicio puede pedir una tarjeta (?ver=por-confirmar): se deja a la vista mientras lo de arriba termina de cargar, sin pelear con quien ya se mueve. */
function llevarA(caja: HTMLElement | null, titulo: string) {
  const hoja = caja?.querySelector<HTMLElement>(`section[aria-label="${CSS.escape(titulo)}"]`);
  if (!hoja) return;
  hoja.tabIndex = -1;
  hoja.focus({ preventScroll: true });
  const hasta = performance.now() + 1500;
  let id = 0;
  const intentar = () => {
    hoja.scrollIntoView({ block: "center" });
    if (performance.now() < hasta) id = requestAnimationFrame(intentar);
  };
  const parar = () => {
    cancelAnimationFrame(id);
    for (const e of ["wheel", "touchstart", "keydown", "pointerdown"]) removeEventListener(e, parar);
  };
  for (const e of ["wheel", "touchstart", "keydown", "pointerdown"]) addEventListener(e, parar, { passive: true });
  intentar();
  return parar;
}

/** `ocultos`: bloques que el panel de la página ya dice; siguen en el tablero (otros bloques leen sus datos) pero no se pintan. */
export function Rejilla({ vista, alAnadir, secciones = [], trasPatrimonio, ocultos = [], colecciones = [] }: { vista: Vista; alAnadir?: () => void; secciones?: Seccion[]; trasPatrimonio?: ReactNode; ocultos?: string[]; colecciones?: { coleccion: string; nombre: string }[] }) {
  const { bloques, orden_movil: orden = [] } = vista.definicion;
  const [abierto, setAbierto] = useState(false);
  const escritorio = useEscritorio();
  const caja = useRef<HTMLDivElement>(null);
  const pedido = new URLSearchParams(useSearch()).get("ver");
  // «Más de tu dinero» no es un bloque: es la hoja con los accesos de Finanzas
  const tituloPedido = pedido === "mas" ? "Más de tu dinero" : (bloques.find((b) => b.id === pedido)?.opciones.titulo as string | undefined);
  useEffect(() => (tituloPedido ? llevarA(caja.current, tituloPedido) : undefined), [tituloPedido]);
  if (!bloques.length) {
    return (
      <div className="estado vacio-area">
        <p className="vacio-titulo">Este tablero aún no tiene bloques.</p>
        <p>Los bloques son las piezas que lo llenan: cifras, listas, gráficas y un calendario.</p>
        {alAnadir && (
          <button type="button" className="boton pri" onClick={alAnadir}>
            Añadir el primer bloque
          </button>
        )}
      </div>
    );
  }
  const hayPlegados = bloques.some((b) => b.plegado);
  const juntaPatrimonio = sePuedeJuntar(vista.datos.patrimonio as Ok<"cifra"> | undefined, vista.datos.desglose as Ok<"tira"> | undefined, vista.datos.partes as Ok<"lista"> | undefined) && ["patrimonio", "desglose", "partes"].every((id) => bloques.some((b) => b.id === id));
  // las piezas de la rejilla, en el orden de una lista de ids: cada sección pone su título y, si está vacía, su frase en lugar de sus bloques
  const piezas = (idsEnOrden: string[]) => {
    const vistas = new Set<string>();
    const salida: { clave: string; bloque?: BloqueDef; seccion?: Seccion; que?: "titulo" | "vacio" | "panel" | "portada" }[] = [];
    for (const id of idsEnOrden) {
      const bloque = bloques.find((b) => b.id === id);
      if (!bloque || ocultos.includes(id)) continue;
      // patrimonio, su desglose y «De qué se compone» se dibujan juntos; si alguno cambió de forma, cada uno sale como siempre
      if (juntaPatrimonio && (id === "desglose" || id === "partes")) continue;
      if (juntaPatrimonio && id === "patrimonio") {
        salida.push({ clave: id, que: "portada" });
        continue;
      }
      // un bloque de barras que sale de un resumen y no tiene ni una barra no tiene qué decir: no se dibuja
      const d = vista.datos[id];
      if (d?.estado === "ok" && d.tipo === "barras" && d.barras.length === 0 && (bloque.opciones as { resumen?: unknown }).resumen) continue;
      const s = secciones.find((x) => id.startsWith(x.prefijo));
      if (!s) {
        salida.push({ clave: id, bloque });
        continue;
      }
      const vacia = s.vacia(vista.datos);
      if (!vistas.has(s.prefijo)) {
        vistas.add(s.prefijo);
        if (s.titulo && !(vacia && s.vacio === null)) salida.push({ clave: `titulo-${s.prefijo}`, seccion: s, que: "titulo" });
        if (vacia && s.vacio) salida.push({ clave: `vacio-${s.prefijo}`, seccion: s, que: "vacio" });
      }
      if (!vacia) salida.push({ clave: id, bloque });
      else if (s.conservar?.includes(id)) salida.push({ clave: id, bloque: { ...bloque, plegado: false } });
    }
    if (trasPatrimonio) {
      const i = salida.findIndex((p) => p.clave === PATRIMONIO[0]);
      salida.splice(i + (salida[i + 1]?.clave === PATRIMONIO[1] ? 2 : 1), 0, { clave: "panel", que: "panel" });
    }
    return salida;
  };
  const todas = piezas(bloques.map((b) => b.id));
  // lo que ya cargó y no tiene nada que mostrar se junta al final en una sola hoja, no ocupa un lugar de la rejilla
  const vacios = todas.flatMap((p) => {
    const v = p.bloque && !p.bloque.plegado ? vacioDe(p.bloque, vista.datos[p.bloque.id]) : null;
    return v ? [{ clave: p.clave, ...v }] : [];
  });
  const sinDatos = new Set(vacios.map((v) => v.clave));
  const sinOrdenar = todas.filter((p) => !sinDatos.has(p.clave));
  // en escritorio, un bloque ligero no comparte fila con uno alto; solo cambia cómo se presenta, no lo guardado ni el orden en el teléfono
  const colocado = escritorio
    ? acomodar(sinOrdenar.map((p) => ({ ancho: p.que ? 12 : p.bloque!.ancho, peso: p.que ? "fijo" : p.bloque!.plegado ? "fijo" : pesoDe((p.bloque!.opciones as { foco?: boolean }).foco === true, vista.datos[p.bloque!.id]) })))
    : null;
  const enPantalla = colocado ? colocado.orden.map((i) => sinOrdenar[i]!) : sinOrdenar;
  const lugarMovil = new Map(piezas([...orden, ...bloques.map((b) => b.id).filter((id) => !orden.includes(id))]).map((p, i) => [p.clave, i]));
  const anchos = colocado?.anchos ?? [];
  return (
    <div ref={caja} className={`rejilla rejilla-area${hayPlegados && !abierto ? " cerrada" : ""}`}>
      {enPantalla.map((p, i) => {
        const ordenMovil = lugarMovil.get(p.clave) ?? i;
        if (p.que === "panel") return <div key={p.clave} className="panel-en-rejilla" style={{ "--ancho": 12, "--orden-movil": ordenMovil } as CSSProperties}>{trasPatrimonio}</div>;
        if (p.que === "portada") return <PortadaDelDinero key={p.clave} patrimonio={vista.datos.patrimonio as Ok<"cifra">} desglose={vista.datos.desglose as Ok<"tira">} partes={vista.datos.partes as Ok<"lista">} estilo={{ "--ancho": 12, "--orden-movil": ordenMovil } as CSSProperties} />;
        if (p.que === "titulo") return <h2 key={p.clave} className="titulo-seccion" style={{ "--ancho": 12, "--orden-movil": ordenMovil } as CSSProperties}>{p.seccion!.titulo}</h2>;
        if (p.que === "vacio") return <div key={p.clave} style={{ "--ancho": 12, "--orden-movil": ordenMovil } as CSSProperties}>{p.seccion!.vacio}</div>;
        const b = escritorio ? { ...p.bloque!, ancho: anchos[i]! } : p.bloque!;
        const datos = vista.datos[b.id] ?? { estado: "error" as const, mensaje: "El servidor no devolvió datos para este bloque." };
        return <Bloque key={`${vista.tablero}-${b.id}`} def={b} datos={datos} indice={i} ordenMovil={ordenMovil} tablero={{ defs: bloques, datos: vista.datos }} />;
      })}
      {vacios.length > 0 && (
        <section className="hoja sin-datos" style={{ "--ancho": 12, "--orden-movil": 999 } as CSSProperties} aria-label="Todavía sin datos">
          <h2>Todavía sin datos</h2>
          {enPantalla.length === 0 && <p className="gris">Aquí aparecerá lo que vayas anotando. Empieza por cualquiera de estas.</p>}
          <ul>
            {vacios.map((v) => (
              <li key={v.clave}>
                <b>{v.titulo}</b>
                <span className="gris">{v.texto}</span>
                {/* un bloque que lee un resumen («Cuentas») no trae su colección: se busca la que se llama igual */}
                {(() => { const id = v.coleccion || colecciones.find((c) => c.nombre.toLowerCase() === v.titulo.toLowerCase())?.coleccion; return id ? <BotonAnadir coleccion={id} /> : null; })()}
              </li>
            ))}
          </ul>
        </section>
      )}
      {hayPlegados && (
        <div className="mas-bloques">
          <button type="button" className="boton" aria-expanded={abierto} onClick={() => setAbierto((a) => !a)}>
            {abierto ? "Menos gráficas" : "Más gráficas"}
          </button>
        </div>
      )}
    </div>
  );
}

/** Los tableros del área como pestañas. */
function Pestanas({ areaId, lista, actual, otras = [] }: { areaId: string; lista: Resumen[]; actual: string | undefined; otras?: { area: string; nombre: string }[] }) {
  return (
    <PestanasDeslizables etiqueta="Tableros" clase="pestanas" actual={`${actual}|${lista.length}`}>
      {lista.map((t) => (
        <Link key={t.tablero} replace href={`/a/${areaId}/${t.tablero}`} aria-current={t.tablero === actual ? "page" : undefined}>
          {t.nombre}
        </Link>
      ))}
      {otras.map((o) => (
        <Link key={o.area} href={`/a/${o.area}`} aria-current={o.area === actual ? "page" : undefined}>
          {otras.length > 1 ? o.nombre : "Impuestos"}
        </Link>
      ))}
    </PestanasDeslizables>
  );
}
