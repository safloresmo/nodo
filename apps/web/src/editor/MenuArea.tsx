import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { DialogoCompartir } from "../compartir/Compartir.tsx";
import { MoverArea, useDestinos } from "../compartir/MoverArea.tsx";
import { useAreas } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo } from "../ui/Campo.tsx";
import { Confirmar, Dialogo } from "../ui/Dialogo.tsx";
import { ArchivadosDelArea } from "../extensiones/Archivados.tsx";
import { GuardarPlantilla } from "../extensiones/GuardarPlantilla.tsx";
import { Renglones } from "../integraciones/Actividad.tsx";
import "./editor.css";

/** El menú de tres puntos de la cabecera de un área: lo de administrar (notas, tablero, colecciones, compartir, renombrar, archivar) fuera de la vista. `antes` son los renglones que pone la página. */
export function MenuArea({ areaId, nombre, version, modulo, define, antes, organizar, alCambiar }: { areaId: string; nombre: string; version: number; modulo: string; define: boolean; /** Lo diario: las acciones del área y las notas. */ antes?: ReactNode; /** Lo de organizar que pone la página: colecciones y tableros. */ organizar?: ReactNode; alCambiar: () => void }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [, irA] = useLocation();
  const avisar = useAviso();
  const { recargar, areas } = useAreas();
  const administra = areas.find((a) => a.area === areaId)?.administras === true;
  const [dlg, setDlg] = useState<"nombre" | "archivar" | "mover" | "compartir" | "plantilla" | "archivados" | "cambios" | null>(null);
  const hayDestinos = useDestinos(areaId).length > 0;
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [nuevo, setNuevo] = useState(nombre);
  const [movil, setMovil] = useState(() => matchMedia("(max-width: 700px)").matches);
  const [hoja, setHoja] = useState(false);

  useEffect(() => {
    const m = matchMedia("(max-width: 700px)");
    const cambia = () => setMovil(m.matches);
    m.addEventListener("change", cambia);
    return () => m.removeEventListener("change", cambia);
  }, []);

  // el menú nativo no se cierra solo al pulsar fuera
  useEffect(() => {
    const fuera = (e: Event) => {
      if (menu.current?.open && !movil && !menu.current.contains(e.target as Node)) menu.current.open = false;
    };
    document.addEventListener("pointerdown", fuera);
    return () => document.removeEventListener("pointerdown", fuera);
  }, [movil]);

  // el <details> sigue marcando si el menú está abierto, también cuando se muestra como hoja
  useEffect(() => {
    if (menu.current) menu.current.open = movil ? hoja : menu.current.open;
  }, [hoja, movil]);

  const cerrarMenu = () => {
    setHoja(false);
    if (menu.current) menu.current.open = false;
  };

  const abrir = (que: NonNullable<typeof dlg>) => {
    cerrarMenu();
    setError(null);
    setNuevo(nombre);
    setDlg(que);
  };

  async function renombrar(ev: FormEvent) {
    ev.preventDefault();
    if (!nuevo.trim()) return setError("Escribe un nombre.");
    setOcupado(true);
    try {
      await accion("nucleo.cambiar_area", { area: areaId, nombre: nuevo.trim(), version, motivo: "renombrada desde la web" });
      recargar();
      alCambiar();
      avisar(`El área ahora se llama «${nuevo.trim()}».`);
      setDlg(null);
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo renombrar el área.");
    }
    setOcupado(false);
  }

  /** Pone al día los tableros de la plantilla del área; los que se editaron se conservan y el nuevo se añade aparte. */
  async function ponerAlDia() {
    cerrarMenu();
    try {
      // proyectos suma sus campos nuevos y luego sigue con los tableros de la plantilla
      if (modulo === "proyectos") await accion("proyectos.actualizar_proyectos", { area: areaId, motivo: "área puesta al día desde la web" });
      // casa suma sus campos nuevos (el precio del súper) y luego sigue con los tableros de la plantilla
      if (modulo === "casa") await accion("casa.actualizar_casa", { area: areaId, motivo: "área puesta al día desde la web" });
      const propia = ({ salud: "salud.actualizar_salud", finanzas: "finanzas.actualizar_area", trabajo: "trabajo.actualizar_trabajo", impuestos: "impuestos.actualizar_impuestos", auto: "auto.actualizar_auto" } as Record<string, string>)[modulo];
      const r = propia
        ? await accion<{ tableros_cambiados?: string[]; reemplazados?: string[]; anadidos?: string[] }>(propia, { area: areaId, motivo: "tableros puestos al día desde la web" })
        : await accion<{ tableros_cambiados?: string[]; reemplazados?: string[]; anadidos?: string[] }>("nucleo.actualizar_tableros_de_plantilla", { area: areaId, motivo: "tableros puestos al día desde la web" });
      const cambios = r.reemplazados || r.anadidos ? (r.reemplazados?.length ?? 0) + (r.anadidos?.length ?? 0) : (r.tableros_cambiados ?? []).length;
      alCambiar();
      avisar(cambios ? `Se pusieron al día ${cambios} ${cambios === 1 ? "tablero" : "tableros"}. Los que habías editado quedan como están y el nuevo se añade aparte.` : "Los tableros ya estaban al día.");
    } catch (e) {
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudieron poner al día los tableros.");
    }
  }

  async function archivar() {
    setOcupado(true);
    try {
      await accion("nucleo.archivar_area", { area: areaId, version, motivo: "archivada desde la web" });
      setDlg(null);
      recargar();
      avisar(`Se archivó «${nombre}». Nada se borró.`);
      irA("/");
    } catch (e) {
      setDlg(null);
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo archivar el área.");
    }
    setOcupado(false);
  }

  const renglones = (
    <>
      {antes}
      <hr />
      {organizar}
      {administra && (
        <button type="button" onClick={() => abrir("compartir")}>
          Compartir
        </button>
      )}
      <button type="button" onClick={() => abrir("plantilla")}>
        Guardar como plantilla
      </button>
      {define && modulo !== "libre" && (
        <button type="button" onClick={() => void ponerAlDia()}>
          Poner al día los tableros
        </button>
      )}
      {define && (
        <>
          <button type="button" onClick={() => abrir("archivados")}>
            Archivados
          </button>
          <button type="button" onClick={() => abrir("cambios")}>
            Cambios de estructura
          </button>
          <button type="button" onClick={() => abrir("nombre")}>
            Renombrar
          </button>
          {hayDestinos && (
            <button type="button" onClick={() => abrir("mover")}>
              Mover a otro espacio
            </button>
          )}
          <hr />
          <button type="button" className="peligro" onClick={() => abrir("archivar")}>
            Archivar
          </button>
        </>
      )}
    </>
  );

  return (
    <>
      <details className="menu-area" ref={menu} onKeyDown={(e) => e.key === "Escape" && menu.current && ((menu.current.open = false), menu.current.querySelector("summary")?.focus())}>
        <summary className="puntos" aria-label="Más opciones del área" onClick={movil ? (e) => (e.preventDefault(), setHoja((h) => !h)) : undefined}>
          <span aria-hidden="true">⋯</span>
        </summary>
        {!movil && (
          <div className="menu-area-lista" onClick={(e) => (e.target as HTMLElement).closest("a, button") && cerrarMenu()}>
            {renglones}
          </div>
        )}
      </details>
      {movil && (
        <Dialogo abierto={hoja} onCerrar={cerrarMenu} titulo={nombre} clase="hoja-menu">
          <div className="menu-area-lista" onClick={(e) => (e.target as HTMLElement).closest("a, button") && cerrarMenu()}>
            {renglones}
          </div>
        </Dialogo>
      )}
      <DialogoCompartir areaId={areaId} abierto={dlg === "compartir"} onCerrar={() => setDlg(null)} />
      <MoverArea areaId={areaId} abierto={dlg === "mover"} onCerrar={() => setDlg(null)} />
      <GuardarPlantilla areaId={areaId} abierto={dlg === "plantilla"} onCerrar={() => setDlg(null)} />
      <ArchivadosDelArea areaId={areaId} abierto={dlg === "archivados"} onCerrar={() => setDlg(null)} alCambiar={alCambiar} />
      <Dialogo abierto={dlg === "cambios"} onCerrar={() => setDlg(null)} titulo="Cambios de estructura" clase="ficha-ancha">
        <p>Lo que se creó, cambió o archivó en las colecciones, los tableros y el área, por ti o por un agente.</p>
        <Renglones area={areaId} />
        <div className="acciones">
          <button type="button" className="boton pri" onClick={() => setDlg(null)}>
            Cerrar
          </button>
        </div>
      </Dialogo>
      <Dialogo abierto={dlg === "nombre"} onCerrar={() => setDlg(null)} titulo="Renombrar el área">
        <form onSubmit={renombrar} noValidate>
          <Campo etiqueta="Nombre" value={nuevo} onChange={(e) => setNuevo(e.target.value)} maxLength={100} autoComplete="off" autoFocus error={error} />
          <div className="acciones">
            <button type="button" className="boton" onClick={() => setDlg(null)}>
              Cancelar
            </button>
            <button type="submit" className="boton pri" disabled={ocupado}>
              Guardar
            </button>
          </div>
        </form>
      </Dialogo>
      <Confirmar abierto={dlg === "archivar"} titulo="¿Archivar esta área?" texto={`«${nombre}» deja de aparecer en tus áreas. Nada se borra: sus colecciones, tableros y registros se conservan. Podrás restaurarla o eliminarla desde Espacios.`} accion="Archivar área" ocupado={ocupado} onCerrar={() => setDlg(null)} onConfirmar={archivar} />
    </>
  );
}
