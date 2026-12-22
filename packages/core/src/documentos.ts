import { isCalendarDate } from "./dates.ts";

// Documentos de una persona: cuándo vencen, cuándo avisar, qué hace falta para renovar. Todo es puro: la fecha de hoy llega como
// argumento (en la zona de la persona) y nada toca la base. Solo se guardan los últimos dígitos, nunca el número completo.

export const TIPOS_DE_DOCUMENTO = ["licencia", "ine", "pasaporte", "visa", "seguro", "circulacion", "otro"] as const;
export type TipoDeDocumento = (typeof TIPOS_DE_DOCUMENTO)[number];

export const MAX_LISTA = 12;
export const MAX_HISTORIAL = 30;
export const MAX_DIGITOS = 4;
/** Los avisos que se ofrecen con un toque, en días; la base acepta de 1 a 730. */
export const AVISOS_EN_DIAS = [15, 30, 90, 180] as const;

export interface PasoDeLista {
  id: string;
  texto: string;
  detalle?: string | null;
  hecho: boolean;
}
export interface Renovacion {
  vencia: string;
  renovado: string;
}

interface Ficha {
  nombre: string;
  /** Con cuántos días de anticipación avisa si la persona no elige otro. */
  aviso: number;
  lista: readonly { texto: string; detalle?: string }[];
}

/** Lo que cada tipo trae de fábrica. La lista de renovar es un punto de partida: la persona la cambia y se guarda para la próxima vez. */
export const FICHAS: Record<TipoDeDocumento, Ficha> = {
  licencia: { nombre: "Licencia", aviso: 30, lista: [{ texto: "Comprobante de domicilio", detalle: "De menos de 3 meses" }, { texto: "Licencia anterior", detalle: "La original" }, { texto: "Sacar cita", detalle: "Por internet" }, { texto: "Pagar los derechos" }] },
  ine: { nombre: "INE", aviso: 90, lista: [{ texto: "Comprobante de domicilio", detalle: "De menos de 3 meses" }, { texto: "Identificación anterior" }, { texto: "Sacar cita", detalle: "Por internet" }] },
  pasaporte: { nombre: "Pasaporte", aviso: 180, lista: [{ texto: "Acta de nacimiento" }, { texto: "Identificación oficial" }, { texto: "Pasaporte anterior" }, { texto: "Sacar cita", detalle: "Por internet" }, { texto: "Pagar los derechos" }] },
  visa: { nombre: "Visa", aviso: 180, lista: [{ texto: "Pasaporte vigente" }, { texto: "Llenar la solicitud" }, { texto: "Pagar la cuota" }, { texto: "Sacar cita" }] },
  seguro: { nombre: "Seguro", aviso: 30, lista: [{ texto: "Revisar la cobertura" }, { texto: "Pedir otra cotización" }, { texto: "Pagar la póliza" }] },
  circulacion: { nombre: "Tarjeta de circulación", aviso: 30, lista: [{ texto: "Seguro vigente" }, { texto: "Verificación" }, { texto: "Pagar la tenencia" }] },
  otro: { nombre: "Otro documento", aviso: 30, lista: [] },
};

/** El pasaporte lleva esta línea porque algunos países piden vigencia al entrar. */
export const NOTA_DE_PASAPORTE = "Algunos países piden 6 meses de vigencia para entrar. Así te da tiempo.";

export const esTipoDeDocumento = (v: unknown): v is TipoDeDocumento => (TIPOS_DE_DOCUMENTO as readonly unknown[]).includes(v);

/** La lista de fábrica de un tipo, lista para guardar. */
export const listaDeFabrica = (tipo: TipoDeDocumento): PasoDeLista[] => FICHAS[tipo].lista.map((p, i) => ({ id: `p${i + 1}`, texto: p.texto, detalle: p.detalle ?? null, hecho: false }));

const dia = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
export const sumarDias = (iso: string, n: number): string => new Date(dia(iso) + n * 86_400_000).toISOString().slice(0, 10);
/** Días de calendario de `desde` a `hasta`; negativo si ya pasó. */
export const diasEntre = (desde: string, hasta: string): number => Math.round((dia(hasta) - dia(desde)) / 86_400_000);

/** «19 días», «8 meses», «3 años»; lo vencido y lo de hoy se dicen con palabras. */
export function cuantoFalta(dias: number): string {
  if (dias < 0) return "Vencido";
  if (dias === 0) return "Hoy";
  if (dias === 1) return "Mañana";
  if (dias <= 99) return `${dias} días`;
  if (dias < 730) return `${Math.round(dias / 30.44)} meses`;
  return `${Math.round(dias / 365.25)} años`;
}

