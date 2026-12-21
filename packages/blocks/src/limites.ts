import { DomainError } from "@nodo/core";
import { collectionsOf } from "./index.ts";

/**
 * Lo que un tablero puede pedir a la base. Un tablero, una llave de widget o un agente por MCP calculan con el mismo
 * código en un proceso compartido, así que cada cálculo tiene un tope y, pasado, un error que dice qué reducir.
 * Los bloques por tablero (40) y las ventanas de fechas (semanas, meses) ya los acota la definición de cada bloque.
 */
export const LIMITES_DE_TABLERO = {
  /** Colecciones distintas que nombran los bloques de un tablero. */
  colecciones: 12,
  /** Registros que se leen de una colección (los más nuevos): los que lee cada bloque sobre ella. */
  registrosPorColeccion: 5000,
  /** Registros que se leen entre todas las colecciones de un tablero. */
  registrosPorTablero: 20_000,
  /** Caracteres de la respuesta de un tablero ya calculado. */
  respuesta: 2_000_000,
} as const;

/** Las colecciones distintas que pide un tablero; si son demasiadas, el tablero no se calcula. */
export function coleccionesDelTablero(bloques: { tipo: string; opciones: Record<string, any> }[]): string[] {
  const pedidas = [...new Set(bloques.flatMap(collectionsOf))];
  if (pedidas.length > LIMITES_DE_TABLERO.colecciones) {
    throw new DomainError("invalido", `el tablero lee ${pedidas.length} colecciones y el tope es ${LIMITES_DE_TABLERO.colecciones}: reparte sus bloques en otro tablero`);
  }
  return pedidas;
}

/** Lleva la cuenta de los registros leídos por un tablero: pide cuántos puede leer de la colección que sigue y anota lo leído. */
export function presupuestoDeLectura() {
  let usados = 0;
  const demasiado = () => new DomainError("invalido", `el tablero lee más de ${LIMITES_DE_TABLERO.registrosPorTablero.toLocaleString("es-MX")} registros: acota sus bloques con filtros o reparte las colecciones en otro tablero`);
  return {
    /** Cuántos registros pedir a la siguiente colección. */
    siguiente(): number {
      const resto = LIMITES_DE_TABLERO.registrosPorTablero - usados;
      if (resto <= 0) throw demasiado();
      return Math.min(LIMITES_DE_TABLERO.registrosPorColeccion, resto);
    },
    /** Anota lo leído; si se pidió menos que el tope por colección y llegó justo eso, pudo haber más: el tablero no cabe. */
    leidos(n: number, pedidos: number): void {
      usados += n;
      if (n === pedidos && pedidos < LIMITES_DE_TABLERO.registrosPorColeccion) throw demasiado();
    },
  };
}

/** Un tablero calculado no pasa de cierto tamaño: lo que se devuelve a la web, a un widget o a un agente. */
export function comprobarRespuesta(datos: unknown): void {
  const largo = JSON.stringify(datos).length;
  if (largo > LIMITES_DE_TABLERO.respuesta) throw new DomainError("invalido", `el tablero calculado pesa ${Math.round(largo / 1000)} mil caracteres y el tope es ${LIMITES_DE_TABLERO.respuesta / 1000} mil: usa menos bloques o límites más cortos`);
}
