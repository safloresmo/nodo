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
  /** HH:MM en que empieza, si tiene hora (un turno, una cita): «Tu día» lo cuenta como parte del día y no como algo que elegir. */
  hora?: string;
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

/** Una línea del repaso de la semana. El dinero va en centavos para que la web pueda taparlo; lo demás ya viene dicho. */
export interface RenglonDeSemana {
  texto: string;
  valor?: string;
  /** Centavos de los últimos 7 días. */
  dinero?: number;
  /** Centavos de los 7 días anteriores, para decir cuánto más o menos. */
  antes?: number;
  /** Una línea que acompaña («2 más que la semana anterior»). Sin dinero: el dinero va en `dinero` y `antes`. */
  nota?: string;
  /** Dentro de la web; sin él, el área. */
  enlace?: string;
}

/** El dibujo de una lámina de «Tu año»: solo datos, la web lo pinta. El dinero va en centavos para que pueda taparlo. */
export type DibujoDeAnio =
  /** Doce columnas, una por mes (enero primero). `extra` es una segunda serie (lo que salió junto a lo que entró). */
  | { tipo: "tiras"; meses: number[]; extra?: number[]; dinero: boolean }
  /** Un cuadrito por día del año: "1" si hubo algo, "0" si no (365 o 366 caracteres). */
  | { tipo: "tejido"; dias: string }
  /** Una bandera por cosa lograda, con el mes en que ocurrió (1 a 12). */
  | { tipo: "banderas"; items: { nombre: string; mes: number }[] }
  /** La casa con sus cuartos: cuánto se hizo en cada uno. */
  | { tipo: "casita"; cuartos: { nombre: string; n: number }[] }
  /** Un camino que crece mes a mes: lo recorrido en cada mes. */
  | { tipo: "camino"; meses: number[] }
  /** Doce tarjetas de checador, una por mes, con las horas de cada uno. */
  | { tipo: "checador"; meses: number[] }
  /** Doce columnas de bolsas: una por cada compra del mes. */
  | { tipo: "bolsas"; meses: number[] };

/** Una lámina de «Tu año»: una frase grande y un dibujo hecho con los datos. Lo dicho en `frase` nunca lleva importes. */
export interface LaminaDeAnio {
  titulo: string;
  frase: string;
  /** La cifra grande: dinero en centavos (se puede tapar) o un valor ya dicho. */
  dinero?: number;
  valor?: string;
  nota?: string;
  dibujo: DibujoDeAnio;
  enlace?: string;
  /** Cuántos registros tuyos hubo en cada mes (enero primero): con ellos la portada junta el año de todas las áreas. */
  meses?: number[];
  /** El primer mes (0 a 11) con algo anotado en esta área: los anteriores no son ceros, es que aún no anotabas. */
  desde?: number;
}

/** Lo que un módulo cuenta de un año: cuántos registros propios suyos lo respaldan y, si hay algo que decir, su lámina. */
export interface AnioDeModulo {
  registros: number;
  lamina: LaminaDeAnio | null;
}

/** El año calendario como fechas AAAA-MM-DD. */
export const limitesDeAnio = (anio: number): { desde: string; hasta: string; dias: number } => ({
  desde: `${anio}-01-01`,
  hasta: `${anio}-12-31`,
  dias: (Date.UTC(anio + 1, 0, 1) - Date.UTC(anio, 0, 1)) / 86_400_000,
});

const CAMPO = /^[a-z_]+$/;

/**
 * Agrega en SQL una colección de un área, solo lo que creó `userId`, de un año entero. Devuelve por mes (índice 0 a 11) cuántos
 * registros hay y la suma de `suma` (una expresión sobre `r.data`, escrita por el módulo, nunca por la persona), y cuántos fueron en total.
 * Corre como la persona: la seguridad por filas ya recorta lo que no ve.
 */
export async function agregarPorMes(
  tx: Tx,
  o: { area: string; modulo: string; coleccion: string; fecha: string; anio: number; userId: string; suma?: string; donde?: string },
): Promise<{ n: number[]; suma: number[]; total: number }> {
  if (!CAMPO.test(o.fecha) || !CAMPO.test(o.coleccion)) throw new Error("campo inválido");
  const { desde, hasta } = limitesDeAnio(o.anio);
  const { rows } = await tx.query(
    `select substr(r.data->>'${o.fecha}', 6, 2)::int as mes, count(*)::int as n, coalesce(sum(${o.suma ?? "0"}), 0)::float8 as suma
       from records r join collections c on c.id = r.collection_id
      where r.area_id = $1 and c.area_id = $1 and c.owner_module = $2 and c.key = $3 and not r.archived and not c.archived
        and r.created_by = $4 and r.data->>'${o.fecha}' ~ '^\\d{4}-\\d{2}-\\d{2}$' and r.data->>'${o.fecha}' between $5 and $6 ${o.donde ? `and (${o.donde})` : ""}
      group by 1`,
    [o.area, o.modulo, o.coleccion, o.userId, desde, hasta],
  );
  const n = Array<number>(12).fill(0);
  const suma = Array<number>(12).fill(0);
  for (const r of rows) {
    n[r.mes - 1] = r.n;
    suma[r.mes - 1] = Number(r.suma);
  }
  return { n, suma, total: n.reduce((a, x) => a + x, 0) };
}

