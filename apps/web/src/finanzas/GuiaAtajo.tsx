import { Link } from "wouter";
import { useAreas } from "../marco/areas.tsx";

/** Los pagos con Apple Pay o Google Pay se conectan desde Finanzas: aquí solo se lleva ahí. */
export function GuiaAtajo() {
  const finanzas = useAreas().areas.filter((a) => a.modulo === "finanzas" && a.nivel !== "leer");
  if (finanzas.length === 0) return null;
  return (
    <p className="pie-hoja">
      {finanzas.map((a) => (
        <Link key={a.area} className="boton" href={`/a/${a.area}/finanzas/telefono`}>
          {finanzas.length > 1 ? `Pagos desde el teléfono en «${a.nombre}»` : "Conectar los pagos del teléfono"}
        </Link>
      ))}
    </p>
  );
}
