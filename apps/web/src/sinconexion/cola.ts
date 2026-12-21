import type { Almacen } from "./almacen.ts";

// La cola de altas sin conexión. Solo acciones que crean y aceptan `huella`: el servidor
// responde `repetido` si la misma huella llega dos veces, así que reintentar nunca duplica. Cambiar, archivar y todo
// lo que pide confirmación o aprobación exige conexión y no pasa por aquí.

// salud.marcar_habitos no crea, pero repetirlo es inocuo: marca lo mismo y, con su huella, no escribe dos veces.
export const ACCIONES_SIN_CONEXION = ["finanzas.registrar_movimiento", "nucleo.crear_registro", "salud.registrar_peso", "salud.marcar_habitos"] as const;
/** Espejo de `UMBRAL_CONFIRMACION` del servidor (centavos): desde ahí una operación pide confirmación y no se encola. */
export const UMBRAL_CONFIRMACION = 500_000;

export type Estado = "pendiente" | "confirmar" | "rechazado";

export interface Renglon {
  id: string;
  persona: string;
  accion: string;
  /** Lo que se manda tal cual, con su `huella`. */
  entrada: Record<string, unknown>;
  /** Lo que ve la persona: «Tacos», «Efectivo», y el monto firmado en centavos (negativo, sale dinero). */
  resumen: { titulo: string; detalle?: string; monto?: number };
  creado: number;
  estado: Estado;
  intentos: number;
  /** No se reintenta antes de esta hora (ms), salvo con «Enviar ahora». */
  proximo: number;
  mensaje?: string;
  /** El código de confirmación que pidió el servidor. */
  confirmacion?: string;
}

/** Lo que `enviar` lanza cuando la acción no procede: la forma de `ErrorDeAccion` de lib/api.ts. */
export interface FalloDeAccion {
  codigo: string;
  message: string;
  detalle?: unknown;
}
export type Enviar = (accion: string, entrada: Record<string, unknown>) => Promise<unknown>;

export class NoSeEncola extends Error {}

export const nuevaHuella = (): string => `cola|${crypto.randomUUID()}`;

/** Espera creciente entre reintentos por falta de red: 5 s, 15 s, 1 min, 5 min y, de ahí, 15 min. */
export const espera = (intentos: number): number => [5_000, 15_000, 60_000, 300_000][intentos - 1] ?? 900_000;

export async function encolar(alm: Almacen, o: { persona: string; accion: string; entrada: Record<string, unknown>; resumen: Renglon["resumen"]; ahora: number; id?: string }): Promise<Renglon> {
  if (!(ACCIONES_SIN_CONEXION as readonly string[]).includes(o.accion)) throw new NoSeEncola("Esto no se puede dejar para después: hace falta conexión.");
  if (typeof o.entrada.huella !== "string" || !o.entrada.huella) throw new NoSeEncola("Falta la huella: sin ella un reintento podría duplicar el registro.");
  if ("confirmacion" in o.entrada || "prueba" in o.entrada) throw new NoSeEncola("Una operación con confirmación no se puede dejar para después.");
  if (Math.abs(o.resumen.monto ?? 0) >= UMBRAL_CONFIRMACION) throw new NoSeEncola("Un monto tan grande pide confirmación: hace falta conexión.");
  const r: Renglon = { id: o.id ?? crypto.randomUUID(), persona: o.persona, accion: o.accion, entrada: o.entrada, resumen: o.resumen, creado: o.ahora, estado: "pendiente", intentos: 0, proximo: 0 };
  await alm.poner("cola", r.id, r);
  return r;
}

/** Los renglones de una persona, el más viejo primero. */
export async function listar(alm: Almacen, persona: string): Promise<Renglon[]> {
  return (await alm.todos<Renglon>("cola")).map((t) => t.valor).filter((r) => r.persona === persona).sort((a, b) => a.creado - b.creado || a.id.localeCompare(b.id));
}

