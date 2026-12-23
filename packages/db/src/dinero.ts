import { randomUUID } from "node:crypto";
import { DomainError, centsToPesos, normalizeConcept, pesosToCents } from "@nodo/core";
import { type Applied, applyChange } from "./changes.ts";
import type { Tx } from "./index.ts";

// El mismo gasto en su área y en Finanzas (docs/plan/conexiones.md). Vive junto a la puerta de escritura (`applyChange`, `undo`) para
// que valga por cualquier vía. Los módulos declaran cuáles de sus registros son dinero; aquí nadie conoce a ninguno por su nombre,
// salvo a Finanzas, que es el otro lado de toda conexión.

/** Cómo se lee un gasto en una colección de un área: en qué campo está cada cosa. */
export interface DineroDeColeccion {
  /** El campo del texto, o cómo se arma si no hay uno («Gasolina»); lo armado no se corrige desde Finanzas. */
  concepto: string | ((datos: Record<string, unknown>) => string);
  monto: string;
  fecha: string;
  /** El campo de la moneda; sin él, pesos. */
  moneda?: string;
  /** De quién es: el viaje, la mascota, el auto. Sin ella, el gasto es del área entera. */
  cosa?: { campo: string; coleccion: string; nombre: string };
  /** «De tu viaje a», «De»: lo que va antes del nombre de la cosa, o la frase entera si no hay cosa. */
  de: string;
  /** Con lo que se propone su categoría de Finanzas: palabras que se buscan en su nombre, por orden. */
  categorias: string[];
  /** El principio de la huella del movimiento; le sigue el id del registro. */
  huella: string;
  /** Lo que se dice en Finanzas en lugar del concepto, si la persona no pide el detalle. */
  neutro?: string;
  /** El campo de quien pagó: solo esa persona lo lleva a sus Finanzas. */
  quien?: string;
  /** El monto no se corrige desde Finanzas (un reparto debe sumar el total). */
  montoFijo?: true;
  /** El registro nuevo cuando el gasto nació en Finanzas y se dice «es de…». Sin ella, no se ofrece. */
  nuevo?(o: { cosa: string | null; concepto: string; monto: number; moneda: string; fecha: string; persona: string }): Record<string, unknown>;
}

const declarados = new Map<string, DineroDeColeccion>();
export function declararDinero(modulo: string, colecciones: Record<string, DineroDeColeccion>): void {
  for (const [clave, def] of Object.entries(colecciones)) declarados.set(`${modulo}.${clave}`, def);
}
export const dineroDe = (modulo: string | null | undefined, clave: string): DineroDeColeccion | undefined => declarados.get(`${modulo}.${clave}`);
export const coleccionesDeDinero = (): { modulo: string; clave: string; def: DineroDeColeccion }[] => [...declarados].map(([k, def]) => ({ modulo: k.slice(0, k.indexOf(".")), clave: k.slice(k.indexOf(".") + 1), def }));

/** Finanzas dice cómo se registra un cargo fijo (crea su movimiento y adelanta su fecha); devuelve el movimiento. */
type RegistrarCargo = (tx: Tx, o: { area: string; cargo: string; cuenta: string; categoria: string | null; monto: number; fecha: string; motivo: string; lote: string }) => Promise<string>;
let registrarCargo: RegistrarCargo | null = null;
export const declararCargos = (f: RegistrarCargo): void => void (registrarCargo = f);

export interface Gasto {
  concepto: string;
  /** Siempre positivo. */
  centavos: number;
  moneda: string;
  fecha: string;
}

/** El gasto que hay en un registro de un área, o null si todavía no es uno (sin monto, sin fecha). */
export function leerGasto(def: DineroDeColeccion, d: Record<string, unknown>): Gasto | null {
  const centavos = d[def.monto];
  const fecha = d[def.fecha];
  if (typeof centavos !== "number" || centavos <= 0 || typeof fecha !== "string" || !fecha) return null;
  const concepto = typeof def.concepto === "string" ? String(d[def.concepto] ?? "") : def.concepto(d);
  return { concepto, centavos, moneda: def.moneda ? String(d[def.moneda] ?? "MXN") : "MXN", fecha };
}

/** El gasto que hay en un movimiento de Finanzas; null si no es un gasto. */
export function leerMovimiento(d: Record<string, unknown>): Gasto | null {
  if ((d.clase !== "gasto" && d.clase !== "compra_meses") || typeof d.importe !== "number" || d.importe >= 0) return null;
  return { concepto: String(d.concepto ?? ""), centavos: -d.importe, moneda: String(d.moneda ?? "MXN"), fecha: String(d.fecha ?? "") };
}

