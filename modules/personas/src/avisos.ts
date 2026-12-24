import { type AvisosPersonales, type Pendiente, registrarAvisosPersonales } from "@nodo/plugin-sdk";
import { contacto, proximoCumple } from "./calculos.ts";

// Lo que Personas aporta al resumen de la mañana y a «Hoy»: el cumpleaños de quien lo tiene ese día (y, en «Hoy», el de la semana que
// viene) y, solo en «Hoy» y como algo informativo, hasta tres personas a quienes quizá haya ganas de saludar. Lo de saludar no
// se manda como aviso, no cuenta días ni rachas y se puede apagar. Quien está ligada a «Para regalar» no avisa su cumpleaños aquí:
// ese aviso ya lo da Regalos y no se repite.

const TIPOS = [
  { id: "persona_cumple", nombre: "Cumpleaños de tu gente", cosa: ["cumpleaños", "cumpleaños"] },
  { id: "persona_saludar", nombre: "Gente a quien quizá quieras saludar", cosa: ["persona por saludar", "personas por saludar"] },
] as const;

export const avisosDePersonas: AvisosPersonales = {
  modulo: "personas",
  nombre: "Personas",
  tipos: TIPOS.map((t) => ({ ...t, cosa: [...t.cosa] as [string, string] })),
  async hoy({ tx, hoy, completo }) {
    const { rows } = await tx.query(
      `select p.id, p.name, p.circle, p.birth_month, p.birth_day, p.birth_year,
              to_char(p.created_at at time zone coalesce((select timezone from profiles where user_id = p.user_id), 'UTC'), 'YYYY-MM-DD') as desde,
              (select to_char(max(t.on_day), 'YYYY-MM-DD') from people_talks t where t.person_id = p.id) as ultima,
              exists (select 1 from people_links l where l.person_id = p.id and l.kind = 'regalos') as con_regalos
       from people p where not p.archived order by p.created_at, p.id limit 200`,
    );
    const salida: Pendiente[] = [];
    const saludar: { p: any; dias: number; frase: string }[] = [];
    for (const p of rows) {
      const c = !p.con_regalos ? proximoCumple(p.birth_month, p.birth_day, p.birth_year, hoy) : null;
      if (c && (c.dias === 0 || (completo && c.dias <= 7))) {
        salida.push({ clave: `personas:cumple:${p.id}:${c.proxima}:${c.dias === 0 ? "hoy" : "antes"}`, tipo: "persona_cumple", fecha: c.proxima, texto: c.dias === 0 ? `Hoy cumple ${p.name}` : `Cumpleaños de ${p.name}`, ir: `/personas/${p.id}`, ...(c.dias === 0 ? { urgencia: "hoy" as const } : {}) });
      }
      if (completo) {
        const k = contacto(p.circle, p.ultima, p.desde, hoy);
        if (k.olvidada) saludar.push({ p, dias: k.dias, frase: k.frase });
      }
    }
    for (const s of saludar.sort((a, b) => b.dias - a.dias).slice(0, 3)) {
      salida.push({ clave: `personas:saludar:${s.p.id}:${hoy}`, tipo: "persona_saludar", fecha: hoy, texto: `Quizá quieras saludar a ${s.p.name}`, detalle: s.frase, ir: `/personas/${s.p.id}`, urgencia: "info" });
    }
    return salida;
  },
};

registrarAvisosPersonales("personas", avisosDePersonas);
