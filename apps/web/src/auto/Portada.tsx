import { type CSSProperties, type ReactNode, useState } from "react";
import { Link } from "wouter";

import { Mascara } from "../lib/Mascara.tsx";
import { PALABRA } from "../lib/oculto.ts";
import { useOculto } from "../lib/useOculto.ts";
import { useNivel } from "../tablero/nivel.ts";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { type FilaDeLosa, LosaDeArea } from "../ui/objetos/LosaDeArea.tsx";
import { Emblema, Escena, Motor, PlacaDeAuto } from "./Dibujo.tsx";
import { HojaCarga } from "./HojaCarga.tsx";
import { HojaDeAuto } from "./Hojas.tsx";
import { useResumen } from "./cambios.ts";
import { type FilaDeAuto, type PorHacer, type Resumen, anchosDeFila, cuandoToca, dec, dentroDe, diaYMes, dineroCorto, kilometros, mayuscula, nombreDelMes, subtitulo } from "./datos.ts";

/** «Añadir auto» y «Anotar una carga»: van en la cabecera del área y abren sus hojas aquí mismo. */
export function BotonesDeAuto({ areaId }: { areaId: string }) {
  const { escribe } = useNivel(areaId);
  const resumen = useResumen(areaId);
  const [hoja, setHoja] = useState<"auto" | "carga" | null>(null);
  if (!escribe || !resumen.datos) return null;
  const autos = resumen.datos.autos;
  return (
    <>
      <button type="button" className="boton" onClick={() => setHoja("auto")}>
        Añadir auto
      </button>
      {autos.length > 0 && (
        <button type="button" className="boton pri" onClick={() => setHoja("carga")}>
          Anotar una carga
        </button>
      )}
      <HojaDeAuto areaId={areaId} abierto={hoja === "auto"} onCerrar={() => setHoja(null)} />
      <HojaCarga areaId={areaId} autos={autos} abierto={hoja === "carga"} onCerrar={() => setHoja(null)} />
    </>
  );
}

/** Lo que cuesta cada kilómetro, lo de este mes y cuánto rinde: tres cifras que cambian con el motor. Lo que falta dice por qué. */
function cifrasDe(a: FilaDeAuto): { cifras: { rotulo: string; valor: ReactNode }[]; porque: string | null } {
  const rm = a.rinde_mes;
  const rt = a.rinde_total;
  const gas = rm.gasolina ?? rt.gasolina;
  const bat = rm.bateria ?? rt.bateria;
  const reparto = rm.reparto ?? rt.reparto;
  let tercera: { rotulo: string; valor: ReactNode };
  if (a.motor === "Eléctrico") tercera = { rotulo: bat?.estimado ? "Gasta (estimado)" : "Gasta", valor: bat ? <>{dec(bat.kwh_100km)} <small>kWh/100 km</small></> : "—" };
  else if (a.motor === "Híbrido enchufable" && reparto && gas && bat) {
    const total = reparto.km_gasolina + reparto.km_bateria;
    tercera = { rotulo: reparto.estimado ? "Con batería (estimado)" : "Con batería", valor: <>{Math.round((reparto.km_bateria / total) * 100)} <small>%</small></> };
  } else tercera = { rotulo: "Rinde", valor: gas ? <>{dec(gas.km_por_l)} <small>km/L</small></> : "—" };
  const porque = (a.mes.por_km === null ? a.mes.km_porque : null) ?? (tercera.valor === "—" ? (rm.porque ?? rt.porque) : null);
  return {
    cifras: [
      { rotulo: "Por km", valor: a.mes.por_km !== null ? <Mascara texto={dineroCorto(a.mes.por_km, a.moneda)} /> : "—" },
      { rotulo: a.mes.estimado ? "Este mes (estimado)" : "Este mes", valor: <Mascara texto={dineroCorto(a.mes.costo, a.moneda)} /> },
      tercera,
    ],
    porque,
  };
}

function Tarjeta({ areaId, a, ancho, horizontal }: { areaId: string; a: FilaDeAuto; ancho: number; horizontal: boolean }) {
  const { cifras, porque } = cifrasDe(a);
  const s = a.siguiente;
  return (
    <article className={`hoja auto-tarjeta${horizontal ? " horizontal" : ancho === 6 ? " ancha" : ""}`} style={{ "--n": ancho } as CSSProperties}>
      <Escena auto={a}>
        <Emblema auto={a} />
        <Motor motor={a.motor} />
      </Escena>
      <div className="auto-cuerpo">
        <div className="auto-nombre">
          <div>
            <h2>
              <Link className="auto-enlace" href={`/a/${areaId}/auto/${a.auto}`}>
                {a.nombre}
              </Link>
            </h2>
            <p>{subtitulo(a)}</p>
          </div>
          {a.placa && <PlacaDeAuto placa={a.placa} />}
        </div>
        <dl className="auto-cifras">
          {cifras.map((c) => (
            <div key={c.rotulo}>
              <dt>{c.rotulo}</dt>
              <dd>{c.valor}</dd>
            </div>
          ))}
        </dl>
        {porque && <p className="auto-porque">{mayuscula(porque)}</p>}
        <p className="auto-sigue">
          {s ? (
            <>
              {s.texto}
              <span>{cuandoToca(s)}</span>
            </>
          ) : (
            <span>Sin pendientes por ahora</span>
          )}
        </p>
      </div>
    </article>
  );
}

