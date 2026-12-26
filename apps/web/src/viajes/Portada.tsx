import { useState } from "react";
import { Link } from "wouter";
import { useNivel } from "../tablero/nivel.ts";
import { Cargando, ErrorCarga } from "../ui/Estados.tsx";
import { type FilaDeLosa, LosaDeArea } from "../ui/objetos/LosaDeArea.tsx";
import { Paisaje, TiraDeDias } from "./Dibujos.tsx";
import { HojaDeViaje } from "./Hojas.tsx";
import { useResumen } from "./cambios.ts";
import { type FilaDeViaje, type Resumen, cuando, rangoDeFechas } from "./datos.ts";
import "./viajes.css";

/** «Añadir viaje»: va en la cabecera del área y abre su hoja aquí mismo. */
export function BotonesDeViajes({ areaId }: { areaId: string }) {
  const { escribe } = useNivel(areaId);
  const [abierta, setAbierta] = useState(false);
  if (!escribe) return null;
  return (
    <>
      <button type="button" className="boton pri" onClick={() => setAbierta(true)}>
        Añadir viaje
      </button>
      <HojaDeViaje areaId={areaId} abierto={abierta} onCerrar={() => setAbierta(false)} />
    </>
  );
}

const ROTULO: Record<string, string> = { en_curso: "Vas de viaje", por_venir: "Tu próximo viaje" };

/** Lo grande del talón: los días que faltan, el día en que vas o, sin más, el estado. */
function Talon({ v, hoy }: { v: FilaDeViaje; hoy: string }) {
  const d = v.dias_para_salir;
  if (v.fase === "por_venir" && d !== null)
    return (
      <>
        <b className="vj-gran">{d === 0 ? "Hoy" : d}</b>
        <span>{d === 0 ? "sales" : d === 1 ? "día" : "días"}</span>
      </>
    );
  if (v.fase === "en_curso") {
    const t = cuando(v, hoy).replace("Día ", "").split(" de ");
    return (
      <>
        <b className="vj-gran">{t[0]}</b>
        <span>{t[1] ? `de ${t[1]} días` : "día"}</span>
      </>
    );
  }
  return <span className="vj-talon-estado">{v.estado}</span>;
}

/** El viaje que sigue: la losa de la portada, con la maleta, los días que faltan y sus fechas en filas; la versión chica es el pase de Inicio. */
export function PaseDeAbordar({ v, hoy, areaId, chico }: { v: FilaDeViaje; hoy: string; areaId: string; chico?: boolean }) {
  const rotulo = ROTULO[v.fase] ?? "Viaje";
  const etiqueta = `${rotulo}: ${v.destino}, ${rangoDeFechas(v)}`;
  if (!chico) {
    const d = v.dias_para_salir;
    const enCurso = v.fase === "en_curso" ? cuando(v, hoy).replace("Día ", "").split(" de ") : null;
    const cifra = v.fase === "por_venir" && d !== null ? (d === 0 ? "Hoy" : String(d)) : enCurso ? enCurso[0] : undefined;
    const unidad = v.fase === "por_venir" && d !== null ? (d === 0 ? "sales" : d === 1 ? "día" : "días") : enCurso ? (enCurso[1] ? `de ${enCurso[1]} días` : "día") : undefined;
    const fecha = (dia: string | null) => (dia ? rangoDeFechas({ salida: dia, regreso: null }) : "—");
    const filas: FilaDeLosa[] = [
      { clave: "salida", texto: "Salida", valor: fecha(v.salida) },
      { clave: "regreso", texto: "Regreso", valor: fecha(v.regreso) },
      { clave: "dura", texto: "Dura", valor: v.dias_de_viaje ? `${v.dias_de_viaje} ${v.dias_de_viaje === 1 ? "día" : "días"}` : "—" },
    ];
    if (v.sigue)
      filas.push({
        clave: "sigue",
        texto: (
          <>
            {v.fase === "en_curso" ? "Sigue" : "Primera parada"}: {v.sigue.que}
          </>
        ),
        valor: [fecha(v.sigue.dia), v.sigue.hora].filter(Boolean).join(", "),
      });
    return (
      <LosaDeArea
        tag="article"
        clase="vj-pase"
        objeto="maleta"
        etiqueta={etiqueta}
        rotulo={rotulo}
        titulo={
          <Link className="vj-enlace" href={`/a/${areaId}/viajes/${v.id}`}>
            {v.destino}
          </Link>
        }
        cifra={cifra}
        unidad={unidad}
        frase={cifra === undefined ? v.estado : v.pais}
        filas={filas}
        hijos={<TiraDeDias viaje={v} hoy={hoy} />}
      />
    );
  }
  return (
    <article className="vj-pase chico" aria-label={etiqueta}>
      <div className="vj-pase-cuerpo">
        <p className="vj-rotulo">{rotulo}</p>
        <h2>
          <Link className="vj-enlace" href={`/a/${areaId}/viajes/${v.id}`}>
            {v.destino}
          </Link>
        </h2>
        {v.pais && <p className="vj-pais">{v.pais}</p>}
        <p className="vj-fechas">{rangoDeFechas(v)}</p>
        <TiraDeDias viaje={v} hoy={hoy} />
      </div>
      <div className="vj-pase-talon">
        <Paisaje tipo={v.tipo_destino} />
        <div className="vj-talon-cifra">
          <Talon v={v} hoy={hoy} />
        </div>
      </div>
    </article>
  );
}

