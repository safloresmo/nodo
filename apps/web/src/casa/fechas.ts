import { estaOculto } from "../lib/oculto.ts";

/** Fechas y plazos en español llano, para pagos, mantenimiento y garantías. */

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** «15 ene» o «15 ene 2027» si no es de este año. */
export function fechaCorta(iso: string, hoy: string): string {
  const [a, m, d] = iso.split("-").map(Number);
  if (!a || !m || !d) return iso;
  return `${d} ${MESES[m - 1]}${String(a) === hoy.slice(0, 4) ? "" : ` ${a}`}`;
}

/** «hoy», «mañana», «en 5 días», «hace 2 días»; pasado un mes, en meses. */
export function plazo(dias: number): string {
  if (dias === 0) return "hoy";
  if (dias === 1) return "mañana";
  if (dias === -1) return "ayer";
  if (dias < 0) return `hace ${-dias} días`;
  if (dias <= 45) return `en ${dias} días`;
  const meses = Math.round(dias / 30);
  return meses >= 24 ? `en ${Math.round(meses / 12)} años` : `en ${meses} meses`;
}

/** Lo que cambió un recibo contra el anterior: «$120 más que el pasado». */
export function comparacion(diferencia: string | null | undefined, formato: (monto: string) => string): string | null {
  if (diferencia === null || diferencia === undefined) return null;
  const n = Number(diferencia);
  if (!Number.isFinite(n)) return null;
  if (n === 0) return "igual que el pasado";
  return `${formato(String(Math.abs(n).toFixed(2)))} ${n > 0 ? "más" : "menos"} que el pasado`;
}

/** Hoy en la zona del teléfono, AAAA-MM-DD. */
export const hoyLocal = (): string => new Date().toLocaleDateString("sv");

/** Suma meses a una fecha AAAA-MM-DD sin salirse del mes (31 ene + 1 mes = 28 feb). */
export function sumarMesesISO(iso: string, meses: number): string {
  const [a, m, d] = iso.split("-").map(Number) as [number, number, number];
  const total = a * 12 + (m - 1) + meses;
  const ao = Math.floor(total / 12);
  const mo = (total % 12) + 1;
  const ultimo = new Date(Date.UTC(ao, mo, 0)).getUTCDate();
  return `${ao}-${String(mo).padStart(2, "0")}-${String(Math.min(d, ultimo)).padStart(2, "0")}`;
}

/** «Pagado» es el botón principal solo si vence en 7 días o menos, o ya se atrasó. */
export const pagoUrgente = (dias: number): boolean => dias <= 7;

/** El encabezado de los pagos cuenta como «por pagar» solo lo de los próximos 30 días o atrasado. */
export function encabezadoDePagos(filas: { dias: number }[]): string {
  if (!filas.length) return "nada programado";
  const porPagar = filas.filter((f) => f.dias <= 30).length;
  return porPagar ? `${porPagar} por pagar` : "al día";
}

/** «1 programado», «2 programados». */
export const plural = (n: number, uno: string, varios: string): string => `${n} ${n === 1 ? uno : varios}`;

/** Lo que se escribe debajo del nombre de un pago: cuándo vence y lo que suele ser. El monto pasa por `formato`, que lo tapa en modo oculto. */
export function lineaDePago(f: { dias: number; fecha: string; ultimo_pago?: string | null; costo?: string | null }, hoy: string, formato: (monto: string) => string): string {
  const normal = f.ultimo_pago ?? f.costo;
  return `${plazo(f.dias)} · ${fechaCorta(f.fecha, hoy)}${normal ? ` · suele ser ${formato(normal)}` : ""}`;
}

/** «El último fue $600.00, $120.00 más que el pasado», o null si no hay dos recibos. */
export function lineaDelUltimo(f: { ultimo_pago?: string | null; pago_anterior?: string | null }, formato: (monto: string) => string): string | null {
  if (!f.ultimo_pago || !f.pago_anterior) return null;
  const cmp = comparacion(String(Number(f.ultimo_pago) - Number(f.pago_anterior)), formato);
  return cmp ? `El último fue ${formato(f.ultimo_pago)}, ${cmp}` : null;
}

/** El monto con que se abre «Cuánto fue»: en modo oculto, vacío, para que la cifra no quede escrita en la pantalla. */
export const montoInicial = (normal: string | null | undefined): string => (estaOculto() ? "" : (normal ?? ""));
