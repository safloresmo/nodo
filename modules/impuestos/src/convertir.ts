import { randomUUID } from "node:crypto";
import { validateDashboard } from "@nodo/blocks";
import { DomainError, type FieldDef, type Schema } from "@nodo/core";
import { createCollection, createDashboard, undoBatch, updateCollection, updateDashboard } from "@nodo/db";
import type { Tx } from "@nodo/db";
import { CLAVES, colecciones as definicion } from "./esquema.ts";
import { coleccionesCotejo } from "./cotejo-esquema.ts";
import { MARCAS, tablerosImpuestos } from "./tableros.ts";

// Convertir un área de Impuestos genérica (la que llegó de otra aplicación con las colecciones deducciones, recibos, declaraciones
// y constancias) en el área del módulo. Todo en la transacción de quien llama: lo que falla no deja nada a medias. Repetirla
// no cambia nada, y lo que escribe lleva un mismo lote, con el que se deshace. Los registros que ya hay no se tocan.

export interface Informe {
  ya_convertida: boolean;
  colecciones: { creadas: string[]; adoptadas: string[]; restauradas: string[]; con_campos_nuevos: { coleccion: string; campos: string[] }[]; con_campo_cambiado: { coleccion: string; campos: string[] }[] };
  /** Los registros que ya había en las colecciones adoptadas: siguen donde estaban. */
  registros_adoptados: number;
  tableros: { creados: string[]; restaurados: string[] };
  /** Lo que ya existía y la base no admitiría hoy: sigue ahí, pero no se podrá editar hasta corregirlo. */
  por_revisar: { coleccion: string; registro: string; problema: string }[];
  /** Con este lote se deshace la conversión entera. null si no había nada que hacer. */
  lote: string | null;
}

interface ColeccionExistente {
  id: string;
  key: string;
  name: string;
  schema: Schema;
  version: number;
  archived: boolean;
  owner_module: string | null;
  registros: number;
}

const invalido = (m: string, detalle?: unknown): never => {
  throw new DomainError("invalido", m, detalle);
};

const SELLADAS = Object.entries(definicion).filter(([, d]) => d.soloModulo).map(([k]) => k);

/** Un campo de la colección existente que no sirve como el del módulo: otro tipo, o una relación a otra colección. */
const choca = (tiene: FieldDef, def: FieldDef): boolean => tiene.tipo !== def.tipo || (def.tipo === "relacion" && tiene.coleccion !== def.coleccion);

/** Lo que impide que una colección que ya existe pase a ser la del módulo. Un campo con otro tipo en una colección vacía se sustituye; con registros, choca. */
function choquesDe(clave: string, c: ColeccionExistente): string[] {
  if (c.owner_module === "impuestos") return [];
  if (c.owner_module) return [`la colección «${clave}» ya es del módulo «${c.owner_module}»`];
  if (c.registros === 0) return [];
  const faltas: string[] = [];
  for (const [k, def] of Object.entries(definicion[clave]!.campos)) {
    const tiene = c.schema.campos[k];
    if (tiene && choca(tiene, def)) faltas.push(`«${clave}.${k}» es de tipo ${tiene.tipo} y Impuestos necesita ${def.tipo}`);
  }
  return faltas;
}

/** El esquema con los campos del módulo que faltan; en una colección vacía, los que chocan pasan al del módulo. */
function esquemaFusionado(clave: string, c: ColeccionExistente): { schema: Schema; anadidos: string[]; cambiados: string[] } {
  const campos: Record<string, FieldDef> = { ...c.schema.campos };
  const orden = [...(c.schema.orden ?? Object.keys(c.schema.campos))];
  const anadidos: string[] = [];
  const cambiados: string[] = [];
  for (const [k, def] of Object.entries(definicion[clave]!.campos)) {
    const tiene = campos[k];
    if (!tiene) {
      // un campo nuevo en una colección con registros no puede ser «requerido»: se pide solo al crear
      campos[k] = def.requerido && c.registros > 0 ? { ...def, requerido: false, alta: true } : def;
      orden.push(k);
      anadidos.push(k);
    } else if (choca(tiene, def)) {
      campos[k] = def;
      cambiados.push(k);
    } else if (tiene.oculto && !def.oculto) {
      // un campo que una conversión anterior ocultó al deshacerse vuelve a verse
      campos[k] = { ...tiene, oculto: false };
      cambiados.push(k);
    }
  }
  return { schema: { campos, orden }, anadidos, cambiados };
}

