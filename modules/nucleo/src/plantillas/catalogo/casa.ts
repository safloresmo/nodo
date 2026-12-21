import { definePlantilla } from "@nodo/plugin-sdk";
import { casilla, dinero, desdeHoy, entero, fecha, opcion, pendiente, texto } from "../campos.ts";

export default definePlantilla({
  id: "casa",
  nombre: "Casa",
  descripcion: "Lo que se compra, lo que toca hacer y lo que vence en el hogar, para que nadie tenga que acordarse de todo.",
  modulo: "casa",
  colecciones: {
    super: {
      nombre: "Súper",
      para: "La lista de compras: se marca lo que ya está en el carrito.",
      campos: { cosa: texto("Producto", { requerido: true }), cantidad: texto("Cantidad"), lugar: opcion("Dónde", ["Súper", "Mercado", "Tianguis", "Farmacia", "Otro"]), comprado: casilla("Comprado") },
    },
    quehaceres: {
      nombre: "Quehaceres",
      para: "Las tareas del hogar, con quién las hace y cada cuándo.",
      campos: {
        tarea: texto("Quehacer", { requerido: true }),
        responsable: texto("Responsable"),
        frecuencia: opcion("Frecuencia", ["Diario", "Semanal", "Quincenal", "Mensual", "Cuando haga falta"]),
        proxima: fecha("Toca el"),
        hecho: casilla("Hecho"),
      },
    },
    vencimientos: {
      nombre: "Vencimientos",
      para: "Mantenimientos, servicios, seguros y garantías con su fecha.",
      campos: {
        concepto: texto("Qué vence", { requerido: true }),
        fecha: fecha("Fecha", { requerido: true }),
        tipo: opcion("Tipo", ["Mantenimiento", "Servicio", "Seguro", "Garantía", "Contrato", "Trámite"]),
        costo: dinero("Costo estimado"),
        hecho: casilla("Hecho"),
      },
    },
    despensa: {
      nombre: "Despensa",
      para: "Lo que hay en casa, con su mínimo y su caducidad.",
      campos: {
        producto: texto("Producto", { requerido: true }),
        cantidad: entero("Cantidad", { minimo: 0 }),
        minimo: entero("Mínimo para avisar", { minimo: 0 }),
        lugar: opcion("Dónde está", ["Alacena", "Refri", "Congelador", "Limpieza", "Baño", "Otro"]),
        caduca: fecha("Caduca"),
      },
    },
  },
  tableros: [
    {
      nombre: "Hoy en casa",
      para: "Lo que te toca hoy, quién tiene qué esta semana, lo que vence y la lista del súper.",
      bloques: [
        { id: "pendientes", tipo: "cifra", ancho: 5, opciones: { titulo: "Quehaceres por hacer", foco: true, coleccion: "quehaceres", operacion: "cuenta", filtro: [pendiente("hecho")], frase: { texto: "Te toca: {quehaceres.primero} ({quehaceres.cuando})", sin: "Nada pendiente en casa. Buen día.", pie: "y además: {quehaceres.segundo}", hecho: "quehaceres" } } },
        { id: "vence", tipo: "lista", ancho: 4, opciones: { titulo: "Por vencer", coleccion: "vencimientos", campos: ["concepto", "fecha", "costo", "hecho"], filtro: [pendiente("hecho")], orden: { campo: "fecha", sentido: "asc" }, limite: 4, vence: "fecha" } },
        { id: "nota", tipo: "lista", ancho: 3, opciones: { titulo: "Pendiente", coleccion: "notas", campos: ["texto", "vence"], filtro: [{ campo: "clase", op: "igual", valor: "pendiente" }], limite: 1, estilo: "nota" } },
        { id: "quehaceres", tipo: "lista", ancho: 7, opciones: { titulo: "Quehaceres por urgencia", coleccion: "quehaceres", campos: ["tarea", "responsable", "proxima", "hecho"], filtro: [pendiente("hecho")], orden: { campo: "proxima", sentido: "asc" }, limite: 6, vence: "proxima", persona: "responsable", estilo: "urgencia" } },
        { id: "turnos", tipo: "lista", ancho: 5, opciones: { titulo: "Turnos de la semana", coleccion: "quehaceres", campos: ["tarea", "responsable", "proxima"], filtro: [pendiente("hecho")], orden: { campo: "proxima", sentido: "asc" }, limite: 30, vence: "proxima", persona: "responsable", estilo: "turnos" } },
        { id: "super", tipo: "lista", ancho: 4, opciones: { titulo: "Lista del súper", coleccion: "super", campos: ["cosa", "cantidad", "comprado"], filtro: [pendiente("comprado")], limite: 8 } },
        { id: "por-lugar", tipo: "composicion", ancho: 4, opciones: { titulo: "Dónde se compra", coleccion: "super", agrupar_por: { campo: "lugar" }, operacion: "cuenta", filtro: [pendiente("comprado")], forma: "filas" } },
        { id: "caduca", tipo: "lista", ancho: 4, opciones: { titulo: "Por caducar", coleccion: "despensa", campos: ["producto", "cantidad", "caduca"], orden: { campo: "caduca", sentido: "asc" }, limite: 5, vence: "caduca" } },
      ],
      orden_movil: ["pendientes", "quehaceres", "vence", "nota", "turnos", "super", "caduca", "por-lugar"],
    },
    {
      nombre: "Vencimientos y despensa",
      para: "El calendario del hogar, las garantías que vencen primero y lo que hay en la despensa.",
      bloques: [
        { id: "calendario", tipo: "calendario", ancho: 7, opciones: { titulo: "Este mes en casa", coleccion: "vencimientos", campo_fecha: "fecha", campo_titulo: "concepto", vista: "mes" } },
        { id: "garantias", tipo: "lista", ancho: 5, opciones: { titulo: "Garantías", coleccion: "vencimientos", campos: ["concepto", "fecha"], filtro: [{ campo: "tipo", op: "igual", valor: "Garantía" }, pendiente("hecho")], orden: { campo: "fecha", sentido: "asc" }, limite: 4, vence: "fecha" } },
        { id: "costo-tipo", tipo: "composicion", ancho: 4, opciones: { titulo: "Lo que costará, por tipo", coleccion: "vencimientos", agrupar_por: { campo: "tipo" }, operacion: "suma", campo_valor: "costo", filtro: [pendiente("hecho"), desdeHoy("fecha")] } },
        { id: "despensa-lugar", tipo: "barras", ancho: 4, opciones: { titulo: "Despensa por lugar", coleccion: "despensa", agrupar_por: { campo: "lugar" }, operacion: "suma", campo_valor: "cantidad", forma: "filas" } },
        { id: "caduca-pronto", tipo: "lista", ancho: 4, opciones: { titulo: "Por caducar", coleccion: "despensa", campos: ["producto", "cantidad", "caduca"], orden: { campo: "caduca", sentido: "asc" }, limite: 6, vence: "caduca" } },
      ],
    },
  ],
  ejemplos: {
    super: [
      { cosa: "Leche (ejemplo)", cantidad: "2 litros", lugar: "Súper", comprado: false },
      { cosa: "Tortillas (ejemplo)", cantidad: "1 kilo", lugar: "Tianguis", comprado: false },
      { cosa: "Jabón para trastes (ejemplo)", cantidad: "1", lugar: "Súper", comprado: true },
    ],
    quehaceres: [
      { tarea: "Sacar la basura (ejemplo)", responsable: "Yo", frecuencia: "Diario", proxima: "hoy", hecho: false },
      { tarea: "Lavar la ropa (ejemplo)", responsable: "Pareja", frecuencia: "Semanal", proxima: "hoy+2", hecho: false },
    ],
    vencimientos: [
      { concepto: "Servicio del boiler (ejemplo)", fecha: "hoy+5", tipo: "Mantenimiento", costo: 80000, hecho: false },
      { concepto: "Seguro de la casa (ejemplo)", fecha: "hoy+20", tipo: "Seguro", costo: 350000, hecho: false },
    ],
    despensa: [{ producto: "Arroz (ejemplo)", cantidad: 2, minimo: 1, lugar: "Alacena", caduca: "hoy+90" }],
  },
});
