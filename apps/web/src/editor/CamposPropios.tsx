import { type FormEvent, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { type Coleccion, etiquetaDe, visibles } from "./campos.ts";

const TIPOS_PROPIOS = [
  ["texto", "Texto"],
  ["numero", "Número"],
  ["fecha", "Fecha"],
  ["booleano", "Sí o no"],
  ["opcion", "Opción (se elige de una lista)"],
] as const;
const lista = (t: string) => t.split("\n").map((x) => x.trim()).filter(Boolean);

/** La colección de un módulo: sus campos no se tocan, pero la persona añade los suyos y cambia o quita solo esos. */
export function CamposPropios({ inicial, recargar, alVolver }: { inicial: Coleccion; recargar: () => void; alVolver: () => void }) {
  const avisar = useAviso();
  const todos = visibles(inicial.campos);
  const propios = todos.filter(([, d]) => d.propio);
  const delModulo = todos.filter(([, d]) => !d.propio);
  const [error, setError] = useState<{ clave: string; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [nuevo, setNuevo] = useState({ etiqueta: "", tipo: "texto", opciones: "" });
  const [cambios, setCambios] = useState<Record<string, { etiqueta?: string; opciones?: string }>>({});

  async function enviar(clave: string, entrada: Record<string, unknown>, hecho: string) {
    setOcupado(true);
    setError(null);
    try {
      await accion("nucleo.campo_propio", { coleccion: inicial.coleccion, version: inicial.version, motivo: "campo propio, desde la web", ...entrada });
      avisar(hecho);
      recargar();
    } catch (e) {
      setOcupado(false);
      if (e instanceof ErrorDeAccion && e.codigo === "conflicto") {
        avisar("Alguien cambió esta colección antes que tú. Se cargó la versión nueva: vuelve a hacer tu cambio.");
        return recargar();
      }
      setError({ clave, texto: e instanceof ErrorDeAccion ? e.message : "No se pudo guardar." });
    }
  }

  function anadir(ev: FormEvent) {
    ev.preventDefault();
    if (!nuevo.etiqueta.trim()) return setError({ clave: "", texto: "Ponle un nombre al campo." });
    void enviar("", { operacion: "anadir", etiqueta: nuevo.etiqueta.trim(), tipo: nuevo.tipo, ...(nuevo.tipo === "opcion" ? { opciones: lista(nuevo.opciones) } : {}) }, `Se añadió «${nuevo.etiqueta.trim()}».`);
  }

  return (
    <div className="editor-coleccion campos-propios">
      <div className="hoja">
        <h2>{inicial.nombre}</h2>
        <p className="gris">Esta colección es del módulo, así que sus campos no se cambian. Aquí añades los tuyos, por ejemplo el color de tus plantas: salen en la ficha de cada registro y en las listas.</p>
        {delModulo.length > 0 && (
          <details className="mas-detalles">
            <summary>Campos del módulo ({delModulo.length})</summary>
            <p className="gris">{delModulo.map(([k, d]) => etiquetaDe(k, d)).join(" · ")}</p>
          </details>
        )}
      </div>

      <h2 className="subtitulo">Tus campos</h2>
      {propios.length === 0 && <p className="gris">Todavía no añadiste ninguno.</p>}
      <ul className="campos-editor">
        {propios.map(([k, d]) => {
          const c = cambios[k] ?? {};
          const etiqueta = c.etiqueta ?? d.etiqueta ?? "";
          const opciones = c.opciones ?? d.opciones?.join("\n") ?? "";
          const cambio = etiqueta.trim() !== (d.etiqueta ?? "") || (d.opciones ? lista(opciones).join("\n") !== d.opciones.join("\n") : false);
          return (
            <li key={k} className="hoja campo-editor">
              <Campo etiqueta="Etiqueta" value={etiqueta} maxLength={60} onChange={(e) => setCambios((p) => ({ ...p, [k]: { ...c, etiqueta: e.target.value } }))} error={error?.clave === k ? error.texto : null} />
              {d.opciones && (
                <label className="campo">
                  <span>Opciones</span>
                  <textarea rows={3} value={opciones} onChange={(e) => setCambios((p) => ({ ...p, [k]: { ...c, opciones: e.target.value } }))} />
                  <small>Una por renglón. Una opción que ya usa algún registro no se puede quitar.</small>
                </label>
              )}
              <p className="clave">Tipo: {d.opciones ? "opción" : d.tipo === "booleano" ? "sí o no" : d.tipo}</p>
              <div className="campo-editor-pie">
                <button type="button" className="boton" disabled={ocupado} onClick={() => void enviar(k, { operacion: "quitar", campo: k }, `Se quitó «${etiquetaDe(k, d)}»; sus datos se conservan.`)}>
                  Quitar
                </button>
                <button type="button" className="boton pri" disabled={ocupado || !cambio} onClick={() => void enviar(k, { operacion: "cambiar", campo: k, etiqueta: etiqueta.trim(), ...(d.opciones ? { opciones: lista(opciones) } : {}) }, "Se guardó el campo.")}>
                  Guardar
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <form className="hoja campo-editor" onSubmit={anadir} noValidate>
        <h3>Añadir un campo</h3>
        <Campo etiqueta="Etiqueta" ayuda="Por ejemplo, «Color» o «Maceta»." value={nuevo.etiqueta} maxLength={60} onChange={(e) => setNuevo({ ...nuevo, etiqueta: e.target.value })} error={error?.clave === "" ? error.texto : null} />
        <Selector etiqueta="Tipo" value={nuevo.tipo} onChange={(e) => setNuevo({ ...nuevo, tipo: e.target.value })}>
          {TIPOS_PROPIOS.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </Selector>
        {nuevo.tipo === "opcion" && (
          <label className="campo">
            <span>Opciones</span>
            <textarea rows={3} value={nuevo.opciones} onChange={(e) => setNuevo({ ...nuevo, opciones: e.target.value })} />
            <small>Una por renglón.</small>
          </label>
        )}
        <div className="campo-editor-pie">
          <button type="submit" className="boton pri" disabled={ocupado}>
            Añadir campo
          </button>
        </div>
      </form>

      <div className="acciones-editor">
        <button type="button" className="boton" onClick={alVolver}>
          Volver
        </button>
      </div>
    </div>
  );
}
