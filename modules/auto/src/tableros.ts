// Los tableros que trae cada área de Auto: el primero es sencillo y se llena solo con lo que haya (el mes, en qué se va, lo que sigue
// y las últimas cargas); el segundo, los gastos, los servicios y los trámites. El dinero de los bloques sale del resumen, en la
// moneda principal. Ninguno lee la colección de placas.

export interface Tablero {
  nombre: string;
  definicion: unknown;
}

const eq = (campo: string, valor: string | boolean) => ({ campo, op: "igual", valor });

/** `ids` trae el id de cada colección por clave. */
export function tablerosAuto(ids: Record<string, string>): Tablero[] {
  return [
    {
      nombre: "Auto",
      definicion: {
        bloques: [
          { id: "este-mes", tipo: "cifra", ancho: 5, opciones: { titulo: "Lo que cuestan tus autos este mes", foco: true, resumen: { clave: "costo_mes" }, frase: { texto: "{valor} este mes en tus autos.", sin: "Todavía no anotas nada este mes." } } },
          { id: "por-km", tipo: "cifra", ancho: 4, opciones: { titulo: "Cada kilómetro", resumen: { clave: "por_km_mes" } } },
          { id: "km", tipo: "cifra", ancho: 3, opciones: { titulo: "Kilómetros del mes", resumen: { clave: "km_mes" } } },
          { id: "conceptos", tipo: "composicion", ancho: 6, opciones: { titulo: "En qué se va", resumen: { clave: "por_concepto" }, campo_etiqueta: "nombre", campo_valor: "total", forma: "filas" } },
          { id: "sigue", tipo: "lista", ancho: 6, opciones: { titulo: "Lo que sigue", resumen: { clave: "lo_que_sigue" }, campos: ["texto", "auto", "cuando"], limite: 6 } },
          { id: "cargas", tipo: "lista", ancho: 12, opciones: { titulo: "Últimas cargas", coleccion: ids.cargas, campos: ["fecha", "energia", "cantidad", "costo"], orden: { campo: "fecha", sentido: "desc" }, limite: 6 } },
        ],
        orden_movil: ["este-mes", "por-km", "km", "sigue", "conceptos", "cargas"],
      },
    },
    {
      nombre: "Gastos y pendientes",
      definicion: {
        bloques: [
          { id: "por-auto", tipo: "barras", ancho: 6, opciones: { titulo: "Lo gastado este mes, por auto", resumen: { clave: "por_auto" }, campo_etiqueta: "nombre", campo_valor: "total", forma: "filas" } },
          { id: "gastos", tipo: "lista", ancho: 6, opciones: { titulo: "Últimos gastos", coleccion: ids.gastos, campos: ["fecha", "que", "costo"], orden: { campo: "fecha", sentido: "desc" }, limite: 8 } },
          { id: "servicios", tipo: "lista", ancho: 6, opciones: { titulo: "Servicios", coleccion: ids.servicios, campos: ["que", "cada_km", "cada_meses", "ultimo_fecha"], filtro: [eq("activo", true)], limite: 8 } },
          { id: "vencimientos", tipo: "calendario", ancho: 6, opciones: { titulo: "Cuándo vencen tus trámites", coleccion: ids.tramites, campo_fecha: "vence", campo_titulo: "tipo", filtro: [eq("estado", "Pendiente")], vista: "mes" } },
        ],
        orden_movil: ["por-auto", "vencimientos", "servicios", "gastos"],
      },
    },
  ];
}

/** El bloque que distingue a cada tablero: si un tablero ya lo tiene, el área está al día con él. */
export const MARCAS: Record<string, string> = { Auto: "este-mes", "Gastos y pendientes": "vencimientos" };
