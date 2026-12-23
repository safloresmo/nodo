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
};
