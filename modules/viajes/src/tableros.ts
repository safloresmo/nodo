// Los tableros que trae cada área de Viajes. Solo leen colecciones (nunca suman dinero de monedas distintas); lo calculado, como la maleta
// o el presupuesto por categoría, lo pinta la página del área con el resumen.

export interface Tablero {
  nombre: string;
  definicion: unknown;
}

const eq = (campo: string, valor: string | boolean) => ({ campo, op: "igual", valor });
const desdeHoy = (campo: string) => ({ campo, op: "desde", valor: "hoy" });

/** `ids` trae el id de cada colección por clave. */
export function tablerosViajes(ids: Record<string, string>): Tablero[] {
  return [
    {
      nombre: "Viajes",
      definicion: {
        bloques: [
          { id: "viajes", tipo: "fichas", ancho: 7, opciones: { titulo: "Mis viajes", coleccion: ids.viajes, campo_titulo: "destino", campos: ["salida", "regreso", "estado"], limite: 6 } },
          { id: "sigue", tipo: "lista", ancho: 5, opciones: { titulo: "Lo que sigue", coleccion: ids.itinerario, campos: ["que", "dia", "hora"], filtro: [desdeHoy("dia")], orden: { campo: "dia", sentido: "asc" }, limite: 6 } },
          { id: "calendario", tipo: "calendario", ancho: 12, opciones: { titulo: "Itinerario del mes", coleccion: ids.itinerario, campo_fecha: "dia", campo_titulo: "que", vista: "mes" } },
        ],
        orden_movil: ["viajes", "sigue", "calendario"],
      },
    },
    {
      nombre: "Maleta y gastos",
      definicion: {
        bloques: [
          { id: "por-empacar", tipo: "cifra", ancho: 4, opciones: { titulo: "Por empacar", coleccion: ids.equipaje, operacion: "cuenta", filtro: [eq("empacado", false)] } },
          { id: "empacado", tipo: "cifra", ancho: 4, opciones: { titulo: "Empacado", coleccion: ids.equipaje, operacion: "cuenta", filtro: [eq("empacado", true)] } },
          { id: "gastos", tipo: "lista", ancho: 12, opciones: { titulo: "Últimos gastos", coleccion: ids.gastos, campos: ["fecha", "concepto", "categoria", "monto"], orden: { campo: "fecha", sentido: "desc" }, limite: 8 } },
          { id: "lista", tipo: "lista", ancho: 12, opciones: { titulo: "Lista de equipaje", coleccion: ids.equipaje, campos: ["cosa", "categoria", "cantidad", "empacado"], limite: 50 } },
        ],
        orden_movil: ["por-empacar", "empacado", "gastos", "lista"],
      },
    },
  ];
}

/** El bloque que distingue a cada tablero: si un tablero ya lo tiene, el área está al día con él. */
export const MARCAS: Record<string, string> = { Viajes: "calendario", "Maleta y gastos": "por-empacar" };