/** Los dos lados no coinciden y nadie ha dicho que así está bien. */
export const seSepararon = (area: Gasto, movimiento: Gasto, vistos: { area: number; movimiento: number }): boolean =>
  !(area.moneda === movimiento.moneda && area.centavos === movimiento.centavos) && (area.centavos !== vistos.area || movimiento.centavos !== vistos.movimiento);

// ---------- lo que se pidió en esta transacción ----------

/** Dónde anotar el gasto en Finanzas. Lo que falta sale de lo que la persona prefiere en esa área. */
export interface DestinoDeGasto {
  area?: string | undefined;
  /** Su nombre o su id. */
  cuenta?: string | undefined;
  categoria?: string | null | undefined;
  detalle?: boolean | undefined;
  /** Lo que se cobró, en pesos de la cuenta: obligatorio si la cuenta es de otra moneda, o si solo se pagó una parte. */
  monto?: string | number | undefined;
  /** Un cargo fijo de Finanzas: registra ese en lugar de un gasto nuevo. */
  cargo?: string | undefined;
  /** Un movimiento que ya está: se conecta en lugar de anotar otro. */
  movimiento?: string | undefined;
}
export interface Conectado {
  registro: string;
  movimiento: string;
  area: string;
  area_nombre: string;
  cuenta_nombre: string;
  monto: string;
  moneda: string;
  /** Ya estaba en Finanzas: no se anotó otro. */
  ya_estaba: boolean;
}
interface Pedido {
  destino?: DestinoDeGasto | false | undefined;
  ligado?: "los_dos" | "solo_este" | undefined;
  llave: boolean;
  /** Centavos que la conexión movió en Finanzas y que piden la misma confirmación que allá. */
  movido: number;
  hechos: Conectado[];
}
const pedidos = new WeakMap<Tx, Pedido>();
const pedidoDe = (tx: Tx): Pedido => {
  const p = pedidos.get(tx) ?? { llave: false, movido: 0, hechos: [] };
  pedidos.set(tx, p);
  return p;
};
/** Lo que se pidió junto a la acción; vale solo para esta transacción (`withActor` lo olvida al empezar otra). */
export function pedirDinero(tx: Tx, p: Pick<Pedido, "destino" | "ligado" | "llave">): void {
  pedidos.set(tx, { ...p, movido: 0, hechos: [] });
}
export const olvidarDinero = (tx: Tx): boolean => pedidos.delete(tx);
export const dineroMovido = (tx: Tx): { movido: number; hechos: Conectado[] } => pedidoDe(tx);

// ---------- los dos lados ----------

const UMBRAL = 500_000;
// el motivo del otro lado no dice de dónde viene: quien lee solo esa área no se entera de la conexión
const RAZON = { alta: "gasto anotado", cambio: "gasto corregido", archivo: "gasto quitado", vuelta: "gasto devuelto" };

interface Enlace {
  id: string;
  otro: string;
  lado: "area" | "finanzas";
  finance_id: string;
}
interface Fila {
  id: string;
  data: Record<string, unknown>;
  version: number;
  archived: boolean;
  collection_id: string;
  area_id: string;
  key: string;
  module: string | null;
}

const esMovimiento = (modulo: string | null, clave: string) => modulo === "finanzas" && clave === "movimientos";
const lectorDe = (modulo: string | null, clave: string): ((d: Record<string, unknown>) => Gasto | null) | null => {
  if (esMovimiento(modulo, clave)) return leerMovimiento;
  const def = dineroDe(modulo, clave);
  return def ? (d) => leerGasto(def, d) : null;
};

/** Las conexiones de un gasto donde quien actúa puede escribir en los dos lados: con cualquier otra no hace ni dice nada. */
async function enlacesDe(tx: Tx, registro: string): Promise<Enlace[]> {
  const { rows } = await tx.query(
    `select id, finance_id, case when record_id = $1 then movement_id else record_id end as otro, case when record_id = $1 then 'area' else 'finanzas' end as lado
     from money_links where (record_id = $1 or movement_id = $1) and kind = 'gasto' and app.can(area_id, 'write') and app.can(finance_id, 'write') order by id`,
    [registro],
  );
  return rows;
}
const FILA = "select r.id, r.data, r.version, r.archived, r.collection_id, r.area_id, c.key, c.owner_module as module from records r join collections c on c.id = r.collection_id";
const filaDe = async (tx: Tx, id: string): Promise<Fila | null> => (await tx.query(`${FILA} where r.id = $1 for update of r`, [id])).rows[0] ?? null;
/** El movimiento y, si es una operación (a meses), todo lo suyo: la base no deja media operación viva. */
const conSuOperacion = async (tx: Tx, f: Fila): Promise<Fila[]> =>
  esMovimiento(f.module, f.key) && f.data.operacion
    ? (await tx.query(`${FILA} where r.area_id = $1 and c.owner_module = 'finanzas' and c.key in ('movimientos', 'cuotas') and r.data ->> 'operacion' = $2 for update of r`, [f.area_id, f.data.operacion])).rows
    : [f];

