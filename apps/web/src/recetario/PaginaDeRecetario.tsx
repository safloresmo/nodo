import { useState } from "react";
import { Link, useLocation } from "wouter";
import { ErrorDeAccion, accion } from "../lib/api.ts";
import { useAreas } from "../marco/areas.tsx";
import { useAviso } from "../ui/Aviso.tsx";
import { Confirmar } from "../ui/Dialogo.tsx";
import { SIN_FILTROS, rutas } from "./datos.ts";
import { Crear } from "./Crear.tsx";
import { Mias } from "./Mias.tsx";
import { Ficha } from "./Ficha.tsx";
import { Lista } from "./Lista.tsx";
import "../editor/editor.css";
import "./recetario.css";

/**
 * El área de Recetario, con una dirección por pantalla (`/a/:area/recetario/…`): «recetas» (solo ver), «crear», «mias»,
 * `receta/:id` (con `/cocinar` y `/editar`). `resto` es lo que sigue a `/recetario/`.
 */
export function PaginaDeRecetario({ areaId, resto }: { areaId: string; resto: string }) {
  const { areas, recargar } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  const [, irA] = useLocation();
  const avisar = useAviso();
  const [filtros, setFiltros] = useState(SIN_FILTROS);
  const r = rutas(areaId);
  const [, ...partes] = ["", ...resto.split("/").filter(Boolean)];
  const [pantalla = "recetas", id, accion_] = partes;
  const abierta = pantalla === "receta" && id ? (accion_ === "editar" ? "editar" : "ficha") : pantalla === "crear" ? "crear" : pantalla === "mias" ? "mias" : "recetas";
  const [quitando, setQuitando] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  async function quitar() {
    setOcupado(true);
    try {
      await accion("recetario.quitar_recetario", {});
      await recargar();
      avisar("Quitaste el Recetario. Tus recetas siguen publicadas y tus favoritos se conservan.");
      irA("/");
    } catch (e) {
      setQuitando(false);
      avisar(e instanceof ErrorDeAccion ? e.message : "No se pudo quitar el Recetario.");
    }
    setOcupado(false);
  }

  return (
    <div className="pagina-area pagina-recetario estilo-losa">
      {abierta !== "ficha" && (
      <div className="cab-area">
        <h1 className="titulo-pagina">{area?.nombre ?? "Recetario"}</h1>
        {area?.nivel === "definicion" && (abierta === "recetas" || abierta === "mias") && (
          <details className="menu-area rec-ajustes">
            <summary className="boton">Ajustes</summary>
            <div className="menu-area-lista">
              <button type="button" onClick={(e) => ((e.currentTarget.closest("details") as HTMLDetailsElement).open = false, setQuitando(true))}>
                Quitar el Recetario
              </button>
            </div>
          </details>
        )}
      </div>
      )}
      {(abierta === "recetas" || abierta === "crear" || abierta === "mias") && (
        <nav className="rec-tabs" aria-label="Recetario" data-pestanas>
          {([["recetas", "Recetas", r.recetas], ["crear", "Crear", r.crear], ["mias", "Mías", r.mias]] as const).map(([k, t, href]) => (
            <Link key={k} href={href} aria-current={abierta === k ? "page" : undefined}>
              {t}
            </Link>
          ))}
        </nav>
      )}
      {abierta === "recetas" && <Lista area={areaId} filtros={filtros} cambiar={setFiltros} />}
      {abierta === "mias" && <Mias area={areaId} />}
      {abierta === "crear" && <Crear area={areaId} />}
      {abierta === "ficha" && <Ficha key={id} area={areaId} id={id!} cocinando={accion_ === "cocinar"} />}
      {abierta === "editar" && <Crear key={id} area={areaId} id={id} />}
      <Confirmar
        abierto={quitando}
        titulo="¿Quitar el Recetario?"
        texto="Dejas de ver las recetas de los demás. Las que subiste siguen publicadas hasta que las archives, y tus favoritos se conservan por si vuelves."
        accion="Quitar el Recetario"
        ocupado={ocupado}
        onCerrar={() => setQuitando(false)}
        onConfirmar={() => void quitar()}
      />
    </div>
  );
}
