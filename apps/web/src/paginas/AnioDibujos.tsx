import { type CSSProperties } from "react";
import { Casita as CasaDibujada } from "../casa/inventario/Casita.tsx";
import { useOculto } from "../lib/useOculto.ts";
import { Obra } from "../proyectos/Obra.tsx";
import { TarjetaDeDia } from "../trabajo/dibujos.tsx";
import "../casa/inventario/inventario.css";
import "../proyectos/proyectos.css";
import "../trabajo/trabajo.css";

// Los dibujos de «Tu año». Cada uno se hace con los datos de la lámina y habla el lenguaje de su área: si cambia el dato, cambia el dibujo.
// Con los importes ocultos las columnas de dinero se vuelven todas iguales y de contorno. Los meses anteriores al primer registro
// (`desde`) no son ceros: se dibujan apagados y dicen «aún no anotabas».

export type Dibujo =
  | { tipo: "tiras"; meses: number[]; extra?: number[]; dinero: boolean }
  | { tipo: "tejido"; dias: string }
  | { tipo: "banderas"; items: { nombre: string; mes: number }[]; mas?: number }
  | { tipo: "casita"; cuartos: { nombre: string; n: number }[] }
  | { tipo: "camino"; meses: number[] }
  | { tipo: "checador"; meses: number[] }
  | { tipo: "bolsas"; meses: number[] };

