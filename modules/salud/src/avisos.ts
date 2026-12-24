import { DomainError } from "@nodo/core";
import type { AvisosDeModulo, Pendiente } from "@nodo/plugin-sdk";
import { leerBotiquin } from "./botiquin.ts";
import { type TomaDelDia, leerMedicinas, resumenDeMedicinas } from "./medicinas.ts";
import { cumplimientoDeHabitos, lunesDe, rachaDeFuerza, sumarDias } from "./calculos.ts";
import { type Datos, entrenosCompletos, leer } from "./leer.ts";
import { calcularResumen } from "./resumen.ts";

// Lo que Salud aporta al resumen de la mañana: la cita o la toma de hoy o de mañana (y lo que se quedó sin marcar en la
// última semana) y una racha a punto de romperse. El texto no lleva cifras; la cuenta va en `monto`, que solo se muestra
// si la persona activó las cifras en el aviso. Para el resumen del Inicio (`completo`) suma lo que falta de hoy (el peso, los
// hábitos) y lo entrenado en la semana.

const ATRASO_MAXIMO = 7;

export const avisosSalud: AvisosDeModulo = {
  tipos: [
    { id: "cita", nombre: "Citas y medicamentos", cosa: ["cita", "citas"] },
    { id: "racha", nombre: "Rachas por romperse", cosa: ["racha", "rachas"] },
    { id: "toma", nombre: "Tomas de medicinas", cosa: ["toma", "tomas"] },
    { id: "surtir", nombre: "Medicinas por surtir", cosa: ["medicina por surtir", "medicinas por surtir"] },
    { id: "caduca_botiquin", nombre: "Botiquín: lo que caduca este mes", cosa: ["aviso del botiquín", "avisos del botiquín"] },
    { id: "nota_del_dia", nombre: "Recordatorio de tu nota del día", cosa: ["nota del día", "notas del día"] },
    { id: "conexion", nombre: "Conexiones por volver a autorizar", cosa: ["conexión", "conexiones"] },
  ],

  // el recordatorio de la nota del día es de cada quien: le llega también a quien solo comparte el área
  compartidos: ["nota_del_dia"],

  // «Recuerdos»: los entrenamientos que la persona anotó cada día. shortcut: solo entrenos; peso, hábitos y medicinas no se cuentan, súmalos si se piden.
  async delDia({ tx, userId, area, desde, hasta }) {
    const { rows } = await tx.query(
      `select r.data->>'fecha' as dia, r.data->>'actividad' as actividad, r.data->>'minutos' as minutos
         from records r join collections c on c.id = r.collection_id
        where r.area_id = $1 and c.area_id = $1 and c.owner_module = 'salud' and c.key = 'entrenos' and not r.archived and not c.archived
          and r.created_by = $2 and r.data->>'fecha' ~ '^\\d{4}-\\d{2}-\\d{2}$' and r.data->>'fecha' between $3 and $4
        order by 1, r.id limit 200`,
      [area, userId, desde, hasta],
    );
    return rows.map((r) => ({ dia: r.dia as string, texto: r.minutos ? `Entrenaste: ${r.actividad}, ${r.minutos} min` : `Entrenaste: ${r.actividad}`, ir: `/a/${area}/salud/entrenos` }));
  },

  async hoy({ tx, area, hoy, completo, ahora }) {
    // una conexión de esta área cuya autorización ya no sirve: hasta que la persona vuelva a autorizar no llega nada. En la misma consulta,
    // si el recordatorio opcional de «Cómo te sientes» está encendido y hoy aún no hay nada anotado (Hoy no admite una consulta más)
    const { rows: previos } = await tx.query(
      `select 'conexion' as k, id::text as id, name, false as toca from connections where area_id = $1 and status = 'reautorizar'
       union all
       select 'nota', null, null, exists (select 1 from mood_settings where user_id = app.user_id() and area_id = $1 and reminder)
         and not exists (select 1 from mood_days where user_id = app.user_id() and area_id = $1 and day = $2)
       order by 3 nulls last`,
      [area, hoy],
    );
    const conexiones: Pendiente[] = previos.filter((c) => c.k === "conexion").map((c) => ({ clave: `salud:conexion:${c.id}`, tipo: "conexion", fecha: hoy, texto: `${c.name} necesita volver a autorizarse` }));
    const recordar = previos.some((c) => c.k === "nota" && c.toca === true);
    // un área de módulo «salud» que aún es genérica (la que dejó una importación) no tiene nada que avisar; las comidas y las
    // métricas del reloj no las usa ningún aviso, así que no se leen
    const datos = await leer(tx, area, hoy, ["pesajes", "entrenos", "habitos", "agenda", "metas"]).catch((e: unknown) => {
      if (e instanceof DomainError && e.code === "invalido") return null;
      throw e;
    });
    if (!datos) return conexiones;
    const manana = sumarDias(hoy, 1);
    const pendientes: Pendiente[] = [...conexiones];

    // las medicinas: las tomas que faltan hoy y la que toca surtir. Lo que ya pasó a Medicinas deja de avisarse desde la agenda
    const med = await leerMedicinas(tx, area, hoy, hoy);
    const enMedicinas = new Set((med?.medicinas ?? []).map((m) => m.d.de_agenda).filter(Boolean));
    if (med) {
      const r = resumenDeMedicinas(med, hoy, "UTC", ahora ?? new Date());
      for (const t of r.tomas_hoy.filter((x: TomaDelDia) => x.estado === "pendiente")) pendientes.push({ clave: `salud:toma:${t.medicina}:${t.fecha}:${t.hora}`, tipo: "toma", fecha: hoy, texto: `${t.nombre}, ${t.momento.toLowerCase()}`, hora: t.hora, ir: `/a/${area}/salud/medicinas`, urgencia: "hoy" });
      if (r.surtir) pendientes.push({ clave: `salud:surtir:${r.surtir.medicina}:${hoy}`, tipo: "surtir", fecha: hoy, texto: `${r.surtir.nombre} toca surtir`, ir: `/a/${area}/salud/medicinas`, urgencia: "hoy", ...(r.surtir.hasta ? { detalle: `Te alcanza hasta el ${new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${r.surtir.hasta}T00:00:00Z`))}` } : {}) });
    }

    // lo que caduca este mes: un solo aviso, sin nombres (el texto puede verse con el teléfono bloqueado); la cuenta, en el detalle
    const botiquin = await leerBotiquin(tx, area);
    const mes = hoy.slice(0, 7);
    const caducan = (botiquin?.cosas ?? []).filter((c) => c.d.caducidad === mes).length;
    if (caducan > 0) pendientes.push({ clave: `salud:caduca:${area}:${mes}`, tipo: "caduca_botiquin", fecha: hoy, texto: "Algo de tu botiquín caduca este mes", ir: `/a/${area}/salud/botiquin`, urgencia: "pronto", detalle: caducan === 1 ? "Es 1 cosa" : `Son ${caducan} cosas` });

    if (recordar) pendientes.push({ clave: `salud:animo:${area}:${hoy}`, tipo: "nota_del_dia", fecha: hoy, texto: "Tu nota del día", ir: `/a/${area}/salud/animo`, urgencia: "hoy" });

    for (const a of datos.agenda) {
      if (enMedicinas.has(a.id) || a.d.hecho === true || a.d.fecha > manana || a.d.fecha < sumarDias(hoy, -ATRASO_MAXIMO)) continue;
      pendientes.push({ clave: `salud:cita:${a.id}:${a.d.fecha}`, tipo: "cita", fecha: a.d.fecha, texto: a.d.hora ? `${a.d.que} a las ${a.d.hora}` : a.d.que, ...(a.d.hora ? { hora: a.d.hora } : {}) });
    }

    // un hábito con 3 días seguidos (2 semanas, si es semanal) que hoy aún no se marca: todavía se salva
    const habitos = cumplimientoDeHabitos(datos.habitos.map((h) => ({ ...h.d })), datos.habitosDefinidos, hoy);
    for (const h of habitos) {
      if (h.en_riesgo) pendientes.push({ clave: `salud:racha:${h.clave}:${hoy}`, tipo: "racha", fecha: hoy, texto: `Tu racha de «${h.etiqueta}» está por romperse`, monto: `${h.racha} ${h.meta_semanal ? "semanas" : "días"}` });
    }

    // el domingo, si la racha semanal de fuerza aún se puede salvar
    const racha = rachaDeFuerza(entrenosCompletos(datos), hoy, datos.metas.filter((m) => m.d.tipo === "fuerza_semana" && (!m.d.desde || m.d.desde <= hoy)).sort((a, b) => ((a.d.desde ?? "") < (b.d.desde ?? "") ? 1 : -1))[0]?.d.valor ?? 2);
    if (racha && racha.seguidas >= 2 && racha.estado === "en_curso" && lunesDe(hoy) === sumarDias(hoy, -6)) {
      pendientes.push({ clave: `salud:racha:fuerza:${lunesDe(hoy)}`, tipo: "racha", fecha: hoy, texto: "Hoy cierra la semana: aún te falta fuerza para mantener tu racha", monto: `${racha.faltan} ${racha.faltan === 1 ? "día" : "días"}` });
    }
    if (completo) pendientes.push(...delDia(datos, area, hoy, pendientes));
    return pendientes;
  },
};

function delDia(datos: Datos, area: string, hoy: string, ya: Pendiente[]): Pendiente[] {
  const r = calcularResumen(datos, hoy);
  const info = (clave: string, texto: string, ir: string, extra: Partial<Pendiente> = {}): Pendiente => ({ clave: `salud:${clave}:${area}`, tipo: clave, fecha: hoy, texto, urgencia: "info", ir: `/a/${area}/salud/${ir}`, ...extra });
  const salida: Pendiente[] = [];
  // quien se pesa de vez en cuando no necesita el recordatorio cada día
  if (r.peso.pesajes_28_dias >= 3 && r.peso.ultimo?.fecha !== hoy) salida.push(info("peso", "Te falta pesarte hoy", "peso", { urgencia: "hoy", ...(r.peso.dias_desde_ultimo ? { detalle: `Tu último peso fue hace ${r.peso.dias_desde_ultimo} ${r.peso.dias_desde_ultimo === 1 ? "día" : "días"}` } : {}) }));
  // los de una racha por romperse ya tienen su propio renglón
  const faltan = r.habitos.filter((h) => h.toca_hoy && h.hechos_28 > 0 && !ya.some((p) => p.clave === `salud:racha:${h.clave}:${hoy}`));
  if (faltan.length) salida.push(info("habitos", faltan.length === 1 ? "Te falta marcar un hábito hoy" : `Te faltan ${faltan.length} hábitos por marcar hoy`, "habitos", { urgencia: "hoy", detalle: faltan.slice(0, 3).map((h) => h.etiqueta).join(", ") + (faltan.length > 3 ? " y más" : "") }));
  const { minutos, sesiones } = r.entrenamiento.esta_semana;
  if (minutos > 0) salida.push(info("entreno", `Llevas ${minutos >= 60 ? `${Math.floor(minutos / 60)} h${minutos % 60 ? ` ${minutos % 60} min` : ""}` : `${minutos} min`} entrenados esta semana`, "entrenos", { detalle: `${sesiones} ${sesiones === 1 ? "sesión" : "sesiones"}` }));
  return salida;
}
