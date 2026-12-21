import { Atras } from "../ui/Atras.tsx";
import { useAreas } from "../marco/areas.tsx";
import { PAGINAS, Pestanas } from "./comun.tsx";
import { Deudas } from "./Deudas.tsx";
import { Historial } from "./Historial.tsx";
import { Ingresos } from "./Ingresos.tsx";
import { Inversiones } from "./Inversiones.tsx";
import { Proyecciones } from "./Proyecciones.tsx";
import { PagosDelTelefono } from "./PagosDelTelefono.tsx";
import { RendimientosDelArea } from "./RendimientosDelArea.tsx";
import "./finanzas.css";

const TITULO: Record<string, string> = { ...Object.fromEntries(PAGINAS), historial: "Historial de «yo»", telefono: "Pagos desde el teléfono" };

/** Las páginas de Finanzas que miran hacia adelante: proyecciones, deudas, ingresos, inversiones y el historial de «yo». */
export function PaginaDeFinanzas({ areaId, pagina }: { areaId: string; pagina: string }) {
  const { areas } = useAreas();
  const area = areas.find((a) => a.area === areaId);
  if (!area || area.modulo !== "finanzas" || !TITULO[pagina] || (pagina === "historial" && area.nivel !== "definicion")) {
    return (
      <div className="pagina">
        <div className="estado">
          <p>Esta página no existe, el área no es de Finanzas o no tienes acceso a ella.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="pagina">
      <Atras a={`/a/${area.area}`} nombre={area.nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">{TITULO[pagina]}</h1>
      </div>
      {pagina !== "telefono" && <Pestanas area={area} actual={pagina} />}
      {pagina === "proyecciones" && <Proyecciones area={area} />}
      {pagina === "deudas" && <Deudas area={area} />}
      {pagina === "ingresos" && <Ingresos area={area} />}
      {pagina === "inversiones" && <Inversiones area={area} />}
      {pagina === "rendimientos" && <RendimientosDelArea area={area} />}
      {pagina === "historial" && <Historial area={area} />}
      {pagina === "telefono" && <PagosDelTelefono area={area} />}
    </div>
  );
}
