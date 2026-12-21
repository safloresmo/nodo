import { ErrorDeAccion } from "../lib/api.ts";

/** La API pide entrar de nuevo cuando la acción exige una sesión abierta hace pocos minutos. */
export const esReautenticar = (e: unknown): boolean => e instanceof ErrorDeAccion && (e.detalle as { reautenticar?: boolean } | undefined)?.reautenticar === true;

const SIN_RECIENTE = "Para esto tienes que haber entrado hace menos de 10 minutos. Confirma tu contraseña y vuelve a intentarlo.";

/** El texto de un rechazo del servidor, en claro. Los mensajes de la API ya vienen en español; aquí se afinan los que piden otra cosa de la persona. */
export function textoDeError(e: unknown, porDefecto: string): string {
  if (!(e instanceof ErrorDeAccion)) return porDefecto;
  if (esReautenticar(e)) return SIN_RECIENTE;
  if (e.codigo === "sin_sesion") return "Tu sesión venció. Vuelve a entrar para continuar.";
  return e.message || porDefecto;
}

export const fechaHora = (iso: string): string => new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const fecha = (iso: string): string => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" });

/** Texto corto de «hace cuánto» o «dentro de cuánto» para vigencias. */
export function lapso(iso: string): string {
  const min = Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
  const abs = Math.abs(min);
  const t = abs < 90 ? `${abs} min` : abs < 36 * 60 ? `${Math.round(abs / 60)} h` : `${Math.round(abs / 1440)} días`;
  return min >= 0 ? `en ${t}` : `hace ${t}`;
}
