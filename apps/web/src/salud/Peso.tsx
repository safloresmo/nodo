import { mesDe } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { taparKilosEnTexto } from "../lib/oculto.ts";
import { type Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Cargable } from "../ui/Estados.tsx";
import { Cifra, Seccion } from "./comun.tsx";
import { type ResumenSalud, type TipoDeCaptura, cambioDePeso, hace, medidaTexto, pesoTexto, useResumen } from "./datos.ts";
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
  return (
    <>
      <section className="sal-hoy sal-peso-cab" aria-label="Tu peso">
        <div className="sal-tarjeta sal-grande">
          {ok ? (
            <Cifra etiqueta="Tu peso, en tendencia" valor={<Mascara texto={pesoTexto(p.tendencia_kg!)} />} unidad="kg" nota={p.cambio_semanal_kg !== null ? `${cambioDePeso(p.cambio_semanal_kg)} kg por semana` : p.nota} />
          ) : (
            <Cifra etiqueta={p.ultimo ? "Tu último peso" : "Tu peso"} valor={p.ultimo ? <Mascara texto={pesoTexto(p.ultimo.kg)} /> : "—"} unidad={p.ultimo ? "kg" : undefined} nota={p.ultimo ? `Pesaje ${hace(p.dias_desde_ultimo)}` : "Todavía no hay pesajes"} />
          )}
          {escribe && (
            <button type="button" className="boton pri" onClick={() => abrir("pesarme")}>
              Pesarme
            </button>
          )}
        </div>
        {ok && (
          <div className="sal-tarjeta">
            <Cifra etiqueta="En 30 días" valor={p.cambio_mensual_kg !== null ? <Mascara texto={cambioDePeso(p.cambio_mensual_kg)} /> : "—"} unidad={p.cambio_mensual_kg !== null ? "kg" : undefined} nota={p.cambio_mensual_kg === null ? "Con 4 pesajes en 28 días se calcula" : undefined} />
          </div>
        )}
        {ok && p.confianza && (
          <div className="sal-tarjeta">
            <Cifra etiqueta="Qué tan firme es" valor={p.confianza === "alta" ? "Alta" : p.confianza === "media" ? "Media" : "Baja"} nota={`${p.pesajes_28_dias} pesajes en 28 días`} />
          </div>
        )}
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

      {p.meta && (
        <Seccion titulo="Tu meta de peso">
          <p>
            {taparKilosEnTexto(p.meta.nombre)}
            {p.meta.avance !== null ? `: llevas ${p.meta.avance} %` : ""}.
          </p>
          {p.meta.avance !== null && (
            <div className="sal-barra" role="img" aria-label={`${p.meta.avance} por ciento de tu meta`}>
              <span style={{ transform: `scaleX(${p.meta.avance / 100})` }} />
            </div>
          )}
          <small className="gris">{p.meta.fecha_estimada ? `A tu ritmo de ahora, llegarías hacia el ${mesDe(p.meta.fecha_estimada)} (estimado).` : p.meta.estimado ? "Con tu ritmo de ahora no se puede estimar cuándo llegarás." : "La fecha estimada aparece cuando hay tendencia."}</small>
        </Seccion>
      )}

      <TableroDeSalud areaId={area.area} nombre="Cuerpo" sin={ok ? ["cu-peso", "cu-ultimo", "cu-tira", "cu-metas"] : ["cu-peso", "cu-ultimo", "cu-tira", "cu-linea", "cu-metas"]} />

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
