import type { AvisosDeModulo, Pendiente } from "@nodo/plugin-sdk";
import { type Vigencia, avisosDeDocumentos, diasParaSalir, faseDe } from "./calculos.ts";
import { type Datos, documentosDeViaje, leer } from "./leer.ts";

// Lo que Viajes aporta al resumen de la mañana y a «Tu día»: la salida cuando falta una semana y un día (y hoy), lo que toca hoy del
// itinerario con su hora, y, en el Inicio, lo que falta de documentos. Nunca lleva claves de reserva ni dinero.

export const avisosViajes: AvisosDeModulo = {
  tipos: [
    { id: "viajes_salida", nombre: "Viajes que se acercan", cosa: ["viaje que se acerca", "viajes que se acercan"] },
    { id: "viajes_parada", nombre: "Lo que toca hoy en tu viaje", cosa: ["parada de tu viaje", "paradas de tu viaje"] },
    { id: "viajes_documento", nombre: "Pasaporte o visa de un viaje", cosa: ["documento de un viaje", "documentos de un viaje"] },
  ],

  async hoy({ tx, area, hoy, completo }) {
    const datos = await leer(tx, area);
    return pendientesDe(datos, hoy, completo === true, completo === true ? await documentosDeViaje(tx) : []);
  },

  // «Recuerdos»: cada día de un viaje con fechas, ya reservado, en curso o hecho. Solo viajes que creó la persona, sin dinero ni claves.
  async delDia({ tx, userId, area, desde, hasta }) {
    const { rows } = await tx.query(
      `select r.data->>'salida' as salida, r.data->>'regreso' as regreso, r.data->>'destino' as destino
         from records r join collections c on c.id = r.collection_id
        where r.area_id = $1 and c.area_id = $1 and c.owner_module = 'viajes' and c.key = 'viajes' and not r.archived and not c.archived
          and r.created_by = $2 and r.data->>'estado' in ('Reservado', 'En curso', 'Hecho')
          and r.data->>'salida' ~ '^\\d{4}-\\d{2}-\\d{2}$' and r.data->>'regreso' ~ '^\\d{4}-\\d{2}-\\d{2}$'
          and r.data->>'salida' <= $4 and r.data->>'regreso' >= $3
        order by r.data->>'salida', r.id limit 20`,
      [area, userId, desde, hasta],
    );
    const salida: { dia: string; texto: string; ir: string }[] = [];
    for (const v of rows) {
      for (let d = v.salida > desde ? v.salida : desde; d <= (v.regreso < hasta ? v.regreso : hasta) && salida.length < 200; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
        salida.push({ dia: d, texto: `Estabas de viaje: ${v.destino}`, ir: `/a/${area}` });
      }
    }
    return salida;
  },
};

const cuando = (dias: number): string => (dias === 0 ? "Sale hoy" : dias === 1 ? "Sale mañana" : `Sale en ${dias} días`);

/** Los pendientes del día para unos datos ya leídos (sin base, para poder probarlo). */
export function pendientesDe(datos: Datos, hoy: string, completo = false, docs: Vigencia[] = []): Pendiente[] {
  const pendientes: Pendiente[] = [];
  const nombres = new Map(datos.viajes.map((v) => [v.id, v.d]));
  for (const { d: v } of datos.viajes) {
    const fase = faseDe(v, hoy);
    const dias = diasParaSalir(v, hoy);
    if ((fase === "por_venir" || (fase === "en_curso" && dias === 0)) && dias !== null) {
      if ([0, 1, 7].includes(dias)) pendientes.push({ clave: `viajes:salida:${v.id}:${v.salida}:${dias}`, tipo: "viajes_salida", fecha: dias <= 1 ? v.salida! : hoy, texto: `Viaje a ${v.destino}`, detalle: cuando(dias), ...(dias === 7 ? { urgencia: "pronto" as const } : {}) });
      else if (completo && dias <= 30) pendientes.push({ clave: `viajes:salida:${v.id}:${v.salida}:30`, tipo: "viajes_salida", fecha: hoy, texto: `Viaje a ${v.destino}`, urgencia: "info", detalle: cuando(dias) });
    }
    if (completo && (fase === "por_venir" || fase === "en_curso") && dias !== null && dias <= 60) {
      for (const a of avisosDeDocumentos(v, docs)) pendientes.push({ clave: `viajes:documento:${v.id}:${a.tipo}:${a.vence}`, tipo: "viajes_documento", fecha: hoy, texto: `${a.tipo === "visa" ? "Visa" : "Pasaporte"} para ${v.destino}`, urgencia: "info", detalle: a.cuando === "antes_del_regreso" ? "Vence antes de tu regreso" : "Menos de 6 meses de vigencia al regresar", ir: "/documentos" });
    }
  }
  for (const { d: p } of datos.itinerario) {
    const v = nombres.get(p.viaje);
    if (!v || p.dia !== hoy || faseDe(v, hoy) === "pasado") continue;
    pendientes.push({ clave: `viajes:parada:${p.id}:${p.dia}`, tipo: "viajes_parada", fecha: hoy, texto: p.que, detalle: [v.destino, p.lugar].filter(Boolean).join(", "), ...(p.hora && /^\d{2}:\d{2}$/.test(p.hora) ? { hora: p.hora } : {}) });
  }
  return pendientes;
}
