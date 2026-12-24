import { useMemo, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { Gasto } from "../finanzas/Gasto.tsx";
import { useAreas } from "../marco/areas.tsx";
import { Captura, ElegirColeccion } from "../paleta/Captura.tsx";
import { leerCompartido } from "./rellenar.ts";
import "../paginas/paginas.css";
import "./recibir.css";

/**
 * Destino de «Compartir» hacia Nodo (`/compartir?titulo&texto&url`): enseña lo que llegó y deja elegir dónde guardarlo.
 * Funciona donde el sistema admite `share_target` (Android, Chrome de escritorio); Safari del iPhone no lo admite.
 */
export function Recibir() {
  const busqueda = useSearch();
  const c = useMemo(() => leerCompartido(busqueda), [busqueda]);
  const { areas } = useAreas();
  const [, ir] = useLocation();
  const [lista, setLista] = useState(false);
  const [captura, setCaptura] = useState<string | null>(null);
  const [gasto, setGasto] = useState<{ area: string; clase: "gasto" | "ingreso" } | null>(null);
  const areaGasto = areas.find((a) => a.area === gasto?.area);
  const alGuardar = () => ir("/");

  return (
    <div className="pagina">
      <h1 className="titulo-pagina">Compartido</h1>
      <section className="hoja">
        {c ? (
          <>
            <h2>Lo que llegó</h2>
            <p>{c.texto}</p>
            {c.enlace && (
              <p className="gris enlace-largo">
                {c.enlace}
              </p>
            )}
            <div className="pie-hoja">
              <button type="button" className="boton pri" onClick={() => setLista(true)} aria-haspopup="dialog">
                Elegir dónde guardarlo
              </button>
              <Link href="/" className="boton enlace-boton">
                Descartar
              </Link>
            </div>
          </>
        ) : (
          <>
            <h2>No llegó nada para guardar</h2>
            <p className="gris">Comparte un texto o un enlace desde otra aplicación y elige Nodo.</p>
            <div className="pie-hoja">
              <Link href="/" className="boton enlace-boton">
                Ir al inicio
              </Link>
            </div>
          </>
        )}
      </section>
      <ElegirColeccion
        abierto={lista}
        areas={areas}
        alElegir={(col) => (setLista(false), setCaptura(col))}
        alGasto={areas.some((a) => a.modulo === "finanzas" && a.nivel !== "leer") ? (a, clase) => (setLista(false), setGasto({ area: a, clase })) : undefined}
        alCerrar={() => setLista(false)}
      />
      {captura && <Captura coleccion={captura} inicial={c ?? undefined} alCerrar={() => setCaptura(null)} alGuardar={alGuardar} />}
      {areaGasto && <Gasto area={areaGasto} clase={gasto?.clase} concepto={c?.texto} alCerrar={() => setGasto(null)} alGuardar={alGuardar} />}
    </div>
  );
}
