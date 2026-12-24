import { DIAS_CORTOS, type DiaDelMes, semanasDe } from "./datos.ts";

// Los dibujos de Recuerdos. El calendario del mes es el dibujo de sus datos: un punto lleno en los días con línea y uno hueco en los
// que solo tienen algo de otras áreas. Nada de rojo ni de días vacíos que reprochar. Los colores salen de las variables de @nodo/ui.

export function Calendario({ mes, hoy, dias, alAbrir }: { mes: string; hoy: string; dias: DiaDelMes[]; alAbrir: (dia: string) => void }) {
  const por = new Map(dias.map((d) => [d.dia, d]));
  return (
    <table className="re-calendario">
      <thead>
        <tr>
          {DIAS_CORTOS.map((d, i) => (
            <th key={i} scope="col" aria-hidden="true">
              {d}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {semanasDe(mes).map((semana, i) => (
          <tr key={i}>
            {semana.map((dia, j) => {
              if (!dia) return <td key={j} />;
              const d = por.get(dia);
              const futuro = dia > hoy;
              const estado = d?.recuerdo ? "con una línea" : d?.otras ? "con algo de otras áreas" : "sin nada";
              return (
                <td key={j}>
                  <button type="button" className={`re-dia${dia === hoy ? " hoy" : ""}${d?.recuerdo ? " lleno" : ""}${d && !d.recuerdo && d.otras ? " otras" : ""}`} disabled={futuro} onClick={() => alAbrir(dia)} aria-label={`${Number(dia.slice(8))}, ${estado}`}>
                    <span>{Number(dia.slice(8))}</span>
                    <i aria-hidden="true" />
                  </button>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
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
