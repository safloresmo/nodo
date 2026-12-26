import { Link } from "wouter";
import { Ticket } from "../dinero/dibujos.tsx";
import "../dinero/dinero.css";
import { fechaCorta, montoTexto, numero } from "../lib/formato.ts";
import { useOculto } from "../lib/useOculto.ts";
import { Mascara } from "../lib/Mascara.tsx";
import { type Area } from "../marco/areas.tsx";
import { useNivel } from "../tablero/nivel.ts";
import { Cargable } from "../ui/Estados.tsx";
import { Objeto } from "../ui/objetos/Objeto.tsx";
import "../ui/losa-areas.css";
import { cuando } from "./Agenda.tsx";
import { useAccion } from "../lib/api.ts";
import { NIVELES_DE_ANIMO } from "@nodo/core";
import { Anillo, Cifra, Seccion } from "./comun.tsx";
import { ArcoDelDia, type Hito } from "./dibujos.tsx";
import { Sol } from "./AnimoDibujos.tsx";
import { Glifo } from "./BotiquinDibujos.tsx";
import type { GastosLeidos } from "./GastosDeSalud.tsx";
import { Pastilla } from "./MedicinasDibujos.tsx";
import { type ResumenSalud, type TipoDeCaptura, cambioDePeso, hace, pesoTexto, useCambiosDeSalud, useResumen } from "./datos.ts";
import { Metas } from "./Metas.tsx";
import { TableroDeSalud } from "./TableroDeSalud.tsx";

/** La página «Hoy»: una escena del día con lo de hoy a su hora, seis hojas parejas con lo que sigue y debajo las gráficas del tablero «Hoy». */
export function Hoy({ area, abrir }: { area: Area; abrir: (t: TipoDeCaptura) => void }) {
  const lectura = useResumen(area.area);
  const { escribe } = useNivel(area.area);
  return (
    <Cargable lectura={lectura} que="tu resumen de Salud">
      {(r) => <Contenido area={area} r={r} abrir={abrir} escribe={escribe} />}
    </Cargable>
  );
}

interface TomaHoy {
  medicina: string;
  nombre: string;
  hora: string;
  estado: "pendiente" | "tomada" | "omitida";
}
interface MedsHoy {
  disponible: boolean;
  tomas_hoy: TomaHoy[];
  medicinas: { registro: string; forma: string | null; color: string | null }[];
}
interface AnimoHoy {
  hoy: string;
  de_hoy: { fecha: string; animo: number | null };
  dias: { fecha: string; animo: number | null }[];
}

const horaDecimal = (h: string) => Number(h.slice(0, 2)) + Number(h.slice(3, 5)) / 60;
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

