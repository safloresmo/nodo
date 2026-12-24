import { type Lectura, useAccion } from "../lib/api.ts";
import { acentoDe } from "../marco/areas.tsx";
import "./plantillas.css";

export interface Plantilla {
  plantilla: string;
  nombre: string;
  descripcion: string;
  modulo: string;
  via: string | null;
  colecciones: { clave: string; nombre: string; para: string; campos: string[] }[];
  tableros: { nombre: string; para: string; bloques: number }[];
  ejemplos: number;
}

/** Las plantillas con las que se puede crear un área; `activo` en false no pide nada. */
export const usePlantillas = (activo: boolean): Lectura<{ plantillas: Plantilla[] }> => useAccion<{ plantillas: Plantilla[] }>(activo ? "nucleo.listar_plantillas" : null);

const ORDEN = ["finanzas", "casa", "salud", "trabajo", "proyectos", "estudio", "viajes", "deseados", "auto", "mascotas", "ver"];
/** Las conocidas en su orden, las que aporte otro módulo después y «En blanco» al final. */
export const ordenadas = (lista: Plantilla[]): Plantilla[] => {
  const peso = (x: Plantilla) => (x.plantilla === "blanco" ? 1000 : ORDEN.includes(x.plantilla) ? ORDEN.indexOf(x.plantilla) : 500);
  return [...lista].sort((a, b) => peso(a) - peso(b));
};

/** Lo que trae la plantilla, tal cual: sus colecciones y sus tableros, no una imagen. */
export function VistaPrevia({ p }: { p: Plantilla }) {
  const vacia = p.colecciones.length === 0 && p.tableros.length === 0;
  return (
    <section className="vista-previa" data-area={acentoDe(p.modulo)} aria-label={`Lo que trae ${p.nombre}`}>
      <p>{p.descripcion}</p>
      {vacia ? (
        <p className="gris">No trae colecciones ni tableros: los creas tú desde el área.</p>
      ) : (
        <>
          {p.colecciones.length > 0 && (
            <>
              <h3>{p.colecciones.length === 1 ? "1 colección" : `${p.colecciones.length} colecciones`}</h3>
              <ul>
                {p.colecciones.map((c) => (
                  <li key={c.nombre}>
                    <strong>{c.nombre}</strong> <span>{c.para}</span>
                    {c.campos.length > 0 && <small>{c.campos.join(", ")}</small>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {p.tableros.length > 0 && (
            <>
              <h3>{p.tableros.length === 1 ? "1 tablero" : `${p.tableros.length} tableros`}</h3>
              <ul>
                {p.tableros.map((t) => (
                  <li key={t.nombre}>
                    <strong>{t.nombre}</strong> <span>{t.para}</span>
                    {t.bloques > 0 && <small>{t.bloques === 1 ? "1 bloque" : `${t.bloques} bloques`}</small>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
