import { definePlantilla } from "@nodo/plugin-sdk";

// Mascotas tiene su propia acción (mascotas.crear_mascotas); aquí solo se anuncia para que salga en la lista.
export default definePlantilla({
  id: "mascotas",
  nombre: "Mascotas",
  descripcion: "Tus mascotas con su cartilla de cuidados, su peso y su alimento: qué le toca a cada una y cómo va.",
  modulo: "mascotas",
  via: "mascotas.crear_mascotas",
  vista: {
    colecciones: [
      { nombre: "Mascotas", para: "Cada mascota, con su especie, su edad y su foto." },
      { nombre: "Cuidados", para: "Vacunas, baños, consultas y lo que toca después, con su fecha." },
      { nombre: "Pesos", para: "Cuánto pesa, con la fecha." },
      { nombre: "Alimento", para: "El costal que se abrió y cuántos días alcanza." },
    ],
    tableros: [{ nombre: "Mascotas", para: "Lo que les toca, el alimento y lo gastado en el año." }],
  },
});
