import { definePlantilla } from "@nodo/plugin-sdk";
import { casilla, desdeHoy, dinero, fecha, hecho, opcion, pendiente, relacion, texto } from "../campos.ts";

const CATEGORIAS = ["Transporte", "Hospedaje", "Comida", "Actividades", "Compras", "Otro"];

export default definePlantilla({
  id: "viajes",
  nombre: "Viajes",
  descripcion: "Tus viajes, el itinerario día por día, el presupuesto contra lo gastado y la lista de equipaje.",
  modulo: "viajes",
  colecciones: {
    viajes: {
      nombre: "Viajes",
      para: "Cada viaje, planeado o soñado, con sus fechas.",
      campos: { destino: texto("Destino", { requerido: true }), salida: fecha("Salida"), regreso: fecha("Regreso"), estado: opcion("Estado", ["Soñado", "Planeando", "Reservado", "Hecho"], { requerido: true }) },
    },
    itinerario: {
      nombre: "Itinerario",
      para: "Qué haces cada día del viaje, con hora y lugar.",
      campos: { actividad: texto("Actividad", { requerido: true }), viaje: relacion("Viaje", "viajes", { requerido: true }), fecha: fecha("Día", { requerido: true }), hora: texto("Hora"), lugar: texto("Lugar") },
    },
    presupuesto: {
      nombre: "Presupuesto",
      para: "Lo que calculas gastar y lo que ya gastaste, por concepto.",
      campos: {
        concepto: texto("Concepto", { requerido: true }),
        viaje: relacion("Viaje", "viajes", { requerido: true }),
        categoria: opcion("Categoría", CATEGORIAS, { requerido: true }),
        estimado: dinero("Estimado", { requerido: true }),
        gastado: dinero("Gastado"),
      },
    },
    equipaje: {
      nombre: "Equipaje",
      para: "Lo que llevas, y se marca al empacarlo.",
      campos: { cosa: texto("Cosa", { requerido: true }), viaje: relacion("Viaje", "viajes"), categoria: opcion("Categoría", ["Ropa", "Documentos", "Aseo", "Electrónica", "Salud", "Otro"]), empacado: casilla("Empacado") },
    },
  },
  tableros: [
    {
      nombre: "Viajes",
      para: "Tus viajes y lo que sigue en el itinerario.",
      bloques: [
        { id: "viajes", tipo: "fichas", ancho: 8, opciones: { titulo: "Mis viajes", coleccion: "viajes", campo_titulo: "destino", campos: ["salida", "regreso", "estado"], limite: 4 } },
        { id: "dias", tipo: "cifra", ancho: 4, opciones: { titulo: "Actividades por venir", foco: true, coleccion: "itinerario", operacion: "cuenta", filtro: [desdeHoy("fecha")], frase: { texto: "Lo que sigue: {proximo.primero} ({proximo.cuando})", sin: "Aún no hay nada en el itinerario." } } },
        { id: "calendario", tipo: "calendario", ancho: 7, opciones: { titulo: "Itinerario del mes", coleccion: "itinerario", campo_fecha: "fecha", campo_titulo: "actividad", vista: "mes" } },
        { id: "proximo", tipo: "lista", ancho: 5, opciones: { titulo: "Lo que sigue", coleccion: "itinerario", campos: ["actividad", "fecha", "hora"], filtro: [desdeHoy("fecha")], orden: { campo: "fecha", sentido: "asc" }, limite: 6 } },
        { id: "estados", tipo: "composicion", ancho: 12, opciones: { titulo: "En qué punto están", coleccion: "viajes", agrupar_por: { campo: "estado" }, operacion: "cuenta" } },
      ],
      orden_movil: ["dias", "viajes", "proximo", "calendario", "estados"],
    },
    {
      nombre: "Presupuesto",
      para: "Cuánto calculaste gastar, cuánto llevas y en qué.",
      bloques: [
        {
          id: "totales",
          tipo: "tira",
          ancho: 5,
          opciones: {
            titulo: "Presupuesto",
            cifras: [
              { titulo: "Estimado", coleccion: "presupuesto", operacion: "suma", campo: "estimado" },
              { titulo: "Gastado", coleccion: "presupuesto", operacion: "suma", campo: "gastado" },
            ],
          },
        },
        { id: "gastado-vs", tipo: "progreso", ancho: 7, opciones: { titulo: "Gastado contra lo estimado", coleccion: "presupuesto", campo_etiqueta: "concepto", campo_valor: "gastado", campo_meta: "estimado", forma: "barra" } },
        { id: "conceptos", tipo: "lista", ancho: 12, opciones: { titulo: "Conceptos", coleccion: "presupuesto", campos: ["concepto", "categoria", "estimado", "gastado"], limite: 8 } },
      ],
    },
    {
      nombre: "Equipaje",
      para: "Qué falta por empacar.",
      bloques: [
        {
          id: "conteo",
          tipo: "tira",
          ancho: 12,
          opciones: {
            cifras: [
              { titulo: "Por empacar", coleccion: "equipaje", operacion: "cuenta", filtro: [pendiente("empacado")] },
              { titulo: "Empacado", coleccion: "equipaje", operacion: "cuenta", filtro: [hecho("empacado")] },
            ],
          },
        },
        { id: "por-categoria", tipo: "composicion", ancho: 12, opciones: { titulo: "Lo que falta, por categoría", coleccion: "equipaje", agrupar_por: { campo: "categoria" }, operacion: "cuenta", filtro: [pendiente("empacado")] } },
        { id: "lista", tipo: "lista", ancho: 12, opciones: { titulo: "Lista de equipaje", coleccion: "equipaje", campos: ["cosa", "viaje", "categoria", "empacado"], limite: 50 } },
      ],
    },
  ],
  ejemplos: {
    viajes: [{ destino: "Oaxaca (ejemplo)", salida: "hoy+20", regreso: "hoy+25", estado: "Planeando" }],
    itinerario: [
      { actividad: "Llegada y cena (ejemplo)", viaje: "@viajes:0", fecha: "hoy+20", hora: "20:00", lugar: "Centro" },
      { actividad: "Hierve el Agua (ejemplo)", viaje: "@viajes:0", fecha: "hoy+21", hora: "09:00", lugar: "Tour" },
    ],
    presupuesto: [
      { concepto: "Vuelo redondo (ejemplo)", viaje: "@viajes:0", categoria: "Transporte", estimado: 420000, gastado: 395000 },
      { concepto: "Hotel, 5 noches (ejemplo)", viaje: "@viajes:0", categoria: "Hospedaje", estimado: 600000 },
    ],
    equipaje: [
      { cosa: "Pasaporte o identificación (ejemplo)", viaje: "@viajes:0", categoria: "Documentos", empacado: false },
      { cosa: "Cargador del teléfono (ejemplo)", viaje: "@viajes:0", categoria: "Electrónica", empacado: true },
    ],
  },
});
