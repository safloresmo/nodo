import { Link } from "wouter";
import { fechaCorta, numero } from "../lib/formato.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { type Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Cargable } from "../ui/Estados.tsx";
import { cuando } from "./Agenda.tsx";
import { Anillo, Cifra, Seccion } from "./comun.tsx";
import { type ResumenSalud, type TipoDeCaptura, cambioDePeso, hace, pesoTexto, useResumen } from "./datos.ts";
import { Metas } from "./Metas.tsx";
import { TableroDeSalud } from "./TableroDeSalud.tsx";

/** La página «Hoy»: cuatro cifras que dicen cómo vas, lo que sigue en la agenda y debajo las gráficas del tablero «Hoy». */
export function Hoy({ area, abrir }: { area: Area; abrir: (t: TipoDeCaptura) => void }) {
  const lectura = useResumen(area.area);
  const { escribe } = useNivel(area.area);
  return (
    <Cargable lectura={lectura} que="tu resumen de Salud">
      {(r) => <Contenido area={area} r={r} abrir={abrir} escribe={escribe} />}
    </Cargable>
  );
}

function Contenido({ area, r, abrir, escribe }: { area: Area; r: ResumenSalud; abrir: (t: TipoDeCaptura) => void; escribe: boolean }) {
  const p = r.peso;
  const e = r.entrenamiento;
  const hab = r.habitos;
  const hechos = hab.filter((h) => h.marcado_hoy === true).length;
  const al = r.alimentacion.hoy;
  const sig = r.agenda[0];
  const pesoNota =
    p.estado === "ok"
      ? p.cambio_semanal_kg !== null
        ? `${cambioDePeso(p.cambio_semanal_kg)} kg por semana`
        : (p.nota ?? "Tendencia estimada")
      : p.estado === "pocos_datos"
        ? "Aún sin tendencia: faltan pesajes"
        : "Anota tu primer pesaje";
  const sinTendencia = p.estado !== "ok";
  const rel = r.reloj;
  // Hábitos y comidas que nunca se han usado no ocupan lugar: queda una línea para empezar
  const usaHabitos = hab.some((h) => h.hechos_28 > 0);
  const usaComidas = al !== null || r.alimentacion.promedio_7 !== null;
  return (
    <>
      <section className="sal-hoy" aria-label="Cómo vas">
        <div className="sal-tarjeta" data-area-card="peso">
          <Cifra etiqueta={p.estado === "ok" ? "Tu peso (tendencia)" : "Tu último peso"} valor={p.estado === "ok" ? <Mascara texto={pesoTexto(p.tendencia_kg!)} /> : p.ultimo ? <Mascara texto={pesoTexto(p.ultimo.kg)} /> : "—"} unidad={p.ultimo || p.estado === "ok" ? "kg" : undefined} nota={pesoNota} />
          {p.ultimo && <small className="gris">Último pesaje {hace(p.dias_desde_ultimo)}</small>}
          {escribe && (
            <button type="button" className="boton" onClick={() => abrir("pesarme")}>
              Pesarme
            </button>
          )}
        </div>
        {rel.pasos && (
          <div className="sal-tarjeta">
            <Cifra etiqueta="Pasos por día" valor={numero(Math.round(rel.pasos.valor))} nota="promedio de 7 días" />
          </div>
        )}
        {rel.sueno_horas && (
          <div className="sal-tarjeta">
            <Cifra etiqueta="Sueño por noche" valor={numero(rel.sueno_horas.valor)} unidad="h" nota={rel.pulso_reposo ? `Pulso en reposo ${numero(Math.round(rel.pulso_reposo.valor))}` : "promedio de 7 días"} />
          </div>
        )}
        {e.ultimo && (
          <div className="sal-tarjeta">
            <Cifra etiqueta="Último entreno" valor={e.ultimo.minutos ? `${numero(e.ultimo.minutos)} min` : e.ultimo.actividad} nota={[e.ultimo.actividad, e.ultimo.tipo && !e.ultimo.actividad.toLowerCase().includes(e.ultimo.tipo.toLowerCase()) ? e.ultimo.tipo : null].filter(Boolean).join(" · ") + ` · ${fechaCorta(e.ultimo.fecha, r.hoy)}`} />
          </div>
        )}
        <div className="sal-tarjeta">
          <div className="sal-con-anillo">
            <Anillo valor={e.racha?.esta_semana ?? e.dias_activos_7} total={e.racha?.meta_por_semana ?? 3} etiqueta={`${e.racha?.esta_semana ?? e.dias_activos_7} de ${e.racha?.meta_por_semana ?? 3} días`} />
            <Cifra etiqueta={e.racha ? "Fuerza esta semana" : "Días activos (7)"} valor={e.racha ? `${e.racha.esta_semana} de ${e.racha.meta_por_semana}` : e.dias_activos_7} unidad="días" nota={e.racha ? (e.racha.seguidas > 0 ? `${e.racha.seguidas} ${e.racha.seguidas === 1 ? "semana seguida" : "semanas seguidas"}` : "Aún sin racha") : e.esta_semana.minutos ? `${numero(e.esta_semana.minutos)} min esta semana` : "Sin entrenos esta semana"} />
          </div>
          {escribe && (
            <button type="button" className="boton" onClick={() => abrir("entreno")}>
              Registrar entreno
            </button>
          )}
        </div>
        {usaHabitos && (
        <div className="sal-tarjeta">
          <div className="sal-con-anillo">
            <Anillo valor={hechos} total={Math.max(hab.length, 1)} etiqueta={`${hechos} de ${hab.length} hábitos hoy`} />
            <Cifra etiqueta="Hábitos de hoy" valor={hab.length ? `${hechos} de ${hab.length}` : "—"} nota={hab.length ? (hab.some((h) => h.en_riesgo) ? "Marca hoy y tu racha sigue" : "") : "Aún no tienes hábitos"} tono={hab.some((h) => h.en_riesgo) ? "aviso" : undefined} />
          </div>
          {escribe && (
            <button type="button" className="boton" onClick={() => abrir("habitos")}>
              Marcar hábitos
            </button>
          )}
        </div>
        )}
        {usaComidas && (
        <div className="sal-tarjeta">
          <Cifra etiqueta="Comido hoy" valor={al?.consumido.calorias != null ? numero(al.consumido.calorias) : "—"} unidad={al?.consumido.calorias != null ? "kcal" : undefined} nota={al?.restante_calorias != null ? (al.restante_calorias >= 0 ? `Te quedan ${numero(al.restante_calorias)} kcal` : `Te pasaste ${numero(-al.restante_calorias)} kcal`) : al ? "Sin objetivo de calorías" : "Aún sin comidas hoy"} />
          {escribe && (
            <button type="button" className="boton" onClick={() => abrir("comidas")}>
              Registrar comida
            </button>
          )}
        </div>
        )}
      </section>

      {p.estado !== "ok" && (
        <p className="sal-honesto" role="status">
          {p.estado === "sin_datos" ? "Todavía no hay pesajes. La tendencia aparece con 3 pesajes en una semana o más." : (p.nota ?? "La tendencia aparece con 3 pesajes en una semana o más.")} No dibujamos una línea hasta entonces, para no decirte algo que no sabemos.
        </p>
      )}

      {sig && (
        <Link href={`/a/${area.area}/salud/agenda`} className="sal-siguiente" data-vencido={sig.vencido || undefined}>
          <span className="sal-etiqueta">Lo que sigue en tu agenda</span>
          <strong>{sig.que}</strong>
          <small>{cuando(sig, r.hoy)}</small>
        </Link>
      )}

      <Link href={`/a/${area.area}/salud/medicinas`} className="sal-siguiente">
        <span className="sal-etiqueta">Medicinas</span>
        <strong>Tus tomas de hoy y lo que te queda</strong>
      </Link>

      <Link href={`/a/${area.area}/salud/animo`} className="sal-siguiente">
        <span className="sal-etiqueta">Cómo te sientes</span>
        <strong>Tu ánimo y tus síntomas de cada día</strong>
      </Link>

      {escribe && (!usaHabitos || !usaComidas) && (
        <div className="sal-empezar">
          <span className="gris">Para empezar:</span>
          {!usaHabitos && (
            <button type="button" className="boton" onClick={() => abrir("habitos")}>
              Marcar hábitos
            </button>
          )}
          {!usaComidas && (
            <button type="button" className="boton" onClick={() => abrir("comidas")}>
              Registrar comida
            </button>
          )}
        </div>
      )}

      <TableroDeSalud areaId={area.area} nombre="Hoy" sin={["peso", "metas", ...(r.agenda.length ? [] : ["proximas"]), ...(sinTendencia ? ["peso-linea"] : []), ...(usaHabitos ? [] : ["ru-hoy"]), ...(usaComidas ? [] : ["cal-hoy"])]} />

      <Seccion titulo="Tus metas">
        <Metas area={area} />
      </Seccion>
    </>
  );
}
