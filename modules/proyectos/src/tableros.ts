// Los tableros que trae cada área de Proyectos. El primero es el de siempre, hecho para el teléfono: lo que sigue y lo que ya se
// pasó, el avance real de cada proyecto, lo que detiene a otras tareas y los proyectos que se durmieron. Después, las etapas con
// sus hitos y el ritmo de trabajo. Lo calculado llega por «resumen»; el resto lee las colecciones.

const abierta = { campo: "hecha", op: "igual", valor: false };

export interface Tablero {
  nombre: string;
  definicion: unknown;
}

/** `ids` trae el id de cada colección por clave. */
export function tablerosProyectos(ids: Record<string, string>): Tablero[] {
  return [
    {
      nombre: "Mis proyectos",
      definicion: {
        bloques: [
          { id: "sigue", tipo: "cifra", ancho: 5, opciones: { titulo: "Tareas abiertas", foco: true, resumen: { clave: "abiertas_n" }, frase: { texto: "Sigue: {proximas.primero}", sin: "No hay tareas abiertas.", pie: "Atrasada: {atrasadas.primero}" } } },
          { id: "cifras", tipo: "tira", ancho: 7, opciones: { cifras: [{ titulo: "Abiertas", resumen: { clave: "abiertas_n" } }, { titulo: "Atrasadas", resumen: { clave: "atrasadas_n" } }, { titulo: "Bloqueadas", resumen: { clave: "bloqueadas_n" } }, { titulo: "Dormidos", resumen: { clave: "dormidos_n" } }] } },
          { id: "atrasadas", tipo: "lista", ancho: 6, opciones: { titulo: "Ya se pasaron", resumen: { clave: "atrasadas" }, campos: ["que", "proyecto", "vence"], limite: 6, vence: "vence", estilo: "urgencia" } },
          { id: "proximas", tipo: "lista", ancho: 6, opciones: { titulo: "Lo que sigue", resumen: { clave: "proximas" }, campos: ["que", "proyecto", "vence"], limite: 6, vence: "vence" } },
          { id: "avance", tipo: "progreso", ancho: 7, opciones: { titulo: "Avance real de cada proyecto", resumen: { clave: "avance" }, campo_etiqueta: "nombre", campo_valor: "real", campo_meta: "meta", forma: "barra", limite: 8 } },
          { id: "semana", tipo: "barras", ancho: 5, opciones: { titulo: "Carga de la semana", resumen: { clave: "carga_semana" }, campo_etiqueta: "dia", campo_valor: "tareas", forma: "columnas" } },
          { id: "bloqueos", tipo: "lista", ancho: 6, opciones: { titulo: "Lo que detiene a otras", resumen: { clave: "bloqueos" }, campos: ["que", "arrastra"], limite: 5 } },
          { id: "dormidos", tipo: "lista", ancho: 6, plegado: true, opciones: { titulo: "Proyectos dormidos", resumen: { clave: "dormidos" }, campos: ["nombre", "dias"], limite: 6 } },
        ],
        orden_movil: ["sigue", "atrasadas", "proximas", "cifras", "avance", "bloqueos", "semana", "dormidos"],
      },
    },
    {
      nombre: "Por etapas",
      definicion: {
        bloques: [
          { id: "etapas", tipo: "composicion", ancho: 5, opciones: { titulo: "Etapa de cada proyecto", coleccion: ids.proyectos, agrupar_por: { campo: "etapa" }, operacion: "cuenta", forma: "dona" } },
          { id: "fichas", tipo: "fichas", ancho: 7, opciones: { titulo: "Proyectos", coleccion: ids.proyectos, campo_titulo: "nombre", campos: ["etapa", "avance", "siguiente"], limite: 12 } },
          { id: "abiertas-proyecto", tipo: "barras", ancho: 6, opciones: { titulo: "Tareas abiertas por proyecto", coleccion: ids.tareas, filtro: [abierta], agrupar_por: { campo: "proyecto" }, operacion: "cuenta", forma: "filas" } },
          { id: "hitos-cal", tipo: "calendario", ancho: 6, opciones: { titulo: "Hitos del mes", coleccion: ids.hitos, campo_fecha: "fecha", campo_titulo: "hito", vista: "mes" } },
          { id: "hitos", tipo: "lista", ancho: 12, opciones: { titulo: "Próximos hitos", resumen: { clave: "hitos_proximos" }, campos: ["hito", "proyecto", "fecha"], limite: 8, vence: "fecha" } },
        ],
        orden_movil: ["etapas", "fichas", "hitos", "abiertas-proyecto", "hitos-cal"],
      },
    },
    {
      nombre: "Bitácora e ideas",
      definicion: {
        bloques: [
          { id: "dias", tipo: "mapa", ancho: 7, opciones: { titulo: "Días que trabajé", coleccion: ids.bitacora, campo_fecha: "fecha", campo_valor: "horas", semanas: 14, unidad: "h" } },
          { id: "vs", tipo: "comparacion", ancho: 5, opciones: { titulo: "Horas de esta semana contra la anterior", coleccion: ids.bitacora, campo_fecha: "fecha", campo_valor: "horas", periodo: "semana" } },
          { id: "horas", tipo: "linea", ancho: 8, opciones: { titulo: "Horas por semana", coleccion: ids.bitacora, campo_fecha: "fecha", campo_valor: "horas", operacion: "suma", agrupar: "semana" } },
          { id: "por-proyecto", tipo: "composicion", ancho: 4, opciones: { titulo: "A qué le dedico el tiempo", coleccion: ids.bitacora, agrupar_por: { campo: "proyecto" }, operacion: "suma", campo_valor: "horas" } },
          { id: "entradas", tipo: "lista", ancho: 7, opciones: { titulo: "Bitácora", coleccion: ids.bitacora, campos: ["entrada", "proyecto", "fecha", "horas"], orden: { campo: "fecha", sentido: "desc" }, limite: 6 } },
          { id: "interes", tipo: "composicion", ancho: 5, opciones: { titulo: "Qué tanto me interesan", coleccion: ids.ideas, agrupar_por: { campo: "interes" }, operacion: "cuenta" } },
          { id: "ideas", tipo: "lista", ancho: 12, plegado: true, opciones: { titulo: "Ideas", coleccion: ids.ideas, campos: ["idea", "interes"], limite: 8 } },
        ],
        orden_movil: ["dias", "vs", "entradas", "horas", "por-proyecto", "ideas", "interes"],
      },
    },
  ];
}

/** El bloque que distingue a cada tablero: si un tablero ya lo tiene, el área está al día con él. */
export const MARCAS: Record<string, string> = { "Mis proyectos": "sigue", "Por etapas": "abiertas-proyecto", "Bitácora e ideas": "vs" };
/** Los bloques de los tableros de la plantilla genérica: uno con exactamente esos, que nadie editó, se reemplaza. */
export const DE_PLANTILLA: Record<string, string[]> = {
  "Mis proyectos": ["avance", "abiertas-cifra", "dias", "etapas", "abiertas", "cifras"],
  "Bitácora e ideas": ["horas", "interes", "entradas", "ideas"],
};
