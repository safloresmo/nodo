import { randomUUID } from "node:crypto";
import { validateDashboard } from "@nodo/blocks";
import { DomainError, type FieldDef, type Schema } from "@nodo/core";
import { createCollection, createDashboard, undoBatch, updateCollection, updateDashboard } from "@nodo/db";
import type { Tx } from "@nodo/db";
import { CLAVES, colecciones as definicion } from "./esquema.ts";
import { DE_PLANTILLA, MARCAS, tablerosProyectos } from "./tableros.ts";

// Convertir un área de Proyectos genérica (la de la plantilla, o la que llegó de otra aplicación con esa estructura) en el área
// del módulo. Todo en la transacción de quien llama: lo que falla no deja nada a medias. Repetirla no cambia nada, y lo que
// escribe lleva un mismo lote, con el que se deshace.

export interface Informe {
  ya_convertida: boolean;
  colecciones: { creadas: string[]; adoptadas: string[]; restauradas: string[]; con_campos_nuevos: { coleccion: string; campos: string[] }[] };
  tableros: { creados: string[]; reemplazados: string[]; restaurados: string[] };
  /** Lo que ya existía y no cumple las reglas del módulo: sigue ahí, pero no se podrá editar hasta corregirlo. */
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
}

const invalido = (m: string, detalle?: unknown): never => {
  throw new DomainError("invalido", m, detalle);
};

/** Lo que impide que una colección que ya existe pase a ser la del módulo: un campo con otro tipo, o una clave que otra cosa ya ocupa. */
function choquesDe(clave: string, c: ColeccionExistente): string[] {
  if (c.owner_module === "proyectos") return [];
  if (c.owner_module) return [`la colección «${clave}» ya es del módulo «${c.owner_module}»`];
  const faltas: string[] = [];
  for (const [k, def] of Object.entries(definicion[clave]!.campos)) {
    const tiene = c.schema.campos[k];
    if (!tiene) continue;
    if (tiene.tipo !== def.tipo) faltas.push(`«${clave}.${k}» es de tipo ${tiene.tipo} y Proyectos necesita ${def.tipo}`);
    else if (def.tipo === "relacion" && tiene.coleccion !== def.coleccion) faltas.push(`«${clave}.${k}» apunta a «${tiene.coleccion}» y Proyectos necesita «${def.coleccion}»`);
  }
  return faltas;
}

/** El esquema de una colección con los campos del módulo que le faltan; lo que ya tiene queda como está. */
function esquemaFusionado(clave: string, c: ColeccionExistente): { schema: Schema; anadidos: string[]; cambia: boolean } {
  const campos: Record<string, FieldDef> = { ...c.schema.campos };
  const orden = [...(c.schema.orden ?? Object.keys(c.schema.campos))];
  const anadidos: string[] = [];
  let cambia = false;
  for (const [k, def] of Object.entries(definicion[clave]!.campos)) {
    if (!campos[k]) {
      // un campo nuevo en una colección con registros no puede ser «requerido»: se pide solo al crear
      campos[k] = def.requerido ? { ...def, requerido: false, alta: true } : def;
      orden.push(k);
      anadidos.push(k);
    } else if (campos[k]!.oculto && !def.oculto) {
      // un campo que una conversión anterior ocultó al deshacerse vuelve a verse
      campos[k] = { ...campos[k]!, oculto: false };
      cambia = true;
    }
  }
  return { schema: { campos, orden }, anadidos, cambia: cambia || anadidos.length > 0 };
}