/** Lo que se dice de cada cosa que sigue: qué, de quién y cuándo, por fecha o por kilómetros según lo que ocurra primero. */
function renglon(s: PorHacer, a: FilaDeAuto | undefined) {
  const moneda = a?.moneda;
  const aparte = s.tipo === "tramite" ? [s.quien, s.costo !== null ? dineroCorto(s.costo, moneda) : null] : [s.en_km !== null && a?.km_actual != null ? `va en ${kilometros(a.km_actual)}` : null];
  const porKm = s.tipo === "servicio" && s.por === "km" && s.faltan_km !== null;
  return {
    sub: [s.auto_nombre, ...aparte].filter(Boolean).join(", "),
    principal: porKm ? cuandoToca({ ...s, dias: null }) : s.fecha ? diaYMes(s.fecha) : cuandoToca(s),
    // un servicio por kilómetros dice, si la hay, la fecha que sale del ritmo de uso: es una estimación y se llama así
    secundario: porKm ? (s.fecha ? `${s.estimada ? "hacia el " : "el "}${diaYMes(s.fecha)}${s.estimada ? " (estimado)" : ""}` : "") : s.dias !== null ? dentroDe(s.dias) : "",
  };
}

function Sigue({ r, areaId }: { r: Resumen; areaId: string }) {
  return (
    <section className="hoja auto-sigue-hoja" aria-labelledby="auto-sigue-titulo">
      <h2 id="auto-sigue-titulo">Lo que sigue</h2>
      {r.lo_que_sigue.length === 0 ? (
        <p className="gris">Nada por ahora. Añade un servicio o un trámite en la ficha de un auto y aquí verás cuándo toca.</p>
      ) : (
        <ul className="auto-renglones">
          {r.lo_que_sigue.slice(0, 6).map((s) => {
            const d = renglon(s, r.autos.find((a) => a.auto === s.auto));
            return (
              <li key={s.id}>
                <span className="crece">
                  <b>
                    <Link className="auto-enlace-suave" href={`/a/${areaId}/auto/${s.auto}`}>
                      {s.texto}
                    </Link>
                  </b>
                  <small>{d.sub}</small>
                </span>
                <span className="der">
                  <b>{d.principal}</b>
                  <small>{d.secundario}</small>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Mes({ r }: { r: Resumen }) {
  const oculto = useOculto();
  const nombre = mayuscula(nombreDelMes(r.mes));
  const [primero, ...otros] = r.mes_total;
  if (!primero) return null;
  const filas: FilaDeLosa[] = r.mes_total.flatMap((t) => [
    ...(t === primero ? [] : [{ clave: `total-${t.moneda}`, texto: `Total en ${t.moneda}`, valor: <Mascara texto={dineroCorto(t.costo, t.moneda)} /> }]),
    ...t.por_auto.map((x) => {
      const a = r.autos.find((y) => y.auto === x.auto)!;
      return {
        clave: `${t.moneda}-${x.auto}`,
        texto: (
          <>
            {x.nombre}
            <small>{x.km !== null ? `${kilometros(x.km)} km${x.por_km ? `, a ${dineroCorto(x.por_km, t.moneda)} cada uno` : ""}` : (a.mes.km_porque ?? "Sin kilómetros este mes")}</small>
          </>
        ),
        valor: <Mascara texto={dineroCorto(x.costo, t.moneda)} />,
      };
    }),
  ]);
  const sinKm = primero.por_auto.filter((x) => x.km === null);
  return (
    <LosaDeArea
      clase="auto-mes-losa"
      objeto="auto"
      titulo={`${nombre} en tus autos`}
      cifra={oculto ? PALABRA : dineroCorto(primero.costo, primero.moneda)}
      unidad={[primero.km !== null ? `en ${kilometros(primero.km)} km` : null, otros.length > 0 ? primero.moneda : null].filter(Boolean).join(" · ") || undefined}
      frase={primero.km !== null && primero.por_km === null && sinKm.length > 0 ? `No se calcula lo que cuesta cada kilómetro de todos: a ${sinKm.map((x) => x.nombre).join(" y ")} le faltan lecturas del tablero.` : undefined}
      filas={filas}
    />
  );
}

/** Un área de Auto sin autos: invita a añadir el primero. */
function Vacio({ areaId, puede }: { areaId: string; puede: boolean }) {
  const [abierta, setAbierta] = useState(false);
  return (
    <section className="hoja auto-vacio" aria-labelledby="auto-vacio-titulo">
      <h2 id="auto-vacio-titulo">Añade tu primer auto</h2>
      <p>Anota sus cargas y sus gastos y verás cuánto te cuesta cada kilómetro, cuánto rinde y qué sigue: servicios, seguro, verificación y tenencia.</p>
      {puede ? (
        <>
          <button type="button" className="boton pri" onClick={() => setAbierta(true)}>
            Añadir auto
          </button>
          <HojaDeAuto areaId={areaId} abierto={abierta} onCerrar={() => setAbierta(false)} />
        </>
      ) : (
        <p className="gris">Quien administra el área puede añadir el primero.</p>
      )}
    </section>
  );
}

/** La portada del área: una tarjeta por auto, lo que sigue y lo del mes. */
export function PanelAuto({ areaId }: { areaId: string }) {
  const resumen = useResumen(areaId);
  const { escribe } = useNivel(areaId);
  if (resumen.error) return <ErrorCarga que="tus autos" error={resumen.error} reintentar={resumen.recargar} />;
  if (!resumen.datos) return <Cargando que="tus autos" />;
  const r = resumen.datos;
  if (r.autos.length === 0) return <Vacio areaId={areaId} puede={escribe} />;
  const anchos = anchosDeFila(r.autos.length);
  return (
    <div className="auto-portada">
      <Mes r={r} />
      <div className="auto-tarjetas">
        {r.autos.map((a, i) => (
          <Tarjeta key={a.auto} areaId={areaId} a={a} ancho={anchos[i]!} horizontal={anchos[i] === 12} />
        ))}
      </div>
      <Sigue r={r} areaId={areaId} />
    </div>
  );
}
