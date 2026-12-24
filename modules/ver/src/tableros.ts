// El tablero de cada área de Ver y jugar: los ratos más recientes. La portada (lo que sigues, cuánto cuesta cada hora) la pinta la web
// con el resumen; el tablero solo suma la lista, con lo que haya.

export interface Tablero {
  nombre: string;
  definicion: unknown;
}

/** `ids` trae el id de cada colección por clave. */
export function tablerosVer(ids: Record<string, string>): Tablero[] {
  return [
    {
      nombre: "Ver y jugar",
      definicion: {
        bloques: [{ id: "ratos", tipo: "lista", ancho: 12, opciones: { titulo: "Últimos ratos", coleccion: ids.ratos, campos: ["titulo", "fecha", "minutos"], orden: { campo: "fecha", sentido: "desc" }, limite: 10 } }],
        orden_movil: ["ratos"],
      },
    },
  ];
}

/** El bloque que distingue a cada tablero: si un tablero ya lo tiene, el área está al día con él. */
export const MARCAS: Record<string, string> = { "Ver y jugar": "ratos" };
