import { useAreas } from "../marco/areas.tsx";
import { Cargando } from "../ui/Estados.tsx";
import { PaginaMovimientos } from "./Movimientos.tsx";

/** La ruta de «Movimientos»: busca el área y, si no es de Finanzas o no existe, lo dice. */
export function MovimientosDeArea({ areaId }: { areaId: string }) {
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
  return <PaginaMovimientos area={area} />;
}
