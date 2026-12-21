import type { Tx } from "@nodo/db";

// El contrato para que un módulo aporte avisos: declara sus tipos y dice, para un área
// suya y un día, qué toca o vence. El núcleo arma el resumen de la mañana con lo de todos los módulos y lo manda;
// el módulo no sabe nada de dispositivos ni de horas. La misma lista sirve para «Hoy» en la web.

/** Un tipo de aviso que la persona puede apagar. `cosa` es cómo se cuenta («1 pago», «2 pagos»). */
export interface TipoDeAviso {
  id: string;
  nombre: string;
  cosa: readonly [singular: string, plural: string];
}

/** Algo que toca o vence en un día. */
export interface Pendiente {
  /** Estable entre llamadas (`finanzas:cuota:<id>:<fecha>`): dos áreas que lo vean no lo cuentan dos veces. */
  clave: string;
  /** El `id` de uno de los `tipos` del módulo. */
  tipo: string;
  /** AAAA-MM-DD en que toca o vence. Anterior a hoy es un atraso. */
  fecha: string;
  /** Qué es, sin cifras: «Luz». */
  texto: string;
  /** La cifra ya formateada («$120.50»). Solo se muestra si la persona activó los montos; nunca va en el título. */
  monto?: string;
  /** Destino dentro de la web para el resumen del Inicio; sin él, el área. */
  ir?: string;
  /** Sin ella se deduce de `fecha`: atrasado es «ahora», hoy es «hoy» y mañana es «pronto». Lo informativo no vence: «info». */
  urgencia?: "ahora" | "hoy" | "pronto" | "info";
  /** Una línea más que explica el texto («$300.00 más que el mes pasado»). */
  detalle?: string;
  /** Lo que el botón del renglón ejecuta con un solo toque, ya con su entrada. */
  accion?: { nombre: string; entrada: Record<string, unknown> };
}

export interface ContextoAvisos {
  /** Corre como la persona: solo ve lo que sus permisos le dejan ver. */
  tx: Tx;
  userId: string;
  area: string;
  /** El día de la persona, AAAA-MM-DD. */
  hoy: string;
  /** El reloj del momento; las pruebas lo fijan. */
  ahora?: Date;
  /** Solo el resumen del Inicio lo pide: además de lo que toca, lo que el área tiene que decir hoy (renglones «info»). El aviso push nunca. */
  completo?: boolean;
  /** La persona puede cambiar datos de esta área: sin ello, ningún renglón lleva botón. */
  escribe?: boolean;
}

export interface AvisosDeModulo {
  tipos: TipoDeAviso[];
  /**
   * Los tipos que también le llegan a quien solo comparte el área sin administrar su espacio (el turno de cada quien, lo que vence en
   * la casa). Los demás solo le llegan a quien administra el espacio del área: una cita o un cobro son de su dueña, y quien solo
   * lee un área ajena no los recibe en su pantalla bloqueada. Sin la lista, ninguno.
   */
  compartidos?: string[];
  /** Lo que toca o vence desde antes de hoy hasta mañana, en un área de este módulo. */
  hoy(ctx: ContextoAvisos): Promise<Pendiente[]>;
}

/** Los servicios de push de los navegadores: el servidor visitará la dirección de la suscripción, así que no puede ser cualquiera. */
const SERVICIOS_DE_PUSH = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;

/** true si `endpoint` es una dirección https de un servicio de push conocido, sin usuario ni puerto raro. */
export function servicioDePush(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
    return endpoint.length <= 700 && SERVICIOS_DE_PUSH.test(url.hostname);
  } catch {
    return false;
  }
}

/** El resumen de la mañana es del núcleo; apagarlo apaga todo lo demás. */
export const TIPO_RESUMEN: TipoDeAviso = { id: "resumen", nombre: "Resumen de la mañana", cosa: ["pendiente", "pendientes"] };

const registrados = new Map<string, AvisosDeModulo>();

/** Un módulo aporta sus avisos con `avisos` en `defineModule`; esto es lo que eso llama. Repetir el mismo módulo lo reemplaza. */
export function registrarAvisos(modulo: string, avisos: AvisosDeModulo): void {
  const usados = new Set([TIPO_RESUMEN.id, ...[...registrados].filter(([m]) => m !== modulo).flatMap(([, a]) => a.tipos.map((t) => t.id))]);
  for (const t of avisos.tipos) {
    if (!/^[a-z_]{1,30}$/.test(t.id)) throw new Error(`tipo de aviso inválido: ${t.id}`);
    if (usados.has(t.id)) throw new Error(`tipo de aviso repetido: ${t.id}`);
    usados.add(t.id);
  }
  registrados.set(modulo, avisos);
}

export const avisosRegistrados = (): [modulo: string, avisos: AvisosDeModulo][] => [...registrados];

/** Los tipos que la persona puede apagar: el resumen y los de cada módulo. */
export const tiposDeAviso = (): TipoDeAviso[] => [TIPO_RESUMEN, ...[...registrados.values()].flatMap((a) => a.tipos)];
