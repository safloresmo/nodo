import { definePlantilla } from "@nodo/plugin-sdk";

// Auto tiene su propia acción (auto.crear_auto); aquí solo se anuncia para que salga en la lista.
export default definePlantilla({
  id: "auto",
  nombre: "Auto",
  descripcion: "Tus autos con sus cargas, gastos, servicios y trámites, y lo que de ahí se calcula: cuánto rinden, cuánto cuesta cada kilómetro y qué sigue.",
  modulo: "auto",
  via: "auto.crear_auto",
  vista: {
    colecciones: [
      { nombre: "Autos", para: "Cada auto, con su motor, su tanque o batería y su aspecto." },
      { nombre: "Cargas", para: "Gasolina, diésel o electricidad, con litros o kWh, costo y kilómetros." },
      { nombre: "Gastos del auto", para: "Lavado, casetas, reparaciones y todo lo que no es una carga." },
      { nombre: "Servicios", para: "Lo que toca cada tantos kilómetros o meses." },
      { nombre: "Trámites", para: "Seguro, verificación, tenencia y licencia, con lo que vence." },
    ],
    tableros: [
      { nombre: "Auto", para: "Lo que cuestan tus autos este mes, en qué se va, lo que sigue y las últimas cargas." },
      { nombre: "Gastos y pendientes", para: "Gasto por auto, últimos gastos, servicios y cuándo vencen tus trámites." },
    ],
  },
});
