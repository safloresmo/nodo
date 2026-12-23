import type { Almacen } from "./almacen.ts";

// Lo último que se vio, para abrir sin señal. Cada lectura va con la persona en la clave y en el valor;
// «Salir» vacía todo y quien entra con otra cuenta no encuentra nada de la anterior (ver `soltarLecturasAjenas`).
// Nada importante vive solo aquí: son copias de lo que el servidor ya tiene.

export const TOPE_POR_PERSONA = 5 * 1024 * 1024;
export const TOPE_POR_LECTURA = 1024 * 1024;
export const CADUCIDAD_MS = 30 * 86_400_000;

/** Las lecturas que valen la pena sin señal: la estructura, los tableros y lo que pide el formulario de captura. */
const GUARDADAS = new Set([
  "nucleo.estado_de_cuenta",
  "nucleo.listar_areas",
  "nucleo.hoy",
  "nucleo.leer_dia",
  "nucleo.estado_del_dia",
  "nucleo.semana",
  "nucleo.anio",
  "nucleo.listar_espacios",
  "nucleo.listar_tableros",
  "nucleo.ver_tablero",
  "nucleo.describir_coleccion",
  "nucleo.mis_invitaciones",
  "finanzas.ver_tablero_finanzas",
  "casa.ver_tablero_casa",
  "finanzas.resumen",
  "finanzas.ver_tandas",
  "finanzas.ver_cuentas_de_amigos",
  "finanzas.movimientos",
  "finanzas.cierre_de_mes",
  "finanzas.cierre_del_anio",
  "finanzas.que_tarjeta",
  "salud.resumen_salud",
  "salud.resumen_para_cita",
  "salud.resumen_medicinas",
  "salud.resumen_botiquin",
  "salud.propuesta_de_meta",
  "salud.ver_tablero_salud",
  "trabajo.resumen_trabajo",
  "trabajo.ver_tablero_trabajo",
  "casa.resumen_casa",
  "casa.lo_de_siempre",
  "proyectos.resumen_proyectos",
  "deseados.resumen_deseados",
  "deseados.valor_de_la_hora",
  "impuestos.resumen_impuestos",
  "auto.resumen_auto",
  "auto.ficha_auto",
  "auto.ver_tablero_auto",
]);

/** `leer_registros` solo en páginas chicas (cuentas, categorías, destinos de una relación): no se copian colecciones enteras. */
export function seGuarda(accion: string, entrada: unknown): boolean {
  if (GUARDADAS.has(accion)) return true;
  if (accion !== "nucleo.leer_registros") return false;
  const e = entrada as { limite?: number; siguiente?: unknown } | null;
  return !!e && typeof e.limite === "number" && e.limite <= 100 && e.siguiente == null;
}

/**
 * Las que se pintan al instante mientras llega la respuesta: solo las de mirar. Las que llenan un formulario
 * (campos, cuentas para elegir) esperan a la red, para no empezar a escribir sobre algo que ya cambió.
 */
export function sePintaAntes(accion: string, entrada: unknown): boolean {
  // «Tu día» depende de la fecha y la hora: lo guardado de ayer no se pinta como si fuera de hoy
  if (accion === "nucleo.leer_registros" || accion === "nucleo.describir_coleccion" || accion === "nucleo.leer_dia" || accion === "nucleo.estado_del_dia" || !GUARDADAS.has(accion)) return false;
  return !(entrada as { campos?: string[] } | null)?.campos?.includes("categorias_disponibles");
}

export interface Guardada {
  persona: string;
  accion: string;
  guardado: number;
  bytes: number;
  datos: unknown;
}

const clave = (persona: string, accion: string, entrada: unknown) => `${persona}|${accion}|${JSON.stringify(entrada ?? {})}`;

export async function guardarLectura(alm: Almacen, persona: string, accion: string, entrada: unknown, datos: unknown, ahora: number): Promise<boolean> {
  if (!seGuarda(accion, entrada)) return false;
  const bytes = new TextEncoder().encode(JSON.stringify(datos)).length;
  if (bytes > TOPE_POR_LECTURA) return false;
  await alm.poner("lecturas", clave(persona, accion, entrada), { persona, accion, guardado: ahora, bytes, datos } satisfies Guardada);
  return true;
}

export async function leerGuardada(alm: Almacen, persona: string, accion: string, entrada: unknown, ahora: number): Promise<{ datos: unknown; guardado: number } | undefined> {
  const k = clave(persona, accion, entrada);
  const g = await alm.ver<Guardada>("lecturas", k);
  if (!g || g.persona !== persona) return undefined;
  if (ahora - g.guardado > CADUCIDAD_MS) {
    await alm.quitar("lecturas", k);
    return undefined;
  }
  return { datos: g.datos, guardado: g.guardado };
}

/** Quita lo caducado y, si la persona pasa del tope, lo más viejo hasta que quepa. Devuelve cuántas quitó. */
export async function compactar(alm: Almacen, persona: string, ahora: number, tope = TOPE_POR_PERSONA): Promise<number> {
  const todas = await alm.todos<Guardada>("lecturas");
  let quitadas = 0;
  const vivas: { clave: string; valor: Guardada }[] = [];
  for (const t of todas) {
    if (t.valor.persona !== persona || ahora - t.valor.guardado > CADUCIDAD_MS) {
      await alm.quitar("lecturas", t.clave);
      quitadas++;
    } else vivas.push(t);
  }
  let total = vivas.reduce((n, t) => n + t.valor.bytes, 0);
  for (const t of vivas.sort((a, b) => a.valor.guardado - b.valor.guardado)) {
    if (total <= tope) break;
    await alm.quitar("lecturas", t.clave);
    total -= t.valor.bytes;
    quitadas++;
  }
  return quitadas;
}

/**
 * Si quien abre la aplicación no es quien guardó lo que hay, las lecturas y el detalle del último aviso tocado se borran (la cola se
 * conserva: es de su dueño). Devuelve true si cambió la persona: los avisos que quedaron en pantalla eran de la anterior.
 */
export async function soltarLecturasAjenas(alm: Almacen, persona: string): Promise<boolean> {
  const anterior = await alm.ver<string>("meta", "persona");
  if (anterior === persona) return false;
  await alm.vaciar("lecturas");
  await alm.vaciar("avisos");
  await alm.poner("meta", "persona", persona);
  return true;
}

/** «hace un momento», «hace 5 min», «hace 2 h», «hace 3 días». */
export function hace(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return "hace un momento";
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  return `hace ${d} ${d === 1 ? "día" : "días"}`;
}
