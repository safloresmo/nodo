import { normalizeConcept } from "@nodo/core";
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { CrearArea } from "../paginas/CrearArea.tsx";
import { Selector } from "../ui/Campo.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";

interface Casa {
  super: { pendientes: { cosa: string }[] };
  despensa: { falta: { registro: string }[]; todos: { registro: string; producto: string; cantidad: number }[] };
}
export interface Renglon {
  nombre: string;
  frase: string;
}

/** «Agregar al súper»: siempre a la vista. Sin una Casa en la que escribir explica qué hacer; con ella, deja elegir qué falta. */
export function AlSuper({ receta, porciones, renglones }: { receta: string; porciones: number; renglones: Renglon[] }) {
  const { areas } = useAreas();
  const casas = areas.filter((a) => a.modulo === "casa" && a.nivel !== "leer");
  const hayCasa = areas.some((a) => a.modulo === "casa");
  const [abierto, setAbierto] = useState(false);
  const [creando, setCreando] = useState(false);
  return (
    <>
      <button type="button" className="boton" onClick={() => setAbierto(true)}>
        Agregar al súper
      </button>
      {casas.length > 0 ? (
        <Dialogo abierto={abierto} onCerrar={() => setAbierto(false)} titulo="¿Qué te falta?">
          <Falta receta={receta} porciones={porciones} renglones={renglones} casas={casas.map((c) => ({ area: c.area, nombre: c.nombre }))} cerrar={() => setAbierto(false)} />
        </Dialogo>
      ) : (
        <>
          <Dialogo abierto={abierto} onCerrar={() => setAbierto(false)} titulo="Falta tu lista del súper">
            <p>{hayCasa ? "Solo puedes leer tu área de Casa. Pide que te den permiso para escribir en ella, o crea una tuya." : "La lista del súper vive en un área de Casa y todavía no tienes una."}</p>
            <div className="acciones">
              <button type="button" className="boton" onClick={() => setAbierto(false)}>
                Ahora no
              </button>
              <button type="button" className="boton pri" onClick={() => (setAbierto(false), setCreando(true))}>
                Crear mi Casa
              </button>
            </div>
          </Dialogo>
          <CrearArea abierto={creando} onCerrar={() => setCreando(false)} plantilla="casa" />
        </>
      )}
    </>
  );
}

function Falta({ receta, porciones, renglones, casas, cerrar }: { receta: string; porciones: number; renglones: Renglon[]; casas: { area: string; nombre: string }[]; cerrar: () => void }) {
  const [casa, setCasa] = useState(casas[0]!.area);
  const lectura = useAccion<Casa>("casa.resumen_casa", { area: casa, campos: ["super", "despensa"] });
  const [marcados, setMarcados] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [hecho, setHecho] = useState<{ nuevos: number } | null>(null);

  // solo se da por hecho lo que coincide con el nombre completo: nada de suponer
  const enLista = new Set((lectura.datos?.super.pendientes ?? []).map((p) => normalizeConcept(p.cosa)));
  const falta = new Set((lectura.datos?.despensa.falta ?? []).map((x) => x.registro));
  const hayEnDespensa = new Set((lectura.datos?.despensa.todos ?? []).filter((x) => x.cantidad > 0 && !falta.has(x.registro)).map((x) => normalizeConcept(x.producto)));
  const estado = (n: number) => (enLista.has(normalizeConcept(renglones[n]!.nombre)) ? "Ya está en tu lista" : hayEnDespensa.has(normalizeConcept(renglones[n]!.nombre)) ? "Tienes en la despensa" : null);

  // cuando llega la lectura (o se cambia de Casa), vienen marcados los que de verdad faltan
  useEffect(() => {
    if (!lectura.datos && !lectura.error) return;
    setMarcados(new Set(renglones.map((_, n) => n).filter((n) => !estado(n))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lectura.datos, lectura.error, casa]);

  const todos = marcados.size === renglones.length;
  async function agregar() {
    setOcupado(true);
    setError(null);
    try {
      const x = await accion<{ agregados: { repetido: boolean }[] }>("recetario.receta_al_super", { receta, porciones, ingredientes: renglones.filter((_, n) => marcados.has(n)).map((r) => r.nombre), casa });
      setHecho({ nuevos: x.agregados.filter((a) => !a.repetido).length });
    } catch (e) {
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo. Inténtalo otra vez.");
    }
    setOcupado(false);
  }

  if (hecho)
    return (
      <>
        <p role="status">{hecho.nuevos ? `Se agregaron ${hecho.nuevos} a tu lista del súper.` : "Ya estaba todo en tu lista del súper."}</p>
        <div className="acciones">
          <button type="button" className="boton" onClick={cerrar}>
            Listo
          </button>
          <Link href={`/a/${casa}`} className="boton pri enlace-boton" onClick={cerrar}>
            Ver lista
          </Link>
        </div>
      </>
    );
  return (
    <>
      {casas.length > 1 && (
        <Selector etiqueta="¿A qué lista?" value={casa} onChange={(e) => setCasa(e.target.value)}>
          {casas.map((c) => (
            <option key={c.area} value={c.area}>
              {c.nombre}
            </option>
          ))}
        </Selector>
      )}
      {!lectura.datos && !lectura.error ? (
        <p className="gris" role="status">
          Revisando tu lista y tu despensa…
        </p>
      ) : (
        <>
          {lectura.error && <p className="gris">No pude revisar tu lista ni tu despensa; revisa tú lo que ya tienes.</p>}
          <button type="button" className="boton rec-marcar-todo" onClick={() => setMarcados(todos ? new Set() : new Set(renglones.map((_, n) => n)))}>
            {todos ? "Quitar todo" : "Marcar todo"}
          </button>
          <ul className="rec-falta">
            {renglones.map((r, n) => (
              <li key={n}>
                <label>
                  <input
                    type="checkbox"
                    checked={marcados.has(n)}
                    onChange={(e) =>
                      setMarcados((m) => {
                        const s = new Set(m);
                        e.target.checked ? s.add(n) : s.delete(n);
                        return s;
                      })
                    }
                  />
                  <span>
                    {r.frase}
                    {estado(n) && <small className="gris"> {estado(n)}</small>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && (
        <p className="error-formulario" role="alert">
          {error}
        </p>
      )}
      <div className="acciones">
        <button type="button" className="boton" onClick={cerrar}>
          Cancelar
        </button>
        <button type="button" className="boton pri" disabled={ocupado || marcados.size === 0} onClick={() => void agregar()}>
          {marcados.size ? `Agregar ${marcados.size} al súper` : "Agregar al súper"}
        </button>
      </div>
    </>
  );
}
