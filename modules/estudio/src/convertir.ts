import { randomUUID } from "node:crypto";
import { validateDashboard } from "@nodo/blocks";
import { DomainError, type FieldDef, type Schema } from "@nodo/core";
import { createCollection, createDashboard, undoBatch, updateCollection, updateDashboard } from "@nodo/db";
import type { Tx } from "@nodo/db";
import { CLAVES, colecciones as definicion } from "./esquema.ts";
import { MARCAS, tablerosEstudio } from "./tableros.ts";

// Convertir un área de Estudio hecha con la plantilla genérica en el área del módulo. Todo en la transacción de quien llama: lo que
// falla no deja nada a medias. No toca un solo registro: las colecciones de la plantilla pasan a ser del módulo con sus ids, versiones,
// autoría e historial; solo se añaden campos y colecciones nuevas. Repetirla no cambia nada, y lo que escribe lleva un mismo lote, con el
// que se deshace.

export interface Informe {
  ya_convertida: boolean;
  colecciones: { creadas: string[]; adoptadas: string[]; restauradas: string[]; con_campos_nuevos: { coleccion: string; campos: string[] }[] };
  tableros: { creados: string[]; restaurados: string[] };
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

/** Lo que impide que una colección que ya existe pase a ser la del módulo: un campo con otro tipo o que apunta a otra colección, o una clave que otro módulo ya ocupa. */
function choquesDe(clave: string, c: ColeccionExistente): string[] {
  if (c.owner_module === "estudio") return [];
  if (c.owner_module) return [`la colección «${clave}» ya es del módulo «${c.owner_module}»`];
  const faltas: string[] = [];
  for (const [k, def] of Object.entries(definicion[clave]!.campos)) {
    const tiene = c.schema.campos[k];
    if (!tiene) continue;
    if (tiene.tipo !== def.tipo) faltas.push(`«${clave}.${k}» es de tipo ${tiene.tipo} y Estudio necesita ${def.tipo}`);
    else if (def.tipo === "relacion" && tiene.coleccion !== def.coleccion) faltas.push(`«${clave}.${k}» apunta a «${tiene.coleccion}» y Estudio necesita «${def.coleccion}»`);
  }
  return faltas;
}

/** El esquema con los campos del módulo que faltan; lo demás queda como está. */
function esquemaFusionado(clave: string, c: ColeccionExistente): { schema: Schema; anadidos: string[]; cambia: boolean } {
  const campos: Record<string, FieldDef> = { ...c.schema.campos };
  const orden = [...(c.schema.orden ?? Object.keys(c.schema.campos))];
  const anadidos: string[] = [];
  let cambia = false;
  for (const [k, def] of Object.entries(definicion[clave]!.campos)) {
    const tiene = campos[k];
    if (!tiene) {
      // un campo nuevo en una colección con registros no puede ser «requerido»: se pide solo al crear
      campos[k] = def.requerido ? { ...def, requerido: false, alta: true } : def;
      orden.push(k);
      anadidos.push(k);
    } else if (tiene.oculto && !def.oculto) {
      // un campo que una conversión anterior ocultó al deshacerse vuelve a verse
      campos[k] = { ...tiene, oculto: false };
      cambia = true;
    }
  }
  return { schema: { campos, orden }, anadidos, cambia: cambia || anadidos.length > 0 };
}

export async function convertirArea(tx: Tx, areaId: string, o: { motivo: string }): Promise<Informe> {
  const { rows: areas } = await tx.query("select module from areas where id = $1", [areaId]);
  if (areas[0]?.module !== "estudio") invalido("esa área no es de Estudio: solo un área de Estudio se convierte");
  const { rows } = await tx.query("select id, key, name, schema, version, archived, owner_module from collections where area_id = $1", [areaId]);
  const existentes = new Map<string, ColeccionExistente>((rows as ColeccionExistente[]).map((c) => [c.key, c]));

  const vacio: Informe = { ya_convertida: true, colecciones: { creadas: [], adoptadas: [], restauradas: [], con_campos_nuevos: [] }, tableros: { creados: [], restaurados: [] }, lote: null };
  // ya es del módulo; los tableros no se tocan sin que alguien lo pida
  if (CLAVES.every((k) => existentes.get(k)?.owner_module === "estudio" && !existentes.get(k)!.archived)) return vacio;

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
      ids[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason: o.motivo, ownerModule: "estudio", batch: lote })).id;
      informe.colecciones.creadas.push(clave);
      continue;
    }
    ids[clave] = c.id;
    if (c.owner_module === "estudio") continue;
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

  // desde aquí las colecciones son del módulo: la base impone sus reglas
  await tx.query("select app.estudio_adopt($1, $2::text[])", [areaId, CLAVES]);

  // tableros: los que falten se crean; uno que ya tiene su bloque distintivo se deja como está (y se vuelve a ver si estaba oculto)
  const { rows: tableros } = await tx.query("select id, name, version, definition, visible from dashboards where area_id = $1 order by id", [areaId]);
  const bloquesDe = (def: { bloques?: { id: string }[] }) => (def.bloques ?? []).map((b) => b.id);
  for (const nuevo of tablerosEstudio(ids)) {
    const definition = validateDashboard(nuevo.definicion);
    const conMarca = tableros.find((t) => bloquesDe(t.definition).includes(MARCAS[nuevo.nombre]!));
    if (conMarca) {
      if (!conMarca.visible) {
        await updateDashboard(tx, { dashboardId: conMarca.id, version: conMarca.version, reason: o.motivo, visible: true, batch: lote });
        informe.tableros.restaurados.push(nuevo.nombre);
      }
      continue;
    }
    const nombre = tableros.some((t) => t.visible && t.name === nuevo.nombre) ? `${nuevo.nombre} (Estudio)` : nuevo.nombre;
    await createDashboard(tx, { areaId, name: nombre, definition, reason: o.motivo, batch: lote });
    informe.tableros.creados.push(nombre);
  }
  return informe;
}

/**
 * Deshace una conversión: las colecciones vuelven a ser del área y se deshace, del renglón más nuevo al más viejo, todo lo del lote.
 * Los campos que la conversión añadió quedan ocultos (los datos no se borran) y el área sigue siendo de Estudio.
 */
export async function deshacerConversion(tx: Tx, areaId: string, lote: string, motivo: string): Promise<{ deshechos: number }> {
  const { rows } = await tx.query("select count(*) filter (where area_id = $2) as propios, count(*) filter (where area_id is distinct from $2) as ajenos from ledger where batch = $1", [lote, areaId]);
  if (Number(rows[0].ajenos) > 0 || Number(rows[0].propios) === 0) throw new DomainError("no_existe", "no hay ninguna conversión con ese lote en esta área, o no la puedes ver");
  await tx.query("select app.estudio_release_area($1)", [areaId]);
  return { deshechos: await undoBatch(tx, lote, motivo) };
}
