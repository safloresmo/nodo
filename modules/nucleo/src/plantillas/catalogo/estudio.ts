import { definePlantilla } from "@nodo/plugin-sdk";
import { casilla, desdeHoy, enlace, entero, fecha, numero, opcion, pendiente, relacion, texto } from "../campos.ts";

export default definePlantilla({
  id: "estudio",
  nombre: "Estudio",
  descripcion: "Tus materias o cursos con su avance, el calendario de entregas y exámenes, tus apuntes y cuánto estudias.",
  modulo: "estudio",
  colecciones: {
    materias: {
      nombre: "Materias",
      para: "Cada materia o curso, con su avance y tu calificación.",
      campos: { materia: texto("Materia o curso", { requerido: true }), profesor: texto("Profesor o plataforma"), avance: entero("Avance (%)", { minimo: 0, maximo: 100 }), calificacion: numero("Calificación", { minimo: 0, maximo: 100 }) },
    },
    entregas: {
      nombre: "Entregas y exámenes",
      para: "Tareas, proyectos, lecturas y exámenes con su fecha límite.",
      campos: {
        entrega: texto("Entrega o examen", { requerido: true }),
        materia: relacion("Materia", "materias", { requerido: true }),
        fecha: fecha("Fecha", { requerido: true }),
        tipo: opcion("Tipo", ["Tarea", "Proyecto", "Lectura", "Examen"], { requerido: true }),
        hecha: casilla("Hecha"),
      },
    },
    apuntes: {
      nombre: "Apuntes",
      para: "Lo que aprendiste de cada clase, con un enlace al documento si lo tienes.",
      campos: { titulo: texto("Título", { requerido: true }), materia: relacion("Materia", "materias"), fecha: fecha("Fecha"), resumen: texto("Resumen"), enlace: enlace("Enlace al documento") },
    },
    sesiones: {
      nombre: "Sesiones de estudio",
      para: "Cada rato que estudias, para ver cuánto le dedicas a cada materia.",
      campos: { fecha: fecha("Fecha", { requerido: true }), materia: relacion("Materia", "materias", { requerido: true }), minutos: entero("Minutos", { requerido: true, minimo: 1, maximo: 720 }), tema: texto("Qué estudié") },
    },
  },
  tableros: [
    {
      nombre: "Semestre",
      para: "Qué entregas y exámenes vienen y cómo vas en cada materia.",
      bloques: [
        { id: "pendientes", tipo: "cifra", ancho: 4, opciones: { titulo: "Entregas pendientes", foco: true, coleccion: "entregas", operacion: "cuenta", filtro: [pendiente("hecha")], frase: { texto: "Lo que sigue: {proximas.primero} ({proximas.cuando})", sin: "Sin entregas pendientes." } } },
        { id: "calendario", tipo: "calendario", ancho: 8, opciones: { titulo: "Entregas y exámenes del mes", coleccion: "entregas", campo_fecha: "fecha", campo_titulo: "entrega", vista: "mes" } },
        { id: "proximas", tipo: "lista", ancho: 7, opciones: { titulo: "Lo que sigue", coleccion: "entregas", campos: ["entrega", "materia", "fecha", "hecha"], filtro: [pendiente("hecha")], orden: { campo: "fecha", sentido: "asc" }, limite: 6, vence: "fecha", estilo: "urgencia" } },
        { id: "materias", tipo: "progreso", ancho: 5, opciones: { titulo: "Avance por materia", coleccion: "materias", campo_etiqueta: "materia", campo_valor: "avance", meta: 100, forma: "barra" } },
        {
          id: "cifras",
          tipo: "tira",
          ancho: 12,
          opciones: {
            cifras: [
              { titulo: "Exámenes por venir", coleccion: "entregas", operacion: "cuenta", filtro: [{ campo: "tipo", op: "igual", valor: "Examen" }, pendiente("hecha"), desdeHoy("fecha")] },
              { titulo: "Calificación promedio", coleccion: "materias", operacion: "promedio", campo: "calificacion" },
            ],
          },
        },
      ],
      orden_movil: ["pendientes", "proximas", "calendario", "materias", "cifras"],
    },
    {
      nombre: "Estudio y apuntes",
      para: "Cuánto estudias y tus apuntes más recientes.",
      bloques: [
        { id: "por-materia", tipo: "composicion", ancho: 5, opciones: { titulo: "Minutos por materia", coleccion: "sesiones", agrupar_por: { campo: "materia" }, operacion: "suma", campo_valor: "minutos" } },
        { id: "por-semana", tipo: "linea", ancho: 7, opciones: { titulo: "Minutos por semana", coleccion: "sesiones", campo_fecha: "fecha", campo_valor: "minutos", operacion: "suma", agrupar: "semana" } },
        { id: "racha", tipo: "mapa", ancho: 7, opciones: { titulo: "Días que estudié", coleccion: "sesiones", campo_fecha: "fecha", campo_valor: "minutos", semanas: 16, unidad: "min" } },
        { id: "semana-vs", tipo: "comparacion", ancho: 5, opciones: { titulo: "Minutos esta semana", coleccion: "sesiones", campo_fecha: "fecha", campo_valor: "minutos", periodo: "semana" } },
        { id: "apuntes", tipo: "lista", ancho: 12, opciones: { titulo: "Apuntes", coleccion: "apuntes", campos: ["titulo", "materia", "fecha", "resumen"], orden: { campo: "fecha", sentido: "desc" }, limite: 6 } },
      ],
    },
  ],
  ejemplos: {
    materias: [
      { materia: "Cálculo (ejemplo)", profesor: "Prof. Ramírez", avance: 40, calificacion: 85 },
      { materia: "Historia de México (ejemplo)", profesor: "Prof. Soto", avance: 60, calificacion: 92 },
    ],
    entregas: [
      { entrega: "Tarea de derivadas (ejemplo)", materia: "@materias:0", fecha: "hoy+2", tipo: "Tarea", hecha: false },
      { entrega: "Examen parcial (ejemplo)", materia: "@materias:0", fecha: "hoy+9", tipo: "Examen", hecha: false },
      { entrega: "Ensayo de la Reforma (ejemplo)", materia: "@materias:1", fecha: "hoy+5", tipo: "Proyecto", hecha: false },
    ],
    apuntes: [{ titulo: "Límites y continuidad (ejemplo)", materia: "@materias:0", fecha: "hoy-3", resumen: "Definición y tres ejemplos resueltos" }],
    sesiones: [
      { fecha: "hoy-2", materia: "@materias:0", minutos: 90, tema: "Derivadas (ejemplo)" },
      { fecha: "hoy-1", materia: "@materias:1", minutos: 45, tema: "Lectura de la Reforma (ejemplo)" },
    ],
  },
});
