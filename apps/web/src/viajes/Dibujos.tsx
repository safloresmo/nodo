import { useId } from "react";
import { useOculto } from "../lib/useOculto.ts";
import type { Cosa, FilaDeViaje } from "./datos.ts";

// Los dibujos de Viajes: todos salen de los datos del viaje. El paisaje es el que la persona eligió; la tira del pase tiene un marcador por
// día del viaje; la maleta, un cuadro por cosa (lleno si ya se empacó); la cartera se vacía con lo gastado. Contorno de 2.5 px redondeado
// y rellenos planos con el acento del área. Todo es decorativo (aria-hidden): el mismo dato va siempre en texto.

const trazo = { strokeWidth: 2.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** El paisaje de un destino. Sin elegir, una postal vacía que invita a escoger cómo es. */
export function Paisaje({ tipo }: { tipo: string | null }) {
  return (
    <svg className="vj-paisaje" viewBox="0 0 160 100" aria-hidden="true" focusable="false">
      {tipo === "Playa" ? (
        <>
          <rect className="p-fondo" width="160" height="100" />
          <circle className="p-2" cx="124" cy="27" r="13" />
          <path className="p-3" d="M0 58q20-8 40 0t40 0t40 0t40 0V100H0Z" />
          <path className="p-arena" d="M0 80q40-12 80-2t80-8V100H0Z" />
          <path className="p-trazo" {...trazo} d="M38 90Q40 66 46 46" />
          <path className="p-1" d="M46 46q-14-3-24 7q12-2 24-7zM46 46q-2-14-16-16q9 8 16 16zM46 46q8-12 24-8q-12 2-24 8zM46 46q14 0 20 12q-10-8-20-12z" />
        </>
      ) : tipo === "Ciudad" ? (
        <>
          <rect className="p-fondo" width="160" height="100" />
          <path className="p-3" d="M10 90V50h20v40zM100 90V44h22v46z" />
          <path className="p-1" d="M34 90V30h24v60zM126 90V56h24v34z" />
          <path className="p-2" d="M62 90V46h22v44zM86 90V22h14v68z" />
          <path className="p-luz" d="M40 40h4M48 40h4M40 52h4M48 52h4M40 64h4M48 64h4M90 32h4M90 44h4M90 56h4M68 56h4M76 56h4M68 68h4M76 68h4" stroke="var(--hoja)" strokeWidth="3" strokeLinecap="round" />
          <path className="p-trazo" {...trazo} d="M4 90.5H156" />
        </>
      ) : tipo === "Montaña" ? (
        <>
          <rect className="p-fondo" width="160" height="100" />
          <circle className="p-luz" cx="128" cy="26" r="9" />
          <path className="p-3" d="M0 90L44 30L84 90Z" />
          <path className="p-1" d="M50 90L104 18L160 90Z" />
          <path className="p-luz" d="M104 18L91 36L99 33L105 40L112 33L118 36Z" />
          <path className="p-trazo" {...trazo} d="M4 90.5H156" />
        </>
      ) : tipo === "Pueblo" ? (
        <>
          <rect className="p-fondo" width="160" height="100" />
          <path className="p-3" d="M0 78q40-14 80-4t80-10V100H0Z" />
          <path className="p-2" d="M14 90V66L30 52L46 66V90ZM112 90V68L127 55L142 68V90Z" />
          <path className="p-1" d="M64 90V40h24v50zM68 40L76 24L84 40Z" />
          <path className="p-luz" d="M72 58h8v14h-8zM22 72h8v18h-8zM120 74h8v16h-8z" />
          <path className="p-trazo" {...trazo} d="M76 24V15M72 19h8" />
        </>
      ) : tipo === "Bosque" ? (
        <>
          <rect className="p-fondo" width="160" height="100" />
          <path className="p-3" d="M20 90L36 44L52 90ZM104 90L122 40L140 90Z" />
          <path className="p-1" d="M52 90L72 30L92 90ZM84 90L100 54L116 90Z" />
          <path className="p-2" d="M0 90H160V100H0Z" />
          <path className="p-trazo" {...trazo} d="M72 90v8M36 90v6M122 90v6" />
        </>
      ) : tipo === "Nieve" ? (
        <>
          <rect className="p-fondo" width="160" height="100" />
          <path className="p-1" d="M10 88L66 22L122 88Z" />
          <path className="p-luz" d="M66 22L48 44L58 41L66 49L75 41L84 44Z" />
          <path className="p-3" d="M90 88L128 44L160 88Z" />
          <path className="p-arena" d="M0 88q40-8 80 0t80-4V100H0Z" />
          <path className="p-trazo" {...trazo} d="M24 14v8M20 18h8M130 18v8M126 22h8M100 8v6M97 11h6" />
        </>
      ) : (
        <>
          <rect className="p-hueco" x="3" y="3" width="154" height="94" rx="10" />
          <path className="p-trazo" {...trazo} strokeDasharray="1 7" d="M30 74L58 44L80 66L104 36L130 74" />
        </>
      )}
    </svg>
  );
}

const LETRAS = ["D", "L", "M", "X", "J", "V", "S"];

/** Un cuadro por día del viaje (hasta 31), con la letra de su día de la semana: llenos los que ya pasaron. Sin fechas, una línea punteada. */
export function TiraDeDias({ viaje, hoy }: { viaje: FilaDeViaje; hoy: string }) {
  const n = Math.min(viaje.dias_de_viaje ?? 0, 31);
  if (!viaje.salida || n === 0) return <span className="vj-tira sin" aria-hidden="true" />;
  const pasados = viaje.fase === "pasado" ? n : viaje.fase === "en_curso" ? Math.round((Date.parse(`${hoy}T00:00:00Z`) - Date.parse(`${viaje.salida}T00:00:00Z`)) / 86_400_000) + 1 : 0;
  const primero = new Date(`${viaje.salida}T00:00:00Z`).getUTCDay();
  return (
    <span className="vj-tira" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={i < pasados ? "ya" : i === pasados && viaje.fase === "en_curso" ? "hoy" : ""}>
          {LETRAS[(primero + i) % 7]}
        </i>
      ))}
    </span>
  );
}

