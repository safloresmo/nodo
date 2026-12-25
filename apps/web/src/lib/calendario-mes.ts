// Cuentas del calendario de cargos: qué cae en cada día de un mes y cómo se acomodan las semanas.
// Los días exactos de cada cobro los calcula el servidor (cadencia, fin y días 29 a 31); aquí solo se reparten.

/** «2026-12» de una fecha AAAA-MM-DD. */
export const mesDeFecha = (fecha: string) => fecha.slice(0, 7);

/** El mes que queda `n` meses después (o antes) de `mes`. */
export function mesMas(mes: string, n: number): string {
  const t = Number(mes.slice(0, 4)) * 12 + (Number(mes.slice(5, 7)) - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** Los cargos que caen en `mes`, cada uno con su fecha, en orden de día. Uno que cae dos veces en el mes (semanal) sale dos veces. */
export function cargosDelMes<T extends { fechas: string[] }>(cargos: T[], mes: string): { fecha: string; cargo: T }[] {
  return cargos
    .flatMap((cargo) => cargo.fechas.filter((f) => mesDeFecha(f) === mes).map((fecha) => ({ fecha, cargo })))
    .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
}

/** Las semanas del mes (al menos `minimo`, para que el calendario no cambie de alto), de lunes a domingo, con los días del mes anterior y siguiente que completan la primera y la última. */
export function semanasDelMes(mes: string, minimo = 0): { fecha: string; delMes: boolean }[][] {
  const y = Number(mes.slice(0, 4));
  const m = Number(mes.slice(5, 7));
  const primero = new Date(Date.UTC(y, m - 1, 1));
  const atras = (primero.getUTCDay() + 6) % 7;
  const dias = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const filas = Math.max(minimo, Math.ceil((atras + dias) / 7));
  return Array.from({ length: filas }, (_, s) =>
    Array.from({ length: 7 }, (_, d) => {
      const f = new Date(Date.UTC(y, m - 1, 1 - atras + s * 7 + d));
      const fecha = f.toISOString().slice(0, 10);
      return { fecha, delMes: mesDeFecha(fecha) === mes };
    }),
  );
}
