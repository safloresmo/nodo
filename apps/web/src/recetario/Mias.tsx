import { Link } from "wouter";
import { rutas } from "./datos.ts";
import { Rejilla, useListado } from "./Rejilla.tsx";

/** «Mías»: lo personal. Las recetas guardadas, las que subí y, aparte, las que archivé. */
export function Mias({ area }: { area: string }) {
  const guardadas = useListado({ pestana: "guardadas", orden: "recientes" });
  const subidas = useListado({ pestana: "mias", orden: "recientes" });
  const vivas = subidas.items?.filter((r) => !r.archivada);
  const archivadas = subidas.items?.filter((r) => r.archivada) ?? [];
  const sub = { ...subidas, items: vivas ?? null, setItems: subidas.setItems };
  const r = rutas(area);
  return (
    <>
      <section aria-labelledby="rec-guardadas" className="rec-seccion">
        <h2 id="rec-guardadas">Guardadas</h2>
        <Rejilla
          area={area}
          listado={guardadas}
          vacio={
            <div className="rec-vacio">
              <p className="gris">Todavía no guardas ninguna receta.</p>
              <Link href={r.recetas} className="boton">
                Ver recetas
              </Link>
            </div>
          }
        />
      </section>
      <section aria-labelledby="rec-subidas" className="rec-seccion">
        <h2 id="rec-subidas">Subidas por mí</h2>
        <Rejilla
          area={area}
          propias
          listado={sub}
          vacio={
            <div className="rec-vacio">
              <p className="gris">Todavía no subes ninguna receta.</p>
              <Link href={r.crear} className="boton pri">
                Crear una receta
              </Link>
            </div>
          }
        />
      </section>
      {archivadas.length > 0 && (
        <section aria-labelledby="rec-archivadas" className="rec-seccion">
          <h2 id="rec-archivadas">Archivadas</h2>
          <p className="gris">Nadie más las ve. Ábrelas para restaurarlas.</p>
          <Rejilla area={area} propias listado={{ ...subidas, items: archivadas, siguiente: null }} vacio={null} />
        </section>
      )}
    </>
  );
}
