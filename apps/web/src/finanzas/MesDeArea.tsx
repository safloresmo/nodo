import { useAreas } from "../marco/areas.tsx";
import { Cargando } from "../ui/Estados.tsx";
import { PaginaMes } from "./Mes.tsx";

/** La ruta de «Cierre de mes»: busca el área y, si no es de Finanzas o no existe, lo dice. */
export function MesDeArea({ areaId }: { areaId: string }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  if (!areas.length) return <Cargando que="el área" />;
  if (!area || area.modulo !== "finanzas") {
    return (
      <div className="pagina">
        <div className="estado">
          <p>Esta área no existe, no es de Finanzas o no tienes acceso a ella.</p>
        </div>
      </div>
    );
  }
  return <PaginaMes area={area} />;
}