/** Escribe como el módulo dueño de esa colección: con llave, la base solo se lo deja a él (0016). Los permisos de las dos áreas ya se miraron. */
export async function comoModulo<T>(tx: Tx, modulo: string | null, f: () => Promise<T>): Promise<T> {
  const antes = (await tx.query("select coalesce(current_setting('nodo.module', true), '') as m")).rows[0].m as string;
  await tx.query("select set_config('nodo.module', $1, true)", [modulo ?? ""]);
  try {
    return await f();
  } finally {
    // si la transacción ya falló no hay nada que devolver
    await tx.query("select set_config('nodo.module', $1, true)", [antes]).catch(() => {});
  }
}

/** Lo intenta y, si las reglas del otro lado no lo dejan, no queda nada de ello: los dos lados se quedan separados y a la vista. */
async function siSePuede(tx: Tx, f: () => Promise<unknown>): Promise<boolean> {
  await tx.query("savepoint dinero");
  try {
    await f();
    await tx.query("release savepoint dinero");
    return true;
  } catch (error) {
    await tx.query("rollback to savepoint dinero");
    if (error instanceof DomainError) return false;
    throw error;
  }
}

const contar = (tx: Tx, centavos: number, creado = false) => {
  const p = pedidoDe(tx);
  if (creado || p.llave) p.movido += centavos;
};

/** Lo que `applyChange` hace después de escribir un registro que es dinero, en la misma transacción y con el mismo lote. */
export async function despuesDeCambiar(tx: Tx, o: { registro: string; area: string; modulo: string | null; clave: string; antes: Record<string, unknown> | null; despues: Record<string, unknown>; tipo: "create" | "update" | "archive" | "restore"; lote: string }): Promise<void> {
  const leer = lectorDe(o.modulo, o.clave)!;
  const antes = o.antes && leer(o.antes);
  const despues = leer(o.despues);
  if (o.tipo === "restore") return devolver(tx, o.registro, o.lote);
  if (o.tipo === "archive" || (antes && !despues)) return quitar(tx, o.registro, o.lote);
  const def = dineroDe(o.modulo, o.clave);
  if (antes && despues) await seguir(tx, o.registro, antes, despues, o.lote, def);
  if (def && despues) await conectar(tx, { registro: o.registro, area: o.area, def, gasto: despues, datos: o.despues, lote: o.lote, recien: !antes });
}

/** Si escribir este registro puede tocar el otro lado: entonces lleva lote, para deshacer los dos juntos. */
export async function tocaElOtroLado(tx: Tx, o: { registro: string | null; area: string; modulo: string | null; clave: string }): Promise<boolean> {
  if (!lectorDe(o.modulo, o.clave)) return false;
  if (o.registro && (await enlacesDe(tx, o.registro)).length) return true;
  return dineroDe(o.modulo, o.clave) !== undefined && (!!pedidoDe(tx).destino || (pedidoDe(tx).destino === undefined && (await preferencia(tx, o.area)).mode === "solo"));
}
export const esDinero = (modulo: string | null, clave: string): boolean => lectorDe(modulo, clave) !== null;

async function seguir(tx: Tx, registro: string, antes: Gasto, despues: Gasto, lote: string, propio?: DineroDeColeccion): Promise<void> {
  for (const e of await enlacesDe(tx, registro)) {
    const otro = await filaDe(tx, e.otro);
    if (!otro || otro.archived) continue;
    const suyo = lectorDe(otro.module, otro.key)?.(otro.data);
    if (!suyo) continue;
    const def = dineroDe(otro.module, otro.key);
    const campo = def ?? { concepto: "concepto", monto: "importe", fecha: "fecha" };
    // «Salud» en Finanzas es lo que se eligió decir: aunque el gasto se llame igual, su nombre no viaja
    const neutro = (def ?? propio)?.neutro;
    const aMeses = !!otro.data.meses;
    const parche: Record<string, unknown> = {};
    // cada campo sigue solo si antes decían lo mismo: lo que la persona hizo distinto a propósito no se pisa
    if (typeof campo.concepto === "string" && despues.concepto !== antes.concepto && suyo.concepto === antes.concepto && antes.concepto !== neutro) parche[campo.concepto] = despues.concepto;
    if (!aMeses && despues.fecha !== antes.fecha && suyo.fecha === antes.fecha) parche[campo.fecha] = despues.fecha;
    if (!aMeses && !def?.montoFijo && despues.centavos !== antes.centavos && despues.moneda === antes.moneda && suyo.centavos === antes.centavos && suyo.moneda === antes.moneda) parche[campo.monto] = def ? despues.centavos : -despues.centavos;
    // cambió de moneda: los montos que se habían dado por buenos ya no dicen nada
    if (despues.moneda !== antes.moneda) await tx.query("update money_links set seen_record = 0 where id = $1", [e.id]);
    if (!Object.keys(parche).length) continue;
    const siguio = await siSePuede(tx, () => comoModulo(tx, otro.module, () => applyChange(tx, { collectionId: otro.collection_id, recordId: otro.id, change: { kind: "update", patch: parche, version: otro.version }, reason: RAZON.cambio, unit: "centavos", batch: lote, soloEste: true })));
    if (siguio && campo.monto in parche) contar(tx, Math.max(antes.centavos, despues.centavos));
  }
}