/** El primer mes del año (0 a 11) desde el que hay algo anotado: 0 si ya había registros de años anteriores; null si no hay nada de ese año. */
export async function primerMes(tx: Tx, o: { area: string; modulo: string; coleccion: string; fecha: string; anio: number; userId: string; donde?: string }): Promise<number | null> {
  if (!CAMPO.test(o.fecha) || !CAMPO.test(o.coleccion)) throw new Error("campo inválido");
  const { rows } = await tx.query(
    `select min(r.data->>'${o.fecha}') as primero
       from records r join collections c on c.id = r.collection_id
      where r.area_id = $1 and c.area_id = $1 and c.owner_module = $2 and c.key = $3 and not r.archived and not c.archived
        and r.created_by = $4 and r.data->>'${o.fecha}' ~ '^\\d{4}-\\d{2}-\\d{2}$' and r.data->>'${o.fecha}' <= $5 ${o.donde ? `and (${o.donde})` : ""}`,
    [o.area, o.modulo, o.coleccion, o.userId, `${o.anio}-12-31`],
  );
  const primero: string | null = rows[0]?.primero ?? null;
  if (!primero || primero.slice(0, 4) > String(o.anio)) return null;
  return primero.slice(0, 4) < String(o.anio) ? 0 : Number(primero.slice(5, 7)) - 1;
}

