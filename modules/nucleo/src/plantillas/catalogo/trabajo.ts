import { definePlantilla } from "@nodo/plugin-sdk";
import { casilla, desdeHoy, fecha, opcion, pendiente, relacion, texto } from "../campos.ts";

const ESTADOS = ["Por hacer", "En curso", "En revisión", "Hecha"];
const porEstado = (estado: string) => [{ campo: "estado", op: "igual", valor: estado }];

export default definePlantilla({
  id: "trabajo",
  nombre: "Trabajo",
  descripcion: "Tus tareas en columnas por estado, tus proyectos, las reuniones de la semana y lo que no puedes olvidar.",
  modulo: "trabajo",
  colecciones: {
    proyectos: {
      nombre: "Proyectos",
      para: "Cada proyecto o cliente con su estado y fecha de entrega.",
      campos: { nombre: texto("Proyecto", { requerido: true }), cliente: texto("Cliente o equipo"), estado: opcion("Estado", ["Planeado", "En curso", "En pausa", "Terminado"], { requerido: true }), entrega: fecha("Entrega") },
    },
    tareas: {
      nombre: "Tareas",
      para: "Lo que hay que hacer; el estado decide en qué columna del tablero cae.",
      campos: {
        tarea: texto("Tarea", { requerido: true }),
        proyecto: relacion("Proyecto", "proyectos"),
        estado: opcion("Estado", ESTADOS, { requerido: true }),
        prioridad: opcion("Prioridad", ["Alta", "Media", "Baja"]),
        vence: fecha("Vence"),
      },
    },
    reuniones: {
      nombre: "Reuniones",
      para: "Juntas y llamadas con su fecha, con quién y qué se acordó.",
      campos: { tema: texto("Tema", { requerido: true }), fecha: fecha("Fecha", { requerido: true }), con: texto("Con quién"), lugar: texto("Lugar o enlace"), acuerdos: texto("Acuerdos") },
    },
    pendientes: {
      nombre: "Pendientes",
      para: "Los recordatorios chicos de la semana que no merecen una tarea.",
      campos: { pendiente: texto("Pendiente", { requerido: true }), para: fecha("Para el"), hecho: casilla("Hecho") },
    },
  },
  tableros: [
    {
      nombre: "Tablero",
      para: "Tus tareas en columnas por estado, lo que vence primero y cómo se reparte el trabajo.",
      bloques: [
        { id: "en-curso-cifra", tipo: "cifra", ancho: 4, opciones: { titulo: "En curso", foco: true, coleccion: "tareas", operacion: "cuenta", filtro: porEstado("En curso"), frase: { texto: "{valor} en curso · {vencen.total} con fecha próxima", sin: "Nada en curso por ahora." } } },
        { id: "estados", tipo: "composicion", ancho: 8, opciones: { titulo: "Dónde está el trabajo", coleccion: "tareas", agrupar_por: { campo: "estado" }, operacion: "cuenta" } },
        ...ESTADOS.slice(0, 3).map((e, i) => ({
          id: ["por-hacer", "en-curso", "en-revision"][i]!,
          tipo: "fichas",
          ancho: 4,
          opciones: { titulo: e, coleccion: "tareas", campo_titulo: "tarea", campos: ["proyecto", "prioridad", "vence"], filtro: porEstado(e), limite: 4 },
        })),
        { id: "vencen", tipo: "lista", ancho: 7, opciones: { titulo: "Lo que vence primero", coleccion: "tareas", campos: ["tarea", "proyecto", "vence"], filtro: [desdeHoy("vence")], orden: { campo: "vence", sentido: "asc" }, limite: 5, vence: "vence" } },
        { id: "por-proyecto", tipo: "barras", ancho: 5, opciones: { titulo: "Tareas por proyecto", coleccion: "tareas", agrupar_por: { campo: "proyecto" }, operacion: "cuenta", forma: "filas" } },
        { id: "prioridad", tipo: "composicion", ancho: 5, opciones: { titulo: "Por prioridad", coleccion: "tareas", agrupar_por: { campo: "prioridad" }, operacion: "cuenta" } },
        { id: "proyectos", tipo: "lista", ancho: 7, opciones: { titulo: "Proyectos", coleccion: "proyectos", campos: ["nombre", "estado", "entrega"], orden: { campo: "entrega", sentido: "asc" }, limite: 6, vence: "entrega" } },
      ],
      orden_movil: ["en-curso-cifra", "vencen", "por-hacer", "en-curso", "en-revision", "estados", "por-proyecto", "proyectos", "prioridad"],
    },
    {
      nombre: "Semana",
      para: "Las reuniones de la semana y lo que toca esta semana.",
      bloques: [
        { id: "reuniones", tipo: "calendario", ancho: 7, opciones: { titulo: "Reuniones de la semana", coleccion: "reuniones", campo_fecha: "fecha", campo_titulo: "tema", vista: "semana" } },
        { id: "pendientes", tipo: "lista", ancho: 5, opciones: { titulo: "Pendientes", coleccion: "pendientes", campos: ["pendiente", "para", "hecho"], filtro: [pendiente("hecho")], orden: { campo: "para", sentido: "asc" }, limite: 8, vence: "para" } },
        { id: "entregas", tipo: "barras", ancho: 6, opciones: { titulo: "Entregas por semana", coleccion: "tareas", agrupar_por: { campo_fecha: "vence", periodo: "semana" }, operacion: "cuenta", limite: 8 } },
        { id: "por-vencer", tipo: "lista", ancho: 6, opciones: { titulo: "Tareas por vencer", coleccion: "tareas", campos: ["tarea", "proyecto", "vence"], filtro: [desdeHoy("vence")], orden: { campo: "vence", sentido: "asc" }, limite: 6, vence: "vence" } },
      ],
    },
  ],
  ejemplos: {
    proyectos: [
      { nombre: "Rediseño del sitio (ejemplo)", cliente: "Equipo web", estado: "En curso", entrega: "hoy+30" },
      { nombre: "Informe trimestral (ejemplo)", cliente: "Dirección", estado: "Planeado", entrega: "hoy+14" },
    ],
    tareas: [
      { tarea: "Armar la maqueta (ejemplo)", proyecto: "@proyectos:0", estado: "Por hacer", prioridad: "Alta", vence: "hoy+3" },
      { tarea: "Revisar los textos (ejemplo)", proyecto: "@proyectos:0", estado: "En curso", prioridad: "Media", vence: "hoy+6" },
      { tarea: "Juntar las cifras (ejemplo)", proyecto: "@proyectos:1", estado: "En revisión", prioridad: "Media", vence: "hoy+9" },
      { tarea: "Enviar la factura (ejemplo)", proyecto: "@proyectos:1", estado: "Hecha", prioridad: "Baja", vence: "hoy-1" },
    ],
    reuniones: [
      { tema: "Revisión semanal (ejemplo)", fecha: "hoy+1", con: "Equipo", lugar: "Sala 2", acuerdos: "Definir fechas" },
      { tema: "Llamada con el cliente (ejemplo)", fecha: "hoy+2", con: "Cliente", lugar: "Videollamada" },
    ],
    pendientes: [
      { pendiente: "Responder correos (ejemplo)", para: "hoy", hecho: false },
      { pendiente: "Actualizar el tablero (ejemplo)", para: "hoy+2", hecho: false },
    ],
  },
});