/** Archivar un lado (o que deje de ser un gasto) pregunta por el otro. */
async function quitar(tx: Tx, registro: string, lote: string): Promise<void> {
  const { ligado } = pedidoDe(tx);
  if (ligado === "solo_este") return;
  for (const e of await enlacesDe(tx, registro)) {
    const otro = await filaDe(tx, e.otro);
    if (!otro || otro.archived) continue;
    const suyo = lectorDe(otro.module, otro.key)?.(otro.data);
    if (!suyo) continue;
    if (!ligado) {
      const area = (await tx.query("select name, module from areas where id = $1", [otro.area_id])).rows[0];
      throw new DomainError("invalido", `este gasto también está en «${area.name}»: repite la llamada con «ligado»: "los_dos" para quitarlo de los dos lados, o "solo_este" para dejarlo allá`, {
        ligado: { area: area.name, modulo: area.module, concepto: suyo.concepto, monto: centsToPesos(suyo.centavos), moneda: suyo.moneda },
      });
    }
    for (const f of await conSuOperacion(tx, otro)) {
      if (!f.archived) await comoModulo(tx, f.module, () => applyChange(tx, { collectionId: f.collection_id, recordId: f.id, change: { kind: "archive", version: f.version }, reason: RAZON.archivo, batch: lote, soloEste: true }));
    }
    contar(tx, suyo.centavos);
  }
}

/** Restaurar un lado devuelve el otro si se quitaron juntos. */
async function devolver(tx: Tx, registro: string, lote: string): Promise<void> {
  const ultimo = async (id: string) => (await tx.query("select batch from ledger where target_id = $1 and action = 'archive' order by id desc limit 1", [id])).rows[0]?.batch as string | undefined;
  const mio = await ultimo(registro);
  if (!mio) return;
  for (const e of await enlacesDe(tx, registro)) {
    const otro = await filaDe(tx, e.otro);
    if (!otro?.archived || (await ultimo(otro.id)) !== mio) continue;
    for (const f of await conSuOperacion(tx, otro)) {
      if (f.archived) await comoModulo(tx, f.module, () => applyChange(tx, { collectionId: f.collection_id, recordId: f.id, change: { kind: "restore", version: f.version }, reason: RAZON.vuelta, batch: lote, soloEste: true }));
    }
    contar(tx, Math.abs(Number(otro.data.importe ?? 0)));
  }
}

/** Los renglones del otro lado que se escribieron con este: `undo` los deshace juntos. */
export async function renglonesHermanos(tx: Tx, renglon: { id: string; registro: string; lote: string | null }): Promise<{ id: string; modulo: string | null }[]> {
  if (!renglon.lote) return [];
  const hermanos: { id: string; modulo: string | null }[] = [];
  for (const e of await enlacesDe(tx, renglon.registro)) {
    const { rows } = await tx.query(
      `select l.id, c.owner_module as modulo, r.data, l.before, l.after from ledger l join records r on r.id = l.target_id join collections c on c.id = r.collection_id
       where l.batch = $1 and l.undoes is null and l.id <> $2 and not exists (select 1 from ledger u where u.undoes = l.id)
         and (l.target_id = $3
              -- lo que se movió junto con ese movimiento: sus cuotas, o el cargo fijo que adelantó su fecha
              or (r.area_id = $4 and exists (select 1 from records m where m.id = $3 and m.data ->> 'operacion' is not null and (c.key = 'recurrentes' or r.data ->> 'operacion' = m.data ->> 'operacion')) and c.owner_module = 'finanzas'))
       order by l.id desc`,
      [renglon.lote, renglon.id, e.otro, e.finance_id],
    );
    for (const r of rows) hermanos.push({ id: r.id, modulo: r.modulo });
    if (rows.length) contar(tx, Math.max(0, ...rows.flatMap((r) => [r.before, r.after]).map((s) => Math.abs(Number(s?.data?.importe ?? s?.data?.monto ?? 0)))));
  }
  return hermanos;
}