/** Lo que falta para salir (o lo de hoy, si ya vas): reservas, maleta y documentos, con su enlace. */
function LoQueFalta({ v, areaId }: { v: FilaDeViaje; areaId: string }) {
  const enCurso = v.fase === "en_curso";
  return (
    <section className="hoja vj-falta" aria-labelledby="vj-falta-titulo">
      <h2 id="vj-falta-titulo">{enCurso ? "Lo de hoy" : "Lo que falta para salir"}</h2>
      {enCurso && v.hoy_en_itinerario.length > 0 && (
        <ul className="vj-renglones">
          {v.hoy_en_itinerario.map((p) => (
            <li key={p.id}>
              <span className="crece">
                <b>{p.que}</b>
                <small>{p.lugar ?? p.tipo}</small>
              </span>
              <span className="der">{p.hora ?? ""}</span>
            </li>
          ))}
        </ul>
      )}
      {v.falta.length === 0 ? (
        <p className="gris">{enCurso && v.hoy_en_itinerario.length > 0 ? "Eso es todo por hoy." : enCurso ? "Hoy no tienes nada anotado en el itinerario." : "No te falta nada de lo que Nodo sabe de este viaje: ni reservas, ni maleta, ni documentos."}</p>
      ) : (
        <ul className="vj-renglones">
          {v.falta.map((f) => (
            <li key={f.texto}>
              <Link className="vj-fila-toque" href={f.enlace ?? `/a/${areaId}/viajes/${v.id}`}>
                <span className="crece">
                  <b>{f.tipo === "documento" ? "Documentos" : f.tipo === "reserva" ? "Reservas" : f.tipo === "maleta" ? "Maleta" : "Fechas"}</b>
                  <small>{f.texto}</small>
                </span>
                <span aria-hidden="true">›</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Un viaje que no es el que sigue: una estampilla con su paisaje, su destino y cuándo. */
function Estampilla({ v, hoy, areaId }: { v: FilaDeViaje; hoy: string; areaId: string }) {
  return (
    <Link className={`vj-estampilla ${v.fase}`} href={`/a/${areaId}/viajes/${v.id}`}>
      <Paisaje tipo={v.tipo_destino} />
      <span className="vj-est-texto">
        <b>{v.destino}</b>
        <small>{rangoDeFechas(v)}</small>
        <small className="vj-est-cuando">{v.fase === "sonado" ? v.estado : cuando(v, hoy)}</small>
      </span>
    </Link>
  );
}

function Vacio({ areaId, puede }: { areaId: string; puede: boolean }) {
  const [abierta, setAbierta] = useState(false);
  return (
    <section className="hoja vj-vacio" aria-labelledby="vj-vacio-titulo">
      <Paisaje tipo={null} />
      <div>
        <h2 id="vj-vacio-titulo">Añade tu primer viaje</h2>
        <p>Pon a dónde vas y, si ya lo sabes, cuándo. Después le anotas el itinerario, llenas la maleta y llevas lo que gastas contra tu presupuesto. Un viaje sin fechas cuenta como soñado.</p>
        {puede ? (
          <>
            <button type="button" className="boton pri" onClick={() => setAbierta(true)}>
              Añadir viaje
            </button>
            <HojaDeViaje areaId={areaId} abierto={abierta} onCerrar={() => setAbierta(false)} />
          </>
        ) : (
          <p className="gris">Quien administra el área puede añadir el primero.</p>
        )}
      </div>
    </section>
  );
}

function Contenido({ r, areaId }: { r: Resumen; areaId: string }) {
  const proximo = r.viajes.find((v) => v.id === r.proximo) ?? null;
  const demas = r.viajes.filter((v) => v !== proximo);
  const porVenir = demas.filter((v) => v.fase !== "pasado");
  const pasados = demas.filter((v) => v.fase === "pasado");
  return (
    <div className="vj-portada">
      {proximo ? (
        <div className="vj-doce">
          <PaseDeAbordar v={proximo} hoy={r.hoy} areaId={areaId} />
          <LoQueFalta v={proximo} areaId={areaId} />
        </div>
      ) : (
        <section className="hoja vj-sin-proximo">
          <h2>Ningún viaje a la vista</h2>
          <p className="gris">Ninguno de tus viajes tiene fechas por delante. Ábrelo, ponle cuándo sales y aquí verás cuánto falta.</p>
        </section>
      )}
      {porVenir.length > 0 && (
        <section aria-labelledby="vj-mas-titulo">
          <h2 id="vj-mas-titulo" className="vj-sub">
            {proximo ? "Tus otros viajes" : "Tus viajes"}
          </h2>
          <div className="vj-estampillas">
            {porVenir.map((v) => (
              <Estampilla key={v.id} v={v} hoy={r.hoy} areaId={areaId} />
            ))}
          </div>
        </section>
      )}
      {pasados.length > 0 && (
        <section aria-labelledby="vj-pasados-titulo">
          <h2 id="vj-pasados-titulo" className="vj-sub">
            Ya fueron
          </h2>
          <div className="vj-estampillas">
            {pasados.map((v) => (
              <Estampilla key={v.id} v={v} hoy={r.hoy} areaId={areaId} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/** La portada del área: el pase del viaje que sigue, lo que falta, y los demás viajes como estampillas. */
export function PanelViajes({ areaId }: { areaId: string }) {
  const resumen = useResumen(areaId);
  const { escribe } = useNivel(areaId);
  if (resumen.error) return <ErrorCarga que="tus viajes" error={resumen.error} reintentar={resumen.recargar} />;
  if (!resumen.datos) return <Cargando que="tus viajes" />;
  if (resumen.datos.viajes.length === 0) return <Vacio areaId={areaId} puede={escribe} />;
  return <Contenido r={resumen.datos} areaId={areaId} />;
}
