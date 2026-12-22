import { Linea } from "../bloques/Linea.tsx";
import { useAccion } from "../lib/api.ts";
import { fechaCorta } from "../lib/formato.ts";
import { PALABRA, estaOculto } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { type Area } from "../marco/areas.tsx";
import { Dialogo } from "../ui/Dialogo.tsx";
import { Cargable } from "../ui/Estados.tsx";
import { medidaTexto, useCambiosDeSalud } from "./datos.ts";

interface Progreso {
  ejercicio: string;
  medida: "peso" | "repeticiones" | "duracion";
  sesiones: number;
  puntos: { fecha: string; valor: number }[];
  rm: { fecha: string; valor: number }[];
  record: { valor: number; reps: number | null; fecha: string } | null;
  ultimas: { fecha: string; series: { peso_kg: number | null; repeticiones: number | null; duracion_seg: number | null }[] }[];
}

const kilos = (n: number) => (estaOculto() ? PALABRA : `${medidaTexto(n)} kg`);
const veces = (n: number) => `${n} ${n === 1 ? "repetición" : "repeticiones"}`;
const cuanto = (p: Progreso, v: number) => (p.medida === "peso" ? kilos(v) : p.medida === "repeticiones" ? veces(v) : `${v} s`);
const serieTexto = (s: Progreso["ultimas"][number]["series"][number]) =>
  s.peso_kg && s.repeticiones ? `${s.repeticiones} × ${kilos(s.peso_kg)}` : s.repeticiones ? veces(s.repeticiones) : s.duracion_seg ? `${s.duracion_seg} s` : "sin datos";
const MEDIDA = { peso: "Mejor peso", repeticiones: "Más repeticiones", duracion: "Más tiempo" } as const;

/** Cómo va un ejercicio: su mejor marca por sesión en una gráfica, el récord y sus últimas 5 sesiones. Sin consejos: solo lo que registraste. */
export function ProgresoDeEjercicio({ area, ejercicio, alCerrar }: { area: Area; ejercicio: string; alCerrar: () => void }) {
  const lectura = useAccion<{ progreso: Progreso | null }>("salud.resumen_salud", { area: area.area, campos: [], ejercicio });
  useCambiosDeSalud(lectura.recargar);
  const oculto = useOculto();
  return (
    <Dialogo abierto onCerrar={alCerrar} titulo={ejercicio} clase="captura captura-salud" area="salud">
      <Cargable lectura={lectura} que="el progreso">
        {({ progreso: p }) => {
          if (!p) return <p className="sal-honesto">Todavía no hay series con datos de este ejercicio.</p>;
          const unica = p.puntos.length < 2;
          const d = {
            estado: "ok" as const,
            tipo: "linea" as const,
            puntos: p.puntos,
            formato: "numero" as const,
            nombre: MEDIDA[p.medida],
            ...(p.rm.length >= 2 ? { referencia: { nombre: "1RM estimado", puntos: p.rm } } : {}),
          };
          return (
            <div className="sal-progreso">
              {p.record && (
                <p>
                  <strong>Récord:</strong> {cuanto(p, p.record.valor)}
                  {p.medida === "peso" && p.record.reps ? ` × ${p.record.reps}` : ""}, desde el {fechaCorta(p.record.fecha)}.
                </p>
              )}
              {p.medida === "peso" && oculto ? (
                <p className="sal-honesto">Los kilos están ocultos, así que la gráfica también.</p>
              ) : unica ? (
                <p className="sal-honesto" role="status">
                  Solo hay una sesión con este ejercicio ({fechaCorta(p.puntos[0]!.fecha)}: {cuanto(p, p.puntos[0]!.valor)}). La gráfica aparece con la segunda.
                </p>
              ) : (
                <Linea d={d} titulo={`${p.ejercicio}: ${MEDIDA[p.medida].toLowerCase()} por sesión`} agrupar="dia" coleccion="" forma="linea" />
              )}
              <h3>Últimas {p.ultimas.length === 1 ? "sesión" : `${p.ultimas.length} sesiones`}</h3>
              <ul className="sal-historial">
                {p.ultimas.map((u) => (
                  <li key={u.fecha}>
                    <span className="sal-fecha">{fechaCorta(u.fecha)}</span>
                    <span className="sal-historial-texto">
                      <strong>{u.series.map(serieTexto).join(" · ")}</strong>
                    </span>
                  </li>
                ))}
              </ul>
              <div className="acciones">
                <button type="button" className="boton" onClick={alCerrar}>
                  Cerrar
                </button>
              </div>
            </div>
          );
        }}
      </Cargable>
    </Dialogo>
  );
}