// ---------- conectar ----------

interface Preferencia {
  mode: "solo" | "preguntar" | "no";
  finance_id: string | null;
  account_id: string | null;
  category_id: string | null;
  detail: boolean;
}
export async function preferencia(tx: Tx, area: string): Promise<Preferencia> {
  return (await tx.query("select mode, finance_id, account_id, category_id, detail from money_preferences where area_id = $1", [area])).rows[0] ?? { mode: "preguntar", finance_id: null, account_id: null, category_id: null, detail: false };
}

const CUENTAS = "select r.id, r.data, r.area_id from records r join collections c on c.id = r.collection_id where c.owner_module = 'finanzas' and c.key = $2 and r.area_id = $1 and not r.archived order by r.id";
const deFinanzas = async (tx: Tx, area: string, clave: "cuentas" | "categorias"): Promise<{ id: string; data: Record<string, unknown> }[]> => (await tx.query(CUENTAS, [area, clave])).rows;
/** Por su id o por su nombre exacto, sin importar mayúsculas ni acentos. */
const elegido = (lista: { id: string; data: Record<string, unknown> }[], texto: string) => lista.find((x) => x.id === texto) ?? lista.find((x) => normalizeConcept(String(x.data.nombre)) === normalizeConcept(texto));

/** Las cuentas de donde sale un gasto: no las de inversión ni las de retiro. */
export const daGastos = (cuenta: Record<string, unknown>): boolean => cuenta.clase !== "inversion" && cuenta.clase !== "retiro";
/** La categoría que se propone: la primera cuyo nombre trae alguna de las palabras, por su orden. */
export function categoriaPropuesta<T extends { nombre: string }>(categorias: T[], palabras: string[]): T | undefined {
  for (const p of palabras) {
    const c = categorias.find((x) => normalizeConcept(x.nombre).includes(normalizeConcept(p)));
    if (c) return c;
  }
  return undefined;
}

interface AConectar {
  registro: string;
  area: string;
  def: DineroDeColeccion;
  gasto: Gasto;
  datos: Record<string, unknown>;
  lote: string;
  /** Acaba de volverse un gasto: solo entonces cuenta «anotar solo». */
  recien: boolean;
}

/** Anota el gasto en Finanzas, o conecta el movimiento que ya estaba, si se pidió o si la persona lo dejó en «anotar solo». */
export async function conectar(tx: Tx, o: AConectar): Promise<void> {
  const pedido = pedidoDe(tx);
  if (pedido.destino === false) return;
  const pref = await preferencia(tx, o.area);
  if (pedido.destino) return anotar(tx, o, pedido.destino, pref, false);
  if (!o.recien || pref.mode !== "solo" || !pref.finance_id || !pref.account_id || o.gasto.centavos >= UMBRAL) return;
  // solo: si algo no cuadra (otra moneda, una cuenta archivada, sin permiso) el gasto se guarda igual y queda por anotar
  const hechos = pedido.hechos.length;
  const { movido } = pedido;
  if (!(await siSePuede(tx, () => anotar(tx, o, {}, pref, true)))) {
    pedido.hechos.length = hechos;
    pedido.movido = movido;
  }
}

