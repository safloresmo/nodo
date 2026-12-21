import { useEffect, useState } from "react";
import { Atras } from "../ui/Atras.tsx";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { Confirmar } from "../ui/Dialogo.tsx";
import { Cargable, Vacio } from "../ui/Estados.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { EditarLlave } from "./EditarLlave.tsx";
import { AccionesDeLlave, ESTADO_LLAVE, type Llave, fechaHora, quienEntra } from "./Llaves.tsx";
import "../paginas/paginas.css";
import "./integraciones.css";

interface Renglon {
  renglon: string;
  area: string | null;
  accion: string;
  tipo: string;
  motivo: string;
  lote: string | null;
  deshace: string | null;
  cuando: string;
  autor: { persona: string | null; llave: string | null };
}
interface Pagina {
  renglones: Renglon[];
  siguiente: string | null;
}

const DEFINICION = ["collection", "dashboard", "area"];
const COSA: Record<string, string> = { collection: "Colección", dashboard: "Tablero", area: "Área" };
const HECHO: Record<string, string> = { create: "creada", update: "cambiada", archive: "archivada", restore: "restaurada" };
/** Lo que un renglón de definición dice de sí: «Colección creada», «Tablero archivado»… */
const queHizo = (r: Renglon): string | null => {
  if (r.tipo === "key") return { update: "Llave cambiada", rotate: "Secreto rotado", delete: "Llave eliminada" }[r.accion] ?? r.accion;
  if (r.tipo === "key_space") return r.accion === "grant" ? "Permiso de crear áreas dado" : "Permiso de crear áreas quitado";
  if (!DEFINICION.includes(r.tipo)) return null;
  const h = HECHO[r.accion] ?? r.accion;
  return `${COSA[r.tipo]} ${r.tipo === "dashboard" ? h.replace(/a$/, "o") : h}`;
};