export async function convertirArea(tx: Tx, areaId: string, o: { motivo: string; hoy: string }): Promise<Informe> {
  const { rows: areas } = await tx.query("select module from areas where id = $1", [areaId]);
  if (areas[0]?.module !== "proyectos") invalido("esa área no es de Proyectos: solo un área de Proyectos se convierte");
  const { rows } = await tx.query("select id, key, name, schema, version, archived, owner_module from collections where area_id = $1", [areaId]);
  const existentes = new Map<string, ColeccionExistente>((rows as ColeccionExistente[]).map((c) => [c.key, c]));

  const vacio: Informe = { ya_convertida: true, colecciones: { creadas: [], adoptadas: [], restauradas: [], con_campos_nuevos: [] }, tableros: { creados: [], reemplazados: [], restaurados: [] }, por_revisar: [], lote: null };
  // ya es del módulo; los tableros no se tocan sin que alguien lo pida
  if (CLAVES.every((k) => existentes.get(k)?.owner_module === "proyectos" && !existentes.get(k)!.archived)) return vacio;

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
      ids[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason: o.motivo, ownerModule: "proyectos", batch: lote })).id;
      informe.colecciones.creadas.push(clave);
      continue;
    }
    ids[clave] = c.id;
    if (c.owner_module === "proyectos") continue;
    const { schema, anadidos, cambia } = esquemaFusionado(clave, c);
    let version = c.version;
    if (cambia) {
      const hecho = await updateCollection(tx, { collectionId: c.id, version, reason: o.motivo, schema, batch: lote });
      version = (hecho.snapshot as { version: number }).version;
      if (anadidos.length) informe.colecciones.con_campos_nuevos.push({ coleccion: clave, campos: anadidos });
    }
    if (c.archived) {
      await updateCollection(tx, { collectionId: c.id, version, reason: o.motivo, archived: false, batch: lote });
      informe.colecciones.restauradas.push(clave);
    }
    informe.colecciones.adoptadas.push(clave);
  }

  // lo que ya había y la base no admitiría hoy: no se arregla solo, se dice
  const vivos = async (clave: string) => (ids[clave] ? ((await tx.query("select id, data from records where collection_id = $1 and not archived order by id", [ids[clave]])).rows as { id: string; data: Record<string, any> }[]) : []);
  for (const r of await vivos("proyectos")) {
    const a = r.data.avance;
    if (typeof a === "number" && (a < 0 || a > 100)) informe.por_revisar.push({ coleccion: "proyectos", registro: r.id, problema: "el avance va de 0 a 100" });
    if (r.data.inicio && r.data.objetivo && r.data.objetivo < r.data.inicio) informe.por_revisar.push({ coleccion: "proyectos", registro: r.id, problema: "la fecha objetivo es anterior al inicio" });
  }
  const limite = new Date(Date.parse(`${o.hoy}T00:00:00Z`) + 2 * 86_400_000).toISOString().slice(0, 10);
  for (const r of await vivos("bitacora")) if (typeof r.data.fecha === "string" && r.data.fecha > limite) informe.por_revisar.push({ coleccion: "bitacora", registro: r.id, problema: "la fecha es futura: lo anotado ya pasó" });

  // desde aquí las colecciones son del módulo: la base impone sus reglas
  await tx.query("select app.proyectos_adopt($1, $2::text[])", [areaId, CLAVES]);

  // tableros: los que falten se crean; el de la plantilla que nadie editó se reemplaza; uno editado se deja y el nuevo va aparte
  const { rows: tableros } = await tx.query("select id, name, version, definition, visible from dashboards where area_id = $1 order by id", [areaId]);
  const bloquesDe = (def: { bloques?: { id: string }[] }) => (def.bloques ?? []).map((b) => b.id);
  for (const nuevo of tablerosProyectos(ids)) {
    const definition = validateDashboard(nuevo.definicion);
    const conMarca = tableros.find((t) => bloquesDe(t.definition).includes(MARCAS[nuevo.nombre]!));
    if (conMarca) {
      if (!conMarca.visible) {
        await updateDashboard(tx, { dashboardId: conMarca.id, version: conMarca.version, reason: o.motivo, visible: true, batch: lote });
        informe.tableros.restaurados.push(nuevo.nombre);
      }
      continue;
    }
    const intacto = tableros.find((t) => t.visible && t.name === nuevo.nombre && DE_PLANTILLA[nuevo.nombre] && JSON.stringify(bloquesDe(t.definition)) === JSON.stringify(DE_PLANTILLA[nuevo.nombre]));
    if (intacto) {
      await updateDashboard(tx, { dashboardId: intacto.id, version: intacto.version, reason: o.motivo, definition, batch: lote });
      informe.tableros.reemplazados.push(nuevo.nombre);
      continue;
    }
    const nombre = tableros.some((t) => t.visible && t.name === nuevo.nombre) ? `${nuevo.nombre} (Proyectos)` : nuevo.nombre;
    await createDashboard(tx, { areaId, name: nombre, definition, reason: o.motivo, batch: lote });
    informe.tableros.creados.push(nombre);
  }
  return informe;
}

/**
 * Deshace una conversión: las colecciones vuelven a ser del área y se deshace, del renglón más nuevo al más viejo, todo lo del lote.
 * Los campos que la conversión añadió quedan ocultos (los datos no se borran) y el área sigue siendo de Proyectos.
 */
export async function deshacerConversion(tx: Tx, areaId: string, lote: string, motivo: string): Promise<{ deshechos: number }> {
  const { rows } = await tx.query("select count(*) filter (where area_id = $2) as propios, count(*) filter (where area_id is distinct from $2) as ajenos from ledger where batch = $1", [lote, areaId]);
  if (Number(rows[0].ajenos) > 0 || Number(rows[0].propios) === 0) throw new DomainError("no_existe", "no hay ninguna conversión con ese lote en esta área, o no la puedes ver");
  await tx.query("select app.proyectos_release_area($1)", [areaId]);
  return { deshechos: await undoBatch(tx, lote, motivo) };
}
