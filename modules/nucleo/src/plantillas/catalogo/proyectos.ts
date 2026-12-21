import { definePlantilla } from "@nodo/plugin-sdk";
import { casilla, enlace, entero, fecha, numero, opcion, pendiente, relacion, texto } from "../campos.ts";

export default definePlantilla({
  id: "proyectos",
  nombre: "Proyectos",
  descripcion: "Tus proyectos personales con su etapa y avance, sus tareas, las ideas que aún no arrancan y una bitácora de lo que haces.",
  modulo: "proyectos",
  colecciones: {
    proyectos: {
      nombre: "Proyectos",
      para: "Cada proyecto con su etapa, su avance y el siguiente paso.",
      campos: {
        nombre: texto("Proyecto", { requerido: true }),
        etapa: opcion("Etapa", ["Idea", "Diseño", "Construcción", "Pruebas", "Lanzado", "En pausa"], { requerido: true }),
        avance: entero("Avance (%)", { minimo: 0, maximo: 100 }),
        siguiente: texto("Siguiente paso"),
        enlace: enlace("Enlace o repositorio"),
      },
    },
    tareas: {
      nombre: "Tareas",
      para: "Lo que falta para sacar cada proyecto adelante.",
      campos: { tarea: texto("Tarea", { requerido: true }), proyecto: relacion("Proyecto", "proyectos", { requerido: true }), hecha: casilla("Hecha"), vence: fecha("Vence") },
    },
    ideas: {
      nombre: "Ideas",
      para: "Cosas que se te ocurren y todavía no son un proyecto.",
      campos: { idea: texto("Idea", { requerido: true }), detalle: texto("Detalle"), interes: opcion("Qué tanto me interesa", ["Mucho", "Algo", "Poco"]) },
    },
    bitacora: {
      nombre: "Bitácora",
      para: "Lo que hiciste o aprendiste cada día, y cuántas horas le dedicaste.",
      campos: { fecha: fecha("Fecha", { requerido: true }), proyecto: relacion("Proyecto", "proyectos"), entrada: texto("Qué hice o aprendí", { requerido: true }), horas: numero("Horas", { minimo: 0, maximo: 24 }) },
    },
  },
  tableros: [
    {
      nombre: "Mis proyectos",
      para: "Lo que sigue, el avance de cada proyecto y los días que trabajaste en ellos.",
      bloques: [
        { id: "avance", tipo: "progreso", ancho: 8, opciones: { titulo: "Avance de cada proyecto", coleccion: "proyectos", campo_etiqueta: "nombre", campo_valor: "avance", meta: 100, forma: "barra" } },
        { id: "abiertas-cifra", tipo: "cifra", ancho: 4, opciones: { titulo: "Tareas abiertas", foco: true, coleccion: "tareas", operacion: "cuenta", filtro: [pendiente("hecha")], frase: { texto: "Sigue: {abiertas.primero} ({abiertas.cuando})", sin: "Sin tareas abiertas." } } },
        { id: "dias", tipo: "mapa", ancho: 7, opciones: { titulo: "Días que trabajé en ellos", coleccion: "bitacora", campo_fecha: "fecha", campo_valor: "horas", semanas: 14, unidad: "h" } },
        { id: "etapas", tipo: "composicion", ancho: 5, opciones: { titulo: "Etapa de cada proyecto", coleccion: "proyectos", agrupar_por: { campo: "etapa" }, operacion: "cuenta" } },
        { id: "abiertas", tipo: "lista", ancho: 7, opciones: { titulo: "Lo que sigue", coleccion: "tareas", campos: ["tarea", "proyecto", "vence", "hecha"], filtro: [pendiente("hecha")], orden: { campo: "vence", sentido: "asc" }, limite: 5, vence: "vence" } },
        {
          id: "cifras",
          tipo: "tira",
          ancho: 5,
          opciones: {
            cifras: [
              { titulo: "Ideas guardadas", coleccion: "ideas", operacion: "cuenta" },
              { titulo: "Horas anotadas", coleccion: "bitacora", operacion: "suma", campo: "horas" },
            ],
          },
        },
      ],
      orden_movil: ["abiertas-cifra", "avance", "abiertas", "dias", "etapas", "cifras"],
    },
    {
      nombre: "Bitácora e ideas",
      para: "Cuánto trabajas por semana, lo que anotaste y lo que podría venir.",
      bloques: [
        { id: "horas", tipo: "linea", ancho: 8, opciones: { titulo: "Horas por semana", coleccion: "bitacora", campo_fecha: "fecha", campo_valor: "horas", operacion: "suma", agrupar: "semana" } },
        { id: "interes", tipo: "composicion", ancho: 4, opciones: { titulo: "Qué tanto me interesan", coleccion: "ideas", agrupar_por: { campo: "interes" }, operacion: "cuenta" } },
        { id: "entradas", tipo: "lista", ancho: 7, opciones: { titulo: "Bitácora", coleccion: "bitacora", campos: ["entrada", "proyecto", "fecha", "horas"], orden: { campo: "fecha", sentido: "desc" }, limite: 6 } },
        { id: "ideas", tipo: "lista", ancho: 5, opciones: { titulo: "Ideas", coleccion: "ideas", campos: ["idea", "interes"], limite: 6 } },
      ],
    },
  ],
  ejemplos: {
    proyectos: [
      { nombre: "App de recetas (ejemplo)", etapa: "Construcción", avance: 45, siguiente: "Terminar la pantalla de búsqueda" },
      { nombre: "Sitio del club de lectura (ejemplo)", etapa: "Diseño", avance: 15, siguiente: "Elegir tipografías" },
    ],
    tareas: [
      { tarea: "Conectar la búsqueda (ejemplo)", proyecto: "@proyectos:0", hecha: false, vence: "hoy+4" },
      { tarea: "Bocetar la portada (ejemplo)", proyecto: "@proyectos:1", hecha: false, vence: "hoy+8" },
      { tarea: "Crear el repositorio (ejemplo)", proyecto: "@proyectos:0", hecha: true },
    ],
    ideas: [{ idea: "Un recetario compartido (ejemplo)", detalle: "Con listas de súper automáticas", interes: "Mucho" }],
    bitacora: [
      { fecha: "hoy-8", proyecto: "@proyectos:0", entrada: "Armé la estructura base (ejemplo)", horas: 3 },
      { fecha: "hoy-1", proyecto: "@proyectos:0", entrada: "Probé la búsqueda con datos reales (ejemplo)", horas: 2.5 },
    ],
  },
});
