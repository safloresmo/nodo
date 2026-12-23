import { useAccion } from "../lib/api.ts";
import { mesDe } from "../lib/formato.ts";
import { useOculto } from "../lib/useOculto.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { taparKilosEnTexto } from "../lib/oculto.ts";
import { type Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Cargable } from "../ui/Estados.tsx";
import { Cifra, Seccion } from "./comun.tsx";
import { Bascula } from "./dibujos.tsx";
import { type ResumenSalud, type TipoDeCaptura, cambioDePeso, coleccionDe, hace, kg, medidaTexto, pesoTexto, useResumen } from "./datos.ts";
import { Historial } from "./Historial.tsx";
import { TableroDeSalud } from "./TableroDeSalud.tsx";

const MINIMO = 3;

/** La página «Peso»: la tendencia cuando hay con qué calcularla y, si no, lo que falta, con el historial siempre a la vista. */
export function Peso({ area, abrir }: { area: Area; abrir: (t: TipoDeCaptura) => void }) {
  const lectura = useResumen(area.area);
  const { escribe } = useNivel(area.area);
  return (
    <Cargable lectura={lectura} que="tu peso">
      {(r) => <Contenido area={area} r={r} abrir={abrir} escribe={escribe} />}
    </Cargable>
  );
}

function Contenido({ area, r, abrir, escribe }: { area: Area; r: ResumenSalud; abrir: (t: TipoDeCaptura) => void; escribe: boolean }) {
  const p = r.peso;
  const ok = p.estado === "ok";
  const pesajes = p.puntos.length;
  const oculto = useOculto();
  const cuerpo = useAccion<{ registros: { datos: Record<string, unknown> }[] }>(coleccionDe(area, "pesajes") ? "nucleo.leer_registros" : null, { coleccion: coleccionDe(area, "pesajes"), limite: 30 });
  const hayComposicion = !!cuerpo.datos?.registros.some((x) => x.datos.musculo != null && (x.datos.grasa_kg != null || x.datos.grasa != null));
  const actual = ok ? p.tendencia_kg! : (p.ultimo?.kg ?? null);
  const m = p.meta;
  // el inicio de la meta: el extremo que queda a lo avanzado de donde estás ahora
  const inicio = m && m.total !== null && m.avanzado !== null && m.actual !== null ? [m.objetivo + m.total, m.objetivo - m.total].sort((x, y) => Math.abs(Math.abs(x - m.actual!) - m.avanzado!) - Math.abs(Math.abs(y - m.actual!) - m.avanzado!))[0]! : null;
  const kilos = p.puntos.map((x) => x.kg);
  const lo = kilos.length ? Math.min(...kilos) : null;
  const hi = kilos.length ? Math.max(...kilos) : null;
  const dial: { f: number | null; izq?: string; der?: string } =
    oculto || actual === null ? { f: null } : m && inicio !== null && m.avance !== null ? { f: m.avance / 100, izq: kg(inicio), der: kg(m.objetivo) } : lo !== null && hi !== null && hi > lo ? { f: (actual - lo) / (hi - lo), izq: kg(lo), der: kg(hi) } : { f: 0.5 };
  return (
    <>
      <section className="sal-escena sal-escena-peso" aria-label="Tu peso">
        <figure className="sal-bascula-caja">
          <Bascula fraccion={dial.f} izquierda={dial.izq} derecha={dial.der} />
          <figcaption className="sal-arco-pie">{oculto ? "El dial se oculta con tus importes" : m ? "Del peso con el que empezaste a tu meta" : actual === null ? "Tu primer pesaje pone la aguja" : "De tu peso más bajo al más alto; con una meta, del inicio a ella"}</figcaption>
        </figure>
        <div className="sal-escena-texto">
          {ok ? (
            <div className="sal-dos-pesos">
              {p.ultimo && <Cifra etiqueta="Tu último peso" valor={<Mascara texto={pesoTexto(p.ultimo.kg)} />} unidad="kg" nota={`Pesaje ${hace(p.dias_desde_ultimo)}`} />}
              <Cifra etiqueta="Peso en tendencia" valor={<Mascara texto={pesoTexto(p.tendencia_kg!)} />} unidad="kg" nota={p.cambio_semanal_kg !== null ? `${cambioDePeso(p.cambio_semanal_kg)} kg por semana` : p.nota} />
            </div>
          ) : (
            <Cifra etiqueta={p.ultimo ? "Tu último peso" : "Tu peso"} valor={p.ultimo ? <Mascara texto={pesoTexto(p.ultimo.kg)} /> : "—"} unidad={p.ultimo ? "kg" : undefined} nota={p.ultimo ? `Pesaje ${hace(p.dias_desde_ultimo)}` : "Todavía no hay pesajes"} />
          )}
          {m && (
            <p className="sal-meta-frase">
              {taparKilosEnTexto(m.nombre)}
              {m.avance !== null ? `: llevas ${m.avance} %` : ""}. <span className="gris">{m.fecha_estimada ? `A tu ritmo, llegarías hacia ${mesDe(m.fecha_estimada)} (estimado).` : m.estimado ? "Con tu ritmo de ahora no se puede estimar cuándo llegarás." : "La fecha estimada aparece cuando hay tendencia."}</span>
            </p>
          )}
          {ok && (
            <ul className="sal-fichas">
              <li>
                <span>En 30 días</span>
                <b>{p.cambio_mensual_kg !== null ? <Mascara texto={`${cambioDePeso(p.cambio_mensual_kg)} kg`} /> : "—"}</b>
                {p.cambio_mensual_kg === null && <small>Con 4 pesajes en 28 días se calcula</small>}
              </li>
              {p.confianza && (
                <li>
                  <span>Qué tan firme es</span>
                  <b>{p.confianza === "alta" ? "Alta" : p.confianza === "media" ? "Media" : "Baja"}</b>
                  <small>{p.pesajes_28_dias} pesajes en 28 días</small>
                </li>
              )}
            </ul>
          )}
          {escribe && (
            <button type="button" className="boton pri" onClick={() => abrir("pesarme")}>
              Pesarme
            </button>
          )}
        </div>
      </section>

      {!ok && (
        <section className="sal-honesto sal-sin-tendencia" aria-label="Por qué no hay tendencia">
          <strong>{p.estado === "sin_datos" ? "Aún no hay nada que graficar" : "Todavía no hay tendencia"}</strong>
          <p>La tendencia necesita {MINIMO} pesajes repartidos en una semana o más: con menos, una línea solo seguiría el agua y la comida de cada día. Hasta entonces te mostramos tus pesajes tal cual.</p>
          <ol className="sal-pasos" aria-label={`Llevas ${Math.min(pesajes, MINIMO)} de ${MINIMO} pesajes`}>
            {Array.from({ length: MINIMO }, (_, i) => (
              <li key={i} data-hecho={i < pesajes || undefined}>
                <span className="oculto-a-la-vista">{i < pesajes ? "Hecho" : "Falta"}</span>
              </li>
            ))}
          </ol>
          {p.nota && <small>{p.nota}</small>}
        </section>
      )}

      {ok && p.desactualizada && (
        <p className="sal-honesto" role="status">
          {p.nota}
        </p>
      )}

      <TableroDeSalud areaId={area.area} nombre="Cuerpo" sin={[...(ok ? ["cu-peso", "cu-ultimo", "cu-tira", "cu-metas"] : ["cu-peso", "cu-ultimo", "cu-tira", "cu-linea", "cu-metas"]), ...(hayComposicion ? [] : ["cu-comp"])]} />

      <Seccion titulo="Tus pesajes">
        <Historial
          area={area}
          clave="pesajes"
          campos={["kilos", "grasa", "cintura", "origen"]}
          nombreDelRegistro="Pesaje"
          vacio={<p>Pésate una vez y aquí queda. Con tres pesajes en una semana aparece tu tendencia.</p>}
          linea={(d) => ({ titulo: `${pesoTexto(Number(d.kilos))} kg`, detalle: [d.grasa != null ? `${medidaTexto(Number(d.grasa))} % de grasa` : null, d.cintura != null ? `cintura ${medidaTexto(Number(d.cintura))} cm` : null, d.origen && d.origen !== "manual" ? String(d.origen) : null].filter(Boolean).join(" · ") || undefined })}
        />
      </Seccion>
    </>
  );
}
