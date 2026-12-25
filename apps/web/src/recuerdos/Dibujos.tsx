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

/** Una página en blanco con un solo punto: lo que se ve cuando aún no hay nada escrito. */
export function PaginaVacia() {
  return (
    <svg className="re-vacio-dibujo" viewBox="0 0 200 160" aria-hidden="true" focusable="false">
      <rect x="40" y="14" width="120" height="132" rx="10" className="re-hoja-papel" />
      <line x1="60" y1="44" x2="140" y2="44" className="re-renglon" />
      <line x1="60" y1="66" x2="140" y2="66" className="re-renglon" />
      <line x1="60" y1="88" x2="118" y2="88" className="re-renglon" />
      <circle cx="132" cy="120" r="8" className="re-punto-solo" />
    </svg>
  );
}
