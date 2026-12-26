import { useState } from "react";
import { Objeto } from "../ui/objetos/Objeto.tsx";
import { Atras } from "../ui/Atras.tsx";
import { useLocation } from "wouter";
import { ErrorDeAccion, accion, useAccion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { EditorColeccion } from "./EditorColeccion.tsx";
import { type Coleccion, visibles } from "./campos.ts";
import "./editor.css";

interface AreaConColecciones {
  area: string;
  nombre: string;
  colecciones: { coleccion: string; clave: string; nombre: string }[];
}

/** Las colecciones de un área: la lista y, al abrir una, su editor. */
export function Colecciones({ areaId }: { areaId: string }) {
  const areas = useAccion<{ areas: AreaConColecciones[] }>("nucleo.listar_areas");
  const [abierta, setAbierta] = useState<string | "nueva" | null>(null);
  const [recien, setRecien] = useState<Coleccion | null>(null);
  const area = areas.datos?.areas.find((a) => a.area === areaId);
  const { define } = useNivel(areaId);

  return (
    <div className="pagina-editor estilo-losa">
      <Atras a={`/a/${areaId}`} nombre={area?.nombre ?? "Área"} />
      <div className="cab-area">
        <h1 className="titulo-pagina">Colecciones</h1>
      </div>
      <Cargable lectura={areas} que="las colecciones">
        {() =>
          !area ? (
            <div className="estado">
              <p>Esta área no existe o no tienes acceso a ella.</p>
            </div>
          ) : abierta && define ? (
            <>
              {recien && <SiguientePaso coleccion={recien} />}
              <EditorColeccion
                key={abierta}
                areaId={areaId}
                coleccionId={abierta === "nueva" ? null : abierta}
                clavesUsadas={area.colecciones.map((c) => c.clave)}
                alVolver={() => {
                  setAbierta(null);
                  setRecien(null);
                }}
                alGuardar={(c, nueva) => {
                  areas.recargar();
                  if (nueva) {
                    setRecien(c);
                    setAbierta(c.coleccion);
                  } else setAbierta(null);
                }}
              />
            </>
          ) : (
            <>
              <ul className="lista-colecciones">
                {area.colecciones.map((c) => (
                  <Fila key={c.coleccion} id={c.coleccion} nombre={c.nombre} abrir={define ? () => setAbierta(c.coleccion) : undefined} />
                ))}
              </ul>
              {area.colecciones.length === 0 && (
                <div className="hoja vacio-editor">
                  <p className="vacio-titulo">Esta área aún no tiene colecciones.</p>
                  <p className="gris">Una colección es una tabla de datos con los campos que tú elijas: gastos, lecturas, pendientes, lo que necesites.</p>
                </div>
              )}
              {define ? (
                <div>
                  <button type="button" className="boton pri" onClick={() => setAbierta("nueva")}>
                    Nueva colección
                  </button>
                </div>
              ) : (
                <p className="pie">No tienes permiso para cambiar las colecciones de esta área. Pídeselo a quien administra el espacio.</p>
              )}
            </>
          )
        }
      </Cargable>
    </div>
  );
}

function Fila({ id, nombre, abrir }: { id: string; nombre: string; abrir?: () => void }) {
  const c = useAccion<Coleccion>("nucleo.describir_coleccion", { coleccion: id });
  const n = c.datos ? visibles(c.datos.campos).length : null;
  return (
    <li className="hoja fila-coleccion">
      {abrir ? (
        <button type="button" className="fila-toque" onClick={abrir} aria-label={`Abrir la colección ${nombre}`}>
          <Objeto que="caja" />
          <span className="crece">
            <b className="fila-nombre">{nombre}</b>
            <span className="gris">{n === null ? "Contando campos…" : n === 1 ? "1 campo" : `${n} campos`}</span>
          </span>
          <span aria-hidden="true">›</span>
        </button>
      ) : (
        <div className="crece">
          <h2>{nombre}</h2>
          <p className="gris">{n === null ? "Contando campos…" : n === 1 ? "1 campo" : `${n} campos`}</p>
        </div>
      )}
    </li>
  );
}

/** Tras crear una colección, el camino corto a verla: un tablero con su lista. */
function SiguientePaso({ coleccion }: { coleccion: Coleccion }) {
  const [, irA] = useLocation();
  const avisar = useAviso();
  const { recargar } = useAreas();
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function crear() {
    setOcupado(true);
    setError(null);
    const campos = visibles(coleccion.campos).slice(0, 3).map(([k]) => k);
    try {
      const t = await accion<{ tablero: string }>("nucleo.crear_tablero", {
        area: coleccion.area,
        nombre: coleccion.nombre,
        definicion: { bloques: [{ id: "lista", tipo: "lista", ancho: 12, opciones: { titulo: coleccion.nombre, coleccion: coleccion.coleccion, campos } }] },
        motivo: "creado desde la web",
      });
      recargar();
      avisar(`Se creó el tablero «${coleccion.nombre}».`);
      irA(`/a/${coleccion.area}/${t.tablero}`);
    } catch (e) {
      setOcupado(false);
      setError(e instanceof ErrorDeAccion ? e.message : "No se pudo crear el tablero.");
    }
  }

  return (
    <div className="hoja siguiente-paso" role="status">
      <div className="crece">
        <p className="vacio-titulo">«{coleccion.nombre}» está lista.</p>
        <p className="gris">Para ver y añadir registros hace falta un tablero. Se crea con una lista de esta colección, y después puedes cambiarla.</p>
        {error && (
          <p className="error-formulario" role="alert">
            {error}
          </p>
        )}
      </div>
      <button type="button" className="boton pri" onClick={crear} disabled={ocupado}>
        {ocupado ? "Creando…" : "Crear un tablero con una lista de esta colección"}
      </button>
    </div>
  );
}
