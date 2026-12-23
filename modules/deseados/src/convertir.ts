import { randomUUID } from "node:crypto";
import { validateDashboard } from "@nodo/blocks";
import { DomainError, type FieldDef, type Schema } from "@nodo/core";
import { applyChange, createCollection, createDashboard, undoBatch, updateCollection, updateDashboard } from "@nodo/db";
import type { Tx } from "@nodo/db";
import { CLAVES, DINEROS_DE_DESEADOS, colecciones as definicion } from "./esquema.ts";
import { DE_PLANTILLA, MARCAS, tablerosDeseados } from "./tableros.ts";

// Convertir un área de «Por comprar» genérica (la de la plantilla, o la que llegó de otra aplicación con esa estructura) en el área del
// módulo. Todo en la transacción de quien llama: lo que falla no deja nada a medias. Repetirla no cambia nada, y lo que escribe
// lleva un mismo lote, con el que se deshace.

export interface Informe {
  ya_convertida: boolean;
  colecciones: { creadas: string[]; adoptadas: string[]; restauradas: string[]; con_campos_nuevos: { coleccion: string; campos: string[] }[] };
  deseados: {
    /** La moneda que pasa a decir cada deseo, la que tenía fija la plantilla. */
    moneda: string | null;
    /** Con su estado puesto (Comprado si tenía la casilla, Deseado si no). */
    con_estado: number;
    /** Los que tenían precio y fecha de revisión: su precio visto inicial. */
    precios_iniciales: number;
  };
  tableros: { creados: string[]; reemplazados: string[]; restaurados: string[] };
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
}

const invalido = (m: string, detalle?: unknown): never => {
  throw new DomainError("invalido", m, detalle);
};

/** Lo que impide que una colección que ya existe pase a ser la del módulo: un campo con otro tipo, una clave que otra cosa ya ocupa o dos monedas fijas distintas. */
function choquesDe(clave: string, c: ColeccionExistente): string[] {
  if (c.owner_module === "deseados") return [];
  if (c.owner_module) return [`la colección «${clave}» ya es del módulo «${c.owner_module}»`];
  const faltas: string[] = [];
  for (const [k, def] of Object.entries(definicion[clave]!.campos)) {
    const tiene = c.schema.campos[k];
    if (!tiene) continue;
    if (tiene.tipo !== def.tipo) faltas.push(`«${clave}.${k}» es de tipo ${tiene.tipo} y «Por comprar» necesita ${def.tipo}`);
    else if (def.tipo === "relacion" && tiene.coleccion !== def.coleccion) faltas.push(`«${clave}.${k}» apunta a «${tiene.coleccion}» y «Por comprar» necesita «${def.coleccion}»`);
  }
  if (clave === "deseados") {
    const monedas = new Set(DINEROS_DE_DESEADOS.map((k) => c.schema.campos[k]).filter((f): f is FieldDef => !!f && f.tipo === "dinero" && !f.moneda_en).map((f) => f.moneda ?? "MXN"));
    if (monedas.size > 1) faltas.push("los campos de dinero de «deseados» tienen monedas fijas distintas");
  }
  return faltas;
}

/** La moneda fija de los campos de dinero de una colección de deseos; null si ya leen su moneda de un campo. */
const monedaFija = (c: ColeccionExistente): string | null => {
  const fija = DINEROS_DE_DESEADOS.map((k) => c.schema.campos[k]).find((f) => f && f.tipo === "dinero" && !f.moneda_en);
  return fija ? (fija.moneda ?? "MXN") : null;
};

/** El esquema con los campos del módulo que faltan; los de dinero pasan de moneda fija a «moneda»; lo demás queda como está. */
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
    } else if (clave === "deseados" && tiene.tipo === "dinero" && !tiene.moneda_en && def.moneda_en) {
      const { moneda: _fija, ...resto } = tiene;
      campos[k] = { ...resto, moneda_en: def.moneda_en };
      cambia = true;
    } else if (tiene.oculto && !def.oculto) {
      // un campo que una conversión anterior ocultó al deshacerse vuelve a verse
      campos[k] = { ...tiene, oculto: false };
      cambia = true;
    }
  }
  return { schema: { campos, orden }, anadidos, cambia: cambia || anadidos.length > 0 };
}

