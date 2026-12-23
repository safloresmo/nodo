import type { ReactNode } from "react";
import { Link } from "wouter";
import { useAreas } from "../marco/areas.tsx";
import { DibujoSinCuentas } from "./AmigosDibujos.tsx";
import { DibujoSinTandas } from "./TandasDibujos.tsx";

// Lo que vive en su propia página de Finanzas y desde la portada no se veía. Cada entrada dice para qué sirve, no solo cómo se llama.

const Ticket = () => (
  <svg viewBox="0 0 120 120" focusable="false">
    <path className="mf-papel" d="M32 14H88V104L79 97L70 104L60 97L50 104L41 97L32 104Z" />
    <path className="mf-linea" d="M43 34H77M43 50H65M43 66H77" />
  </svg>
);
const Tarjeta = () => (
  <svg viewBox="0 0 120 120" focusable="false">
    <rect className="mf-papel" x="12" y="32" width="96" height="60" rx="10" />
    <path className="mf-banda" d="M12 50H108" />
    <path className="mf-linea" d="M24 76H50" />
  </svg>
);
const Columnas = () => (
  <svg viewBox="0 0 120 120" focusable="false">
    {[0, 1, 2, 3].map((i) => (
      <g key={i}>
        <rect className="mf-lleno" x={16 + i * 23} y="62" width="17" height="40" rx="4" />
        <rect className="mf-suave" x={16 + i * 23} y={i === 2 ? 22 : 38} width="17" height={i === 2 ? 36 : 20} rx="4" />
      </g>
    ))}
  </svg>
);
const Tejido = () => (
  <svg viewBox="0 0 120 120" focusable="false">
    {Array.from({ length: 25 }, (_, i) => (
      <rect key={i} className={i < 17 ? "mf-lleno" : "mf-hueco"} x={15 + (i % 5) * 19} y={15 + Math.floor(i / 5) * 19} width="14" height="14" rx="3" />
    ))}
  </svg>
);

const Celular = () => (
  <svg viewBox="0 0 120 120" focusable="false">
    <rect className="mf-papel" x="26" y="12" width="50" height="96" rx="12" />
    <path className="mf-linea" d="M44 96H58M88 44Q98 60 88 76M99 34Q115 60 99 86" />
    <rect className="mf-lleno" x="36" y="34" width="30" height="20" rx="4" />
  </svg>
);
const Lista = () => (
  <svg viewBox="0 0 120 120" focusable="false">
    {[24, 52, 80].map((y, i) => (
      <g key={y}>
        <rect className={i === 1 ? "mf-suave" : "mf-lleno"} x="16" y={y} width="18" height="18" rx="5" />
        <path className="mf-linea" d={`M46 ${y + 9}H${i === 1 ? 84 : 104}`} />
      </g>
    ))}
  </svg>
);

const Bolsillos = () => (
  <svg viewBox="0 0 120 120" focusable="false">
    {[[14, 88], [47, 56], [80, 34]].map(([x, h], i) => (
      <g key={x}>
        <path className="mf-papel" d={`M${x} 14H${x! + 26}V${14 + h!}L${x! + 19.5} ${8 + h!}L${x! + 13} ${14 + h!}L${x! + 6.5} ${8 + h!}L${x} ${14 + h!}Z`} />
        <rect className={i === 1 ? "mf-suave" : "mf-lleno"} x={x! + 7} y="24" width="12" height={h! - 24} rx="3" />
      </g>
    ))}
  </svg>
);
const Frasco = () => (
  <svg viewBox="0 0 120 120" focusable="false">
    <rect className="mf-papel" x="38" y="10" width="44" height="12" rx="4" />
    <path className="mf-papel" d="M34 28H86V98Q86 108 76 108H44Q34 108 34 98Z" />
    <rect className="mf-lleno" x="40" y="80" width="40" height="12" rx="3" />
    <rect className="mf-suave" x="40" y="64" width="24" height="12" rx="3" />
    <rect className="mf-hueco" x="40" y="48" width="40" height="12" rx="3" />
  </svg>
);
const Planta = () => (
  <svg viewBox="0 0 120 120" focusable="false">
    <path className="mf-linea" d="M20 96H100" />
    <rect className="mf-lleno" x="26" y="70" width="16" height="22" rx="4" />
    <rect className="mf-lleno" x="52" y="56" width="16" height="36" rx="4" />
    <rect className="mf-suave" x="78" y="34" width="16" height="58" rx="4" />
    <path className="mf-linea" d="M24 52L50 40L76 22" />
  </svg>
);

export function MasDeFinanzas({ areaId, escribe }: { areaId: string; escribe: boolean }) {
  // el fondo de ahorro vive en Trabajo: la entrada solo sale si hay un área de Trabajo con nómina a la vista
  const trabajo = useAreas().areas.find((a) => a.modulo === "trabajo" && a.colecciones.some((c) => c.clave === "recibos"));
  const entradas: [string, string, string, ReactNode][] = [
    ...(escribe ? ([["finanzas/telefono", "Pagos con el celular", "Que cada pago caiga solo en Por confirmar", <Celular />]] as [string, string, string, ReactNode][]) : []),
    ["finanzas/costos", "Lo que te cuesta cada cosa", "Tu casa, tu salud, un viaje o tu mascota", <Bolsillos />],
    ["finanzas/amigos", "Entre amigos", "Divide un gasto y mira quién le debe a quién", <DibujoSinCuentas />],
    ["finanzas/tandas", "Tandas", "Quién va, quién falta y cuándo te toca", <DibujoSinTandas />],
    ["movimientos", "Movimientos", "Busca, filtra y suma lo que gastaste", <Lista />],
    ["finanzas/suscripciones", "Suscripciones", "Cuánto se te va al mes sin darte cuenta", <Columnas />],
    ["tarjeta", "Qué tarjeta usar", "La que te da más días para pagar", <Tarjeta />],
    ["mes", "Cierre de mes", "Lo que entró, salió y quedó", <Ticket />],
    ["finanzas/semanas", "Semanas cotizadas", "Cuántas llevas en el IMSS", <Tejido />],
    ["finanzas/rendimientos", "Rendimientos", "Cuánto te rinde cada cuenta", <Planta />],
    ...(trabajo ? ([[`/a/${trabajo.area}/trabajo/fondo`, "Tu fondo de ahorro", "Lo que te retienen y te entregan junto", <Frasco />]] as [string, string, string, ReactNode][]) : []),
  ];
  return (
    <section className="hoja mf" data-area="finanzas" aria-label="Más de tu dinero">
      <h2>Más de tu dinero</h2>
      <ul>
        {entradas.map(([ruta, nombre, para, dibujo]) => (
          <li key={ruta}>
            <Link href={ruta.startsWith("/") ? ruta : `/a/${areaId}/${ruta}`}>
              <span className="mf-dibujo" aria-hidden="true">{dibujo}</span>
              <span>
                <b>{nombre}</b>
                <small>{para}</small>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
