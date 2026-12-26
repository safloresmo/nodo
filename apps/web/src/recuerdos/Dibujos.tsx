import { CalendarioDeMes } from "../ui/CalendarioDeMes.tsx";
import type { DiaDelMes } from "./datos.ts";

// Los dibujos de Recuerdos. El calendario del mes es el dibujo de sus datos: un punto lleno en los días con línea y uno hueco en los
// que solo tienen algo de otras áreas. Nada de rojo ni de días vacíos que reprochar. Los colores salen de las variables de @nodo/ui.

export function Calendario({ mes, alCambiarMes, hoy, dias, alAbrir }: { mes: string; alCambiarMes: (m: string) => void; hoy: string; dias: DiaDelMes[]; alAbrir: (dia: string) => void }) {
  const por = new Map(dias.map((d) => [d.dia, d]));
  return (
    <CalendarioDeMes
      mes={mes}
      alCambiarMes={alCambiarMes}
      hoy={hoy}
      hasta={hoy.slice(0, 7)}
      etiquetaDeDia={(f) => {
        const d = por.get(f);
        return d?.recuerdo ? "con una línea" : d?.otras ? "con algo de otras áreas" : "sin nada";
      }}
      elegido={null}
      alElegir={(f) => f <= hoy && alAbrir(f)}
      dia={(x) => {
        const d = x.delMes ? por.get(x.fecha) : undefined;
        return (
          <span className={`re-dia${d?.recuerdo ? " lleno" : ""}${d && !d.recuerdo && d.otras ? " otras" : ""}${x.fecha > hoy ? " futuro" : ""}`}>
            {x.numero}
            <i aria-hidden="true" />
          </span>
        );
      }}
    />
  );
}