/** Lo que hizo una llave (o lo que cambió la estructura de un área), del más nuevo al más viejo; cada alta o cambio se puede deshacer. */
export function Renglones({ llave, area, objetivo }: { llave?: string; area?: string; /** Los cambios que se le hicieron a esa llave, no lo que ella hizo. */ objetivo?: string }) {
  const { areas } = useAreas();
  const avisar = useAviso();
  const filtro = llave ? { llave } : objetivo ? { objetivo } : { area };
  const primera = useAccion<Pagina>("nucleo.ver_libro", filtro);
  const [extra, setExtra] = useState<Renglon[]>([]);
  const [siguiente, setSiguiente] = useState<string | null | undefined>(undefined);
  const [deshechos, setDeshechos] = useState<Set<string>>(new Set());
  const [confirmando, setConfirmando] = useState<Renglon | null>(null);
  const [confirmandoCarga, setConfirmandoCarga] = useState<Renglon | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    setExtra([]);
    setSiguiente(undefined);
  }, [primera.datos]);

  async function masViejos() {
    setOcupado(true);
    try {
      const p = await accion<Pagina>("nucleo.ver_libro", { ...filtro, siguiente: siguiente ?? primera.datos?.siguiente });
      setExtra((x) => [...x, ...p.renglones]);
      setSiguiente(p.siguiente);
    } catch (err) {
      avisar(err instanceof ErrorDeAccion ? err.message : "No se pudo cargar más.");
    }
    setOcupado(false);
  }

  async function deshacer(r: Renglon) {
    setConfirmando(null);
    setOcupado(true);
    try {
      await accion("nucleo.deshacer", { renglon: r.renglon, motivo: "deshecho desde la web" });
      setDeshechos((s) => new Set(s).add(r.renglon));
      primera.recargar();
      avisar("Cambio deshecho");
    } catch (err) {
      avisar(err instanceof ErrorDeAccion ? err.message : "No se pudo deshacer.");
    }
    setOcupado(false);
  }

  /** Archiva todas las altas del lote del renglón: todo o nada. */
  async function deshacerCarga(r: Renglon) {
    setConfirmandoCarga(null);
    setOcupado(true);
    try {
      const { deshechos } = await accion<{ deshechos: number }>("nucleo.deshacer_carga", { lote: r.lote, motivo: "carga deshecha desde la web" });
      primera.recargar();
      avisar(r.tipo === "record" ? `Carga deshecha: ${deshechos} ${deshechos === 1 ? "registro archivado" : "registros archivados"}` : `Deshecho: ${deshechos} ${deshechos === 1 ? "pieza archivada" : "piezas archivadas"}`);
    } catch (err) {
      avisar(err instanceof ErrorDeAccion ? err.message : "No se pudo deshacer la carga.");
    }
    setOcupado(false);
  }

  return (
    <Cargable lectura={primera} que="lo que hizo">
      {(p) => {
        // el libro de un área trae también registros: aquí solo cuenta la estructura
        const todos = [...p.renglones, ...extra].filter((r) => llave || objetivo || DEFINICION.includes(r.tipo));
        const yaDeshechos = new Set([...deshechos, ...todos.flatMap((r) => (r.deshace ? [r.deshace] : []))]);
        const hay = siguiente === undefined ? p.siguiente : siguiente;
        if (todos.length === 0 && !hay) return <Vacio titulo={llave ? "Esta llave aún no ha hecho nada" : objetivo ? "Esta llave no se ha cambiado desde que se creó" : "Nadie ha cambiado la estructura de esta área"} />;
        return (
          <>
            {todos.length === 0 && <p className="gris">Entre los cambios más recientes no hay ninguno de estructura. Busca en los más antiguos.</p>}
            <ul className="filas">
              {todos.map((r) => (
                <li key={r.renglon} className="fila fila-miembro">
                  <div className="crece">
                    <div>{r.motivo}</div>
                    <div className="gris detalle">
                      {queHizo(r) ?? r.accion.replace("nucleo.", "")}
                      {r.autor.llave ? ` · con «${r.autor.llave}»` : ""}{r.area ? ` · ${areas.find((a) => a.area === r.area)?.nombre ?? "área"}` : ""} · {fechaHora(r.cuando)}
                      {r.deshace ? " · deshizo un cambio" : ""}
                      {yaDeshechos.has(r.renglon) ? " · deshecho" : ""}
                    </div>
                  </div>
                  {(r.tipo === "record" || DEFINICION.includes(r.tipo)) && !r.deshace && !yaDeshechos.has(r.renglon) && (
                    <div className="acciones-fila">
                      {r.lote && r.accion === "create" && (
                        <button type="button" className="boton" disabled={ocupado} onClick={() => setConfirmandoCarga(r)}>
                          {r.tipo === "record" ? "Deshacer toda la carga" : "Deshacer todo lo armado"}
                        </button>
                      )}
                      <button type="button" className="boton" disabled={ocupado} onClick={() => setConfirmando(r)}>
                        Deshacer
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {hay && (
              <div className="pie-hoja">
                <button type="button" className="boton" disabled={ocupado} onClick={masViejos}>
                  Ver más antiguos
                </button>
              </div>
            )}
            <Confirmar
              abierto={!!confirmando}
              titulo="Deshacer cambio"
              texto={confirmando && confirmando.tipo !== "record" ? "Solo procede si no se ha cambiado después de este renglón. Crear se deshace archivando; cambiar, volviendo a lo de antes. Queda un renglón nuevo en el libro con tu nombre." : "Solo procede si el registro sigue como lo dejó este cambio. Queda un renglón nuevo en el libro con tu nombre."}
              accion="Deshacer"
              ocupado={ocupado}
              onCerrar={() => setConfirmando(null)}
              onConfirmar={() => confirmando && void deshacer(confirmando)}
            />
            <Confirmar
              abierto={!!confirmandoCarga}
              titulo="Deshacer toda la carga"
              texto={confirmandoCarga && confirmandoCarga.tipo !== "record" ? "Archiva todo lo que se creó junto en esa llamada: el área armada, sus colecciones y tableros. Si algo cambió después, no se archiva nada." : "Archiva todos los registros que se crearon juntos en esa llamada. Si alguno cambió después, no se archiva ninguno."}
              accion="Deshacer la carga"
              ocupado={ocupado}
              onCerrar={() => setConfirmandoCarga(null)}
              onConfirmar={() => confirmandoCarga && void deshacerCarga(confirmandoCarga)}
            />
          </>
        );
      }}
    </Cargable>
  );
}

/** La página de una llave: se modifica, se ve lo que hizo y, al final, se rota, revoca o elimina. */
export function Actividad({ llave }: { llave: string }) {
  const llaves = useAccion<{ llaves: Llave[] }>("nucleo.listar_llaves");
  const esta = llaves.datos?.llaves.find((l) => l.llave === llave);
  // una llave eliminada ya no está en la lista, pero lo que hizo sigue en el libro con su nombre
  const eliminada = !!llaves.datos && !esta;
  return (
    <div className="pagina">
      <Atras a="/integraciones/llaves" nombre="Mis llaves" />
      <h1 className="titulo-pagina">{esta ? `«${esta.nombre}»` : eliminada ? "Una llave eliminada" : "Llave"}</h1>
      {esta && (
        <p className="gris">
          {quienEntra(esta)} · {ESTADO_LLAVE[esta.estado]} · {esta.ultimo_uso ? `último uso ${fechaHora(esta.ultimo_uso)}` : "sin usar"}
        </p>
      )}
      {esta && esta.estado !== "revocada" && <EditarLlave key={`${esta.llave}${esta.areas.map((a) => a.nivel + a.area).join()}${esta.nombre}`} llave={esta} alGuardar={llaves.recargar} />}
      <section className="hoja" aria-labelledby="que-hizo">
        <h2 id="que-hizo">Qué hizo</h2>
        <Renglones llave={llave} />
      </section>
      <details className="hoja plegable" aria-labelledby="cambios-llave">
        <summary id="cambios-llave">Cambios a la llave</summary>
        <Renglones objetivo={llave} />
      </details>
      {esta && <AccionesDeLlave l={esta} alCambiar={llaves.recargar} />}
    </div>
  );
}
