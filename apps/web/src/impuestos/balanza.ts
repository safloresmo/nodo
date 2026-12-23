const MAXIMO = 16;

/** El ángulo del brazo en grados: positivo si lo que toca pagar pesa más que lo que ya te quitaron; el más pesado baja. */
export function inclinacion(quitaron: number, toca: number): number {
  const mayor = Math.max(quitaron, toca);
  if (mayor <= 0) return 0;
  return Math.max(-MAXIMO, Math.min(MAXIMO, ((toca - quitaron) / mayor) * MAXIMO * 1.4));
}
