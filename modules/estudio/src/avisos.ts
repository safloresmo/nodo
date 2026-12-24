import type { AvisosDeModulo, Pendiente, RenglonDeSemana } from "@nodo/plugin-sdk";
import { ventanasDeSemana } from "@nodo/plugin-sdk";
import { type Datos, leer } from "./leer.ts";
import { entregasPendientes } from "./resumen.ts";

// Lo que Estudio aporta al resumen de la mañana: las entregas y exámenes que tocan hoy, mañana o se atrasaron. El resumen del Inicio
// (`completo`) suma además lo de los próximos 14 días como renglones informativos. Ningún aviso lleva dinero ni insiste con la lectura:
// leer no es una tarea con atraso.

const ATRASO_MAXIMO = 7;

export function pendientesDe(datos: Datos, hoy: string, completo = false, escribe = false): Pendiente[] {
  const salida: Pendiente[] = [];
  for (const p of entregasPendientes(datos, hoy)) {
    const detalle = [p.materia_nombre, p.cuando].filter(Boolean).join(", ");
    if (p.dias <= 1 && p.dias >= -ATRASO_MAXIMO) {
      const accion = escribe ? { accion: { nombre: "estudio.hacer_entrega", entrada: { area: datos.area, entrega: p.id, motivo: "la marqué desde Hoy" } } } : {};
      salida.push({ clave: `estudio:entrega:${p.id}:${p.fecha}`, tipo: "estudio_entrega", fecha: p.fecha, texto: p.texto, detalle, ...(p.tipo === "Examen" ? {} : accion) });
    } else if (completo && p.dias > 1 && p.dias <= 14) salida.push({ clave: `estudio:entrega:${p.id}:${p.fecha}:14`, tipo: "estudio_entrega", fecha: hoy, texto: p.texto, urgencia: "info", detalle });
  }
  return salida;
}

export function semanaDeEstudio(datos: Datos, hoy: string): RenglonDeSemana[] {
  const { desde, hasta } = ventanasDeSemana(hoy);
  const renglones: RenglonDeSemana[] = [];
  const paginas = datos.lecturas.filter((l) => l.d.fecha >= desde && l.d.fecha <= hasta).reduce((a, l) => a + l.d.paginas, 0);
  if (paginas > 0) renglones.push({ texto: "Páginas que leíste", valor: String(paginas) });
  const minutos = datos.sesiones.filter((s) => s.d.fecha >= desde && s.d.fecha <= hasta).reduce((a, s) => a + s.d.minutos, 0);
  if (minutos > 0) renglones.push({ texto: "Minutos que estudiaste", valor: String(minutos) });
  return renglones;
}

export const avisosEstudio: AvisosDeModulo = {
  tipos: [{ id: "estudio_entrega", nombre: "Entregas y exámenes", cosa: ["entrega o examen", "entregas y exámenes"] }],

  async hoy({ tx, area, hoy, completo, escribe }) {
    return pendientesDe(await leer(tx, area), hoy, completo === true, escribe === true);
  },

  semana: async ({ tx, area, hoy }) => semanaDeEstudio(await leer(tx, area), hoy),

  // «Recuerdos»: los libros que la persona terminó cada día (estado «Leído» con su fecha). Solo los que creó ella; solo lee.
  async delDia({ tx, userId, area, desde, hasta }) {
    const { rows } = await tx.query(
      `select r.data->>'terminado' as dia, r.data->>'titulo' as titulo
         from records r join collections c on c.id = r.collection_id
        where r.area_id = $1 and c.area_id = $1 and c.owner_module = 'estudio' and c.key = 'libros' and not r.archived and not c.archived
          and r.created_by = $2 and r.data->>'estado' = 'Leído'
          and r.data->>'terminado' ~ '^\\d{4}-\\d{2}-\\d{2}$' and r.data->>'terminado' between $3 and $4
        order by 1, r.id limit 200`,
      [area, userId, desde, hasta],
    );
    return rows.map((r) => ({ dia: r.dia as string, texto: `Terminaste de leer: ${r.titulo}`, ir: `/a/${area}` }));
  },
};