export async function convertirArea(tx: Tx, areaId: string, o: { motivo: string }): Promise<Informe> {
  const { rows: areas } = await tx.query("select module from areas where id = $1", [areaId]);
  if (areas[0]?.module !== "impuestos") invalido("esa área no es de Impuestos: solo un área de Impuestos se convierte");
  const { rows } = await tx.query("select c.id, c.key, c.name, c.schema, c.version, c.archived, c.owner_module, (select count(*)::int from records r where r.collection_id = c.id and not r.archived) as registros from collections c where c.area_id = $1", [areaId]);
  const existentes = new Map<string, ColeccionExistente>((rows as ColeccionExistente[]).map((c) => [c.key, c]));

  const vacio: Informe = {
    ya_convertida: true,
    colecciones: { creadas: [], adoptadas: [], restauradas: [], con_campos_nuevos: [], con_campo_cambiado: [] },
    registros_adoptados: 0,
    tableros: { creados: [], restaurados: [] },
    por_revisar: [],
    lote: null,
  };
  // ya es del módulo; los tableros no se tocan sin que alguien lo pida
  if (CLAVES.every((k) => existentes.get(k)?.owner_module === "impuestos" && !existentes.get(k)!.archived)) return vacio;

  const choques: string[] = [];
  for (const clave of CLAVES) {
    const c = existentes.get(clave);
    if (c) choques.push(...choquesDe(clave, c));
  }
  if (choques.length) invalido(`el área no se puede convertir todavía: ${choques[0]}${choques.length > 1 ? ` (y ${choques.length - 1} más: mira «detalle.choques»)` : ""}`, { choques });

  const lote = randomUUID();
  const informe: Informe = { ...vacio, ya_convertida: false, lote };
  const ids: Record<string, string> = {};

  for (const clave of CLAVES) {
    const c = existentes.get(clave);
    const def = definicion[clave]!;
    if (!c) {
      const schema = { campos: def.campos, orden: Object.keys(def.campos) };
      ids[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason: o.motivo, ownerModule: "impuestos", moduleWritesOnly: def.soloModulo === true, batch: lote })).id;
      informe.colecciones.creadas.push(clave);
      continue;
    }
    ids[clave] = c.id;
    if (c.owner_module === "impuestos") continue;
    const { schema, anadidos, cambiados } = esquemaFusionado(clave, c);
    let version = c.version;
    if (anadidos.length || cambiados.length) {
      const hecho = await updateCollection(tx, { collectionId: c.id, version, reason: o.motivo, schema, batch: lote });
      version = (hecho.snapshot as { version: number }).version;
      if (anadidos.length) informe.colecciones.con_campos_nuevos.push({ coleccion: clave, campos: anadidos });
      if (cambiados.length) informe.colecciones.con_campo_cambiado.push({ coleccion: clave, campos: cambiados });
    }
    if (c.archived) {
      await updateCollection(tx, { collectionId: c.id, version, reason: o.motivo, archived: false, batch: lote });
      informe.colecciones.restauradas.push(clave);
    }
    informe.colecciones.adoptadas.push(clave);
    informe.registros_adoptados += c.registros;
  }

  // lo que ya existe y la base no admitiría hoy
  const { rows: previos } = await tx.query("select r.id, r.data from records r where r.collection_id = $1 and not r.archived", [ids.deducciones]);
  for (const r of previos) if (typeof r.data.monto === "number" && r.data.monto <= 0) informe.por_revisar.push({ coleccion: "deducciones", registro: r.id, problema: "«monto» debe ser mayor que cero" });

  // desde aquí las colecciones son del módulo: la base impone sus reglas
  await tx.query("select app.impuestos_adopt($1, $2::text[], $3::text[])", [areaId, CLAVES, SELLADAS]);

  // tableros: los que falten se crean; uno ya hecho (con su bloque distintivo) se deja, y se restaura si estaba oculto
  const { rows: tableros } = await tx.query("select id, name, version, definition, visible from dashboards where area_id = $1 order by id", [areaId]);
  const bloquesDe = (def: { bloques?: { id: string }[] }) => (def.bloques ?? []).map((b) => b.id);
  for (const nuevo of tablerosImpuestos(ids)) {
    const definition = validateDashboard(nuevo.definicion);
    const conMarca = tableros.find((t) => bloquesDe(t.definition).includes(MARCAS[nuevo.nombre]!));
    if (conMarca) {
      if (!conMarca.visible) {
        await updateDashboard(tx, { dashboardId: conMarca.id, version: conMarca.version, reason: o.motivo, visible: true, batch: lote });
        informe.tableros.restaurados.push(nuevo.nombre);
      }
      continue;
    }
    const nombre = tableros.some((t) => t.visible && t.name === nuevo.nombre) ? `${nuevo.nombre} (Impuestos)` : nuevo.nombre;
    await createDashboard(tx, { areaId, name: nombre, definition, reason: o.motivo, batch: lote });
    informe.tableros.creados.push(nombre);
  }
  return informe;
}

