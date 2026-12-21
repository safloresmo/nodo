/** Lo que «Hoy» ya no dice porque la tarjeta del área, justo debajo, lo muestra: el gasto del mes de Finanzas. */
export function sinRepetidos<T extends { area: string; tipo: string }>(renglones: T[], areasConTarjeta: string[]): T[] {
  return renglones.filter((r) => !(r.tipo === "gasto_mes" && areasConTarjeta.includes(r.area)));
}
