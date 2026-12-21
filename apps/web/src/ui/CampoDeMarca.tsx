import { SIN_MARCA, buscarMarcas, dominioDeEntrada, marcaPorId, proponerMarca } from "@nodo/core";
import { useId, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { useAviso } from "./Aviso.tsx";
import { LogoDeMarca } from "./LogoDeMarca.tsx";
import "./logo-de-marca.css";

/**
 * Elige la marca de un registro. Lo que se guarda es el valor del campo: vacío (se propone por el nombre y no se guarda
 * nada), el id de una marca, un dominio o «ninguna». Nada cambia hasta que la persona guarda el registro.
 */
export function CampoDeMarca({ etiqueta, valor, nombre, alCambiar }: { etiqueta: string; valor: string; nombre: string; alCambiar: (v: string) => void }) {
  const id = useId();
  const avisar = useAviso();
  const [busca, setBusca] = useState("");
  const [version, setVersion] = useState(0);
  const [buscando, setBuscando] = useState(false);
  const sugerida = proponerMarca(nombre);
  const elegida = valor && valor !== SIN_MARCA ? marcaPorId(valor) : null;
  const clave = valor === SIN_MARCA ? null : valor ? (elegida?.id ?? dominioDeEntrada(valor)) : (sugerida?.id ?? null);
  const etiquetaDeClave = valor === SIN_MARCA ? "Sin logotipo" : valor ? (elegida?.nombre ?? valor) : sugerida ? `${sugerida.nombre} (propuesta por el nombre)` : "Sin marca reconocida";
  const opciones = buscarMarcas(busca);
  const dominio = busca.trim() ? dominioDeEntrada(busca) : null;

  // el servidor vuelve a buscar en segundo plano: se mira de nuevo a los pocos segundos, mientras tanto sigue el logotipo anterior
  async function volverABuscar() {
    if (!clave) return;
    setBuscando(true);
    try {
      const r = await accion<{ en_cola: boolean }>("nucleo.volver_a_buscar_logo", { clave });
      avisar(r.en_cola ? "Buscando el logotipo otra vez" : "Hay muchas búsquedas en curso: prueba en un rato");
      if (r.en_cola) for (const ms of [6_000, 25_000]) setTimeout(() => setVersion((v) => v + 1), ms);
    } catch (err) {
      avisar(err instanceof ErrorDeAccion ? err.message : "No se pudo pedir la búsqueda.");
    }
    setBuscando(false);
  }

  return (
    <fieldset className="campo campo-marca" aria-describedby={`${id}-nota`}>
      <legend>{etiqueta}</legend>
      <div className="marca-actual">
        <LogoDeMarca clave={clave} nombre={nombre || etiquetaDeClave} tamano="grande" version={version} />
        <span>{etiquetaDeClave}</span>
      </div>
      {!clave && valor !== SIN_MARCA && <small>No la reconozco por el nombre: escribe su sitio abajo (por ejemplo crunchyroll.com) y se busca su logotipo.</small>}
      <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar una marca o escribir su sitio (crunchyroll.com)" aria-label="Buscar marca" autoComplete="off" />
      {(opciones.length > 0 || dominio) && (
        <ul className="marca-opciones">
          {opciones.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => { alCambiar(m.id); setBusca(""); }}>
                <LogoDeMarca clave={m.id} nombre={m.nombre} tamano="chico" />
                {m.nombre}
              </button>
            </li>
          ))}
          {dominio && !opciones.some((m) => m.dominio === dominio) && (
            <li>
              <button type="button" onClick={() => { alCambiar(dominio); setBusca(""); }}>
                <LogoDeMarca clave={dominio} nombre={dominio} tamano="chico" />
                Usar el sitio {dominio}
              </button>
            </li>
          )}
        </ul>
      )}
      <div className="marca-acciones">
        {valor !== "" && (
          <button type="button" className="boton" onClick={() => alCambiar("")}>
            Volver a proponerla por el nombre
          </button>
        )}
        {clave && (
          <button type="button" className="boton" disabled={buscando} onClick={() => void volverABuscar()}>
            Volver a buscar el logotipo
          </button>
        )}
        {valor !== SIN_MARCA && (
          <button type="button" className="boton" onClick={() => alCambiar(SIN_MARCA)}>
            Sin logotipo
          </button>
        )}
      </div>
      <small id={`${id}-nota`}>Solo sirve para dibujar el logotipo. Se guarda al guardar el registro.</small>
    </fieldset>
  );
}