/**
 * Deshace una conversión: las colecciones vuelven a ser del área y se deshace, del renglón más nuevo al más viejo, todo lo del lote.
 * Los campos que la conversión añadió quedan ocultos (los datos no se borran) y el área sigue siendo de Impuestos.
 */
export async function deshacerConversion(tx: Tx, areaId: string, lote: string, motivo: string): Promise<{ deshechos: number }> {
  const { rows } = await tx.query("select count(*) filter (where area_id = $2) as propios, count(*) filter (where area_id is distinct from $2) as ajenos from ledger where batch = $1", [lote, areaId]);
  if (Number(rows[0].ajenos) > 0 || Number(rows[0].propios) === 0) throw new DomainError("no_existe", "no hay ninguna conversión con ese lote en esta área, o no la puedes ver");
  await tx.query("select app.impuestos_release_area($1)", [areaId]);
  return { deshechos: await undoBatch(tx, lote, motivo) };
}

const canonico = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

// lo guardado puede no traer los valores por omisión que sí trae la plantilla ya validada: se comparan los dos validados
const igual = (guardado: unknown, nuevo: unknown): boolean => {
  try {
    return canonico(validateDashboard(guardado)) === canonico(nuevo);
  } catch {
    return false;
  }
};

/**
 * Pone al día los tableros de un área de Impuestos: el que nadie editó (versión 1) se reemplaza, el editado se deja y el nuevo
 * se añade aparte como «(nuevo)», y el que falta se crea. No toca datos.
 */
export async function ponerAlDia(tx: Tx, areaId: string, motivo: string): Promise<{ reemplazados: string[]; anadidos: string[]; conservados: string[] }> {
  const { rows: cols } = await tx.query("select id, key from collections where area_id = $1 and owner_module = 'impuestos' and not archived", [areaId]);
  if (!cols.length) throw new DomainError("invalido", "esa área no es de Impuestos");
  const ids = Object.fromEntries(cols.map((c) => [c.key as string, c.id as string]));
  // las colecciones del cotejo con el SAT: un área anterior las gana aquí, sin tocar lo que ya tenía
  for (const [clave, def] of Object.entries(coleccionesCotejo)) {
    if (ids[clave]) continue;
    ids[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema: { campos: def.campos, orden: Object.keys(def.campos) }, reason: motivo, ownerModule: "impuestos", moduleWritesOnly: def.soloModulo === true })).id;
  }
  const { rows: existentes } = await tx.query("select id, name, version, definition from dashboards where area_id = $1 and visible order by id", [areaId]);
  const salida = { reemplazados: [] as string[], anadidos: [] as string[], conservados: [] as string[] };
  for (const t of tablerosImpuestos(ids)) {
    const definition = validateDashboard(t.definicion);
    // el de la plantilla vieja se reconoce por su nombre o por su bloque distintivo
    const actual = existentes.find((x) => x.name === t.nombre) ?? existentes.find((x) => ((x.definition.bloques ?? []) as { id: string }[]).some((b) => b.id === MARCAS[t.nombre]));
    if (!actual) {
      await createDashboard(tx, { areaId, name: t.nombre, definition, reason: motivo });
      salida.anadidos.push(t.nombre);
    } else if (igual(actual.definition, definition)) continue;
    else if (actual.version === 1) {
      // la pestaña «Deducciones» de antes es la de «Fechas y topes»: cambia de nombre y de pantalla, con lo que tenía
      await updateDashboard(tx, { dashboardId: actual.id, version: actual.version, reason: motivo, definition, ...(actual.name !== t.nombre ? { name: t.nombre } : {}) });
      salida.reemplazados.push(t.nombre);
    } else {
      salida.conservados.push(t.nombre);
      const aparte = `${t.nombre} (nuevo)`;
      if (existentes.some((x) => x.name === aparte)) continue;
      await createDashboard(tx, { areaId, name: aparte, definition, reason: motivo });
      salida.anadidos.push(aparte);
    }
  }
  return salida;
}
