import { Link } from "wouter";
import { useAreas } from "../marco/areas.tsx";

/** «Editar el empleo»: abre la ficha del empleo en su área; sin el empleo a mano, lleva a las colecciones del área. */
export function EditarEmpleo({ areaId, empleo, principal }: { areaId: string; empleo: string; principal?: boolean }) {
  const { areas } = useAreas();
  const coleccion = areas.find((a) => a.area === areaId)?.colecciones.find((c) => c.clave === "empleos")?.coleccion;
  const href = coleccion && empleo ? `/a/${areaId}?coleccion=${coleccion}&registro=${empleo}` : `/a/${areaId}/colecciones`;
  return (
    <Link href={href} className={principal ? "boton pri" : "boton"}>
      Editar el empleo
    </Link>
  );
}
