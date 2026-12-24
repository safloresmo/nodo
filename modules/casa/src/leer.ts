import { DomainError, normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import type { Ausencia, Existencia, Hecho, Persona, Quehacer, Vencimiento } from "./calculos.ts";
import { type Servicio, esServicio } from "./energia-calculos.ts";
import { CLAVES } from "./esquema.ts";

// Leer lo vivo de un área de Casa. Todo pasa por la transacción de quien llama: la seguridad por filas decide qué se ve,
// y quién tiene acceso al área lo dice la base (app.area_people), no una tabla de este módulo.

export interface Reg<T> {
  id: string;
  version: number;
  d: T;
  /** Quién lo creó (el id de la persona), lo que dice quién lo pidió. */
  por: string;
  creado: string;
}
export interface Producto {
  cosa: string;
  cantidad: string | null;
  lugar: string | null;
  comprado: boolean;
  comprado_por: string | null;
  comprado_el: string | null;
  nota: string | null;
  /** Centavos; el total del renglón. */
  precio: number | null;
  /** Cuánto se sumó a la despensa al comprarlo, para restarlo si se devuelve. */
  en_despensa: number | null;
  imagen: string | null;
  foto_buscada: boolean;
}
export interface Gasto {
  fecha: string;
  concepto: string;
  monto: number;
  moneda: string;
  pago: string;
  nota: string | null;
}
export interface Parte {
  gasto: string;
  persona: string;
  monto: number;
  moneda: string;
}
export interface Liquidacion {
  fecha: string;
  de: string;
  a: string;
  monto: number;
  moneda: string;
  nota: string | null;
}
export interface Nota {
  clase: string;
  texto: string;
  vence: string | null;
}

export interface Platillo {
  fecha: string;
  momento: string;
  nombre: string;
  receta: string | null;
  porciones: number | null;
}

export interface Datos {
  area: string;
  colecciones: Record<string, string>;
  super: Reg<Producto>[];
  /** Lo que se compró y ya se vació de la lista: solo para saber qué se compra seguido y a qué precio. */
  superArchivados: { id: string; version: number; cosa: string; precio: number | null; comprado_el: string | null; imagen: string | null; foto_buscada: boolean }[];
  /** ¿El área ya tiene el campo «precio» en el súper? Las anteriores lo ganan con «actualizar_casa». */
  conPrecio: boolean;
  /** ¿El súper ya guarda lo que se sumó a la despensa? */
  conSumado: boolean;
  /** ¿El súper ya tiene el campo «imagen»? */
  conFoto: boolean;
  /** Los lugares del súper tal como están en el esquema, si la persona puede cambiarlos y la versión de la colección. */
  lugares: string[];
  lugaresPropios: boolean;
  versionSuper: number;
  /** ¿Los vencimientos ya guardan pagos (campo «pago»)? */
  conPagos: boolean;
  /** ¿Los pagos ya guardan el servicio y su consumo (luz, agua, gas)? Las Casas anteriores lo ganan con «actualizar_casa». */
  conEnergia: boolean;
  /** ¿Los vencimientos ya guardan la compra y los meses de garantía? */
  conGarantias: boolean;
  /** ¿El área tiene la colección «menu»? Las Casas anteriores la ganan con «actualizar_casa». */
  conMenu: boolean;
  menu: Reg<Platillo>[];
  /** ¿Los quehaceres ya guardan el cuarto? Las Casas anteriores lo ganan con «actualizar_casa». */
  conCuarto: boolean;
  quehaceres: Reg<Quehacer & { responsable_texto: string | null; ultimo_por: string | null; cuarto: string | null }>[];
  vencimientos: Reg<Vencimiento>[];
  despensa: Reg<Existencia>[];
  gastos: Reg<Gasto>[];
  partes: Reg<Parte>[];
  liquidaciones: Reg<Liquidacion>[];
  hechos: Reg<Hecho & { para: string | null }>[];
  ausencias: Reg<Ausencia & { motivo: string | null }>[];
  /** Lo que se pagó cada vez, del más viejo al más nuevo. Las Casas anteriores lo guardan desde que se ponen al día. */
  pagos: Reg<{ concepto: string; fecha: string; monto: number; moneda: string; vencimiento: string | null; servicio: Servicio | null; consumo: number | null; unidad: string | null }>[];
  notas: Reg<Nota>[];
  /** Quién tiene acceso al área hoy. */
  personas: Persona[];
  miembros: Reg<{ persona: string | null; apodo: string | null; nombre_anotado: string | null }>[];
  /** El nombre de cada persona que aparece en los datos, aunque ya no esté. */
  nombres: Map<string, string>;
  /** Las filas de las plantas, tal como salieron de la lectura: quien las arma no repite la consulta. */
  filasDePlantas: { id: string; collection_id: string; version: number; data: Record<string, unknown>; created_at: Date }[];
}

/** Las colecciones del módulo en un área, por clave. Sin ellas, el área no es de Casa (o falta convertirla). */
export async function coleccionesDe(tx: Tx, area: string): Promise<Record<string, string>> {
  const { rows } = await tx.query("select key, id from collections where area_id = $1 and (owner_module = 'casa' or key = 'notas') and not archived", [area]);
  const mapa = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
  if (!CLAVES.every((k) => mapa[k])) throw new DomainError("invalido", "esa área no es del módulo Casa: si es un área de Casa de la plantilla, quien la administra puede activarlo con «convertir_area»", { convertir: true });
  return mapa;
}

const lista = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const t = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const FECHA = (v: unknown): string => (typeof v === "string" ? v : "");

/** Todo lo vivo del área. Una casa tiene unas decenas de registros; sumar en cada lectura no cuesta. */
export async function leer(tx: Tx, area: string): Promise<Datos> {
  const colecciones = await coleccionesDe(tx, area);
  const { rows } = await tx.query("select id, collection_id, version, data, created_by, created_at from records where area_id = $1 and not archived and collection_id = any($2::uuid[]) order by id", [area, Object.values(colecciones)]);
  const clave = new Map(Object.entries(colecciones).map(([k, id]) => [id, k]));
  const datos: Datos = { filasDePlantas: rows.filter((r) => /plantas$/.test(clave.get(r.collection_id) ?? "")), area, colecciones, super: [], superArchivados: [], conPrecio: false, conSumado: false, conFoto: false, lugares: [], lugaresPropios: false, versionSuper: 0, conPagos: false, conEnergia: false, conGarantias: false, conMenu: Boolean(colecciones.menu), menu: [], conCuarto: false, quehaceres: [], vencimientos: [], despensa: [], gastos: [], partes: [], liquidaciones: [], hechos: [], ausencias: [], pagos: [], notas: [], personas: [], miembros: [], nombres: new Map() };
  const campos = (await tx.query("select schema->'campos' ? 'precio' as precio, schema->'campos' ? 'en_despensa' as sumado, schema->'campos' ? 'imagen' as foto, schema->'campos'->'lugar'->'opciones' as lugares, coalesce((schema->'campos'->'lugar'->>'opciones_propias')::boolean, false) as propios, version from collections where id = $1", [colecciones.super])).rows[0];
  datos.conPrecio = campos?.precio === true;
  datos.conSumado = campos?.sumado === true;
  datos.conFoto = campos?.foto === true;
  datos.lugares = lista(campos?.lugares);
  datos.lugaresPropios = campos?.propios === true;
  datos.versionSuper = campos?.version ?? 0;
  const { rows: viejos } = await tx.query("select id, version, data from records where collection_id = $1 and archived order by created_at desc limit 500", [colecciones.super]);
  datos.superArchivados = viejos.filter((r) => r.data?.comprado === true).map((r) => ({ id: r.id as string, version: r.version as number, cosa: String(r.data.cosa ?? ""), precio: n(r.data.precio), comprado_el: t(r.data.comprado_el), imagen: t(r.data.imagen), foto_buscada: r.data.foto_buscada === true }));
  const venc = (await tx.query("select v.schema->'campos' ? 'pago' as pagos, v.schema->'campos' ? 'compra_el' as garantias, (select q.schema->'campos' ? 'cuarto' from collections q where q.id = $2) as cuarto, v.schema->'campos' ? 'servicio' and coalesce((select p.schema->'campos' ? 'consumo' from collections p where p.id = $3), false) as energia from collections v where v.id = $1", [colecciones.vencimientos, colecciones.quehaceres, colecciones.pagos_hechos ?? null])).rows[0];
  datos.conEnergia = venc?.energia === true;
  datos.conPagos = venc?.pagos === true;
  datos.conCuarto = venc?.cuarto === true;
  datos.conGarantias = venc?.garantias === true;
  const vistos = new Set<string>();
  const ver = (id: string | null | undefined) => id && vistos.add(id);
  for (const r of rows) {
    const d = r.data as Record<string, unknown>;
    const reg = <T>(x: T): Reg<T> => ({ id: r.id, version: r.version, d: x, por: r.created_by, creado: r.created_at.toISOString() });
    ver(r.created_by);
    switch (clave.get(r.collection_id)) {
      case "miembros":
        ver(t(d.persona));
        datos.miembros.push(reg({ persona: t(d.persona), apodo: t(d.apodo), nombre_anotado: t(d.nombre) }));
        break;
      case "super":
        ver(t(d.comprado_por));
        datos.super.push(reg({ cosa: String(d.cosa ?? ""), cantidad: t(d.cantidad), lugar: t(d.lugar), comprado: d.comprado === true, comprado_por: t(d.comprado_por), comprado_el: t(d.comprado_el), nota: t(d.nota), precio: n(d.precio), en_despensa: n(d.en_despensa), imagen: t(d.imagen), foto_buscada: d.foto_buscada === true }));
        break;
      case "quehaceres":
        lista(d.rotacion).forEach(ver);
        ver(t(d.responsable_id));
        datos.quehaceres.push(reg({ id: r.id, tarea: String(d.tarea ?? ""), cada_dias: n(d.cada_dias), proxima: t(d.proxima), hecho: d.hecho === true, pausada: d.pausada === true, responsable_id: t(d.responsable_id), rotacion: lista(d.rotacion), ultima_vez: t(d.ultima_vez), ultimo_por: t(d.ultimo_por), responsable_texto: t(d.responsable), cuarto: t(d.cuarto) }));
        break;
      case "vencimientos":
        datos.vencimientos.push(reg({ id: r.id, concepto: String(d.concepto ?? ""), fecha: FECHA(d.fecha), tipo: t(d.tipo), costo: n(d.costo), hecho: d.hecho === true, cada_meses: n(d.cada_meses), aviso_dias: n(d.aviso_dias), pago: d.pago === true, ultimo_pago: n(d.ultimo_pago), pago_anterior: n(d.pago_anterior), compra_el: t(d.compra_el), garantia_meses: n(d.garantia_meses), servicio: esServicio(d.servicio) ? d.servicio : null, unidad: t(d.unidad) }));
        break;
      case "despensa":
        datos.despensa.push(reg({ id: r.id, producto: String(d.producto ?? ""), cantidad: n(d.cantidad), minimo: n(d.minimo), lugar: t(d.lugar), caduca: t(d.caduca) }));
        break;
      case "gastos":
        ver(t(d.pago));
        datos.gastos.push(reg({ fecha: FECHA(d.fecha), concepto: String(d.concepto ?? ""), monto: n(d.monto) ?? 0, moneda: String(d.moneda ?? "MXN"), pago: String(d.pago ?? ""), nota: t(d.nota) }));
        break;
      case "partes":
        ver(t(d.persona));
        datos.partes.push(reg({ gasto: String(d.gasto ?? ""), persona: String(d.persona ?? ""), monto: n(d.monto) ?? 0, moneda: String(d.moneda ?? "MXN") }));
        break;
      case "liquidaciones":
        ver(t(d.de));
        ver(t(d.a));
        datos.liquidaciones.push(reg({ fecha: FECHA(d.fecha), de: String(d.de ?? ""), a: String(d.a ?? ""), monto: n(d.monto) ?? 0, moneda: String(d.moneda ?? "MXN"), nota: t(d.nota) }));
        break;
      case "hechos":
        ver(t(d.persona));
        datos.hechos.push(reg({ quehacer: String(d.quehacer ?? ""), persona: String(d.persona ?? ""), fecha: FECHA(d.fecha), para: t(d.para) }));
        break;
      case "ausencias":
        ver(t(d.persona));
        datos.ausencias.push(reg({ persona: String(d.persona ?? ""), desde: FECHA(d.desde), hasta: FECHA(d.hasta), motivo: t(d.motivo) }));
        break;
      case "pagos_hechos":
        datos.pagos.push(reg({ concepto: String(d.concepto ?? ""), fecha: FECHA(d.fecha), monto: n(d.monto) ?? 0, moneda: String(d.moneda ?? "MXN"), vencimiento: t(d.vencimiento), servicio: esServicio(d.servicio) ? d.servicio : null, consumo: n(d.consumo), unidad: t(d.unidad) }));
        break;
      case "menu":
        datos.menu.push(reg({ fecha: FECHA(d.fecha), momento: String(d.momento ?? "comida"), nombre: String(d.nombre ?? ""), receta: t(d.receta), porciones: n(d.porciones) }));
        break;
      case "notas":
        datos.notas.push(reg({ clase: String(d.clase ?? ""), texto: String(d.texto ?? ""), vence: t(d.vence) }));
        break;
    }
  }
  // un pago corregido (aquí o en Finanzas) es el que se compara con el siguiente recibo
  datos.pagos.sort((a, b) => (a.d.fecha < b.d.fecha ? -1 : a.d.fecha > b.d.fecha ? 1 : a.id < b.id ? -1 : 1));
  for (const v of datos.vencimientos) {
    const suyos = datos.pagos.filter((p) => p.d.vencimiento === v.id);
    if (!suyos.length) continue;
    v.d.ultimo_pago = suyos.at(-1)!.d.monto;
    if (suyos.length > 1) v.d.pago_anterior = suyos.at(-2)!.d.monto;
  }
  const { rows: gente } = await tx.query("select user_id, name, level, since from app.area_people($1) order by since, name", [area]);
  const nivel = { read: "leer", write: "datos", define: "definicion" } as const;
  datos.personas = gente.map((p) => ({ id: p.user_id, nombre: p.name, nivel: nivel[p.level as keyof typeof nivel], desde: (p.since as Date).toISOString().slice(0, 10) }));
  const { rows: invitadas } = await tx.query("select user_id, name, level, since from app.house_invited_people($1) order by since, name", [area]);
  datos.personas.push(...invitadas.map((p) => ({ id: p.user_id as string, nombre: p.name as string, nivel: nivel[p.level as keyof typeof nivel], desde: (p.since as Date).toISOString().slice(0, 10), estado: "invitada" as const })));
  for (const p of datos.personas) datos.nombres.set(p.id, p.nombre);
  const faltan = [...vistos].filter((id) => !datos.nombres.has(id));
  for (let i = 0; i < faltan.length; i += 50) {
    const { rows: nombres } = await tx.query("select user_id, name from app.person_names($1, $2::uuid[])", [area, faltan.slice(i, i + 50)]);
    for (const p of nombres) datos.nombres.set(p.user_id, p.name);
  }
  return datos;
}

export { hoyDe } from "@nodo/db";

export const SIN_NOMBRE = "Alguien que ya no está";
export const nombreDe = (datos: Pick<Datos, "nombres">, id: string | null | undefined): string => (id ? (datos.nombres.get(id) ?? SIN_NOMBRE) : "Nadie");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Una persona del área por su id, su nombre de usuario o su nombre (sin importar mayúsculas ni acentos). */
export function personaDe(datos: Pick<Datos, "personas">, texto: string, yo?: string): Persona {
  if (UUID.test(texto)) {
    const p = datos.personas.find((x) => x.id === texto);
    if (p) return p;
  }
  if (yo && /^(yo|tú|tu)$/i.test(texto.trim())) {
    const p = datos.personas.find((x) => x.id === yo);
    if (p) return p;
  }
  const buscado = normalizeConcept(texto);
  const hallados = datos.personas.filter((p) => normalizeConcept(p.nombre) === buscado);
  if (hallados.length === 1) return hallados[0]!;
  if (hallados.length > 1) throw new DomainError("invalido", `hay ${hallados.length} personas que se llaman «${texto}»: manda su id`);
  throw new DomainError("no_existe", `«${texto}» no tiene acceso a esta área; las personas son: ${datos.personas.map((p) => p.nombre).join(", ") || "ninguna"}`);
}

/** Un registro de una colección por su id o por su nombre; dos con el mismo nombre no se adivinan. */
export function registroDe<T>(lista: Reg<T>[], texto: string, nombre: (d: T) => string, que: string): Reg<T> {
  if (UUID.test(texto)) {
    const por = lista.find((r) => r.id === texto);
    if (por) return por;
  }
  const buscado = normalizeConcept(texto);
  const hallados = lista.filter((r) => normalizeConcept(nombre(r.d)) === buscado);
  if (hallados.length === 1) return hallados[0]!;
  if (hallados.length > 1) throw new DomainError("invalido", `hay ${hallados.length} ${que} que se llaman «${texto}»: manda su id`);
  throw new DomainError("no_existe", `no hay ${que} «${texto}» en esta área; los que hay: ${lista.slice(0, 20).map((r) => nombre(r.d)).join(", ") || "ninguno"}`);
}
