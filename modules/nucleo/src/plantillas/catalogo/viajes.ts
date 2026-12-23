import { definePlantilla } from "@nodo/plugin-sdk";

// Viajes tiene su propia acción (viajes.crear_viajes); aquí solo se anuncia para que salga en la lista. Las áreas de Viajes que ya se
// crearon con la plantilla genérica siguen como están: nada se convierte solo.
export default definePlantilla({
  id: "viajes",
  nombre: "Viajes",
  descripcion: "Tus viajes con su itinerario día por día, la maleta que se llena al empacar, el presupuesto contra lo gastado y lo que falta para salir.",
  modulo: "viajes",
  via: "viajes.crear_viajes",
  vista: {
    colecciones: [
      { nombre: "Viajes", para: "Cada viaje, soñado o reservado, con sus fechas, su moneda y su presupuesto." },
      { nombre: "Itinerario", para: "Las paradas de cada día: vuelos, hospedaje, comidas y actividades, con su clave de reserva." },
      { nombre: "Equipaje", para: "Lo que llevas, y se marca al empacarlo." },
      { nombre: "Gastos del viaje", para: "Lo que gastas en el viaje, por categoría y en su moneda." },
    ],
    tableros: [
      { nombre: "Viajes", para: "Tus viajes, lo que sigue en el itinerario y el calendario del mes." },
      { nombre: "Maleta y gastos", para: "Lo que falta por empacar y tus últimos gastos." },
    ],
  },
});
