import { useState } from "react";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAviso } from "../ui/Aviso.tsx";
import { CUARTOS_DE_FABRICA, clave as claveDeCuarto, sugerirTipo } from "@nodo/casa/cuartos";
import { Selector } from "../ui/Campo.tsx";
import { BASICOS_DE_DESPENSA, FRECUENCIAS_DIAS, QUEHACERES_COMUNES } from "./catalogo.ts";

export interface Armado {
  quehaceres: boolean;
  despensa: boolean;
  vencimientos: boolean;
  /** Los quehaceres del área ya guardan el cuarto. */
  con_cuarto?: boolean;
}
interface Persona {
  persona: string;
  nombre: string;
  estado: "acceso" | "invitada";
}
type Que = "quehaceres" | "despensa";

const MOTIVO = "armar la casa, desde Casa";
const NOS_TURNAMOS = "turnos";
const clave = (a: string) => `nodo.casa.armar.${a}`;

/** «Arma la casa en un minuto»: elegir quehaceres y básicos de la despensa de una lista. Nada viene marcado y nada se crea sin confirmar. */
export function ArmarCasa({ areaId, armado, personas, define, alCambiar }: { areaId: string; armado: Armado; personas: Persona[]; define: boolean; alCambiar: () => void }) {
  const [oculto, setOculto] = useState(() => localStorage.getItem(clave(areaId)) === "1");
  const [vista, setVista] = useState<Que | null>(null);
  const faltaAlgo = !armado.quehaceres || !armado.despensa;
  if (oculto || !faltaAlgo || !define) return null;
  const ahoraNo = () => {
    localStorage.setItem(clave(areaId), "1");
    setOculto(true);
  };
  return (
    <div className="hoja casa-bloque casa-empezar casa-armar">
      <h2>Arma tu casa en un minuto</h2>
      {vista === null ? (
        <>
          <p>Elige de una lista lo que quieras. No se crea nada hasta que lo confirmes.</p>
          <div className="casa-acciones">
            {!armado.quehaceres && <button type="button" className="boton pri" onClick={() => setVista("quehaceres")}>Elegir quehaceres</button>}
            {!armado.despensa && <button type="button" className="boton pri" onClick={() => setVista("despensa")}>Elegir básicos de la despensa</button>}
            <button type="button" className="boton" onClick={ahoraNo}>Ahora no</button>
          </div>
        </>
      ) : (
        <Elegir que={vista} areaId={areaId} personas={personas.filter((p) => p.estado === "acceso")} conCuarto={armado.con_cuarto === true} alTerminar={() => { setVista(null); alCambiar(); }} alVolver={() => setVista(null)} />
      )}
    </div>
  );
}

