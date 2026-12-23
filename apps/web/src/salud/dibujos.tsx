import { type CSSProperties, useId } from "react";

// Los dibujos de Salud hechos con los datos de la persona: cada uno dice lo mismo que el texto de al lado y va con aria-hidden.

export interface Hito {
  /** Hora decimal del día (8.5 = 8:30). */
  hora: number;
  tipo: "toma" | "cita";
  /** Para una toma: todas hechas. Para una cita: la de hoy sin vencer. */
  hecho: boolean;
  /** Cuántas tomas caen a esa hora. */
  n?: number;
}

const X0 = 36;
const ANCHO = 528;
const SUELO = 150;
const ALTO_ARCO = 118;
const DESDE = 6;
const HASTA = 22;
const punto = (hora: number) => {
  const t = Math.max(0, Math.min(1, (hora - DESDE) / (HASTA - DESDE)));
  return { x: X0 + ANCHO * t, y: SUELO - ALTO_ARCO * Math.sin(Math.PI * t) };
};
const ARCO = Array.from({ length: 33 }, (_, i) => {
  const p = punto(DESDE + ((HASTA - DESDE) * i) / 32);
  return `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
}).join("");

/** El día como un arco de la mañana a la noche: el sol está en la hora de ahora y cada toma o cita, a su hora. */
export function ArcoDelDia({ hitos, ahora }: { hitos: Hito[]; ahora: number }) {
  const id = useId();
  const sol = punto(ahora);
  const t = Math.max(0, Math.min(1, (ahora - DESDE) / (HASTA - DESDE)));
  const hecho = ARCO.split("L").slice(0, Math.max(1, Math.round(t * 32) + 1)).join("L");
  return (
    <svg className="sal-arco" viewBox="0 0 600 184" aria-hidden="true" focusable="false">
      <clipPath id={id}>
        <rect x="0" y="0" width="600" height={SUELO + 1} />
      </clipPath>
      <path className="sa-trazo" d={ARCO} clipPath={`url(#${id})`} />
      <path className="sa-hecho" d={hecho} clipPath={`url(#${id})`} />
      <path className="sa-suelo" d={`M12 ${SUELO}H588`} />
      {[6, 12, 18, 22].map((h) => {
        const p = punto(h);
        return (
          <text key={h} className="sa-hora" x={p.x} y={SUELO + 30} textAnchor="middle">
            {h}:00
          </text>
        );
      })}
      {hitos.map((h, i) => {
        const p = punto(h.hora);
        return h.tipo === "toma" ? (
          <g key={i} className="sa-toma" data-hecho={h.hecho || undefined} transform={`translate(${p.x} ${p.y})`}>
            <circle r="11" />
            {h.hecho ? <path d="M-4.5 0.5L-1.5 3.8L5 -3.4" /> : (h.n ?? 1) > 1 ? <text y="4" textAnchor="middle">{h.n}</text> : null}
          </g>
        ) : (
          <g key={i} className="sa-cita" data-hecho={h.hecho || undefined} transform={`translate(${p.x} ${p.y})`}>
            <rect x="-11" y="-11" width="22" height="22" rx="6" />
            <path d="M-6 -3H6M-3 -13V-8M3 -13V-8" />
          </g>
        );
      })}
      <g className="sa-sol" transform={`translate(${sol.x} ${sol.y})`}>
        <circle r="8" />
        <path d="M0 -14V-11M0 11V14M-14 0H-11M11 0H14M-10 -10L-8 -8M8 8L10 10M-10 10L-8 8M8 -8L10 -10" />
      </g>
    </svg>
  );
}

const CX = 120;
const CY = 118;
const R = 92;
const alDial = (f: number, r: number) => ({ x: CX - r * Math.cos(Math.PI * f), y: CY - r * Math.sin(Math.PI * f) });
const SEMI = `M${CX - R} ${CY}A${R} ${R} 0 0 1 ${CX + R} ${CY}`;

/** Una báscula de aguja: la carátula va del inicio (izquierda) a la meta (derecha) y la aguja está en `fraccion`. Sin fraccion, sin aguja. */
export function Bascula({ fraccion, izquierda, derecha }: { fraccion: number | null; izquierda?: string; derecha?: string }) {
  const f = fraccion === null ? null : Math.max(0, Math.min(1, fraccion));
  const punta = alDial(f ?? 0.5, 70);
  return (
    <svg className="sal-bascula" viewBox="0 0 240 150" aria-hidden="true" focusable="false">
      <path className="sb-fondo" d={SEMI} pathLength={100} />
      {f !== null && <path className="sb-avance" d={SEMI} pathLength={100} strokeDasharray={`${f * 100} 101`} />}
      {Array.from({ length: 11 }, (_, i) => {
        const a = alDial(i / 10, R + 8);
        const b = alDial(i / 10, R + (i % 5 === 0 ? 18 : 13));
        return <path key={i} className="sb-marca" d={`M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`} />;
      })}
      {f !== null && <path className="sb-aguja" d={`M${CX} ${CY}L${punta.x.toFixed(1)} ${punta.y.toFixed(1)}`} />}
      <circle className="sb-eje" cx={CX} cy={CY} r="8" />
      {izquierda && (
        <text className="sb-valor" x={CX - R} y={CY + 24} textAnchor="middle">
          {izquierda}
        </text>
      )}
      {derecha && (
        <text className="sb-valor" x={CX + R} y={CY + 24} textAnchor="middle">
          {derecha}
        </text>
      )}
    </svg>
  );
}

const DISCOS = [25, 20, 15, 10, 5, 2.5, 1.25];
/** Los discos de un lado de la barra para `kg` en total (barra de 20 kg). */
export function discosDe(kg: number): number[] {
  let resto = Math.max(0, (kg - 20) / 2);
  const salida: number[] = [];
  for (const d of DISCOS) while (resto >= d - 1e-6 && salida.length < 5) (salida.push(d), (resto -= d));
  return salida;
}

/** Una barra con discos proporcionales al peso: cada disco es más alto cuanto más pesa y lleva escrito su peso. Sin `kg`, la barra sola. */
export function Barra({ kg }: { kg: number | null }) {
  const discos = kg === null ? [] : discosDe(kg);
  let x = 0;
  const lado = discos.map((d, i) => {
    const alto = 34 + (d / 25) * 84;
    const ancho = 20 + (d >= 10 ? 8 : 0);
    const r = { d, alto, x, ancho, i };
    x += ancho + 6;
    return r;
  });
  const pieza = (signo: 1 | -1) =>
    lado.map((r) => {
      const izq = signo === 1 ? 232 + r.x : 168 - r.x - r.ancho;
      return (
        <g key={`${signo}${r.i}`}>
          <rect className="sbr-disco" data-grande={r.d >= 15 || undefined} x={izq} y={80 - r.alto / 2} width={r.ancho} height={r.alto} rx="4" />
          <text className="sbr-peso" x={izq + r.ancho / 2} y={176} textAnchor="middle">
            {r.d}
          </text>
        </g>
      );
    });
  return (
    <svg className="sal-barra-dib" viewBox="0 0 400 190" aria-hidden="true" focusable="false">
      <path className="sbr-barra" d="M16 80H384" />
      <rect className="sbr-tope" x="162" y="64" width="6" height="32" rx="3" />
      <rect className="sbr-tope" x="232" y="64" width="6" height="32" rx="3" />
      {pieza(1)}
      {pieza(-1)}
    </svg>
  );
}

/** Un plato: la comida crece hasta el borde con lo comido contra tu objetivo. Sin objetivo, no hay borde de meta. */
export function Plato({ fraccion, meta }: { fraccion: number | null; meta: boolean }) {
  const f = fraccion === null ? 0 : Math.max(0, Math.min(1.15, fraccion));
  const r = 58 * Math.sqrt(meta ? f : f > 0 ? 0.6 : 0);
  const pasado = meta && f > 1.001;
  return (
    <svg className="sal-plato" viewBox="0 0 160 160" aria-hidden="true" focusable="false">
      <circle className="sp-plato" cx="80" cy="80" r="74" />
      <circle className="sp-hondo" cx="80" cy="80" r="58" />
      {r > 0 && <circle className="sp-comida" data-pasado={pasado || undefined} cx="80" cy="80" r={r} />}
      {meta && <circle className="sp-meta" cx="80" cy="80" r="58" />}
    </svg>
  );
}

/** Una tira de cuadritos, uno por día (el último es hoy): lleno si se cumplió, vacío si no, punteado si no se registró. */
export function Tira({ dias, racha = 0 }: { dias: ("si" | "no" | "nada")[]; racha?: number }) {
  return (
    <span className="sal-tira" aria-hidden="true" style={{ "--n": dias.length } as CSSProperties}>
      {dias.map((d, i) => (
        <i key={i} data-d={d} data-hoy={i === dias.length - 1 || undefined} data-racha={i >= dias.length - racha || undefined} />
      ))}
    </span>
  );
}

/** La hoja de calendario de una cita: el día grande y el mes arriba. */
export function HojaDeCalendario({ iso, vencido }: { iso: string; vencido?: boolean }) {
  const mes = new Intl.DateTimeFormat("es-MX", { month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`)).replace(".", "");
  const dia = Number(iso.slice(8));
  return (
    <svg className="sal-calendario" data-vencido={vencido || undefined} viewBox="0 0 120 130" aria-hidden="true" focusable="false">
      <rect className="sc-hoja" x="8" y="14" width="104" height="108" rx="16" />
      <path className="sc-cab" d="M8 62V40Q8 14 34 14H86Q112 14 112 40V62Z" />
      <path className="sc-anilla" d="M36 6V24M84 6V24" />
      <text className="sc-mes" x="60" y="44" textAnchor="middle">{mes}</text>
      <text className="sc-dia" x="60" y="104" textAnchor="middle">{dia}</text>
    </svg>
  );
}

/** Una diana con su flecha: lo que invita a poner una meta. */
export function Diana() {
  return (
    <svg className="sal-diana" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <circle className="sd-a" cx="60" cy="60" r="50" />
      <circle className="sd-b" cx="60" cy="60" r="33" />
      <circle className="sd-c" cx="60" cy="60" r="16" />
      <path className="sd-flecha" d="M60 60L104 16M104 16V34M104 16H86" />
    </svg>
  );
}
