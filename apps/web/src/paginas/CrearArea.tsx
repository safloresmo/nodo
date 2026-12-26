import { type FormEvent, useEffect, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { type Espacio, acentoDe, useAreas } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { PrevistaDeArchivo, SelectorDeArchivo, useEnsayo } from "../extensiones/DesdeArchivo.tsx";
import { type PlantillaDeArchivo, recordarPlantilla, useInstaladas } from "../extensiones/plantilla.ts";
import "../extensiones/extensiones.css";
import { VistaPrevia, ordenadas, usePlantillas } from "./Plantillas.tsx";

const puedeCrear = (e: Espacio) => e.tipo === "personal" || e.rol !== "miembro";
const BLANCO = "blanco";
const ARCHIVO = "__archivo";
const RECETARIO = "__recetario";
export const PLANTILLA_ARCHIVO = ARCHIVO;

interface Creada {
  area: string;
  version?: number;
  ejemplos?: number;
}

/** Elegir una plantilla (o empezar en blanco), ver lo que trae y crear el área; sin `espacio` fijo, ofrece los espacios donde se puede. */
export function CrearArea({ abierto, onCerrar, espacioFijo, alCrear, plantilla: inicial }: { abierto: boolean; onCerrar: () => void; espacioFijo?: string; alCrear?: (area: string) => void; plantilla?: string }) {
  const { espacios, areas, recargar } = useAreas();
  // el Recetario es uno por persona: con el área ya agregada no se ofrece otra vez
  const hayRecetario = areas.some((a) => a.modulo === "recetario");
  const avisar = useAviso();
  const lista = usePlantillas(abierto);
  const opciones = espacios.filter(puedeCrear);
  const [nombre, setNombre] = useState("");
  const [escrito, setEscrito] = useState(false);
  const [elegida, setElegida] = useState(inicial ?? BLANCO);
  const [ejemplos, setEjemplos] = useState(false);
  const [elegido, setElegido] = useState("");
  const instaladas = useInstaladas();
  const [delArchivo, setDelArchivo] = useState<PlantillaDeArchivo | null>(null);
  const [conRegistros, setConRegistros] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    if (abierto) setElegida(inicial ?? BLANCO);
  }, [abierto, inicial]);

  const plantillas = ordenadas(lista.datos?.plantillas ?? []);
  const p = plantillas.find((x) => x.plantilla === elegida);
  const espacio = espacioFijo ?? (elegido || opciones.find((e) => e.tipo === "personal")?.espacio || opciones[0]?.espacio);
  // mientras no escribas un nombre propio, el área se llama como la plantilla
  const esArchivo = elegida === ARCHIVO || elegida.startsWith("archivo:");
  const cargada = elegida === ARCHIVO ? delArchivo : (instaladas.find((x) => `archivo:${x.id}` === elegida) ?? null);
  const ensayo = useEnsayo(esArchivo ? cargada : null, espacio, conRegistros);
  const esRecetario = elegida === RECETARIO;
  const nombreFinal = escrito ? nombre : esRecetario ? "Recetario" : (cargada?.nombre ?? (p && p.plantilla !== BLANCO ? p.nombre : nombre));

  function elegir(id: string) {
    setElegida(id);
    setEjemplos(false);
    setConRegistros(false);
  }

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!espacio || (esArchivo && ensayo?.estado !== "ok")) return;
    setOcupado(true);
    setError(null);
    try {
      const comun = { espacio, nombre: nombreFinal.trim(), motivo: "creada desde la web" };
      const r = esRecetario
        ? await accion<Creada>("recetario.agregar_recetario", { espacio, nombre: nombreFinal.trim() })
        : esArchivo
        ? await accion<Creada>("nucleo.armar_area", { ...comun, definicion: cargada!.definicion, con_registros: conRegistros, motivo: "instalada desde un archivo, desde la web" })
        : p?.via
          ? await accion<Creada>(p.via, comun)
          : await accion<Creada>("nucleo.crear_area_desde_plantilla", { ...comun, plantilla: elegida, ejemplos: ejemplos && (p?.ejemplos ?? 0) > 0 });
      await recargar();
      setNombre("");
      setEscrito(false);
      setEjemplos(false);
      setConRegistros(false);
      if (cargada) recordarPlantilla(cargada);
      setDelArchivo(null);
      setElegida(BLANCO);
      onCerrar();
      if (elegida !== BLANCO) {
        const deshacer = r.version ? () => void accion("nucleo.archivar_area", { area: r.area, version: r.version, motivo: "creación deshecha desde la web" }).then(recargar, () => {}) : undefined;
        avisar(r.ejemplos ? `Se creó «${nombreFinal.trim()}» con ${esArchivo ? "los registros del archivo" : "datos de ejemplo"}` : `Se creó «${nombreFinal.trim()}»`, deshacer);
      }
      alCrear?.(r.area);
    } catch (err) {
      setError(err instanceof ErrorDeAccion ? err.message : "No se pudo crear el área.");
    }
    setOcupado(false);
  }

  return (
    <Dialogo abierto={abierto} onCerrar={onCerrar} titulo="Nueva área" clase="ficha-plantillas">
      <form onSubmit={enviar} noValidate>
        <Campo etiqueta="Nombre" value={nombreFinal} onChange={(e) => (setNombre(e.target.value), setEscrito(true))} maxLength={80} required autoFocus />
        {lista.error ? (
          <p className="gris">No se pudieron cargar las plantillas, pero puedes crear un área en blanco.</p>
        ) : !lista.datos ? (
          <p className="gris" role="status">
            Cargando plantillas…
          </p>
        ) : (
          <fieldset className="elige-plantilla">
            <legend>Con qué empezar</legend>
            <ul className="rejilla-plantillas">
              {plantillas.map((x) => (
                <li key={x.plantilla} data-area={acentoDe(x.modulo)}>
                  <label className="opcion-plantilla">
                    <input type="radio" name="plantilla" value={x.plantilla} checked={elegida === x.plantilla} onChange={() => elegir(x.plantilla)} />
                    <span>{x.nombre}</span>
                  </label>
                </li>
              ))}
              <li className="plantilla-doble">
                <label className="opcion-plantilla">
                  <input type="radio" name="plantilla" value={ARCHIVO} checked={elegida === ARCHIVO} onChange={() => elegir(ARCHIVO)} />
                  <span>Desde un archivo</span>
                </label>
              </li>
              {!hayRecetario && (
                <li className="plantilla-doble">
                  <label className="opcion-plantilla">
                    <input type="radio" name="plantilla" value={RECETARIO} checked={esRecetario} onChange={() => elegir(RECETARIO)} />
                    <span>Recetario (público)</span>
                  </label>
                </li>
              )}
              {instaladas.map((x) => (
                <li key={x.id}>
                  <label className="opcion-plantilla">
                    <input type="radio" name="plantilla" value={`archivo:${x.id}`} checked={elegida === `archivo:${x.id}`} onChange={() => elegir(`archivo:${x.id}`)} />
                    <span>{x.nombre}</span>
                  </label>
                </li>
              ))}
            </ul>
            {esRecetario && (
              <section className="vista-previa" aria-label="Lo que es el Recetario">
                <p>Es un recetario compartido con todas las cuentas que lo agreguen: ves sus recetas y ellas ven las tuyas. Tu nombre de perfil se verá como autor de lo que subas.</p>
              </section>
            )}
            {elegida === ARCHIVO && <SelectorDeArchivo alLeer={(x) => (setDelArchivo(x), setEscrito(false))} />}
            {esArchivo && cargada && <PrevistaDeArchivo p={cargada} ensayo={ensayo} />}
            {esArchivo && cargada && cargada.registros > 0 && (
              <label className="con-ejemplos">
                <input type="checkbox" checked={conRegistros} onChange={(e) => setConRegistros(e.target.checked)} />
                <span>
                  Incluir los {cargada.registros} registros del archivo
                  <small>Sin esto, el área nace vacía. Los registros se crean juntos y se pueden deshacer de una vez.</small>
                </span>
              </label>
            )}
            {p && <VistaPrevia p={p} />}
            {p && p.ejemplos > 0 && !p.via && (
              <label className="con-ejemplos">
                <input type="checkbox" checked={ejemplos} onChange={(e) => setEjemplos(e.target.checked)} />
                <span>
                  Añadir datos de ejemplo
                  <small>{p.ejemplos} registros marcados con «(ejemplo)», para ver cómo se llena. Se quitan juntos cuando quieras.</small>
                </span>
              </label>
            )}
          </fieldset>
        )}
        {!espacioFijo && opciones.length > 1 && (
          <Selector etiqueta="Espacio" value={espacio ?? ""} onChange={(e) => setElegido(e.target.value)}>
            {opciones.map((o) => (
              <option key={o.espacio} value={o.espacio}>
                {o.tipo === "personal" ? `${o.nombre} (personal)` : o.nombre}
              </option>
            ))}
          </Selector>
        )}
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
        <div className="acciones">
          <button type="button" className="boton" onClick={onCerrar}>
            Cancelar
          </button>
          <button type="submit" className="boton pri" disabled={ocupado || !nombreFinal.trim() || !espacio || (esArchivo && ensayo?.estado !== "ok")}>
            {esRecetario ? "Agregar" : "Crear área"}
          </button>
        </div>
      </form>
    </Dialogo>
  );
}
