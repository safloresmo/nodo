import type { AvisosDeModulo, Pendiente } from "@nodo/plugin-sdk";
import { diasEntre, lunesDe, sumarDias } from "./calculos.ts";
import { leer, nombreDeProyecto } from "./leer.ts";
import { DORMIDO_DIAS, calcularResumen } from "./resumen.ts";

// Lo que Proyectos aporta al resumen de la mañana: las tareas y los hitos que vencen hoy, mañana o en la última semana, y,
// los lunes, los proyectos que llevan semanas sin movimiento. Corre como la persona, así que solo ve lo que su acceso le deja.

const ATRASO_MAXIMO = 7;

export const avisosProyectos: AvisosDeModulo = {
  tipos: [
    { id: "proyecto_tarea", nombre: "Tareas de proyectos que vencen", cosa: ["tarea", "tareas"] },
    { id: "proyecto_hito", nombre: "Hitos de proyectos que llegan", cosa: ["hito", "hitos"] },
    { id: "proyecto_dormido", nombre: "Proyectos dormidos (los lunes)", cosa: ["proyecto dormido", "proyectos dormidos"] },
  ],

  async hoy({ tx, area, hoy }) {
    const datos = await leer(tx, area);
    const manana = sumarDias(hoy, 1);
    const desde = sumarDias(hoy, -ATRASO_MAXIMO);
    const pendientes: Pendiente[] = [];
    const nombre = (id: string | null) => nombreDeProyecto(datos, id);

    for (const { id, d } of datos.tareas) {
      if (d.hecha || !d.vence || d.vence > manana || d.vence < desde) continue;
      pendientes.push({ clave: `proyectos:tarea:${id}:${d.vence}`, tipo: "proyecto_tarea", fecha: d.vence, texto: `${d.tarea} (${nombre(d.proyecto)})` });
    }
    for (const { id, d } of datos.hitos) {
      if (d.cumplido || d.fecha > manana || d.fecha < desde) continue;
      pendientes.push({ clave: `proyectos:hito:${id}:${d.fecha}`, tipo: "proyecto_hito", fecha: d.fecha, texto: `${d.hito} (${nombre(d.proyecto)})` });
    }
    // no cada mañana: un proyecto dormido se recuerda una vez por semana
    if (diasEntre(lunesDe(hoy), hoy) === 0) {
      for (const p of calcularResumen(datos, hoy, DORMIDO_DIAS).dormidos) pendientes.push({ clave: `proyectos:dormido:${p.proyecto}:${hoy}`, tipo: "proyecto_dormido", fecha: hoy, texto: p.nombre, urgencia: "info", detalle: "Lleva semanas sin movimiento" });
    }
    return pendientes;
  },

  // «Recuerdos»: los hitos que la persona marcó como cumplidos ese día, con su proyecto. Solo los que creó ella; solo lee.
  async delDia({ tx, userId, area, desde, hasta }) {
    const { rows } = await tx.query(
      `select r.data->>'cumplido_el' as dia, r.data->>'hito' as hito, p.data->>'nombre' as proyecto
         from records r join collections c on c.id = r.collection_id
         left join records p on p.id::text = r.data->>'proyecto' and p.area_id = $1 and not p.archived
        where r.area_id = $1 and c.area_id = $1 and c.owner_module = 'proyectos' and c.key = 'hitos' and not r.archived and not c.archived
          and r.created_by = $2 and r.data->>'cumplido' = 'true'
          and r.data->>'cumplido_el' ~ '^\\d{4}-\\d{2}-\\d{2}$' and r.data->>'cumplido_el' between $3 and $4
        order by 1, r.id limit 200`,
      [area, userId, desde, hasta],
    );
    return rows.map((r) => ({ dia: r.dia as string, texto: r.proyecto ? `Cumpliste un hito: ${r.hito} (${r.proyecto})` : `Cumpliste un hito: ${r.hito}`, ir: `/a/${area}` }));
  },
};
