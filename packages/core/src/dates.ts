/** Una fecha de calendario AAAA-MM-DD que existe de verdad (no 2026-02-30). */
export const isCalendarDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toJSON()?.slice(0, 10) === value;

/** El "hoy" de quien escribe: el instante y la zona llegan como argumentos, nunca del reloj del servidor. */
export const todayIn = (instant: Date, timeZone: string): string =>
  // en-CA da AAAA-MM-DD
  new Intl.DateTimeFormat("en-CA", { timeZone }).format(instant);

const dia = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
/** La fecha AAAA-MM-DD `n` días después (o antes, si `n` es negativo). */
export const sumarDias = (iso: string, n: number): string => new Date(dia(iso) + n * 86_400_000).toISOString().slice(0, 10);
/** Días de calendario de `desde` a `hasta`: positivo si `hasta` es posterior, negativo si ya pasó. */
export const diasEntre = (desde: string, hasta: string): number => Math.round((dia(hasta) - dia(desde)) / 86_400_000);