/** Para un aviso: «vence en 30 días», «vence mañana», «venció hace 3 días». Sin nombres ni números del documento. */
export function frasePlazo(dias: number): string {
  if (dias < -1) return `venció hace ${-dias} días`;
  if (dias === -1) return "venció ayer";
  if (dias === 0) return "vence hoy";
  if (dias === 1) return "vence mañana";
  return `vence en ${dias} días`;
}

export type EtapaDeAviso = "primero" | "segundo" | "dia";
export interface Etapa {
  etapa: EtapaDeAviso;
  /** Cuántos días antes de vencer. */
  antes: number;
  fecha: string;
}

/** Cuándo avisa: el día elegido, 7 días antes (si el primero es más temprano) y el mismo día. */
export function etapasDeAviso(vence: string, avisarDias: number): Etapa[] {
  const salida: Etapa[] = [{ etapa: "primero", antes: avisarDias, fecha: sumarDias(vence, -avisarDias) }];
  if (avisarDias > 7) salida.push({ etapa: "segundo", antes: 7, fecha: sumarDias(vence, -7) });
  salida.push({ etapa: "dia", antes: 0, fecha: vence });
  return salida;
}

/** Los últimos dígitos, como los guarda la base: hasta 4 letras o números. Más largo es el número completo y se rechaza. */
export function normalizarDigitos(valor: string | null | undefined): { ok: true; digitos: string | null } | { ok: false; error: string } {
  const t = (valor ?? "").replace(/\s+/g, "");
  if (!t) return { ok: true, digitos: null };
  if (t.length > MAX_DIGITOS) return { ok: false, error: `guarda solo los últimos ${MAX_DIGITOS} dígitos, nunca el número completo` };
  if (!/^[0-9A-Za-z]+$/.test(t)) return { ok: false, error: "los últimos dígitos son letras o números, sin guiones" };
  return { ok: true, digitos: t };
}

/** Qué parte de la vigencia ya pasó, de 0 a 100. Sin fecha de inicio no hay barra. */
export function avanceDeVigencia(expedido: string | null, vence: string, hoy: string): number | null {
  if (!expedido) return null;
  const total = diasEntre(expedido, vence);
  if (total <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((diasEntre(expedido, hoy) / total) * 100)));
}

/** «Ya la renové»: la nueva fecha debe ser de hoy en adelante y después del vencimiento que se cambia. */
export function validarRenovacion(venciaAntes: string, nueva: string, hoy: string): string | null {
  if (!isCalendarDate(nueva)) return "la fecha nueva no existe";
  if (nueva <= hoy) return "la fecha nueva debe ser de mañana en adelante";
  if (nueva <= venciaAntes) return "la fecha nueva debe ser posterior a la anterior";
  return null;
}

export interface DocumentoRenovable {
  vence: string;
  checklist: PasoDeLista[];
  history: Renovacion[];
}

/**
 * Lo que cambia al renovar: la fecha anterior pasa al historial con el día en que se renovó, la nueva vigencia empieza hoy y la lista
 * de renovar queda otra vez sin marcar para la próxima vez. El historial guarda solo los últimos MAX_HISTORIAL.
 */
export function renovar(d: DocumentoRenovable, nueva: string, hoy: string) {
  return {
    vence: nueva,
    expedido: hoy,
    checklist: d.checklist.map((p) => ({ ...p, hecho: false })),
    history: [...d.history, { vencia: d.vence, renovado: hoy }].slice(-MAX_HISTORIAL),
  };
}

/** Quita lo repetido y lo vacío de una lista de pasos y le da id a los nuevos; lanza el motivo si no se puede. */
export function limpiarLista(pasos: { id?: string | undefined; texto: string; detalle?: string | null | undefined; hecho?: boolean | undefined }[], nuevoId: () => string): PasoDeLista[] {
  if (pasos.length > MAX_LISTA) throw new Error(`la lista lleva hasta ${MAX_LISTA} pasos`);
  const usados = new Set<string>();
  return pasos.map((p) => {
    const texto = p.texto.trim();
    if (!texto) throw new Error("un paso sin texto");
    let id = p.id && !usados.has(p.id) ? p.id : nuevoId();
    while (usados.has(id)) id = nuevoId();
    usados.add(id);
    const detalle = p.detalle?.trim();
    return { id, texto, detalle: detalle ? detalle : null, hecho: p.hecho === true };
  });
}