/** La maleta con un cuadro por cosa: lleno si ya está empacada. Sin cosas, una maleta vacía con su invitación. */
export function Maleta({ cosas }: { cosas: Pick<Cosa, "empacado">[] }) {
  const n = Math.min(cosas.length, 48);
  const cols = Math.max(1, Math.ceil(Math.sqrt(n * 2.1)));
  const filas = Math.max(1, Math.ceil(n / cols));
  const lado = Math.min(150 / cols, 74 / filas);
  const hueco = Math.min(5, lado * 0.22);
  const x0 = 100 - (cols * lado) / 2;
  const y0 = 66 - (filas * lado) / 2;
  return (
    <svg className="vj-maleta" viewBox="0 0 200 124" aria-hidden="true" focusable="false">
      <path className="p-trazo" {...trazo} d="M72 28V18Q72 10 80 10H120Q128 10 128 18V28" />
      <rect className="p-fondo" x="10" y="26" width="180" height="88" rx="14" />
      <rect className="p-trazo" {...trazo} x="10" y="26" width="180" height="88" rx="14" />
      <path className="p-trazo" {...trazo} d="M34 114v6M166 114v6" />
      {n === 0 ? (
        <path className="p-trazo" {...trazo} strokeDasharray="1 7" d="M60 70H140" />
      ) : (
        cosas.slice(0, n).map((c, i) => (
          <rect key={i} className={c.empacado ? "p-1" : "p-hueco"} x={x0 + (i % cols) * lado + hueco / 2} y={y0 + Math.floor(i / cols) * lado + hueco / 2} width={lado - hueco} height={lado - hueco} rx="2.5" />
        ))
      )}
    </svg>
  );
}

/**
 * La cartera: sus billetes bajan con lo gastado. Con los importes ocultos no delata cantidades (queda a la mitad, sin marcas); sin presupuesto
 * es una cartera punteada; pasada del presupuesto queda vacía y con el borde de aviso.
 */
export function Cartera({ presupuesto, gastado }: { presupuesto: number | null; gastado: number }) {
  const oculto = useOculto();
  const id = useId();
  const sin = presupuesto === null || presupuesto <= 0;
  const pasado = !sin && gastado > presupuesto;
  const nivel = oculto || sin ? 0.5 : Math.max(0, Math.min(1, 1 - gastado / presupuesto));
  const alto = 58 * nivel;
  return (
    <svg className={`vj-cartera${pasado ? " pasado" : ""}${sin ? " sin" : ""}`} viewBox="0 0 200 124" aria-hidden="true" focusable="false">
      <clipPath id={id}>
        <rect x="14" y="30" width="172" height="80" rx="12" />
      </clipPath>
      <rect className="p-hueco" x="14" y="30" width="172" height="80" rx="12" />
      {!sin && (
        <g clipPath={`url(#${id})`}>
          <rect className={pasado ? "p-rojo" : "p-1"} x="14" y={104 - alto} width="172" height={alto + 6} />
          {!oculto && [1, 2, 3].map((i) => <path key={i} className="p-raya" {...trazo} d={`M14 ${104 - (alto * i) / 4}H186`} />)}
        </g>
      )}
      <rect className="p-trazo" {...trazo} x="14" y="30" width="172" height="80" rx="12" strokeDasharray={sin ? "2 7" : undefined} />
      <path className="p-solapa" {...trazo} d="M14 52H186" />
      <rect className="p-fondo p-trazo" {...trazo} x="146" y="68" width="40" height="24" rx="8" />
      <circle className="p-1" cx="160" cy="80" r="4" />
      <path className="p-trazo" {...trazo} d="M34 30L54 14H128L146 30" />
    </svg>
  );
}