function Contenido({ area, r, abrir, escribe }: { area: Area; r: ResumenSalud; abrir: (t: TipoDeCaptura) => void; escribe: boolean }) {
  const p = r.peso;
  const e = r.entrenamiento;
  const hab = r.habitos;
  const hechos = hab.filter((h) => h.marcado_hoy === true).length;
  const al = r.alimentacion.hoy;
  const rel = r.reloj;
  const sinTendencia = p.estado !== "ok";
  const usaHabitos = hab.some((h) => h.hechos_28 > 0);
  const usaComidas = al !== null || r.alimentacion.promedio_7 !== null;
  const gastos = useAccion<GastosLeidos>("salud.gastos_de_salud", { area: area.area });
  const enPesos = gastos.datos?.totales.find((t) => t.moneda === "MXN");
  const oculto = useOculto();
  const meds = useAccion<MedsHoy>("salud.resumen_medicinas", { area: area.area });
  const animo = useAccion<AnimoHoy>("salud.ver_animo", { area: area.area });
  const kit = useAccion<{ disponible: boolean; total: number; caducadas: number; por_caducar: number }>("salud.resumen_botiquin", { area: area.area });
  useCambiosDeSalud(meds.recargar);
  useCambiosDeSalud(kit.recargar);
  const tomas = meds.datos?.disponible ? meds.datos.tomas_hoy : [];
  const tomadas = tomas.filter((t) => t.estado === "tomada").length;
  const pendientes = tomas.filter((t) => t.estado === "pendiente");
  const citas = r.agenda.filter((i) => i.fecha === r.hoy);
  const ahora = new Date().getHours() + new Date().getMinutes() / 60;
  const hitos: Hito[] = [];
  for (const hora of [...new Set(tomas.map((t) => t.hora))]) {
    const de = tomas.filter((t) => t.hora === hora);
    hitos.push({ hora: horaDecimal(hora), tipo: "toma", hecho: de.every((t) => t.estado !== "pendiente"), n: de.length });
  }
  for (const c of citas) if (c.hora) hitos.push({ hora: horaDecimal(c.hora), tipo: "cita", hecho: false });
  // lo siguiente del día: lo pendiente con hora que aún no pasa o, si todo pasó, lo más viejo que falta
  const lista = [...pendientes.map((t) => ({ hora: t.hora, texto: t.nombre, tipo: "toma" as const })), ...citas.filter((c) => c.hora).map((c) => ({ hora: c.hora!, texto: c.que, tipo: "cita" as const }))].sort((a, b) => a.hora.localeCompare(b.hora));
  const sig = lista.find((x) => horaDecimal(x.hora) >= ahora) ?? lista[0];
  const proxima = r.agenda.find((i) => i.fecha !== r.hoy);
  const ultimoAnimo = animo.datos ? [...animo.datos.dias, animo.datos.de_hoy].filter((d) => d.animo !== null).sort((a, b) => b.fecha.localeCompare(a.fecha))[0] : undefined;
  const entrenoHoy = e.ultimo?.fecha === r.hoy;
  const fuerza = e.racha?.esta_semana ?? e.dias_activos_7;
  const metaFuerza = e.racha?.meta_por_semana ?? 3;
  const pesoNota =
    p.estado === "ok"
      ? p.cambio_semanal_kg !== null
        ? `${cambioDePeso(p.cambio_semanal_kg)} kg por semana`
        : (p.nota ?? "Tendencia estimada")
      : p.estado === "pocos_datos"
        ? "Aún sin tendencia: faltan pesajes"
        : "Anota tu primer pesaje";
  return (
    <>
      <section className="hoja pat" data-area="salud" aria-label="Tu peso">
        <div className="pat-cab">
          <h2 className="pat-titulo">{p.estado === "ok" ? "Tu peso (tendencia)" : "Tu último peso"}</h2>
          <Objeto que="corazon" tamano="grande" />
        </div>
        <p className="losa-cifra">
          {p.estado === "ok" ? <Mascara texto={pesoTexto(p.tendencia_kg!)} /> : p.ultimo ? <Mascara texto={pesoTexto(p.ultimo.kg)} /> : "—"}
          {(p.ultimo || p.estado === "ok") && !oculto && <small>kg</small>}
        </p>
        <p className="losa-nota">
          {pesoNota}
          {p.ultimo && ` · Último pesaje ${hace(p.dias_desde_ultimo)}`}
        </p>
        {escribe && (
          <button type="button" className="boton pri" onClick={() => abrir("pesarme")}>
            Pesarme
          </button>
        )}
      </section>

      <section className="sal-escena" aria-label="Tu día">
        <div className="sal-escena-texto">
          <span className="sal-etiqueta">Tu día</span>
          {sig ? (
            <>
              <h2>
                {sig.texto}, a las {sig.hora}
              </h2>
              <p className="gris">{sig.tipo === "toma" ? "Es lo siguiente que te toca." : "Es tu cita de hoy."}</p>
            </>
          ) : (
            <>
              <h2>{tomas.length || citas.length ? "Hoy ya cumpliste con todo" : "Hoy no tienes nada agendado"}</h2>
              <p className="gris">{proxima ? `Lo siguiente en tu agenda: ${proxima.que}, ${cuando(proxima, r.hoy).toLowerCase()}.` : "Tus tomas y citas de hoy aparecerán en el arco."}</p>
            </>
          )}
          <ul className="sal-fichas">
            {rel.sueno_horas && (
              <li>
                <span>Sueño</span>
                <b>{numero(rel.sueno_horas.valor)} h</b>
                <small>por noche, en promedio</small>
              </li>
            )}
            {rel.pasos && (
              <li>
                <span>Pasos</span>
                <b>{numero(Math.round(rel.pasos.valor))}</b>
                <small>por día, en promedio</small>
              </li>
            )}
            {entrenoHoy && e.ultimo && (
              <li>
                <span>Entreno de hoy</span>
                <b>{e.ultimo.minutos ? `${numero(e.ultimo.minutos)} min` : e.ultimo.actividad}</b>
                <small>{e.ultimo.actividad}</small>
              </li>
            )}
          </ul>
        </div>
        <figure>
          <ArcoDelDia hitos={hitos} ahora={ahora} />
          <figcaption className="sal-arco-pie">
            <span>
              <i className="sa-m toma" aria-hidden="true" /> {tomas.length ? `${plural(tomadas, "toma hecha", "tomas hechas")} de ${tomas.length}` : "Sin tomas hoy"}
            </span>
            <span>
              <i className="sa-m cita" aria-hidden="true" /> {citas.length ? plural(citas.length, "cita hoy", "citas hoy") : "Sin citas hoy"}
            </span>
          </figcaption>
        </figure>
      </section>

      <section className="sal-hojas" aria-label="Cómo vas">
        <div className="sal-hoja">
          <div className="sal-hoja-cuerpo sal-con-anillo">
            <Anillo valor={fuerza} total={metaFuerza} etiqueta={`${fuerza} de ${metaFuerza} días`} />
            <Cifra etiqueta={e.racha ? "Fuerza esta semana" : "Días activos (7)"} valor={`${fuerza} de ${metaFuerza}`} unidad="días" nota={e.racha ? (e.racha.seguidas > 0 ? `${e.racha.seguidas} ${e.racha.seguidas === 1 ? "semana seguida" : "semanas seguidas"}` : "Aún sin racha") : e.esta_semana.minutos ? `${numero(e.esta_semana.minutos)} min esta semana` : "Sin entrenos esta semana"} />
          </div>
          {e.ultimo && <small className="gris">Último entreno: {e.ultimo.actividad}, {fechaCorta(e.ultimo.fecha, r.hoy)}</small>}
          {escribe && (
            <button type="button" className="boton" onClick={() => abrir("entreno")}>
              Registrar entreno
            </button>
          )}
        </div>

        <div className="sal-hoja">
          <div className="sal-hoja-cuerpo sal-con-anillo">
            <Anillo valor={hechos} total={Math.max(hab.length, 1)} etiqueta={`${hechos} de ${hab.length} hábitos hoy`} />
            <Cifra etiqueta="Hábitos de hoy" valor={hab.length ? `${hechos} de ${hab.length}` : "—"} nota={hab.length ? (hab.some((h) => h.en_riesgo) ? "Marca hoy y tu racha sigue" : usaHabitos ? "" : "Marca el primero hoy") : "Aún no tienes hábitos"} tono={hab.some((h) => h.en_riesgo) ? "aviso" : undefined} />
          </div>
          {escribe && (
            <button type="button" className="boton" onClick={() => abrir("habitos")}>
              Marcar hábitos
            </button>
          )}
        </div>

        <Link href={`/a/${area.area}/salud/medicinas`} className="sal-hoja sal-enlace">
          <div className="sal-hoja-cuerpo sal-con-anillo">
            {(() => {
              const m = meds.datos?.medicinas.find((x) => x.registro === pendientes[0]?.medicina) ?? meds.datos?.medicinas[0];
              return <Pastilla forma={m?.forma} color={m?.color} className="sal-dib sal-pastilla" />;
            })()}
            <Cifra etiqueta="Medicinas" valor={tomas.length ? `${tomadas} de ${tomas.length}` : "—"} unidad={tomas.length ? (tomas.length === 1 ? "toma" : "tomas") : undefined} nota={tomas.length ? (pendientes[0] ? `Sigue ${pendientes[0].nombre}, ${pendientes[0].hora}` : "Ya tomaste todo lo de hoy") : meds.datos?.disponible === false || meds.error ? "Ábrelas para ver tus tomas" : "Sin tomas para hoy"} />
          </div>
          <span className="sal-ir">Ver mis tomas</span>
        </Link>

        <Link href={`/a/${area.area}/salud/botiquin`} className="sal-hoja sal-enlace">
          <div className="sal-hoja-cuerpo sal-con-anillo">
            <Glifo cosa={{ forma: "Gasa", tipo: "Curación", nivel: null, estado: kit.datos?.caducadas ? "caducado" : kit.datos?.por_caducar ? "pronto" : "bien" }} className="bq-glifo sal-dib" />
            <Cifra etiqueta="Botiquín" valor={kit.datos?.disponible && kit.datos.total ? String(kit.datos.total) : "—"} unidad={kit.datos?.disponible && kit.datos.total ? (kit.datos.total === 1 ? "cosa" : "cosas") : undefined} nota={kit.datos?.disponible && kit.datos.total ? (kit.datos.caducadas ? `${kit.datos.caducadas === 1 ? "Una ya caducó" : `${kit.datos.caducadas} ya caducaron`}` : kit.datos.por_caducar ? `${kit.datos.por_caducar} caducan pronto` : "Todo sirve") : "Anota qué tienes en casa"} tono={kit.datos?.caducadas ? "aviso" : undefined} />
          </div>
          <span className="sal-ir">Ver mi botiquín</span>
        </Link>

        <Link href={`/a/${area.area}/salud/gastos`} className="sal-hoja sal-enlace">
          <div className="sal-hoja-cuerpo sal-con-anillo">
            <span className="sal-dib sal-ticket"><Ticket modulo="salud" tramos={enPesos?.por_mes.map(Number) ?? []} parte={enPesos ? 0.7 : 0.4} oculto={oculto} /></span>
            <Cifra etiqueta="Gastos de salud" valor={enPesos ? (oculto ? "•••••" : montoTexto(enPesos.total)) : "—"} nota={enPesos ? "En lo que va del año" : "Consultas, estudios y medicinas"} />
          </div>
          <span className="sal-ir">{enPesos ? "Ver mis gastos" : "Anotar un gasto"}</span>
        </Link>

        <Link href={`/a/${area.area}/salud/animo`} className="sal-hoja sal-enlace">
          <div className="sal-hoja-cuerpo sal-con-anillo">
            <span className="sal-dib sal-sol">{ultimoAnimo?.animo ? <Sol nivel={ultimoAnimo.animo} /> : <Sol nivel={3} />}</span>
            <Cifra etiqueta="Cómo te sientes" valor={ultimoAnimo?.animo ? (NIVELES_DE_ANIMO[ultimoAnimo.animo - 1] ?? "—") : "—"} nota={ultimoAnimo ? (ultimoAnimo.fecha === r.hoy ? "Lo anotaste hoy" : `Tu último día anotado: ${fechaCorta(ultimoAnimo.fecha, r.hoy)}`) : "Aún no anotas cómo te sientes"} />
          </div>
          <span className="sal-ir">{ultimoAnimo?.fecha === r.hoy ? "Ver mis días" : "Anotar mi día"}</span>
        </Link>

        <div className="sal-hoja">
          <div className="sal-hoja-cuerpo">
            <Cifra etiqueta="Comido hoy" valor={al?.consumido.calorias != null ? numero(Math.round(al.consumido.calorias)) : "—"} unidad={al?.consumido.calorias != null ? "kcal" : undefined} nota={al?.restante_calorias != null ? (al.restante_calorias >= 0 ? `Te quedan ${numero(Math.round(al.restante_calorias))} kcal` : `Te pasaste ${numero(Math.round(-al.restante_calorias))} kcal`) : al ? "Sin objetivo de calorías" : usaComidas ? "Aún sin comidas hoy" : "Aún no registras comidas"} />
          </div>
          {escribe && (
            <button type="button" className="boton" onClick={() => abrir("comidas")}>
              Registrar comida
            </button>
          )}
        </div>
      </section>

      {p.estado !== "ok" && (
        <p className="sal-honesto" role="status">
          {p.estado === "sin_datos" ? "Todavía no hay pesajes. La tendencia aparece con 3 pesajes en una semana o más." : (p.nota ?? "La tendencia aparece con 3 pesajes en una semana o más.")} No dibujamos una línea hasta entonces, para no decirte algo que no sabemos.
        </p>
      )}

      <TableroDeSalud areaId={area.area} nombre="Hoy" sin={["peso", "metas", ...(e.esta_semana.minutos === 0 && !e.semanas.slice(-2).some((x) => x.minutos > 0) ? ["semana"] : []), ...(e.ultimo ? [] : ["semana", "dias"]), ...(r.agenda.length ? [] : ["proximas"]), ...(sinTendencia ? ["peso-linea"] : []), ...(usaHabitos ? [] : ["ru-hoy"]), ...(usaComidas ? [] : ["cal-hoy"])]} />

      <Seccion titulo="Tus metas">
        <Metas area={area} />
      </Seccion>
    </>
  );
}
