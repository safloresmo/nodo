// El tablero de cada área de Mascotas: lo que toca, el alimento y lo gastado en el año, y los últimos pesos. Se llena solo con lo que haya.

export interface Tablero {
  nombre: string;
  definicion: unknown;
}

/** `ids` trae el id de cada colección por clave. */
export function tablerosMascotas(ids: Record<string, string>): Tablero[] {
  return [
    {
      nombre: "Mascotas",
      definicion: {
        bloques: [
          { id: "toca", tipo: "cifra", ancho: 4, opciones: { titulo: "Lo que les toca", foco: true, resumen: { clave: "toca_n" }, frase: { texto: "{valor} cosas por hacer.", sin: "Nada pendiente." } } },
          { id: "anio", tipo: "cifra", ancho: 4, opciones: { titulo: "Gastado en el año", resumen: { clave: "costo_anio" } } },
          { id: "n", tipo: "cifra", ancho: 4, opciones: { titulo: "Mascotas", resumen: { clave: "mascotas_n" } } },
          { id: "lista", tipo: "lista", ancho: 6, opciones: { titulo: "Lo que toca", resumen: { clave: "lo_que_toca" }, campos: ["texto", "mascota", "cuando"], limite: 8 } },
          { id: "comida", tipo: "lista", ancho: 6, opciones: { titulo: "Alimento", resumen: { clave: "alimento" }, campos: ["mascota", "dias"], limite: 8 } },
          { id: "pesos", tipo: "lista", ancho: 12, opciones: { titulo: "Últimos pesos", coleccion: ids.pesos, campos: ["fecha", "kilos"], orden: { campo: "fecha", sentido: "desc" }, limite: 6 } },
        ],
        orden_movil: ["toca", "lista", "comida", "anio", "n", "pesos"],
      },
    },
  ];
}

/** El bloque que distingue a cada tablero: si un tablero ya lo tiene, el área está al día con él. */
export const MARCAS: Record<string, string> = { Mascotas: "toca" };
