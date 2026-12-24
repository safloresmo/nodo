import { ventanasDeSemana } from "@nodo/plugin-sdk";
import { avanceDeMateria, colorDeLomo, cuandoDice, diasHasta, horasTexto, porcentaje, ritmoDeLibro } from "./calculos.ts";
import type { Datos, Reg, EntregaD } from "./leer.ts";

// Lo que la portada de Estudio muestra, ya calculado. Solo cuenta lo que la persona anotó.

const ORDEN_DE_ESTADO: Record<string, number> = { Leyendo: 0, "Por leer": 1, Leído: 2, Abandonado: 3 };

export interface Pendiente {
  id: string;
  version: number;
  entrega: string;
  materia: string;
  materia_nombre: string;
  tipo: string;
  fecha: string;
  dias: number;
  cuando: string;
  texto: string;
}

export function entregasPendientes(datos: Datos, hoy: string): Pendiente[] {
  const nombre = new Map(datos.materias.map((m) => [m.id, m.d.materia]));
  return datos.entregas
    .filter((e) => !e.d.hecha && /^\d{4}-\d{2}-\d{2}$/.test(e.d.fecha))
    .map((e: Reg<EntregaD>): Pendiente => {
      const dias = diasHasta(hoy, e.d.fecha);
      const materia = nombre.get(e.d.materia) ?? "";
      return { id: e.id, version: e.version, entrega: e.d.entrega, materia: e.d.materia, materia_nombre: materia, tipo: e.d.tipo, fecha: e.d.fecha, dias, cuando: cuandoDice(dias, e.d.fecha), texto: `${e.d.tipo}: ${e.d.entrega}` };
    })
    .sort((a, b) => a.dias - b.dias || a.entrega.localeCompare(b.entrega, "es"));
}

export function calcularResumen(datos: Datos, hoy: string) {
  const { desde, hasta } = ventanasDeSemana(hoy);
  const anio = hoy.slice(0, 4);
  const lecturasDe = (libro: string) => datos.lecturas.filter((l) => l.d.libro === libro).map((l) => l.d);

  const libros = datos.libros
    .map((l) => {
      const lecturas = lecturasDe(l.id);
      const ultima = lecturas.reduce<string | null>((m, x) => (m === null || x.fecha > m ? x.fecha : m), null);
      return {
        id: l.id,
        version: l.version,
        titulo: l.d.titulo,
        autor: l.d.autor,
        isbn: l.d.isbn,
        paginas: l.d.paginas,
        leidas: l.d.leidas,
        porcentaje: porcentaje(l.d.leidas, l.d.paginas),
        estado: l.d.estado,
        color: colorDeLomo(l.d.titulo, l.d.color),
        empezado: l.d.empezado,
        terminado: l.d.terminado,
        calificacion: l.d.calificacion,
        olid: l.d.olid,
        deseado: l.d.deseado,
        nota: l.d.nota,
        ritmo: l.d.estado === "Leyendo" ? ritmoDeLibro(l.d, lecturas, hoy) : null,
        frases_n: datos.frases.filter((f) => f.d.libro === l.id).length,
        ultima_lectura: ultima,
      };
    })
    .sort((a, b) => (ORDEN_DE_ESTADO[a.estado] ?? 9) - (ORDEN_DE_ESTADO[b.estado] ?? 9) || (b.ultima_lectura ?? b.terminado ?? "").localeCompare(a.ultima_lectura ?? a.terminado ?? "") || a.titulo.localeCompare(b.titulo, "es"));

  const tituloDe = new Map(datos.libros.map((l) => [l.id, l.d.titulo]));
  const frases = datos.frases
    .filter((f) => tituloDe.has(f.d.libro))
    .map((f) => ({ id: f.id, version: f.version, libro: f.d.libro, libro_titulo: tituloDe.get(f.d.libro)!, texto: f.d.texto, pagina: f.d.pagina, fecha: f.d.fecha }))
    .sort((a, b) => (b.fecha ?? "").localeCompare(a.fecha ?? "") || b.id.localeCompare(a.id));

  const minutos = (filtro: (f: string) => boolean, materia?: string) => datos.sesiones.filter((s) => filtro(s.d.fecha) && (materia === undefined || s.d.materia === materia)).reduce((a, s) => a + s.d.minutos, 0);
  const pendientes = entregasPendientes(datos, hoy);

  const materias = datos.materias
    .map((m) => {
      const lecciones = datos.lecciones.filter((l) => l.d.materia === m.id);
      const avance = avanceDeMateria(lecciones.map((l) => l.d), m.d.avance);
      const siguiente = lecciones.find((l) => !l.d.hecha);
      return {
        id: m.id,
        version: m.version,
        materia: m.d.materia,
        profesor: m.d.profesor,
        tipo: m.d.tipo,
        calificacion: m.d.calificacion,
        avance: avance.porcentaje,
        lecciones: { hechas: avance.hechas, total: avance.total, desde_lecciones: avance.desde_lecciones },
        lista: lecciones.map((l) => ({ id: l.id, version: l.version, titulo: l.d.titulo, hecha: l.d.hecha })),
        siguiente: siguiente ? { id: siguiente.id, titulo: siguiente.d.titulo } : null,
        minutos_semana: minutos((f) => f >= desde && f <= hasta, m.id),
        minutos_total: minutos(() => true, m.id),
        proxima: pendientes.find((p) => p.materia === m.id) ?? null,
      };
    })
    .sort((a, b) => a.materia.localeCompare(b.materia, "es"));

  const dias = new Set(datos.sesiones.filter((s) => s.d.fecha >= desde && s.d.fecha <= hasta).map((s) => s.d.fecha));
  const semanaMin = minutos((f) => f >= desde && f <= hasta);
  const anioMin = minutos((f) => f.startsWith(anio));
  const paginasSemana = datos.lecturas.filter((l) => l.d.fecha >= desde && l.d.fecha <= hasta).reduce((a, l) => a + l.d.paginas, 0);
  const paginasAnio = datos.lecturas.filter((l) => l.d.fecha.startsWith(anio)).reduce((a, l) => a + l.d.paginas, 0);

  return {
    hoy,
    anio: Number(anio),
    libros,
    frases: frases.slice(0, 12),
    frases_n: frases.length,
    materias,
    entregas: pendientes,
    lectura: { leyendo_n: libros.filter((l) => l.estado === "Leyendo").length, paginas_semana: paginasSemana, paginas_anio: paginasAnio, terminados_anio: libros.filter((l) => l.estado === "Leído" && (l.terminado ?? "").startsWith(anio)).length },
    estudio: { semana_min: semanaMin, semana_texto: horasTexto(semanaMin), anio_min: anioMin, anio_texto: horasTexto(anioMin), dias_semana: dias.size, mes_min: minutos((f) => f.startsWith(hoy.slice(0, 7))) },
  };
}

export type Resumen = ReturnType<typeof calcularResumen>;
