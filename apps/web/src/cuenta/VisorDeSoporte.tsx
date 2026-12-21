import { useEffect, useState } from "react";
import { Link } from "wouter";
import { useAccion } from "../lib/api.ts";
import { useYo } from "../sesion/SesionProvider.tsx";
import { Cargable, Cargando, ErrorCarga, Vacio } from "../ui/Estados.tsx";
import { Selector } from "../ui/Campo.tsx";
import { useSoporte } from "./soporte.ts";
import "./cuenta.css";

interface Area {
  area: string;
  nombre: string;
  espacio_id: string;
}
interface Registros {
  registros: { registro: string; archivado: boolean; datos: Record<string, unknown>; creado: string }[];
}

const texto = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

function Datos({ areaId }: { areaId: string }) {
  const colecciones = useAccion<{ colecciones: { coleccion: string; nombre: string }[] }>("nucleo.listar_colecciones", { area: areaId });
  const [coleccion, setColeccion] = useState("");
  const lista = colecciones.datos?.colecciones;
  useEffect(() => {
    if (lista && !lista.some((c) => c.coleccion === coleccion)) setColeccion(lista[0]?.coleccion ?? "");
  }, [lista, coleccion]);
  const registros = useAccion<Registros>(coleccion ? "nucleo.leer_registros" : null, { coleccion, limite: 50 });
  return (
    <Cargable lectura={colecciones} que="las colecciones">
      {({ colecciones: cs }) =>
        cs.length === 0 ? (
          <Vacio titulo="Esta área no tiene colecciones." />
        ) : (
          <>
            <Selector etiqueta="Colección" value={coleccion} onChange={(e) => setColeccion(e.target.value)}>
              {cs.map((c) => (
                <option key={c.coleccion} value={c.coleccion}>
                  {c.nombre}
                </option>
              ))}
            </Selector>
            {registros.error ? (
              <ErrorCarga que="los registros" error={registros.error} reintentar={registros.recargar} />
            ) : !registros.datos ? (
              <Cargando que="los registros" />
            ) : registros.datos.registros.length === 0 ? (
              <p className="estado">Sin registros.</p>
            ) : (
              <ul className="filas">
                {registros.datos.registros.map((r) => (
                  <li key={r.registro} className="fila fila-registro-soporte">
                    <dl>
                      {Object.entries(r.datos).map(([k, v]) => (
                        <div key={k}>
                          <dt className="gris">{k}</dt>
                          <dd>{texto(v)}</dd>
                        </div>
                      ))}
                    </dl>
                  </li>
                ))}
              </ul>
            )}
          </>
        )
      }
    </Cargable>
  );
}

/** Lo que la operadora ve dentro de una sesión de soporte: las áreas que la concesión cubre, solo para leer. */
export function VisorDeSoporte() {
  const yo = useYo();
  const soporte = useSoporte(true);
  const sesion = soporte.datos?.sesiones.find((s) => s.vigente && s.operador === yo.nombre);
  const areas = useAccion<{ areas: Area[] }>(sesion ? "nucleo.listar_areas" : null, {});
  const [area, setArea] = useState("");
  const visibles = sesion ? (sesion.area_id ? [{ area: sesion.area_id, nombre: sesion.area ?? "Área", espacio_id: sesion.espacio_id }] : (areas.datos?.areas ?? []).filter((a) => a.espacio_id === sesion.espacio_id)) : [];
  const elegida = visibles.some((a) => a.area === area) ? area : (visibles[0]?.area ?? "");

  return (
    <div className="pagina">
      <h1 className="titulo-pagina">Datos de soporte</h1>
      <Cargable lectura={soporte} que="tu sesión de soporte">
        {() =>
          !sesion ? (
            <Vacio titulo="No tienes una sesión de soporte abierta.">
              <Link href="/yo/operador" className="boton enlace-boton">
                Abrir una sesión
              </Link>
            </Vacio>
          ) : (
            <section className="hoja">
              <h2>
                {sesion.area ? `${sesion.area} · ${sesion.espacio}` : sesion.espacio} <span>Solo lectura</span>
              </h2>
              {sesion.area_id ? null : areas.error ? (
                <ErrorCarga que="las áreas" error={areas.error} reintentar={areas.recargar} />
              ) : !areas.datos ? (
                <Cargando que="las áreas" />
              ) : null}
              {visibles.length === 0 && (sesion.area_id || areas.datos) ? (
                <p className="estado">No hay áreas visibles en esta sesión.</p>
              ) : (
                <>
                  {visibles.length > 1 && (
                    <Selector etiqueta="Área" value={elegida} onChange={(e) => setArea(e.target.value)}>
                      {visibles.map((a) => (
                        <option key={a.area} value={a.area}>
                          {a.nombre}
                        </option>
                      ))}
                    </Selector>
                  )}
                  {elegida && <Datos key={elegida} areaId={elegida} />}
                </>
              )}
            </section>
          )
        }
      </Cargable>
    </div>
  );
}