async function anotar(tx: Tx, o: AConectar, d: DestinoDeGasto, pref: Preferencia, solo: boolean): Promise<void> {
  const no = (mensaje: string, detalle?: unknown) => new DomainError("invalido", mensaje, detalle);
  const finanzas = d.area ?? pref.finance_id ?? (await unicaDeFinanzas(tx));
  if (!finanzas) throw no("di en qué área de Finanzas se anota («area»)");
  const fin = (await tx.query("select id, name, app.can(id, 'write') as ok from areas where id = $1 and module = 'finanzas' and not archived", [finanzas])).rows[0];
  if (!fin) throw new DomainError("no_existe", "esa área de Finanzas no existe o no la puedes ver");
  if (!fin.ok) throw new DomainError("sin_permiso", "no puedes anotar en esa área de Finanzas");
  if (!(await tx.query("select app.can($1, 'write') as ok", [o.area])).rows[0].ok) throw new DomainError("sin_permiso", "no tienes permiso para escribir en esta área");
  const yo = (await tx.query("select app.user_id() as id")).rows[0].id as string;
  if (o.def.quien && o.datos[o.def.quien] !== yo) throw no("este gasto lo pagó otra persona: en tus Finanzas solo va lo que salió de tus cuentas");

  // lo que ya está no se anota otra vez, y una conexión con un movimiento que se quitó deja su lugar
  const previos = (await tx.query("select l.id, l.finance_id, l.movement_id, m.archived, m.data, a.name from money_links l join records m on m.id = l.movement_id join areas a on a.id = l.finance_id where l.record_id = $1 and l.kind = 'gasto'", [o.registro])).rows;
  const cuentas = await deFinanzas(tx, fin.id, "cuentas");
  const dice = (movimiento: string, datos: Record<string, unknown>, ya: boolean) =>
    void pedidoDe(tx).hechos.push({ registro: o.registro, movimiento, area: fin.id, area_nombre: fin.name, cuenta_nombre: String(cuentas.find((c) => c.id === datos.cuenta)?.data.nombre ?? ""), monto: centsToPesos(Math.abs(Number(datos.importe))), moneda: String(datos.moneda), ya_estaba: ya });
  for (const p of previos) {
    if (p.archived) await tx.query("delete from money_links where id = $1", [p.id]);
    else if (p.finance_id === fin.id) return dice(p.movement_id, p.data, true);
    else throw no(`ese gasto ya está anotado en «${p.name}»`);
  }

  const huella = o.def.huella + o.registro;
  let movimiento = d.movimiento
    ? (await tx.query(`${FILA} where r.id = $1 and r.area_id = $2 and c.owner_module = 'finanzas' and c.key = 'movimientos' and not r.archived`, [d.movimiento, fin.id])).rows[0]
    : (await tx.query(`${FILA} where r.fingerprint = $1 and r.area_id = $2 and c.owner_module = 'finanzas' and c.key = 'movimientos' and not r.archived`, [huella, fin.id])).rows[0];
  if (d.movimiento && !movimiento) throw new DomainError("no_existe", "ese movimiento no existe en esa área de Finanzas, o está archivado");
  if (movimiento) {
    const suyo = leerMovimiento(movimiento.data);
    if (!suyo) throw no("ese movimiento no es un gasto");
    // si lo eligió la persona, los montos que vio son los buenos; si apareció por su huella y no coinciden, se le enseña
    await enlazar(tx, o.registro, movimiento.id, "gasto", d.movimiento || suyo.centavos === o.gasto.centavos ? o.gasto.centavos : 0, suyo.centavos);
    return dice(movimiento.id, movimiento.data, true);
  }

  const cuenta = elegido(cuentas, d.cuenta ?? pref.account_id ?? "");
  if (!cuenta) throw no(d.cuenta ? "no encuentro esa cuenta en Finanzas" : "di de qué cuenta salió («cuenta»)");
  if (!daGastos(cuenta.data)) throw no(`de «${cuenta.data.nombre}» no salen gastos: elige otra cuenta`);
  let centavos = o.gasto.centavos;
  if (d.monto !== undefined) {
    centavos = pesosToCents(d.monto) ?? 0;
    if (centavos <= 0) throw no("lo que se cobró va en pesos y debe ser mayor que cero");
  } else if (cuenta.data.moneda !== o.gasto.moneda) throw no(`el gasto está en ${o.gasto.moneda} y «${cuenta.data.nombre}» en ${cuenta.data.moneda}: di cuánto te cobraron en ${cuenta.data.moneda} («monto»)`, { otra_moneda: cuenta.data.moneda });
  const categorias = await deFinanzas(tx, fin.id, "categorias");
  let categoria: string | null = null;
  if (d.categoria) {
    categoria = elegido(categorias, d.categoria)?.id ?? null;
    if (!categoria) throw no("no encuentro esa categoría en Finanzas");
  } else if (d.categoria === undefined) {
    categoria = (categorias.find((c) => c.id === pref.category_id) ?? categoriaPropuesta(categorias.map((c) => ({ id: c.id, nombre: String(c.data.nombre), oculta: c.data.oculta, tipo: c.data.tipo })).filter((c) => !c.oculta && c.tipo !== "ingreso"), o.def.categorias))?.id ?? null;
  }
  const concepto = o.def.neutro && !(d.detalle ?? pref.detail) ? o.def.neutro : o.gasto.concepto;

  if (d.cargo) {
    if (!registrarCargo) throw no("Finanzas no está disponible");
    const id = await comoModulo(tx, "finanzas", () => registrarCargo!(tx, { area: fin.id, cargo: d.cargo!, cuenta: cuenta.id, categoria, monto: centavos, fecha: o.gasto.fecha, motivo: RAZON.alta, lote: o.lote }));
    movimiento = await filaDe(tx, id);
  } else {
    const coleccion = (await tx.query("select id from collections where area_id = $1 and owner_module = 'finanzas' and key = 'movimientos' and not archived", [fin.id])).rows[0].id;
    const datos = { fecha: o.gasto.fecha, cuenta: cuenta.id, importe: -centavos, moneda: cuenta.data.moneda, concepto, clase: "gasto", categoria, operacion: null, meses: null, tipo_cambio: null, etiqueta: null, origen: "manual", nota: null };
    const alta: Applied = await comoModulo(tx, "finanzas", () => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: datos }, reason: RAZON.alta, unit: "centavos", fingerprint: huella, batch: o.lote, soloEste: true }));
    movimiento = { id: alta.recordId, data: alta.record.data };
  }
  await enlazar(tx, o.registro, movimiento.id, "gasto", o.gasto.centavos, centavos);
  contar(tx, centavos, true);
  dice(movimiento.id, movimiento.data, false);
  // la cuenta de esta vez es la habitual de la próxima; en «anotar solo» se elige aparte, y una llave no decide por la persona
  if (!solo && !pedidoDe(tx).llave && pref.mode !== "solo") {
    await tx.query(
      `insert into money_preferences (user_id, area_id, finance_id, account_id, category_id) values (app.user_id(), $1, $2, $3, $4)
       on conflict (user_id, area_id) do update set finance_id = $2, account_id = $3, category_id = $4, updated_at = now()`,
      [o.area, fin.id, cuenta.id, categoria],
    );
  }
}

