import { definePlantilla } from "@nodo/plugin-sdk";
import { casilla, dinero, enlace, fecha, opcion, pendiente, texto } from "../campos.ts";

export default definePlantilla({
  id: "deseados",
  nombre: "Por comprar",
  descripcion: "Lo que quieres comprar, con su precio, la tienda y qué tanto lo quieres, para decidir sin impulsos.",
  modulo: "deseados",
  colecciones: {
    deseados: {
      nombre: "Por comprar",
      para: "Cada cosa que quieres, con su precio y su prioridad.",
      campos: {
        cosa: texto("Qué quiero", { requerido: true }),
        precio: dinero("Precio"),
        normal: dinero("Precio normal"),
        tienda: texto("Tienda"),
        prioridad: opcion("Prioridad", ["Alta", "Media", "Baja"]),
        revisado: fecha("Precio revisado el"),
        enlace: enlace("Enlace"),
        comprado: casilla("Comprado"),
      },
    },
  },
  tableros: [
    {
      nombre: "Por comprar",
      para: "Cuánto falta por comprar, lo más caro y la lista.",
      bloques: [
        { id: "costaria", tipo: "cifra", ancho: 5, opciones: { titulo: "Lo que costaría", foco: true, coleccion: "deseados", operacion: "suma", campo: "precio", filtro: [pendiente("comprado")], frase: { texto: "{todo.total} {todo.total?cosa|cosas} por comprar.", sin: "Nada por comprar." } } },
        { id: "caros", tipo: "barras", ancho: 7, opciones: { titulo: "Los más caros", coleccion: "deseados", agrupar_por: { campo: "cosa" }, operacion: "suma", campo_valor: "precio", filtro: [pendiente("comprado")], limite: 6, forma: "filas" } },
        { id: "todo", tipo: "lista", ancho: 12, opciones: { titulo: "Por comprar", coleccion: "deseados", campos: ["cosa", "precio", "prioridad", "comprado"], filtro: [pendiente("comprado")], orden: { campo: "precio", sentido: "asc" }, limite: 8 } },
      ],
    },
  ],
  ejemplos: {
    deseados: [
      { cosa: "Audífonos con cancelación (ejemplo)", precio: 289900, normal: 349900, tienda: "Tienda en línea", prioridad: "Alta", revisado: "hoy-3", comprado: false },
      { cosa: "Mochila de viaje (ejemplo)", precio: 129900, tienda: "Tienda local", prioridad: "Media", comprado: false },
      { cosa: "Libro de cocina (ejemplo)", precio: 45000, tienda: "Librería", prioridad: "Baja", comprado: true },
    ],
  },
});
