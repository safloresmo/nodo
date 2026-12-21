import { useEffect, useState } from "react";
import { Dialogo } from "./ui/Dialogo.tsx";
import { NOVEDADES, type Novedad, hayNovedadSinVer, leerVistas, novedadesParaMostrar, totalDePuntos } from "./novedades.ts";

export const CLAVE_NOVEDADES = "nodo.novedades.vista";

/** `deLaNueva`: hay una versión sin cargar; sus novedades se piden al servidor, porque las de esta página son las de la versión anterior. */
export function NovedadesDialogo({ abierto, deLaNueva = false, onCerrar }: { abierto: boolean; deLaNueva?: boolean; onCerrar: () => void }) {
  const [lista, setLista] = useState<Novedad[] | null>(deLaNueva ? null : NOVEDADES);
  const [fallo, setFallo] = useState(false);
  const [vistas] = useState(() => localStorage.getItem(CLAVE_NOVEDADES));
  useEffect(() => {
    if (!deLaNueva) return;
    fetch("/novedades.json", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<Novedad[]>) : Promise.reject(new Error(String(r.status)))))
      .then(setLista)
      .catch(() => setFallo(true));
  }, [deLaNueva]);
  const visto = lista && leerVistas(lista, vistas);

  function cerrar() {
    if (lista) localStorage.setItem(CLAVE_NOVEDADES, String(totalDePuntos(lista)));
    onCerrar();
  }

  return (
    <Dialogo abierto={abierto} onCerrar={cerrar} titulo="Qué hay de nuevo">
      {!lista && <p role="status">{fallo ? "No se pudo leer lo nuevo. Toca «Actualizar» y ábrelo otra vez." : "Cargando lo nuevo…"}</p>}
      {lista && deLaNueva && !hayNovedadSinVer(lista, visto) && <p>Esta versión trae arreglos pequeños. Esto es lo último que cambió:</p>}
      {lista &&
        novedadesParaMostrar(lista, visto).map((n) => (
          <section key={n.fecha}>
            <h3>{new Date(`${n.fecha}T12:00`).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" })}</h3>
            <ul>
              {n.puntos.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </section>
        ))}
      <div className="acciones">
        <button type="button" className="boton pri" onClick={cerrar}>
          Cerrar
        </button>
      </div>
    </Dialogo>
  );
}
