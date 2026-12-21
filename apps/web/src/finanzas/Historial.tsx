import { type FormEvent, useState } from "react";
import { useAccion } from "../lib/api.ts";
import type { Area } from "../marco/areas.tsx";
import { Campo, Selector } from "../ui/Campo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { Hoja } from "./comun.tsx";

interface Renglon {
  id: string;
  id_en_yo: string;
  registro: string | null;
  etiqueta: string | null;
  cuando: string;
  autor: string;
  tipo: string;
  accion: string;
  antes: Record<string, unknown> | null;
  despues: Record<string, unknown> | null;
  motivo: string | null;
}
interface Respuesta {
  total: number;
  pagina: number;
  paginas: number;
  acciones: string[];
  tipos: string[];
  renglones: Renglon[];
}
const LIMITE = 25;

const texto = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
/** Lo que cambió en un renglón, campo por campo, tal como estaba en «yo». */
function cambios(r: Renglon): [string, string, string][] {
  const antes = r.antes ?? {};
  const despues = r.despues ?? {};
  return [...new Set([...Object.keys(antes), ...Object.keys(despues)])]
    .filter((k) => JSON.stringify(antes[k]) !== JSON.stringify(despues[k]))
    .map((k) => [k, k in antes ? texto(antes[k]) : "—", k in despues ? texto(despues[k]) : "—"]);
}

/** El libro antiguo importado de «yo»: solo lectura, por páginas y con filtros. Solo quien administra el área. */
export function Historial({ area }: { area: Area }) {
  const [pagina, setPagina] = useState(1);
  const [buscar, setBuscar] = useState("");
  const [texto_, setTexto] = useState("");
  const [accion, setAccion] = useState("");
  const [tipo, setTipo] = useState("");
  const lectura = useAccion<Respuesta>("finanzas.historial_de_yo", { area: area.area, pagina, limite: LIMITE, ...(texto_ ? { texto: texto_ } : {}), ...(accion ? { accion } : {}), ...(tipo ? { tipo } : {}) });
  const filtrar = (e: FormEvent) => (e.preventDefault(), setPagina(1), setTexto(buscar.trim()));
  return (
    <Hoja titulo="Historial de «yo»">
      <p className="gris">Lo que se hizo en «yo» antes de pasar a Nodo. Solo se lee: no se deshace. Lo que cambió se muestra tal como estaba allá (el dinero, en centavos).</p>
      <form className="fin-filtros" onSubmit={filtrar}>
        <Campo etiqueta="Buscar" type="search" autoComplete="off" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <Selector etiqueta="Acción" value={accion} onChange={(e) => (setAccion(e.target.value), setPagina(1))}>
          <option value="">Todas</option>
          {(lectura.datos?.acciones ?? (accion ? [accion] : [])).map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </Selector>
        <Selector etiqueta="Tipo" value={tipo} onChange={(e) => (setTipo(e.target.value), setPagina(1))}>
          <option value="">Todos</option>
          {(lectura.datos?.tipos ?? (tipo ? [tipo] : [])).map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Selector>
        <button type="submit" className="boton">
          Buscar
        </button>
      </form>
      <Cargable lectura={lectura} que="el historial">
        {(r) =>
          r.total === 0 ? (
            <p className="gris">No hay renglones con ese filtro.</p>
          ) : (
            <>
              <ul className="fin-lista">
                {r.renglones.map((x) => (
                  <li key={x.id}>
                    <div className="fin-renglon">
                      <strong>{x.etiqueta ?? `${x.accion} · ${x.tipo}`}</strong>
                      <time dateTime={x.cuando} className="gris">
                        {new Date(x.cuando).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" })}
                      </time>
                    </div>
                    <div className="fin-datos">
                      <span>{x.autor}</span>
                      <span>
                        {x.accion} · {x.tipo}
                      </span>
                      {x.motivo && <span>{x.motivo}</span>}
                    </div>
                    {cambios(x).length > 0 && (
                      <details>
                        <summary>Qué cambió</summary>
                        <div className="fin-cambios">
                          {cambios(x).map(([k, antes, despues]) => (
                            <div key={k}>
                              <strong>{k}</strong>: {antes} → {despues}
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
              <div className="fin-pagina">
                <button type="button" className="boton" disabled={r.pagina <= 1} onClick={() => setPagina(r.pagina - 1)}>
                  Anterior
                </button>
                <span className="gris" aria-live="polite">
                  Página {r.pagina} de {r.paginas} · {r.total} renglones
                </span>
                <button type="button" className="boton" disabled={r.pagina >= r.paginas} onClick={() => setPagina(r.pagina + 1)}>
                  Siguiente
                </button>
              </div>
            </>
          )
        }
      </Cargable>
    </Hoja>
  );
}