export const descartar = (alm: Almacen, id: string): Promise<void> => alm.quitar("cola", id);

/** «Reintentar» un rechazo: vuelve a la fila como pendiente. */
export async function reintentar(alm: Almacen, id: string): Promise<void> {
  const r = await alm.ver<Renglon>("cola", id);
  if (r) await alm.poner("cola", id, { ...r, estado: "pendiente", intentos: 0, proximo: 0, mensaje: undefined, confirmacion: undefined });
}

const comoFallo = (e: unknown): FalloDeAccion => (e && typeof e === "object" && "codigo" in e ? (e as FalloDeAccion) : { codigo: "no_disponible", message: "Sin conexión." });

type Salida = "ok" | "sin_red" | "sin_sesion" | "confirmar" | "rechazado";

/** Un intento con un renglón: lo quita si llegó (también si ya estaba) y, si no, anota por qué. */
async function intentar(alm: Almacen, r: Renglon, enviar: Enviar, ahora: number, confirmacion?: string): Promise<Salida> {
  try {
    await enviar(r.accion, confirmacion ? { ...r.entrada, confirmacion } : r.entrada);
    await alm.quitar("cola", r.id);
    return "ok";
  } catch (e) {
    const f = comoFallo(e);
    if (f.codigo === "no_disponible") {
      const intentos = r.intentos + 1;
      await alm.poner("cola", r.id, { ...r, intentos, proximo: ahora + espera(intentos) });
      return "sin_red";
    }
    if (f.codigo === "sin_sesion") return "sin_sesion";
    const nueva = f.codigo === "invalido" ? (f.detalle as { confirmacion?: string } | undefined)?.confirmacion : undefined;
    if (nueva) {
      await alm.poner("cola", r.id, { ...r, estado: "confirmar", confirmacion: nueva, mensaje: f.message });
      return "confirmar";
    }
    await alm.poner("cola", r.id, { ...r, estado: "rechazado", mensaje: f.message, confirmacion: undefined });
    return "rechazado";
  }
}

export interface Resultado {
  enviados: number;
  rechazados: number;
  porConfirmar: number;
  /** Por qué se detuvo: `ok` si recorrió toda la fila; `espera` si el siguiente aún no toca. */
  fin: "ok" | "sin_red" | "sin_sesion" | "espera";
}

/**
 * Manda los pendientes de la persona, uno por uno y en orden. Se detiene si no hay red o venció la sesión
 * (el orden se conserva); un rechazo no detiene a los demás. Quien llama la corre bajo un candado para que dos
 * pestañas no manden a la vez; aquí se vuelve a leer la fila, así que la segunda ya no ve lo que mandó la primera.
 */
export async function enviarCola(o: { alm: Almacen; persona: string; enviar: Enviar; ahora?: () => number; forzar?: boolean }): Promise<Resultado> {
  const ahora = o.ahora ?? Date.now;
  const res: Resultado = { enviados: 0, rechazados: 0, porConfirmar: 0, fin: "ok" };
  for (const r of await listar(o.alm, o.persona)) {
    if (r.estado !== "pendiente") continue;
    if (!o.forzar && r.proximo > ahora()) return { ...res, fin: "espera" };
    const s = await intentar(o.alm, r, o.enviar, ahora());
    if (s === "ok") res.enviados++;
    else if (s === "rechazado") res.rechazados++;
    else if (s === "confirmar") res.porConfirmar++;
    else return { ...res, fin: s };
  }
  return res;
}

/** La persona aceptó un renglón que pedía confirmación: se manda con el código que dio el servidor. */
export async function confirmar(alm: Almacen, id: string, enviar: Enviar, ahora: () => number = Date.now): Promise<Salida | "no_existe"> {
  const r = await alm.ver<Renglon>("cola", id);
  if (!r?.confirmacion) return "no_existe";
  return intentar(alm, r, enviar, ahora(), r.confirmacion);
}