function Elegir({ que, areaId, personas, conCuarto, alTerminar, alVolver }: { que: Que; areaId: string; personas: Persona[]; conCuarto: boolean; alTerminar: () => void; alVolver: () => void }) {
  const avisar = useAviso();
  const items = que === "quehaceres" ? QUEHACERES_COMUNES.map((q) => ({ nombre: q.tarea, defecto: q.dias })) : BASICOS_DE_DESPENSA.map((b) => ({ nombre: b.producto, defecto: b.minimo }));
  const [marcados, setMarcados] = useState<Map<string, { valor: number; quien: string; minimo: number; cuarto: string }>>(new Map());
  const [ocupado, setOcupado] = useState(false);
  const cuartos = useAccion<{ cuartos: { nombre: string; tipo: string }[] }>(conCuarto ? "casa.ver_cuartos" : null, { area: areaId }).datos?.cuartos ?? CUARTOS_DE_FABRICA;
  // el cuarto que sugiere el catálogo, buscado entre los de esta casa: por nombre y, si no, por su dibujo
  const cuartoDe = (tarea: string) => {
    const pide = QUEHACERES_COMUNES.find((q) => q.tarea === tarea)?.cuarto ?? "";
    const tipo = sugerirTipo(pide);
    return (cuartos.find((c) => claveDeCuarto(c.nombre) === claveDeCuarto(pide)) ?? (pide === "Toda la casa" ? undefined : cuartos.find((c) => c.tipo === tipo || (tipo === "sala" && c.tipo === "sala_comedor"))))?.nombre ?? "";
  };
  const quienDefecto = personas.length > 1 ? NOS_TURNAMOS : (personas[0]?.persona ?? "yo");

  const alternar = (nombre: string, defecto: number) =>
    setMarcados((m) => {
      const n = new Map(m);
      if (n.has(nombre)) n.delete(nombre);
      else n.set(nombre, que === "quehaceres" ? { valor: defecto, quien: quienDefecto, minimo: 0, cuarto: cuartoDe(nombre) } : { valor: defecto + 1, quien: quienDefecto, minimo: defecto, cuarto: "" });
      return n;
    });
  const cambiar = (nombre: string, parte: Partial<{ valor: number; quien: string; minimo: number; cuarto: string }>) => setMarcados((m) => new Map(m).set(nombre, { ...m.get(nombre)!, ...parte }));

  async function crear() {
    setOcupado(true);
    let hechos = 0;
    try {
      for (const [nombre, o] of marcados) {
        if (que === "quehaceres") await accion("casa.definir_quehacer", { area: areaId, tarea: nombre, cada_dias: o.valor, rotacion: o.quien === NOS_TURNAMOS ? personas.map((p) => p.persona) : [o.quien], ...(conCuarto && o.cuarto ? { cuarto: o.cuarto } : {}), motivo: MOTIVO });
        else await accion("casa.ajustar_despensa", { area: areaId, producto: nombre, cantidad: o.valor, minimo: o.minimo, motivo: MOTIVO });
        hechos++;
      }
      avisar(que === "quehaceres" ? `${hechos} ${hechos === 1 ? "quehacer creado" : "quehaceres creados"}` : `${hechos} ${hechos === 1 ? "producto anotado" : "productos anotados"} en la despensa`);
      alTerminar();
    } catch (e) {
      avisar(`${hechos ? `Se crearon ${hechos}; ` : ""}${e instanceof ErrorDeAccion ? e.message : "no se pudo. Inténtalo otra vez."}`);
      if (hechos) alTerminar();
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div>
      <p className="gris">{que === "quehaceres" ? "Marca los que quieras. Puedes cambiar cada cuánto toca y quién los hace." : "Marca lo que tienes en casa y pon cuántos hay y con cuánto avisar que falta."}</p>
      <ul className="casa-filas">
        {items.map((it) => {
          const o = marcados.get(it.nombre);
          return (
            <li key={it.nombre} className="armar-fila">
              <button type="button" className="super-marca" role="checkbox" aria-checked={!!o} onClick={() => alternar(it.nombre, it.defecto)}>
                <span className="super-casilla" aria-hidden="true" />
                <span className="casa-texto">{it.nombre}</span>
              </button>
              {o && que === "quehaceres" && (
                <div className="armar-opciones">
                  <Selector etiqueta={`Cada cuánto: ${it.nombre}`} value={o.valor} onChange={(e) => cambiar(it.nombre, { valor: Number(e.target.value) })}>
                    {FRECUENCIAS_DIAS.map((f) => <option key={f.dias} value={f.dias}>{f.texto}</option>)}
                  </Selector>
                  <Selector etiqueta={`Quién: ${it.nombre}`} value={o.quien} onChange={(e) => cambiar(it.nombre, { quien: e.target.value })}>
                    {personas.length > 1 && <option value={NOS_TURNAMOS}>Nos turnamos</option>}
                    {personas.map((p) => <option key={p.persona} value={p.persona}>{p.nombre}</option>)}
                  </Selector>
                  {conCuarto && (
                    <Selector etiqueta={`Cuarto: ${it.nombre}`} value={o.cuarto} onChange={(e) => cambiar(it.nombre, { cuarto: e.target.value })}>
                      <option value="">Sin cuarto</option>
                      {cuartos.map((c) => <option key={c.nombre} value={c.nombre}>{c.nombre}</option>)}
                    </Selector>
                  )}
                </div>
              )}
              {o && que === "despensa" && (
                <div className="armar-opciones">
                  <label className="campo armar-numero">
                    <span>{`Cuántos hay: ${it.nombre}`}</span>
                    <input type="number" inputMode="numeric" min={0} max={999} value={o.valor} onChange={(e) => cambiar(it.nombre, { valor: Math.max(0, Math.min(999, Math.floor(Number(e.target.value) || 0))) })} />
                  </label>
                  <label className="campo armar-numero">
                    <span>{`Avisar con: ${it.nombre}`}</span>
                    <input type="number" inputMode="numeric" min={0} max={999} value={o.minimo} onChange={(e) => cambiar(it.nombre, { minimo: Math.max(0, Math.min(999, Math.floor(Number(e.target.value) || 0))) })} />
                  </label>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="casa-acciones">
        <button type="button" className="boton pri" disabled={!marcados.size || ocupado} onClick={() => void crear()}>
          {marcados.size ? `Crear ${marcados.size}` : "Marca alguno"}
        </button>
        <button type="button" className="boton" disabled={ocupado} onClick={alVolver}>Atrás</button>
      </div>
    </div>
  );
}