/** Los días del año con al menos un registro propio, como el texto de ceros y unos de un «tejido». */
export async function diasConRegistro(tx: Tx, o: { area: string; modulo: string; coleccion: string; fecha: string; anio: number; userId: string; donde?: string }): Promise<{ dias: string; con: number }> {
  if (!CAMPO.test(o.fecha) || !CAMPO.test(o.coleccion)) throw new Error("campo inválido");
  const { desde, hasta, dias } = limitesDeAnio(o.anio);
  const { rows } = await tx.query(
    `select distinct r.data->>'${o.fecha}' as dia
       from records r join collections c on c.id = r.collection_id
      where r.area_id = $1 and c.area_id = $1 and c.owner_module = $2 and c.key = $3 and not r.archived and not c.archived
        and r.created_by = $4 and r.data->>'${o.fecha}' ~ '^\\d{4}-\\d{2}-\\d{2}$' and r.data->>'${o.fecha}' between $5 and $6 ${o.donde ? `and (${o.donde})` : ""}`,
    [o.area, o.modulo, o.coleccion, o.userId, desde, hasta],
  );
  const marca = Array<string>(dias).fill("0");
  for (const r of rows) marca[Math.round((Date.parse(`${r.dia}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000)] = "1";
  return { dias: marca.join(""), con: rows.length };
}

/** Los últimos 7 días (hoy incluido) y los 7 anteriores, como fechas AAAA-MM-DD. */
export function ventanasDeSemana(hoy: string): { desde: string; hasta: string; antesDesde: string; antesHasta: string } {
  const mover = (n: number) => new Date(Date.parse(`${hoy}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  return { desde: mover(-6), hasta: hoy, antesDesde: mover(-13), antesHasta: mover(-7) };
}

/** «2 más que la semana anterior»; sin semana anterior con la que comparar, nada. */
export function contraLaAnterior(actual: number, antes: number | null | undefined): string | undefined {
  if (antes === null || antes === undefined) return undefined;
  const dif = actual - antes;
  return dif === 0 ? "Igual que la semana anterior" : `${Math.abs(dif)} ${dif > 0 ? "más" : "menos"} que la semana anterior`;
}

/** Lo que otras personas agregaron a un área en una ventana corta, ya dicho para un solo aviso. */
export interface Agregados {
  /** El `id` de uno de los `tipos` del módulo: si la persona lo apagó, no se avisa. */
  tipo: string;
  /** Lo que se ve con el teléfono bloqueado: solo la cuenta («Se agregaron 3 cosas al súper»), sin nombres. */
  titulo: string;
  /** Los nombres («leche, pan y huevo»): solo se ven con el teléfono bloqueado si la persona activó los nombres. */
  lista: string;
  /** Dentro de la web. */
  ruta: string;
}

/** Algo que pasó en un día y otro módulo puede mostrar sin copiarlo («Recuerdos»): un viaje en curso, un entrenamiento. */
export interface RenglonDelDia {
  /** AAAA-MM-DD. */
  dia: string;
  /** Ya dicho, sin dinero ni datos sensibles: «Oaxaca» o «Correr, 40 min». */
  texto: string;
  /** Dentro de la web; sin él, el área. */
  ir?: string;
}

/** Lo que cuesta al mes un cargo fijo o una suscripción, para que otro módulo («Ver y jugar») lo reparta sin copiarlo. */
export interface CargoMensual {
  /** Como lo nombró la persona: «Netflix». */
  nombre: string;
  /** Centavos al mes, en pesos. */
  mes: number;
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
  /**
   * Lo que OTRAS personas agregaron al área entre `desde` y `hasta` (la ventana de un aviso junto), sin lo que ya no sirve (comprado o
   * quitado) y sin lo de quien recibe el aviso (lo hecho con una llave cuenta como de su dueña). null si no queda nada que decir.
   * Corre como la persona que recibe: si no tiene acceso al área, no ve nada.
   */
  agregados?(ctx: { tx: Tx; userId: string; area: string; desde: Date; hasta: Date }): Promise<Agregados | null>;
  /** Hasta 4 renglones de los últimos 7 días (hoy incluido) de un área de este módulo, con los 7 anteriores para comparar. Sin dato, sin renglón. Solo lee. */
  semana?(ctx: ContextoAvisos): Promise<RenglonDeSemana[]>;
  /** Su lámina de «Tu año» para un año calendario: solo registros que creó la persona, agregados en SQL. Sin dato, sin lámina. Solo lee. */
  anio?(ctx: { tx: Tx; userId: string; area: string; anio: number; hoy: string }): Promise<AnioDeModulo>;
  /**
   * Lo que la persona hizo en un área de este módulo entre `desde` y `hasta` (AAAA-MM-DD, a lo más 62 días), para que «Recuerdos» lo
   * muestre solo leyendo. Solo registros que creó `userId`: en un espacio compartido, lo de otra persona no es suyo. Solo lee.
   */
  delDia?(ctx: { tx: Tx; userId: string; area: string; desde: string; hasta: string }): Promise<RenglonDelDia[]>;
  /** Los cargos fijos vigentes de un área de este módulo, en pesos y al mes, para repartirlos en otro módulo. Solo lee. */
  cargosMensuales?(ctx: { tx: Tx; area: string; hoy: string }): Promise<CargoMensual[]>;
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
  const usados = new Set([TIPO_RESUMEN.id, ...[...registrados].filter(([m]) => m !== modulo).flatMap(([, a]) => a.tipos.map((t) => t.id)), ...[...personales.values()].flatMap((a) => a.tipos.map((t) => t.id))]);
  for (const t of avisos.tipos) {
    if (!/^[a-z_]{1,30}$/.test(t.id)) throw new Error(`tipo de aviso inválido: ${t.id}`);
    if (usados.has(t.id)) throw new Error(`tipo de aviso repetido: ${t.id}`);
    usados.add(t.id);
  }
  registrados.set(modulo, avisos);
}

export const avisosRegistrados = (): [modulo: string, avisos: AvisosDeModulo][] => [...registrados];

/**
 * Avisos de lo que es de la persona y no de un área (sus documentos). Corren como la persona, una vez por resumen, y la seguridad por
 * filas hace que cada quien lea solo lo suyo. Lo que dicen no lleva datos del documento: un tipo y un plazo.
 */
export interface AvisosPersonales {
  /** Cómo se agrupa en «Hoy» y qué acento lleva (un módulo sin área). */
  modulo: string;
  nombre: string;
  tipos: TipoDeAviso[];
  hoy(ctx: { tx: Tx; userId: string; hoy: string; ahora?: Date; completo?: boolean }): Promise<Pendiente[]>;
  /** Su lámina de «Tu año» (lo de la persona que no cuelga de un área). Solo lee. */
  anio?(ctx: { tx: Tx; userId: string; anio: number; hoy: string }): Promise<AnioDeModulo>;
}

const personales = new Map<string, AvisosPersonales>();

export function registrarAvisosPersonales(id: string, avisos: AvisosPersonales): void {
  const usados = new Set([TIPO_RESUMEN.id, ...[...registrados.values()].flatMap((a) => a.tipos.map((t) => t.id)), ...[...personales].filter(([m]) => m !== id).flatMap(([, a]) => a.tipos.map((t) => t.id))]);
  for (const t of avisos.tipos) {
    if (!/^[a-z_]{1,30}$/.test(t.id)) throw new Error(`tipo de aviso inválido: ${t.id}`);
    if (usados.has(t.id)) throw new Error(`tipo de aviso repetido: ${t.id}`);
    usados.add(t.id);
  }
  personales.set(id, avisos);
}

export const avisosPersonalesRegistrados = (): [id: string, avisos: AvisosPersonales][] => [...personales];

/** Los tipos que la persona puede apagar: el resumen y los de cada módulo y de lo personal. */
export const tiposDeAviso = (): TipoDeAviso[] => [TIPO_RESUMEN, ...[...registrados.values()].flatMap((a) => a.tipos), ...[...personales.values()].flatMap((a) => a.tipos)];

export const MESES_DEL_ANIO = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"] as const;

/** El mes que destaca, para decirlo en una frase; -1 si solo hay un mes con algo: no hay con qué compararlo. */
export const mesQueDestaca = (v: number[]): number => (v.filter((x) => x > 0).length > 1 ? mesMayor(v) : -1);

/** El índice (0 a 11) del mayor valor, o -1 si todos son cero. */
export const mesMayor = (v: number[]): number => (Math.max(...v) > 0 ? v.indexOf(Math.max(...v)) : -1);
