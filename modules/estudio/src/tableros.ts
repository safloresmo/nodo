// Los tableros de cada área de Estudio. Los dos primeros son los de la plantilla de antes, tal cual: un área convertida los conserva
// y el tercero, «Lecturas», se añade. Ninguno lee un resumen: se pintan solo de las colecciones, así también sirven en un área que aún
// no se convirtió.

export interface Tablero {
  nombre: string;
  definicion: unknown;
}

const pendiente = (campo: string) => ({ campo, op: "igual", valor: false });
const desdeHoy = (campo: string) => ({ campo, op: "desde", valor: "hoy" });

/** `ids` trae el id de cada colección por clave. */
export function tablerosEstudio(ids: Record<string, string>): Tablero[] {
  return [
    {
      nombre: "Semestre",
      definicion: {
        bloques: [
          { id: "pendientes", tipo: "cifra", ancho: 4, opciones: { titulo: "Entregas pendientes", foco: true, coleccion: ids.entregas, operacion: "cuenta", filtro: [pendiente("hecha")], frase: { texto: "Lo que sigue: {proximas.primero} ({proximas.cuando})", sin: "Sin entregas pendientes." } } },
          { id: "calendario", tipo: "calendario", ancho: 8, opciones: { titulo: "Entregas y exámenes del mes", coleccion: ids.entregas, campo_fecha: "fecha", campo_titulo: "entrega", vista: "mes" } },
          { id: "proximas", tipo: "lista", ancho: 7, opciones: { titulo: "Lo que sigue", coleccion: ids.entregas, campos: ["entrega", "materia", "fecha", "hecha"], filtro: [pendiente("hecha")], orden: { campo: "fecha", sentido: "asc" }, limite: 6, vence: "fecha", estilo: "urgencia" } },
          { id: "materias", tipo: "progreso", ancho: 5, opciones: { titulo: "Avance por materia", coleccion: ids.materias, campo_etiqueta: "materia", campo_valor: "avance", meta: 100, forma: "barra" } },
          {
            id: "cifras",
            tipo: "tira",
            ancho: 12,
            opciones: {
              cifras: [
                { titulo: "Exámenes por venir", coleccion: ids.entregas, operacion: "cuenta", filtro: [{ campo: "tipo", op: "igual", valor: "Examen" }, pendiente("hecha"), desdeHoy("fecha")] },
                { titulo: "Calificación promedio", coleccion: ids.materias, operacion: "promedio", campo: "calificacion" },
              ],
            },
          },
        ],
        orden_movil: ["pendientes", "proximas", "calendario", "materias", "cifras"],
      },
    },
    {
      nombre: "Estudio y apuntes",
      definicion: {
        bloques: [
          { id: "por-materia", tipo: "composicion", ancho: 5, opciones: { titulo: "Minutos por materia", coleccion: ids.sesiones, agrupar_por: { campo: "materia" }, operacion: "suma", campo_valor: "minutos" } },
          { id: "por-semana", tipo: "linea", ancho: 7, opciones: { titulo: "Minutos por semana", coleccion: ids.sesiones, campo_fecha: "fecha", campo_valor: "minutos", operacion: "suma", agrupar: "semana" } },
          { id: "racha", tipo: "mapa", ancho: 7, opciones: { titulo: "Días que estudié", coleccion: ids.sesiones, campo_fecha: "fecha", campo_valor: "minutos", semanas: 16, unidad: "min" } },
          { id: "semana-vs", tipo: "comparacion", ancho: 5, opciones: { titulo: "Minutos esta semana", coleccion: ids.sesiones, campo_fecha: "fecha", campo_valor: "minutos", periodo: "semana" } },
          { id: "apuntes", tipo: "lista", ancho: 12, opciones: { titulo: "Apuntes", coleccion: ids.apuntes, campos: ["titulo", "materia", "fecha", "resumen"], orden: { campo: "fecha", sentido: "desc" }, limite: 6 } },
        ],
      },
    },
    {
      nombre: "Lecturas",
      definicion: {
        bloques: [
          { id: "leyendo", tipo: "lista", ancho: 7, opciones: { titulo: "Lo que estás leyendo", coleccion: ids.libros, campos: ["titulo", "autor", "leidas", "paginas"], filtro: [{ campo: "estado", op: "igual", valor: "Leyendo" }], limite: 6 } },
          { id: "paginas-semana", tipo: "comparacion", ancho: 5, opciones: { titulo: "Páginas esta semana", coleccion: ids.lecturas, campo_fecha: "fecha", campo_valor: "paginas", periodo: "semana" } },
          { id: "paginas-por-semana", tipo: "linea", ancho: 7, opciones: { titulo: "Páginas por semana", coleccion: ids.lecturas, campo_fecha: "fecha", campo_valor: "paginas", operacion: "suma", agrupar: "semana" } },
          { id: "dias-de-lectura", tipo: "mapa", ancho: 5, opciones: { titulo: "Días que leíste", coleccion: ids.lecturas, campo_fecha: "fecha", campo_valor: "paginas", semanas: 16, unidad: "pág" } },
          { id: "frases", tipo: "lista", ancho: 12, opciones: { titulo: "Frases que guardaste", coleccion: ids.frases, campos: ["texto", "libro", "pagina"], orden: { campo: "fecha", sentido: "desc" }, limite: 6 } },
        ],
      },
    },
  ];
}

/** El bloque que distingue a cada tablero: si un tablero ya lo tiene, el área está al día con él. */
export const MARCAS: Record<string, string> = { Semestre: "pendientes", "Estudio y apuntes": "por-materia", Lecturas: "leyendo" };
