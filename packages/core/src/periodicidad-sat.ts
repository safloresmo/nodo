// La clave de «periodicidad de pago» del catálogo del SAT (c_PeriodicidadPago) de cada periodo de pago que se conoce.
type TipoDePeriodo = "Semanal" | "Catorcenal" | "Quincenal" | "Mensual";

export const PERIODICIDAD_SAT: Record<TipoDePeriodo, string> = { Semanal: "02", Catorcenal: "03", Quincenal: "04", Mensual: "05" };
const DE_CLAVE_SAT: Record<string, TipoDePeriodo> = { "02": "Semanal", "2": "Semanal", "03": "Catorcenal", "3": "Catorcenal", "04": "Quincenal", "4": "Quincenal", "05": "Mensual", "5": "Mensual" };
export const periodoDeClaveSat = (clave: string | null): TipoDePeriodo | null => (clave === null ? null : (DE_CLAVE_SAT[clave.trim()] ?? null));
