import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Valor } from "../bloques/Valor.tsx";
import { useAccion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Ficha, buscar } from "./Ficha.tsx";

/** Lo que la persona anotó en los campos propios de un registro de un módulo (el color de una planta), con el camino a cambiarlo. */
export function CamposPropiosDelRegistro({ areaId, clave, registro }: { areaId: string; clave: string; registro: string }) {
  const { areas } = useAreas();
  const { escribe, define } = useNivel(areaId);
  const coleccion = areas.find((a) => a.area === areaId)?.colecciones.find((c) => c.clave === clave)?.coleccion;
  const desc = useAccion<{ campos: Record<string, { tipo: string; etiqueta?: string; propio?: boolean; oculto?: boolean }> }>(coleccion ? "nucleo.describir_coleccion" : null, { coleccion });
  const [datos, setDatos] = useState<Record<string, unknown> | null>(null);
  const [editando, setEditando] = useState(false);
  const [recarga, setRecarga] = useState(0);
  const propios = Object.entries(desc.datos?.campos ?? {}).filter(([, d]) => d.propio && !d.oculto);

  useEffect(() => {
    if (!coleccion || !propios.length) return;
    let vigente = true;
    buscar(coleccion, registro).then((h) => vigente && setDatos(h?.datos ?? {}), () => {});
    return () => {
      vigente = false;
    };
  }, [coleccion, registro, recarga, propios.length]);

  if (!coleccion || !desc.datos) return null;
  if (!propios.length) {
    return define ? (
      <section className="hoja propios" aria-label="Lo tuyo">
        <p className="gris">¿Quieres anotar algo más de cada registro, como el color o la maceta?</p>
        <Link className="boton" href={`/a/${areaId}/colecciones`}>
          Añadir un campo tuyo
        </Link>
      </section>
    ) : null;
  }
  return (
    <section className="hoja propios" aria-label="Lo tuyo">
      <h2>Lo tuyo</h2>
      <dl className="campos-lectura">
        {propios.map(([k, d]) => (
          <div key={k}>
            <dt>{d.etiqueta ?? k}</dt>
            <dd>{datos ? <Valor tipo={d.tipo} valor={datos[k]} /> : "…"}</dd>
          </div>
        ))}
      </dl>
      {escribe && (
        <button type="button" className="boton" onClick={() => setEditando(true)}>
          Anotar lo tuyo
        </button>
      )}
      {editando && <Ficha soloPropios escribe pedida={{ modo: "editar", coleccion, registro, version: 0, valores: datos ?? {} }} alHecho={() => { setEditando(false); setRecarga((n) => n + 1); }} alCerrar={() => setEditando(false)} alConflicto={() => setRecarga((n) => n + 1)} />}
    </section>
  );
}
