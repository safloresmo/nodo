// Los dibujos de Trabajo hechos con los datos de la persona: la jornada de hoy y los siete días de la semana. Solo variables de color.

const minutos = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
export const horaTexto = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(Math.round(min % 60)).padStart(2, "0")}`;

export interface Jornada {
  entrada: string;
  salida: string;
  descanso: number;
  /** minutos del día en que se fichó la entrada, si ya está en turno */
  desde: number | null;
  /** minutos del día de ahora, si el turno es el de hoy */
  ahora: number | null;
}

/** El eje de la barra: el turno con un par de horas de aire, sin salirse del día (un turno de noche sigue al día siguiente). */
export function ejeDe(j: Pick<Jornada, "entrada" | "salida">) {
  const e = minutos(j.entrada);
  let s = minutos(j.salida);
  if (s <= e) s += 1440;
  const a = Math.max(0, Math.floor((e - 120) / 60) * 60);
  const b = Math.min(2880, Math.ceil((s + 120) / 60) * 60);
  return { e, s, a, b };
}

/** La barra del día: la pista, el turno, el descanso, lo que llevas y dónde vas ahora. Es solo el dibujo: el dato va también en texto. */
export function BarraDeJornada({ jornada }: { jornada: Jornada | null }) {
  const W = 600;
  const x = (min: number, a: number, b: number) => 12 + ((Math.min(Math.max(min, a), b) - a) / (b - a)) * (W - 24);
  if (!jornada)
    return (
      <svg className="trabajo-barra" viewBox={`0 0 ${W} 72`} aria-hidden="true" focusable="false">
        <rect x="12" y="26" width={W - 24} height="22" rx="11" className="pista" />
        <path d="M12 60 V66 M156 60 V66 M300 60 V66 M444 60 V66 M588 60 V66" className="marca" />
      </svg>
    );
  const { e, s, a, b } = ejeDe(jornada);
  const xe = x(e, a, b);
  const xs = x(s, a, b);
  const ahora = jornada.ahora !== null && jornada.ahora < a ? jornada.ahora + 1440 : jornada.ahora;
  const hasta = jornada.desde !== null && ahora !== null ? Math.min(Math.max(ahora, jornada.desde), s) : null;
  const mitad = (e + s) / 2;
  const corte = (jornada.descanso / (b - a)) * (W - 24);
  const pasos: number[] = [];
  for (let m = Math.ceil(a / 120) * 120; m <= b; m += 120) pasos.push(x(m, a, b));
  return (
    <svg className="trabajo-barra" viewBox={`0 0 ${W} 72`} aria-hidden="true" focusable="false">
      <rect x="12" y="26" width={W - 24} height="22" rx="11" className="pista" />
      <rect x={xe} y="26" width={Math.max(8, xs - xe)} height="22" rx="11" className="turno" />
      {jornada.desde !== null && hasta !== null && <rect x={x(jornada.desde, a, b)} y="26" width={Math.max(8, x(hasta, a, b) - x(jornada.desde, a, b))} height="22" rx="11" className="llevas" />}
      {jornada.descanso > 0 && <rect x={x(mitad, a, b) - corte / 2} y="22" width={Math.max(4, corte)} height="30" className="descanso" />}
      <path d={pasos.map((p) => `M${p} 60 V66`).join(" ")} className="marca" />
      <circle cx={xe} cy="37" r="7" className="punta" />
      <circle cx={xs} cy="37" r="7" className="punta" />
      {ahora !== null && ahora >= a && ahora <= b && (
        <g className="ahora">
          <path d={`M${x(ahora, a, b)} 18 V56`} />
          <path d={`M${x(ahora, a, b) - 7} 6 H${x(ahora, a, b) + 7} L${x(ahora, a, b)} 18 Z`} className="flecha" />
        </g>
      )}
    </svg>
  );
}

/** Un día de la semana como tarjeta de checador: la inicial, una marca si hubo trabajo y las horas. */
export function TarjetaDeDia({ inicial, horas, estado, hoy = false }: { inicial: string; horas: number; estado: "hecho" | "hoy" | "toca" | "libre"; hoy?: boolean }) {
  return (
    <li className={`trabajo-checador ${estado}${hoy ? " es-hoy" : ""}`} aria-current={hoy ? "date" : undefined}>
      <svg viewBox="0 0 40 52" aria-hidden="true" focusable="false">
        <rect x="3" y="3" width="34" height="46" rx="7" className="papel" />
        <path d="M11 14 H29" className="raya" />
        {horas > 0 ? <path d="M12 31 L18 37 L29 23" className="visto" /> : <path d="M13 32 H27" className="vacio" />}
      </svg>
      <b>{inicial}</b>
      <span>{horas > 0 ? `${Math.round(horas * 10) / 10} h` : estado === "toca" ? "toca" : "—"}</span>
    </li>
  );
}