export async function convertirArea(tx: Tx, areaId: string, o: { motivo: string; hoy: string }): Promise<Informe> {
  const { rows: areas } = await tx.query("select module from areas where id = $1", [areaId]);
  if (areas[0]?.module !== "deseados") invalido("esa área no es de «Por comprar»: solo un área de «Por comprar» se convierte");
  const { rows } = await tx.query("select id, key, name, schema, version, archived, owner_module from collections where area_id = $1", [areaId]);
  const existentes = new Map<string, ColeccionExistente>((rows as ColeccionExistente[]).map((c) => [c.key, c]));

  const vacio: Informe = {
    ya_convertida: true,
    colecciones: { creadas: [], adoptadas: [], restauradas: [], con_campos_nuevos: [] },
    deseados: { moneda: null, con_estado: 0, precios_iniciales: 0 },
    tableros: { creados: [], reemplazados: [], restaurados: [] },
    por_revisar: [],
    lote: null,
  };
  // ya es del módulo; los tableros no se tocan sin que alguien lo pida
  if (CLAVES.every((k) => existentes.get(k)?.owner_module === "deseados" && !existentes.get(k)!.archived)) return vacio;

  const choques: string[] = [];
  for (const clave of CLAVES) {
    const c = existentes.get(clave);
    if (c) choques.push(...choquesDe(clave, c));
  }
  if (choques.length) invalido(`el área no se puede convertir todavía: ${choques[0]}${choques.length > 1 ? ` (y ${choques.length - 1} más: mira «detalle.choques»)` : ""}`, { choques });

  const lote = randomUUID();
  const informe: Informe = { ...vacio, ya_convertida: false, lote };
  const ids: Record<string, string> = {};
  const previa = existentes.get("deseados");
  const fija = previa && previa.owner_module === null ? monedaFija(previa) : null;
  informe.deseados.moneda = fija ?? (previa ? "MXN" : null);

  for (const clave of CLAVES) {
    const c = existentes.get(clave);
    const def = definicion[clave]!;
    if (!c) {
      const schema = { campos: def.campos, orden: Object.keys(def.campos) };
      ids[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason: o.motivo, ownerModule: "deseados", batch: lote })).id;
      informe.colecciones.creadas.push(clave);
      continue;
    }
    ids[clave] = c.id;
    if (c.owner_module === "deseados") continue;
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

  // cada deseo dice su moneda (la que tenía fija la plantilla) y su estado; los que tienen precio y revisión empiezan su historia de precios
  if (previa && previa.owner_module === null) {
    const { rows: vivos } = await tx.query("select id, version, data from records where collection_id = $1 and not archived order by id", [ids.deseados]);
    const moneda = fija ?? "MXN";
    for (const r of vivos as { id: string; version: number; data: Record<string, any> }[]) {
      const patch: Record<string, unknown> = {};
      if (!r.data.moneda) patch.moneda = moneda;
      if (!r.data.estado) patch.estado = r.data.comprado === true ? "Comprado" : "Deseado";
      if (Object.keys(patch).length) {
        await applyChange(tx, { collectionId: ids.deseados!, recordId: r.id, change: { kind: "update", patch, version: r.version }, reason: o.motivo, unit: "centavos", batch: lote });
        if (patch.estado) informe.deseados.con_estado++;
      }
      const estado = (patch.estado ?? r.data.estado) as string;
      if (typeof r.data.precio === "number" && r.data.precio > 0 && r.data.revisado && (estado === "Deseado" || estado === "Apartado")) {
        await applyChange(tx, { collectionId: ids.precios!, change: { kind: "create", data: { deseado: r.id, fecha: r.data.revisado, precio: r.data.precio, moneda: r.data.moneda ?? moneda, ...(r.data.tienda ? { tienda: r.data.tienda } : {}) } }, reason: o.motivo, unit: "centavos", batch: lote });
        informe.deseados.precios_iniciales++;
      }
      for (const k of ["precio", "normal"] as const) if (typeof r.data[k] === "number" && r.data[k] <= 0) informe.por_revisar.push({ coleccion: "deseados", registro: r.id, problema: `«${k}» debe ser mayor que cero` });
      if (typeof r.data.enlace === "string" && !/^https:\/\//.test(r.data.enlace)) informe.por_revisar.push({ coleccion: "deseados", registro: r.id, problema: "el enlace debe ser https" });
    }
  }

  // desde aquí las colecciones son del módulo: la base impone sus reglas
  await tx.query("select app.deseados_adopt($1, $2::text[])", [areaId, CLAVES]);

  // tableros: los que falten se crean; el de la plantilla que nadie editó se reemplaza; uno editado se deja y el nuevo va aparte
  const { rows: tableros } = await tx.query("select id, name, version, definition, visible from dashboards where area_id = $1 order by id", [areaId]);
  const bloquesDe = (def: { bloques?: { id: string }[] }) => (def.bloques ?? []).map((b) => b.id);
  for (const nuevo of tablerosDeseados(ids)) {
    const definition = validateDashboard(nuevo.definicion);
    const conMarca = tableros.find((t) => bloquesDe(t.definition).includes(MARCAS[nuevo.nombre]!));
    if (conMarca) {
      if (!conMarca.visible) {
        await updateDashboard(tx, { dashboardId: conMarca.id, version: conMarca.version, reason: o.motivo, visible: true, batch: lote });
        informe.tableros.restaurados.push(nuevo.nombre);
      }
      continue;
    }
    const intacto = tableros.find((t) => t.visible && t.name === nuevo.nombre && DE_PLANTILLA[nuevo.nombre]?.some((ids) => JSON.stringify(bloquesDe(t.definition)) === JSON.stringify(ids)));
    if (intacto) {
      await updateDashboard(tx, { dashboardId: intacto.id, version: intacto.version, reason: o.motivo, definition, batch: lote });
      informe.tableros.reemplazados.push(nuevo.nombre);
      continue;
    }
    const nombre = tableros.some((t) => t.visible && t.name === nuevo.nombre) ? `${nuevo.nombre} (Por comprar)` : nuevo.nombre;
    await createDashboard(tx, { areaId, name: nombre, definition, reason: o.motivo, batch: lote });
    informe.tableros.creados.push(nombre);
  }
  return informe;
}

/**
 * Deshace una conversión: las colecciones vuelven a ser del área y se deshace, del renglón más nuevo al más viejo, todo lo del lote.
 * Los campos que la conversión añadió quedan ocultos (los datos no se borran) y el área sigue siendo de «Por comprar».
 */
export async function deshacerConversion(tx: Tx, areaId: string, lote: string, motivo: string): Promise<{ deshechos: number }> {
  const { rows } = await tx.query("select count(*) filter (where area_id = $2) as propios, count(*) filter (where area_id is distinct from $2) as ajenos from ledger where batch = $1", [lote, areaId]);
  if (Number(rows[0].ajenos) > 0 || Number(rows[0].propios) === 0) throw new DomainError("no_existe", "no hay ninguna conversión con ese lote en esta área, o no la puedes ver");
  await tx.query("select app.deseados_release_area($1)", [areaId]);
  return { deshechos: await undoBatch(tx, lote, motivo) };
}
