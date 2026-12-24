import { definePlantilla } from "@nodo/plugin-sdk";

// Estudio tiene su propia acción (estudio.crear_estudio); aquí solo se anuncia para que salga en la lista. Las áreas de Estudio que ya se
// crearon con la plantilla genérica siguen como están y se convierten con «estudio.convertir_estudio»: nada se convierte solo.
export default definePlantilla({
  id: "estudio",
  nombre: "Estudio",
  descripcion: "Tus libros en un librero con lo leído, tus materias y cursos con su avance por lección, las entregas y exámenes con su fecha y cuánto estudias.",
  modulo: "estudio",
  via: "estudio.crear_estudio",
  vista: {
    colecciones: [
      { nombre: "Materias", para: "Cada materia o curso, con su avance, su profesor o plataforma y tu calificación." },
      { nombre: "Entregas y exámenes", para: "Tareas, proyectos, lecturas y exámenes con su fecha límite." },
      { nombre: "Apuntes", para: "Lo que aprendiste de cada clase, con un enlace al documento si lo tienes." },
      { nombre: "Sesiones de estudio", para: "Cada rato que estudias, para ver cuánto le dedicas a cada materia." },
      { nombre: "Libros", para: "Cada libro con sus páginas, lo que llevas leído y el color de su lomo." },
      { nombre: "Lecturas", para: "Las páginas que lees cada día, para ver tu ritmo." },
      { nombre: "Frases", para: "Las frases que guardas de cada libro." },
      { nombre: "Lecciones", para: "Las lecciones de cada curso, para que su avance salga de lo que ya hiciste." },
    ],
    tableros: [
      { nombre: "Semestre", para: "Qué entregas y exámenes vienen y cómo vas en cada materia." },
      { nombre: "Estudio y apuntes", para: "Cuánto estudias y tus apuntes más recientes." },
      { nombre: "Lecturas", para: "Lo que estás leyendo, tus páginas por semana y tus frases." },
    ],
  },
});
