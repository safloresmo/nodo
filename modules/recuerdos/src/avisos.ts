import { type AvisosPersonales, type Pendiente, MESES_DEL_ANIO, limitesDeAnio, registrarAvisosPersonales } from "@nodo/plugin-sdk";

// Lo que Recuerdos aporta a «Hoy» y a «Tu año». El recordatorio de la noche es opcional y arranca apagado (se enciende en la
// pantalla de Recuerdos): solo aparece en «Hoy», desde las 8 de la noche, si ese día aún no hay línea, y nunca como un aviso al
// teléfono. shortcut: no hay un aviso push de noche (el resumen sale en la mañana); si algún día lo hay, este mismo tipo lo usa.

const TIPOS = [{ id: "recuerdo_noche", nombre: "Recordatorio de tu línea del día", cosa: ["recordatorio de tu línea del día", "recordatorios de tu línea del día"] }] as const;

const HORA_DE_LA_NOCHE = 20;

export const avisosDeRecuerdos: AvisosPersonales = {
  modulo: "recuerdos",
  nombre: "Recuerdos",
  tipos: TIPOS.map((t) => ({ ...t, cosa: [...t.cosa] as [string, string] })),
  async hoy({ tx, hoy, ahora, completo }) {
    if (!completo) return [];
    const { rows } = await tx.query(
      `select s.remind,
              extract(hour from $1::timestamptz at time zone coalesce((select timezone from profiles where user_id = s.user_id), 'UTC'))::int as hora,
              exists (select 1 from memories m where m.day = $2::date) as escrito
         from memory_settings s`,
      [(ahora ?? new Date()).toISOString(), hoy],
    );
    const a = rows[0];
    if (!a || a.remind !== true || a.escrito === true || a.hora < HORA_DE_LA_NOCHE) return [];
    const p: Pendiente = { clave: `recuerdos:noche:${hoy}`, tipo: "recuerdo_noche", fecha: hoy, texto: "¿Qué pasó hoy?", detalle: "Una línea basta, con foto si quieres", ir: "/recuerdos", urgencia: "info" };
    return [p];
  },
  async anio({ tx, anio }) {
    const { desde, hasta, dias } = limitesDeAnio(anio);
    const { rows } = await tx.query("select to_char(day, 'YYYY-MM-DD') as dia from memories where day between $1 and $2 order by day", [desde, hasta]);
    if (!rows.length) return { registros: 0, lamina: null };
    const marca = Array<string>(dias).fill("0");
    const meses = Array<number>(12).fill(0);
    for (const r of rows) {
      marca[Math.round((Date.parse(`${r.dia}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000)] = "1";
      meses[Number(r.dia.slice(5, 7)) - 1]!++;
    }
    const foto = (await tx.query("select to_char(max(m.day), 'YYYY-MM-DD') as dia from memories m where m.day between $1 and $2 and exists (select 1 from app.recuerdo_fotos_propias() f where f.memory_id = m.id)", [desde, hasta])).rows[0]?.dia as string | null;
    const n = rows.length;
    return {
      registros: n,
      lamina: {
        titulo: "Recuerdos",
        frase: n === 1 ? `Escribiste un día de ${anio}` : `Escribiste ${n} días de ${anio}`,
        valor: String(n),
        ...(foto ? { nota: `Tu foto más reciente es del ${Number(foto.slice(8))} de ${MESES_DEL_ANIO[Number(foto.slice(5, 7)) - 1]}` } : {}),
        dibujo: { tipo: "tejido", dias: marca.join("") },
        enlace: "/recuerdos",
        meses,
        desde: meses.findIndex((x) => x > 0),
      },
    };
  },
};

registrarAvisosPersonales("recuerdos", avisosDeRecuerdos);