const unicaDeFinanzas = async (tx: Tx): Promise<string | null> => {
  const { rows } = await tx.query("select id from areas where module = 'finanzas' and not archived and app.can(id, 'write') limit 2");
  return rows.length === 1 ? rows[0].id : null;
};

/** Une un registro con un movimiento. La base pone las dos áreas y exige escribir en ambas. */
export async function enlazar(tx: Tx, registro: string, movimiento: string, tipo: "gasto" | "reembolso", vistoArea: number, vistoMovimiento: number): Promise<string> {
  // el movimiento pudo estar conectado con algo que ya se quitó de su área
  await tx.query("delete from money_links l using records r where l.movement_id = $1 and r.id = l.record_id and r.archived", [movimiento]);
  const { rows } = await tx.query("insert into money_links (record_id, movement_id, kind, seen_record, seen_movement, area_id, finance_id) values ($1, $2, $3, $4, $5, null, null) on conflict do nothing returning id", [registro, movimiento, tipo, vistoArea, vistoMovimiento]);
  if (!rows[0]) throw new DomainError("invalido", "ese movimiento no se puede conectar con este gasto");
  return rows[0].id;
}

/** El registro del área que nace de un movimiento de Finanzas («es de…»), ya conectado. */
export async function crearDesdeMovimiento(tx: Tx, o: { movimiento: string; area: string; modulo: string; clave: string; cosa: string | null; lote?: string }): Promise<{ registro: string; lote: string }> {
  const def = dineroDe(o.modulo, o.clave);
  const m = await filaDe(tx, o.movimiento);
  const suyo = m && !m.archived && esMovimiento(m.module, m.key) ? leerMovimiento(m.data) : null;
  if (!def?.nuevo || !suyo) throw new DomainError("invalido", "eso no se puede decir de este movimiento");
  const coleccion = (await tx.query("select id from collections where area_id = $1 and owner_module = $2 and key = $3 and not archived", [o.area, o.modulo, o.clave])).rows[0]?.id;
  if (!coleccion) throw new DomainError("invalido", "esa área todavía no guarda estos gastos: quien la administra la pone al día");
  const persona = (await tx.query("select app.user_id() as id")).rows[0].id as string;
  const lote = o.lote ?? randomUUID();
  const alta = await comoModulo(tx, o.modulo, () => applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: def.nuevo!({ cosa: o.cosa, concepto: suyo.concepto, monto: suyo.centavos, moneda: suyo.moneda, fecha: suyo.fecha, persona }) }, reason: RAZON.alta, unit: "centavos", batch: lote, soloEste: true }));
  await enlazar(tx, alta.recordId, o.movimiento, "gasto", suyo.centavos, suyo.centavos);
  return { registro: alta.recordId, lote };
}

/** Lleva a Finanzas (o conecta con lo que ya está allá) un gasto que ya estaba en su área. */
export async function conectarRegistro(tx: Tx, registro: string, destino: DestinoDeGasto): Promise<{ hecho: Conectado; lote: string }> {
  const f = await filaDe(tx, registro);
  const def = f && !f.archived ? dineroDe(f.module, f.key) : undefined;
  const gasto = def && leerGasto(def, f!.data);
  if (!gasto) throw new DomainError("no_existe", "ese gasto no existe, está archivado o todavía no dice cuánto fue");
  const lote = randomUUID();
  await anotar(tx, { registro, area: f!.area_id, def: def!, gasto, datos: f!.data, lote, recien: false }, destino, await preferencia(tx, f!.area_id), false);
  return { hecho: pedidoDe(tx).hechos.at(-1)!, lote };
}

