import { useId } from "react";
import type { DePlataforma, Titulo } from "./datos.ts";
import { horas } from "./datos.ts";

// Los dibujos de Ver y jugar, hechos con lo que la persona anotó: una tira de película con un cuadro por día del mes (su alto es el tiempo
// de ese día), una barra repartida entre las plataformas y la regla de capítulos de una serie. Las portadas van en Caratula.tsx; aquí todo se pinta con
// variables de diseño.

/** Un cuadro por día del mes; el alto del relleno es el tiempo de ese día contra el día más largo. */
export function TiraDelMes({ porDia, hoy }: { porDia: number[]; hoy: string }) {
  const id = useId();
  const dia = Number(hoy.slice(8, 10));
  const mayor = Math.max(60, ...porDia);
  const ancho = 12;
  const total = porDia.reduce((a, x) => a + x, 0);
  const W = porDia.length * ancho + 8;
  return (
    <svg className="v-tira" viewBox={`0 0 ${W} 74`} role="img" aria-labelledby={id} preserveAspectRatio="xMidYMid meet">
      <title id={id}>{total > 0 ? `Tu mes día por día: ${horas(total)} horas en total` : "Tu mes día por día: aún sin ratos"}</title>
      <rect x="0" y="0" width={W} height="74" rx="5" className="v-cinta" />
      {porDia.map((_, i) => (
        <g key={i}>
          <rect x={4 + i * ancho + 2} y="4" width="4" height="5" rx="1" className="v-hoyo" />
          <rect x={4 + i * ancho + 2} y="65" width="4" height="5" rx="1" className="v-hoyo" />
        </g>
      ))}
      {porDia.map((m, i) => {
        const alto = m > 0 ? Math.max(4, Math.round((m / mayor) * 44)) : 0;
        return (
          <g key={i}>
            <rect x={4 + i * ancho + 1} y="13" width={ancho - 2} height="48" rx="2" className={i + 1 === dia ? "v-cuadro v-hoy" : "v-cuadro"} />
            {alto > 0 && <rect x={4 + i * ancho + 2} y={59 - alto} width={ancho - 4} height={alto} rx="1.5" className="v-relleno" />}
          </g>
        );
      })}
    </svg>
  );
}

/** Una barra repartida por plataforma según las horas del mes; cada tramo se rotula debajo. */
export function RepartoPorPlataforma({ lista }: { lista: DePlataforma[] }) {
  const id = useId();
  const total = lista.reduce((a, p) => a + p.minutos_mes, 0);
  if (total <= 0) return null;
  let x = 0;
  return (
    <svg className="v-reparto" viewBox="0 0 300 14" role="img" aria-labelledby={id} preserveAspectRatio="none">
      <title id={id}>{lista.map((p) => `${p.plataforma}: ${p.tiempo_mes}`).join(", ")}</title>
      {lista.map((p, i) => {
        const w = (p.minutos_mes / total) * 300;
        const r = <rect key={p.plataforma} x={x} y="0" width={Math.max(0, w - 2)} height="14" rx="3" className={`v-tramo v-t${i % 5}`} />;
        x += w;
        return r;
      })}
    </svg>
  );
}

/** La regla de una serie: una marca por capítulo visto de la temporada (hasta 24); en un juego, una barra de horas; en una película, un círculo. */
export function Avance({ t }: { t: Titulo }) {
  const id = useId();
  if (t.tipo === "Serie") {
    const n = Math.min(24, t.capitulo ?? 0);
    return (
      <svg className="v-regla" viewBox="0 0 240 14" role="img" aria-labelledby={id} preserveAspectRatio="xMinYMid meet">
        <title id={id}>{t.avance ?? "Sin capítulos vistos"}</title>
        {Array.from({ length: 24 }, (_, i) => (
          <rect key={i} x={i * 10} y="2" width="7" height="10" rx="2" className={i < n ? "v-marca v-vista" : "v-marca"} />
        ))}
      </svg>
    );
  }
  const pct = Math.min(100, (t.minutos_total / 60 / 40) * 100);
  return (
    <svg className="v-regla" viewBox="0 0 240 14" role="img" aria-labelledby={id} preserveAspectRatio="none">
      <title id={id}>{t.minutos_total > 0 ? `${t.tiempo} en total` : "Sin ratos"}</title>
      <rect x="0" y="4" width="240" height="6" rx="3" className="v-marca" />
      {t.minutos_total > 0 && <rect x="0" y="4" width={Math.max(6, (pct / 100) * 240)} height="6" rx="3" className="v-marca v-vista" />}
    </svg>
  );
}
