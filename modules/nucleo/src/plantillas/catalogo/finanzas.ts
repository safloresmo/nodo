import { definePlantilla } from "@nodo/plugin-sdk";

// Finanzas tiene su propia acción (finanzas.crear_finanzas); aquí solo se anuncia para que salga en la lista.
export default definePlantilla({
  id: "finanzas",
  nombre: "Finanzas",
  descripcion: "Cuentas, movimientos, tarjetas, metas y lo que vence, con el disponible calculado al centavo.",
  modulo: "finanzas",
  via: "finanzas.crear_finanzas",
  vista: {
    colecciones: [
      { nombre: "Cuentas", para: "Donde guardas o debes dinero." },
      { nombre: "Movimientos", para: "Gastos, ingresos y traspasos." },
      { nombre: "Categorías", para: "En qué gastas, con su tope mensual." },
      { nombre: "Cargos fijos", para: "Lo que se repite cada mes." },
      { nombre: "Metas", para: "Lo que ahorras para algo." },
    ],
    tableros: [{ nombre: "Finanzas", para: "Tu patrimonio, lo que tienes y lo que debes, gasto del mes, lo que vence y tus metas." }],
  },
});