/** Cuando los dos lados se separaron: el monto de uno pasa al otro, o los dos se dan por buenos como están. */
export async function igualar(tx: Tx, conexion: string, usar: "area" | "finanzas" | "asi", motivo: string): Promise<{ lote: string | null }> {
  const e = (await tx.query("select record_id, movement_id from money_links where id = $1 and kind = 'gasto' and app.can(area_id, 'write') and app.can(finance_id, 'write') for update", [conexion])).rows[0];
  const [r, m] = e ? [await filaDe(tx, e.record_id), await filaDe(tx, e.movement_id)] : [null, null];
  const def = r ? dineroDe(r.module, r.key) : undefined;
  const area = def && leerGasto(def, r!.data);
  const mov = m && leerMovimiento(m.data);
  if (!area || !mov || r!.archived || m!.archived) throw new DomainError("no_existe", "esa conexión no existe o uno de sus lados ya no está");
  const dejar = (a: number, b: number) => tx.query("update money_links set seen_record = $2, seen_movement = $3 where id = $1", [conexion, a, b]);
  if (usar === "asi") {
    await dejar(area.centavos, mov.centavos);
    return { lote: null };
  }
  if (area.moneda !== mov.moneda) throw new DomainError("invalido", "están en monedas distintas: corrige en Finanzas lo que te cobraron, o déjalo así");
  if (usar === "area" && m!.data.meses) throw new DomainError("invalido", "es una compra a meses y sus cuotas suman lo que dice Finanzas: corrige el monto en el área, o déjalo así");
  if (usar === "finanzas" && def!.montoFijo) throw new DomainError("invalido", "este gasto se reparte entre varias personas: su monto se corrige en su área, con el reparto");
  const lote = randomUUID();
  const [f, parche] = usar === "area" ? [m!, { importe: -area.centavos }] : [r!, { [def!.monto]: mov.centavos }];
  await comoModulo(tx, f.module, () => applyChange(tx, { collectionId: f.collection_id, recordId: f.id, change: { kind: "update", patch: parche, version: f.version }, reason: motivo, unit: "centavos", batch: lote, soloEste: true }));
  contar(tx, Math.max(area.centavos, mov.centavos));
  const queda = usar === "area" ? area.centavos : mov.centavos;
  await dejar(queda, queda);
  return { lote };
}

/** De dónde viene cada movimiento («De tu viaje a Lago Azul»), solo de lo que quien pide puede leer. */
export interface Origen {
  conexion: string;
  tipo: "gasto" | "reembolso";
  registro: string;
  area: string;
  area_nombre: string;
  modulo: string;
  clave: string;
  cosa: string | null;
  cosa_nombre: string | null;
  frase: string;
}
export async function origenesDe(tx: Tx, movimientos: string[]): Promise<Map<string, Origen>> {
  const mapa = new Map<string, Origen>();
  if (!movimientos.length) return mapa;
  const { rows } = await tx.query(
    `select l.id, l.kind, l.movement_id, r.id as registro, r.data, c.key, a.id as area, a.name, a.module from money_links l
     join records r on r.id = l.record_id join collections c on c.id = r.collection_id join areas a on a.id = l.area_id
     where l.movement_id = any($1::uuid[]) and not r.archived`,
    [movimientos],
  );
  const cosas = rows.flatMap((x) => { const def = dineroDe(x.module, x.key); return def?.cosa && typeof x.data[def.cosa.campo] === "string" ? [x.data[def.cosa.campo] as string] : []; });
  const nombres = new Map<string, Record<string, unknown>>((cosas.length ? (await tx.query("select id, data from records where id = any($1::uuid[])", [cosas])).rows : []).map((x) => [x.id, x.data]));
  for (const x of rows) {
    const def = dineroDe(x.module, x.key);
    if (!def) continue;
    const cosa = def.cosa ? (x.data[def.cosa.campo] as string | undefined) ?? null : null;
    const nombre = cosa ? String(nombres.get(cosa)?.[def.cosa!.nombre] ?? "") || null : null;
    mapa.set(x.movement_id, { conexion: x.id, tipo: x.kind, registro: x.registro, area: x.area, area_nombre: x.name, modulo: x.module, clave: x.key, cosa, cosa_nombre: nombre, frase: nombre ? `${def.de} ${nombre}` : def.cosa ? `De ${x.name}` : def.de });
  }
  return mapa;
}
