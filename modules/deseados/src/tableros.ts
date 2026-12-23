// Los tableros que trae cada área de «Por comprar». El primero lo completa la página (lo que suma, lo que bajó y la lista con su
// prioridad, en la web): aquí solo va lo que cuesta por prioridad y los precios por confirmar. Después, el ahorro contra el presupuesto y el seguimiento de precios.
// El dinero de los bloques sale del resumen (en la moneda principal): una suma de pesos con dólares no tiene sentido.

export interface Tablero {
  nombre: string;
  definicion: unknown;
}

const eq = (campo: string, valor: string | boolean) => ({ campo, op: "igual", valor });

/** `ids` trae el id de cada colección por clave. */
export function tablerosDeseados(ids: Record<string, string>): Tablero[] {
  return [
    {
      nombre: "Por comprar",
      definicion: {
        bloques: [
          { id: "prioridad", tipo: "barras", ancho: 7, opciones: { titulo: "Lo que costaría, por prioridad", resumen: { clave: "por_prioridad" }, campo_etiqueta: "prioridad", campo_valor: "total", forma: "filas" } },
          { id: "confirmar", tipo: "lista", ancho: 5, plegado: true, opciones: { titulo: "Precios por confirmar", resumen: { clave: "sin_confirmar" }, campos: ["cosa", "dias"], limite: 6 } },
        ],
        orden_movil: ["prioridad", "confirmar"],
      },
    },
    {
      nombre: "Ahorro y presupuesto",
      definicion: {
        bloques: [
          { id: "falta", tipo: "cifra", ancho: 5, opciones: { titulo: "Falta ahorrar", foco: true, resumen: { clave: "falta_ahorrar" }, frase: { texto: "Faltan {valor} para tenerlo todo apartado.", sin: "Nada por ahorrar.", pie: "Este mes te quedan {restante.valor}." } } },
          { id: "restante", tipo: "cifra", ancho: 4, opciones: { titulo: "Te queda este mes", resumen: { clave: "restante_mes" } } },
          { id: "apartado", tipo: "cifra", ancho: 3, opciones: { titulo: "Ya apartado", resumen: { clave: "ahorrado" } } },
          { id: "progreso", tipo: "progreso", ancho: 8, opciones: { titulo: "Lo apartado de cada cosa", resumen: { clave: "ahorro" }, campo_etiqueta: "cosa", campo_valor: "ahorrado", campo_meta: "meta", forma: "barra", limite: 8 } },
          { id: "cabe", tipo: "lista", ancho: 4, opciones: { titulo: "Lo que cabe este mes", resumen: { clave: "cabe" }, campos: ["cosa", "falta"], limite: 5 } },
          { id: "gastado", tipo: "comparacion", ancho: 7, opciones: { titulo: "Comprado este mes", resumen: { clave: "compras" }, periodo: "mes" } },
          { id: "por-para", tipo: "composicion", ancho: 5, opciones: { titulo: "Lo que falta, para quién", resumen: { clave: "por_para" }, campo_etiqueta: "nombre", campo_valor: "total" } },
        ],
        orden_movil: ["falta", "restante", "cabe", "progreso", "gastado", "por-para", "apartado"],
      },
    },
    {
      nombre: "Precios",
      definicion: {
        bloques: [
          { id: "serie", tipo: "linea", ancho: 8, opciones: { titulo: "Cómo se ha movido su precio", resumen: { clave: "serie_precio" }, forma: "linea" } },
          { id: "revisiones", tipo: "mapa", ancho: 4, opciones: { titulo: "Días que revisé precios", coleccion: ids.precios, campo_fecha: "fecha", semanas: 12 } },
          { id: "bajaron", tipo: "lista", ancho: 6, opciones: { titulo: "Lo que bajó", resumen: { clave: "bajadas" }, campos: ["cosa", "ahora", "pct"], limite: 5 } },
          { id: "tiendas", tipo: "composicion", ancho: 6, opciones: { titulo: "Lo que falta, por tienda", resumen: { clave: "por_tienda" }, campo_etiqueta: "nombre", campo_valor: "total" } },
          { id: "cuando", tipo: "calendario", ancho: 6, opciones: { titulo: "Lo quiero para una fecha", coleccion: ids.deseados, campo_fecha: "cuando", campo_titulo: "cosa", filtro: [eq("estado", "Deseado")], vista: "mes" } },
          { id: "ultimos", tipo: "lista", ancho: 6, opciones: { titulo: "Últimos precios vistos", coleccion: ids.precios, campos: ["deseado", "precio", "moneda", "fecha"], orden: { campo: "fecha", sentido: "desc" }, limite: 8 } },
        ],
        orden_movil: ["serie", "bajaron", "ultimos", "tiendas", "cuando", "revisiones"],
      },
    },
    {
      nombre: "Galería",
      definicion: {
        bloques: [{ id: "galeria", tipo: "galeria", ancho: 12, opciones: { titulo: "Lo que quiero", coleccion: ids.deseados, campo_imagen: "foto", campo_titulo: "cosa", campos: ["precio", "tienda"], campo_enlace: "enlace", filtro: [eq("estado", "Deseado")], limite: 24 } }],
      },
    },
  ];
}

/** El bloque que distingue a cada tablero: si un tablero ya lo tiene, el área está al día con él. */
export const MARCAS: Record<string, string> = { "Por comprar": "prioridad", Galería: "galeria", "Ahorro y presupuesto": "restante", Precios: "serie" };
/** Los bloques del tablero de la plantilla genérica (el de antes y el de ahora): uno con exactamente esos, que nadie editó, se reemplaza. */
export const DE_PLANTILLA: Record<string, string[][]> = { "Por comprar": [["costaria", "alta", "caros", "tiendas", "todo"], ["costaria", "caros", "todo"]] };
