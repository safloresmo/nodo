import { definePlantilla } from "@nodo/plugin-sdk";

// Salud tiene su propia acción (salud.crear_salud); aquí solo se anuncia para que salga en la lista.
export default definePlantilla({
  id: "salud",
  nombre: "Salud",
  descripcion: "Peso con su tendencia, entrenamientos con series, alimentación, hábitos y la agenda de citas y medicamentos.",
  modulo: "salud",
  via: "salud.crear_salud",
  vista: {
    colecciones: [
      { nombre: "Peso y medidas", para: "Cada pesaje, con composición y cinta si las anotas." },
      { nombre: "Entrenamientos", para: "Cada sesión con sus ejercicios y series." },
      { nombre: "Alimentación", para: "Comidas del día con calorías y macros." },
      { nombre: "Hábitos", para: "Un renglón por día; cada casilla es un hábito." },
      { nombre: "Citas y medicamentos", para: "Lo que viene, con su repetición." },
      { nombre: "Metas", para: "Peso, calorías, fuerza, pasos y sueño." },
    ],
    tableros: [
      { nombre: "Hoy", para: "Cómo vas esta semana, en tres segundos." },
      { nombre: "Cuerpo", para: "Peso, tendencia y medidas." },
      { nombre: "Entrenamiento", para: "Semanas, constancia y marcas." },
      { nombre: "Alimentación", para: "Calorías y macros contra tu objetivo." },
      { nombre: "Rutina", para: "Hábitos y agenda." },
    ],
  },
});
