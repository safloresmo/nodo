import { definePlantilla } from "@nodo/plugin-sdk";

// Ver y jugar tiene su propia acción (ver.crear_ver); aquí solo se anuncia para que salga en la lista.
export default definePlantilla({
  id: "ver",
  nombre: "Ver y jugar",
  descripcion: "Tus series, películas y juegos con su plataforma: qué sigues viendo, cuántas horas llevas y cuánto te cuesta cada hora.",
  modulo: "ver",
  via: "ver.crear_ver",
  vista: {
    colecciones: [
      { nombre: "Títulos", para: "Cada serie, película o juego, con su plataforma, su estado y su avance." },
      { nombre: "Ratos", para: "Cada vez que viste o jugaste algo, con su fecha y sus minutos." },
    ],
    tableros: [{ nombre: "Ver y jugar", para: "Tus ratos más recientes." }],
  },
});
