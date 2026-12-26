import { useSearch } from "wouter";
import { Atras } from "../ui/Atras.tsx";
import { useAreas } from "../marco/areas.tsx";
import { PAGINAS, Pestanas } from "./comun.tsx";
import { Deudas } from "./Deudas.tsx";
import { Historial } from "./Historial.tsx";
import { Ingresos } from "./Ingresos.tsx";
import { Suscripciones } from "./Suscripciones.tsx";
import { Inversiones } from "./Inversiones.tsx";
import { Proyecciones } from "./Proyecciones.tsx";
import { PagosDelTelefono } from "./PagosDelTelefono.tsx";
import { RendimientosDelArea } from "./RendimientosDelArea.tsx";
import { PaginaDeAmigos } from "./Amigos.tsx";
import { LoQueTeCuesta } from "../dinero/LoQueTeCuesta.tsx";
import { Semanas } from "./Semanas.tsx";
import { Tandas } from "./Tandas.tsx";
import "./finanzas.css";

const TITULO: Record<string, string> = { ...Object.fromEntries(PAGINAS), amigos: "Entre amigos", semanas: "Semanas cotizadas", costos: "Lo que te cuesta cada cosa", historial: "Historial de «yo»", telefono: "Pagos desde el teléfono" };

/** Las páginas de Finanzas que miran hacia adelante: proyecciones, deudas, ingresos, inversiones y el historial de «yo». */
export function PaginaDeFinanzas({ areaId, pagina }: { areaId: string; pagina: string }) {
  const { areas } = useAreas();
  const busqueda = useSearch();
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
  if (pagina === "amigos") return <PaginaDeAmigos areaId={area.area} grupo={new URLSearchParams(busqueda).get("cuenta") ?? undefined} />;
  if (pagina === "semanas") {
    return (
      <div className="pagina estilo-losa">
        <Semanas area={area} />
      </div>
    );
  }
  if (pagina === "costos") {
    return (
      <div className="pagina estilo-losa">
        <LoQueTeCuesta area={area} />
      </div>
    );
  }
  // las tandas llevan su propio encabezado, con «Nueva tanda» a la derecha
  if (pagina === "tandas") {
    return (
      <div className="pagina estilo-losa">
        <Tandas area={area} />
      </div>
    );
  }
  return (
    <div className="pagina estilo-losa">
      <Atras a={`/a/${area.area}`} nombre={area.nombre} />
      <div className="cab-pagina">
        <h1 className="titulo-pagina">{TITULO[pagina]}</h1>
      </div>
      {pagina !== "telefono" && <Pestanas area={area} actual={pagina} />}
      {pagina === "proyecciones" && <Proyecciones area={area} />}
      {pagina === "deudas" && <Deudas area={area} />}
      {pagina === "ingresos" && <Ingresos area={area} />}
      {pagina === "suscripciones" && <Suscripciones area={area} />}
      {pagina === "inversiones" && <Inversiones area={area} />}
      {pagina === "rendimientos" && <RendimientosDelArea area={area} />}
      {pagina === "historial" && <Historial area={area} />}
      {pagina === "telefono" && <PagosDelTelefono area={area} />}
    </div>
  );
}