export const INICIALES = ["E", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
export const MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
export const MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Lo que cada dibujo repite si hay meses sin anotar. */
export function AunNoAnotabas({ desde }: { desde: number }) {
  if (desde <= 0) return null;
  return (
    <p className="anio-aun-texto" aria-hidden="true">
      <i /> Aún no anotabas antes de {MESES_LARGOS[desde]}
    </p>
  );
}

/** Doce columnas, una por mes; con `extra`, dos por mes (lo que entró junto a lo que salió). */
export function Tiras({ meses, extra, dinero, desde }: { meses: number[]; extra?: number[] | undefined; dinero: boolean; desde: number }) {
  const oculto = useOculto() && dinero;
  const tope = Math.max(1, ...meses.map((v) => Math.max(0, v)), ...(extra ?? []).map((v) => Math.max(0, v)));
  const alto = 150;
  const base = alto + 6;
  const ancho = extra ? 12 : 22;
  const h = (v: number) => (oculto ? alto * 0.55 : Math.max(v > 0 ? 3 : 0, (Math.max(0, v) / tope) * alto));
  const mayor = extra ? extra.indexOf(Math.max(...extra)) : meses.indexOf(Math.max(...meses));
  return (
    <>
      <svg className="anio-dibujo anio-tiras" viewBox={`0 0 360 ${base + 24}`} aria-hidden="true" focusable="false">
        <line x1="4" x2="356" y1={base} y2={base} className="anio-base" />
        {meses.map((v, i) => {
          const x = 8 + i * 29.5;
          if (i < desde)
            return (
              <g key={i}>
                <rect x={x} y={base - 26} width={extra ? ancho * 2 + 1 : ancho} height="26" rx="3" className="anio-aun" />
                <text x={x + (extra ? ancho : ancho / 2)} y={base + 16} textAnchor="middle" className="anio-letra apagada">
                  {INICIALES[i]}
                </text>
              </g>
            );
          return (
            <g key={i}>
              <rect x={x} y={base - h(v)} width={ancho} height={h(v)} rx="3" className={oculto ? "anio-oculta" : "anio-a"} />
              {extra && <rect x={x + ancho + 1} y={base - h(extra[i] ?? 0)} width={ancho} height={h(extra[i] ?? 0)} rx="3" className={oculto ? "anio-oculta" : i === mayor ? "anio-b anio-mayor" : "anio-b"} />}
              <text x={x + (extra ? ancho : ancho / 2)} y={base + 16} textAnchor="middle" className="anio-letra">
                {INICIALES[i]}
              </text>
            </g>
          );
        })}
      </svg>
      {extra && (
        <p className="anio-leyenda-mini" aria-hidden="true">
          <i className="anio-a" /> Entró <i className="anio-b" /> Salió
        </p>
      )}
      <AunNoAnotabas desde={desde} />
    </>
  );
}

/** Un cuadrito por día del año, mes por mes y en semanas (lunes arriba): los días con algo, rellenos. */
export function Tejido({ dias, anio, desde }: { dias: string; anio: number; desde: number }) {
  const bloques = MESES_CORTOS.map((nombre, m) => {
    const inicio = Date.UTC(anio, m, 1);
    const largo = (Date.UTC(anio, m + 1, 1) - inicio) / 86_400_000;
    const desfase = (new Date(inicio).getUTCDay() + 6) % 7;
    const primero = (inicio - Date.UTC(anio, 0, 1)) / 86_400_000;
    return { nombre, m, largo, desfase, primero };
  });
  return (
    <>
      <svg className="anio-dibujo anio-tejido" viewBox="0 0 276 140" aria-hidden="true" focusable="false">
        {bloques.map((b) => {
          const x0 = (b.m % 6) * 46;
          const y0 = Math.floor(b.m / 6) * 70;
          return (
            <g key={b.m}>
              <text x={x0} y={y0 + 9} className={`anio-letra${b.m < desde ? " apagada" : ""}`}>
                {b.nombre}
              </text>
              {Array.from({ length: b.largo }, (_, d) => {
                const celda = b.desfase + d;
                const clase = b.m < desde ? "anio-aun-celda" : dias[b.primero + d] === "1" ? "anio-a" : "anio-vacia";
                return <rect key={d} x={x0 + Math.floor(celda / 7) * 7.4} y={y0 + 14 + (celda % 7) * 7.4} width="6" height="6" rx="1.4" className={clase} />;
              })}
            </g>
          );
        })}
      </svg>
      <AunNoAnotabas desde={desde} />
    </>
  );
}

/** La obra terminada, con su bandera, por cada proyecto lanzado. */
export function Obras({ items, mas = 0 }: { items: { nombre: string; mes: number }[]; mas?: number | undefined }) {
  return (
    <>
    <ul className="anio-obras">
      {items.map((it, i) => (
        <li key={i}>
          <span className="anio-obra" aria-hidden="true">
            <Obra etapa="Lanzado" />
          </span>
          <b>{it.nombre}</b>
          <small>{MESES_LARGOS[Math.min(11, Math.max(0, it.mes - 1))]}</small>
        </li>
      ))}
    </ul>
    {mas > 0 && <p className="gris anio-nota anio-mas">y {mas} más</p>}
    </>
  );
}

/** La casa con los cuartos donde hiciste quehaceres; cada uno dice cuántos. */
export function Casita({ cuartos }: { cuartos: { nombre: string; n: number }[] }) {
  return (
    <div className="inventario-pagina anio-casita" aria-hidden="true">
      <CasaDibujada
        cuartos={cuartos.map((c) => ({ cuarto: c.nombre, cosas: c.n, total: "0", sin_precio: 0 }))}
        elegido={null}
        notas={Object.fromEntries(cuartos.map((c) => [c.nombre, { texto: `${c.n} ${c.n === 1 ? "hecho" : "hechos"}`, etiqueta: `${c.n} hechos`, atrasado: false }]))}
      />
    </div>
  );
}

/** Un camino que sube mes a mes con lo recorrido: cada tramo es un mes; los meses sin kilómetros no lo avanzan. */
export function Camino({ meses, desde }: { meses: number[]; desde: number }) {
  const total = Math.max(1, meses.reduce((a, x) => a + x, 0));
  let acum = 0;
  const puntos = [[8, 150] as const, ...meses.map((v, i) => [8 + (i + 1) * 28.9, 150 - ((acum += v) / total) * 124] as const)];
  const d = puntos.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  return (
    <>
      <svg className="anio-dibujo anio-camino" viewBox="0 0 360 172" aria-hidden="true" focusable="false">
        {desde > 0 && <rect x="8" y="8" width={desde * 28.9} height="148" rx="6" className="anio-aun-celda" />}
        <path d={`${d} L${puntos.at(-1)![0]} 156 L8 156 Z`} className="anio-relleno" />
        <path d={d} className="anio-asfalto" />
        <path d={d} className="anio-rayas" />
        {puntos.slice(1).map(([x, y], i) => (meses[i]! > 0 ? <circle key={i} cx={x} cy={y} r="3.5" className="anio-a" /> : null))}
        {INICIALES.map((l, i) => (
          <text key={i} x={8 + (i + 1) * 28.9} y="170" textAnchor="middle" className={`anio-letra${i < desde ? " apagada" : ""}`}>
            {l}
          </text>
        ))}
      </svg>
      <AunNoAnotabas desde={desde} />
    </>
  );
}

/** Una tarjeta de checador por mes desde que anotas, con las horas trabajadas: los meses de antes solo se dicen, no ocupan lugar. */
export function Checadores({ meses, desde }: { meses: number[]; desde: number }) {
  return (
    <>
      <ul className={`trabajo-checadores anio-checadores${12 - desde <= 4 ? " pocos" : ""}`} aria-hidden="true">
        {meses.map((h, i) => (i < desde ? null : <TarjetaDeDia key={i} inicial={MESES_CORTOS[i]!} horas={Math.round(h)} estado={h > 0 ? "hecho" : "libre"} />))}
      </ul>
      <AunNoAnotabas desde={desde} />
    </>
  );
}

/** Una bolsa por cada compra del mes, apiladas; si pasan de cinco, la última dice cuántas más. */
export function Bolsas({ meses, desde }: { meses: number[]; desde: number }) {
  return (
    <>
      <svg className="anio-dibujo anio-bolsas" viewBox="0 0 360 190" aria-hidden="true" focusable="false">
        <line x1="4" x2="356" y1="164" y2="164" className="anio-base" />
        {meses.map((n, i) => {
          const x = 8 + i * 29.5;
          return (
            <g key={i}>
              {i < desde ? (
                <rect x={x} y={140} width="24" height="24" rx="4" className="anio-aun" />
              ) : (
                Array.from({ length: Math.min(5, n) }, (_, k) => (
                  <g key={k} transform={`translate(${x} ${164 - (k + 1) * 28})`}>
                    <path d="M3 8 H21 L23 26 H1 Z" className="anio-a" />
                    <path d="M8 10 V6 A4 4 0 0 1 16 6 V10" className="anio-asa" />
                  </g>
                ))
              )}
              {n > 5 && i >= desde && (
                <text x={x + 12} y={164 - 5 * 28 - 4} textAnchor="middle" className="anio-letra fuerte">
                  +{n - 5}
                </text>
              )}
              <text x={x + 12} y="182" textAnchor="middle" className={`anio-letra${i < desde ? " apagada" : ""}`}>
                {INICIALES[i]}
              </text>
            </g>
          );
        })}
      </svg>
      <AunNoAnotabas desde={desde} />
    </>
  );
}

export function DibujoDeLamina({ dibujo, anio, desde }: { dibujo: Dibujo; anio: number; desde: number }) {
  switch (dibujo.tipo) {
    case "tiras":
      return <Tiras meses={dibujo.meses} extra={dibujo.extra} dinero={dibujo.dinero} desde={desde} />;
    case "tejido":
      return <Tejido dias={dibujo.dias} anio={anio} desde={desde} />;
    case "banderas":
      return <Obras items={dibujo.items} mas={dibujo.mas} />;
    case "casita":
      return <Casita cuartos={dibujo.cuartos} />;
    case "camino":
      return <Camino meses={dibujo.meses} desde={desde} />;
    case "checador":
      return <Checadores meses={dibujo.meses} desde={desde} />;
    case "bolsas":
      return <Bolsas meses={dibujo.meses} desde={desde} />;
  }
}

/** Lo que falta para que el año se pueda contar: veinte cuadros, tantos llenos como registros llevas. */
export function VeinteCuadros({ llevas }: { llevas: number }) {
  return (
    <svg className="anio-dibujo anio-veinte" viewBox="0 0 220 90" aria-hidden="true" focusable="false">
      {Array.from({ length: 20 }, (_, i) => (
        <rect key={i} x={(i % 10) * 22 + 1} y={Math.floor(i / 10) * 24 + 8} width="18" height="18" rx="4" className={i < llevas ? "anio-a" : "anio-vacia"} />
      ))}
    </svg>
  );
}

/** La portada: doce columnas, una por mes, apiladas con lo anotado en cada área y el color de cada una. */
export function Portada({ areas }: { areas: { area: string; modulo: string; nombre: string; meses: number[]; desde: number }[] }) {
  // cada área pesa igual: su mes más lleno llena su parte de la columna
  const pesos = areas.map((a) => {
    const tope = Math.max(1, ...a.meses);
    return a.meses.map((n) => n / tope);
  });
  const total = (m: number) => pesos.reduce((s, p) => s + p[m]!, 0);
  const tope = Math.max(1, ...Array.from({ length: 12 }, (_, m) => total(m)));
  const alto = 170;
  return (
    <svg className="anio-dibujo anio-portada-dibujo" viewBox="0 0 360 200" aria-hidden="true" focusable="false">
      <line x1="4" x2="356" y1={alto + 6} y2={alto + 6} className="anio-base" />
      {Array.from({ length: 12 }, (_, m) => {
        const x = 8 + m * 29.5;
        let y = alto + 6;
        return (
          <g key={m}>
            {areas.map((a, i) => {
              const hh = (pesos[i]![m]! / tope) * alto;
              if (hh <= 0) return null;
              y -= hh;
              return <rect key={a.area} x={x} y={y} width="24" height={Math.max(2, hh - 1.5)} rx="3" data-area={a.modulo} style={{ fill: "var(--acento)" } as CSSProperties} />;
            })}
            <text x={x + 12} y={alto + 24} textAnchor="middle" className="anio-letra">
              {INICIALES[m]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** El año en cifras: una barra repartida entre las áreas según cuántos registros pusieron. */
export function BarraDeAreas({ partes }: { partes: { area: string; modulo: string; nombre: string; n: number }[] }) {
  const total = Math.max(1, partes.reduce((a, p) => a + p.n, 0));
  return (
    <div className="anio-barra" aria-hidden="true">
      {partes.map((p) => (
        <i key={p.area} data-area={p.modulo} style={{ flexGrow: p.n / total }} title={p.nombre} />
      ))}
    </div>
  );
}
