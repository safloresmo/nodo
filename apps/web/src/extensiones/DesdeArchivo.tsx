import { type ChangeEvent, useEffect, useState } from "react";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { type PlantillaDeArchivo, type Problema, leerPlantilla, problemasDe } from "./plantilla.ts";
import "./extensiones.css";

export type Ensayo =
  | { estado: "ensayando" }
  | { estado: "ok"; colecciones: string[]; tableros: string[]; notas: number; registros: number }
  | { estado: "errores"; problemas: Problema[]; total: number }
  | { estado: "falla"; mensaje: string };

interface Armado {
  colecciones: Record<string, string>;
  tableros: { nombre: string }[];
  notas: number;
  registros: number;
}

/** Ensaya la plantilla con `armar_area` en modo prueba: el servidor valida todo y no escribe nada. Se repite al cambiar el espacio o los registros. */
export function useEnsayo(p: PlantillaDeArchivo | null, espacio: string | undefined, conRegistros: boolean): Ensayo | null {
  const [ensayo, setEnsayo] = useState<Ensayo | null>(null);
  useEffect(() => {
    if (!p || !espacio) return setEnsayo(null);
    let vigente = true;
    setEnsayo({ estado: "ensayando" });
    accion<Armado>("nucleo.armar_area", { espacio, nombre: p.nombre, definicion: p.definicion, con_registros: conRegistros, motivo: "ensayo desde la web", prueba: true }).then(
      (r) => vigente && setEnsayo({ estado: "ok", colecciones: Object.keys(r.colecciones), tableros: r.tableros.map((t) => t.nombre), notas: r.notas, registros: r.registros }),
      (e: unknown) => {
        if (!vigente) return;
        const todos = problemasDe(e);
        setEnsayo(todos ? { estado: "errores", ...todos } : { estado: "falla", mensaje: e instanceof ErrorDeAccion ? e.message : "No se pudo ensayar la plantilla." });
      },
    );
    return () => {
      vigente = false;
    };
  }, [p, espacio, conRegistros]);
  return ensayo;
}

/** El selector del archivo; lo que lee lo entrega ya revisado, o dice por qué no sirve. */
export function SelectorDeArchivo({ alLeer }: { alLeer: (p: PlantillaDeArchivo | null) => void }) {
  const [error, setError] = useState<string | null>(null);
  async function elegir(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    setError(null);
    if (!f) return alLeer(null);
    try {
      alLeer(await leerPlantilla(f));
    } catch (err) {
      alLeer(null);
      setError(err instanceof Error ? err.message : "No se pudo leer el archivo.");
    }
  }
  return (
    <label className={`campo${error ? " con-error" : ""}`}>
      <span>Archivo de plantilla</span>
      <input type="file" accept=".json,application/json" onChange={elegir} aria-invalid={error ? true : undefined} aria-describedby="archivo-nota" />
      <small id="archivo-nota" role={error ? "alert" : undefined}>
        {error ?? "Un archivo «.nodo.json» que guardaste de otra área. Se revisa aquí antes de crear nada y nunca se ejecuta."}
      </small>
    </label>
  );
}

const nombreDe = (def: Record<string, unknown>, clave: string): { nombre: string; campos: string[] } => {
  const c = (def.colecciones as Record<string, { nombre?: unknown; campos?: Record<string, unknown> }> | undefined)?.[clave];
  return { nombre: typeof c?.nombre === "string" && c.nombre.trim() ? c.nombre.slice(0, 80) : clave, campos: Object.keys(c?.campos ?? {}).slice(0, 8) };
};

/** Lo que el ensayo dijo que se crearía, o todos los problemas juntos si los hay. Todo se pinta como texto. */
export function PrevistaDeArchivo({ p, ensayo }: { p: PlantillaDeArchivo; ensayo: Ensayo | null }) {
  if (!ensayo || ensayo.estado === "ensayando")
    return (
      <p className="gris" role="status">
        Ensayando la plantilla…
      </p>
    );
  if (ensayo.estado === "falla")
    return (
      <p className="error-formulario" role="alert">
        {ensayo.mensaje}
      </p>
    );
  if (ensayo.estado === "errores")
    return (
      <section className="vista-previa problemas" aria-label={`Problemas de ${p.nombre}`}>
        <h3 role="alert">
          {ensayo.total === 1 ? "La plantilla tiene 1 problema" : `La plantilla tiene ${ensayo.total} problemas`}: no se creó nada
        </h3>
        <ul>
          {ensayo.problemas.map((x, i) => (
            <li key={i}>
              {x.donde && <code>{x.donde}</code>}
              <span>{x.mensaje}</span>
              {x.arreglo && <small>Cómo arreglarlo: {x.arreglo}</small>}
            </li>
          ))}
        </ul>
        {ensayo.total > ensayo.problemas.length && <p className="gris">Y {ensayo.total - ensayo.problemas.length} más; arregla estos y vuelve a elegir el archivo.</p>}
      </section>
    );
  return (
    <section className="vista-previa" aria-label={`Lo que creará ${p.nombre}`}>
      <p>
        Ensayo correcto: no se escribió nada. Al crear, el área tendrá {ensayo.colecciones.length} {ensayo.colecciones.length === 1 ? "colección" : "colecciones"}, {ensayo.tableros.length} {ensayo.tableros.length === 1 ? "tablero" : "tableros"}
        {ensayo.notas > 0 ? ` y ${ensayo.notas} ${ensayo.notas === 1 ? "nota" : "notas"}` : ""}
        {ensayo.registros > 0 ? `, con ${ensayo.registros} ${ensayo.registros === 1 ? "registro" : "registros"}` : ", sin registros"}.
      </p>
      {ensayo.colecciones.length > 0 && (
        <>
          <h3>Colecciones</h3>
          <ul>
            {ensayo.colecciones.map((k) => {
              const c = nombreDe(p.definicion, k);
              return (
                <li key={k}>
                  <strong>{c.nombre}</strong>
                  {c.campos.length > 0 && <small>{c.campos.join(", ")}</small>}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {ensayo.tableros.length > 0 && (
        <>
          <h3>Tableros</h3>
          <ul>
            {ensayo.tableros.map((t, i) => (
              <li key={i}>
                <strong>{t}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      {p.avisos.length > 0 && (
        <>
          <h3>Lo que el archivo avisa que dejó fuera</h3>
          <ul>
            {p.avisos.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
