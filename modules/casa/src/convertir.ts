import { randomUUID } from "node:crypto";
import { validateDashboard } from "@nodo/blocks";
import { DomainError, type FieldDef, type Schema, normalizeConcept } from "@nodo/core";
import { applyChange, createCollection, createDashboard, undoBatch, updateCollection, updateDashboard } from "@nodo/db";
import type { Tx } from "@nodo/db";
import type { ModuleCollection } from "@nodo/plugin-sdk";
import { CLAVES, DIAS_DE_FRECUENCIA, MIEMBROS, MONEDAS, PROPIOS, SOLO_MODULO, colecciones } from "./esquema.ts";
import { type GastoYo, type MiembroYo, type QuehacerYo, nombresDeYo, planDeGastos, quehacerDeYo, resolverNombres } from "./desdeyo.ts";
import { MARCAS, tablerosCasa } from "./tableros.ts";

// Convertir un área de Casa genérica (la de la plantilla, o la que llegó de «yo») en el área del módulo. Todo en la
// transacción de quien llama: lo que falla no deja nada a medias. Repetirla no cambia nada, y lo que escribe lleva un
// mismo lote, con el que se deshace.

export interface Informe {
  ya_convertida: boolean;
  colecciones: { creadas: string[]; adoptadas: string[]; restauradas: string[]; con_campos_nuevos: { coleccion: string; campos: string[] }[]; aflojados?: { coleccion: string; campos: string[] }[] };
  quehaceres: { con_responsable: number; sin_responsable: { quehacer: string; tarea: string }[]; con_frecuencia: number };
  tableros: { creados: string[]; reemplazados: string[]; restaurados: string[]; ajustados?: { tablero: string; columnas_quitadas: number; bloques_quitados: number; oculto: boolean }[] };
  /** Lo que venía de «yo» (gastos con nombres de texto, quehaceres con «cada» y «personas»). */
  desde_yo: { gastos: number; partes: number; liquidaciones: number; quehaceres: number; omitidos: { gasto: string; motivo: string }[] };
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

/** Lo que Casa define de cada colección, incluida la de anotaciones importadas si el área ya la trae. */
const definicion: Record<string, ModuleCollection> = { ...colecciones, miembros: MIEMBROS };

const invalido = (m: string, detalle?: unknown): never => {
  throw new DomainError("invalido", m, detalle);
};

/** Un dinero de moneda fija (así llega de «yo») pasa a decir su moneda en cada registro, como lo quiere Casa. */
const monedaFijaAdoptable = (tiene: FieldDef, def: FieldDef) => Boolean(def.moneda_en && !tiene.moneda_en && tiene.moneda && (MONEDAS as readonly string[]).includes(tiene.moneda));

/** Lo que impide que una colección que ya existe pase a ser la del módulo: un campo con otro tipo, o una clave que otra cosa ya ocupa. */
function choquesDe(clave: string, c: ColeccionExistente): string[] {
  if (c.owner_module === "casa") return [];
  if (c.owner_module) return [`la colección «${clave}» ya es del módulo «${c.owner_module}»`];
  const faltas: string[] = [];
  for (const [k, def] of Object.entries(definicion[clave]!.campos)) {
    const tiene = c.schema.campos[k];
    if (!tiene) continue;
    if (tiene.tipo !== def.tipo) faltas.push(`«${clave}.${k}» es de tipo ${tiene.tipo} y Casa necesita ${def.tipo}`);
    else if (def.tipo === "relacion" && tiene.coleccion !== def.coleccion) faltas.push(`«${clave}.${k}» apunta a «${tiene.coleccion}» y Casa necesita «${def.coleccion}»`);
    else if (def.tipo === "dinero" && (tiene.moneda_en ?? null) !== (def.moneda_en ?? null) && (tiene.moneda ?? null) !== (def.moneda ?? null) && !monedaFijaAdoptable(tiene, def)) faltas.push(`«${clave}.${k}» maneja la moneda de otra manera que Casa`);
  }
  return faltas;
}

/** El esquema de una colección con los campos del módulo que le faltan; lo que ya tiene queda como está. */
function esquemaFusionado(clave: string, c: ColeccionExistente): { schema: Schema; anadidos: string[]; aflojados: string[]; cambia: boolean } {
  const campos: Record<string, FieldDef> = { ...c.schema.campos };
  const orden = [...(c.schema.orden ?? Object.keys(c.schema.campos))];
  const anadidos: string[] = [];
  let cambia = false;
  for (const [k, def] of Object.entries(definicion[clave]!.campos)) {
    if (!campos[k]) {
      campos[k] = def;
      orden.push(k);
      anadidos.push(k);
    } else if (campos[k]!.tipo === "dinero" && monedaFijaAdoptable(campos[k]!, def)) {
      const { moneda: _fija, ...resto } = campos[k]!;
      campos[k] = { ...resto, moneda_en: def.moneda_en! };
      cambia = true;
    } else if (Boolean(campos[k]!.oculto) !== Boolean(def.oculto)) {
      // el nombre libre de la plantilla se retira; un campo que una conversión anterior ocultó al deshacerse vuelve a verse
      campos[k] = { ...campos[k]!, oculto: def.oculto ?? false };
      cambia = true;
    }
  }
  // un campo obligatorio que el módulo no conoce (los de «yo») impediría a Casa escribir: deja de serlo, y el dato se queda
  const aflojados = Object.keys(campos).filter((k) => !definicion[clave]!.campos[k] && campos[k]!.requerido);
  for (const k of aflojados) campos[k] = { ...campos[k]!, requerido: false };
  return { schema: { campos, orden }, anadidos, aflojados, cambia: cambia || anadidos.length > 0 || aflojados.length > 0 };
}

export async function convertirArea(tx: Tx, areaId: string, o: { motivo: string; hoy: string; personas?: Record<string, string> | undefined }): Promise<Informe> {
  const { rows: areas } = await tx.query("select module from areas where id = $1", [areaId]);
  if (areas[0]?.module !== "casa") invalido("esa área no es de Casa: solo un área de Casa se convierte");
  const { rows } = await tx.query("select id, key, name, schema, version, archived, owner_module from collections where area_id = $1", [areaId]);
  const existentes = new Map<string, ColeccionExistente>((rows as ColeccionExistente[]).map((c) => [c.key, c]));

  // las anotaciones importadas se adoptan si el área ya las tiene; un área nueva no las crea
  const claves = [...CLAVES, ...(existentes.get("miembros") && !existentes.get("miembros")!.archived ? ["miembros"] : [])];

  const vacio: Informe = { ya_convertida: true, colecciones: { creadas: [], adoptadas: [], restauradas: [], con_campos_nuevos: [] }, quehaceres: { con_responsable: 0, sin_responsable: [], con_frecuencia: 0 }, tableros: { creados: [], reemplazados: [], restaurados: [] }, desde_yo: { gastos: 0, partes: 0, liquidaciones: 0, quehaceres: 0, omitidos: [] }, lote: null };
  if (claves.every((k) => existentes.get(k)?.owner_module === "casa" && !existentes.get(k)!.archived)) {
    // ya es del módulo; solo faltaría poner al día los tableros, que no se tocan sin que alguien lo pida
    return vacio;
  }

  const choques: string[] = [];
  for (const clave of claves) {
    const c = existentes.get(clave);
    if (c) choques.push(...choquesDe(clave, c));
  }
  if (choques.length) invalido(`el área no se puede convertir todavía: ${choques[0]}${choques.length > 1 ? ` (y ${choques.length - 1} más: mira «detalle.choques»)` : ""}`, { choques });

  // lo que venía de «yo»: sus nombres de texto se vuelven personas del área antes de escribir nada
  const { rows: gente } = await tx.query("select user_id, name, username from app.area_people($1)", [areaId]);
  const vivos = async (clave: string) => {
    const c = existentes.get(clave);
    return c && !c.archived ? ((await tx.query("select id, version, data from records where collection_id = $1 and not archived order by id", [c.id])).rows as { id: string; version: number; data: Record<string, any> }[]) : [];
  };
  const esUuid = (v: unknown) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
  const fija = existentes.get("gastos")?.schema.campos.monto?.moneda ?? null;
  const gastosYo: GastoYo[] = existentes.get("gastos")?.owner_module ? [] : (await vivos("gastos")).filter((r) => !esUuid(r.data.pago)).map((r) => ({ id: r.id, version: r.version, concepto: String(r.data.concepto ?? ""), monto: r.data.monto, pago: String(r.data.pago ?? ""), fecha: r.data.fecha ?? null, moneda: r.data.moneda ?? fija, entre: r.data.entre, partes: r.data.partes, renglones: r.data.renglones, tipo: r.data.tipo, a: r.data.a }));
  const quehaceresYo: QuehacerYo[] = existentes.get("quehaceres")?.owner_module ? [] : (await vivos("quehaceres")).filter((r) => r.data.cada != null || Array.isArray(r.data.personas) || r.data.ultima != null || r.data.hecho_por != null).map((r) => ({ id: r.id, version: r.version, tarea: String(r.data.tarea ?? ""), cada: r.data.cada, ultima: r.data.ultima, hecho_por: r.data.hecho_por, personas: r.data.personas, pausada: r.data.pausada }));
  const miembros: MiembroYo[] = (await vivos("miembros")).map((r) => ({ nombre: String(r.data.nombre ?? ""), mostrar: r.data.mostrar, desde: r.data.desde, hasta: r.data.hasta, parte: r.data.parte }));
  const personasArea = gente.map((p) => ({ id: p.user_id as string, nombre: p.name as string, usuario: p.username as string }));
  const resueltos = resolverNombres(nombresDeYo(gastosYo, quehaceresYo, gastosYo.length || quehaceresYo.length ? miembros : []), personasArea, o.personas, miembros);
  if (resueltos.sin.length) invalido(`falta decir quién es ${resueltos.sin.map((n) => `«${n}»`).join(", ")} en el área: manda «personas» con cada nombre de «yo» y el nombre o usuario de la persona`, { nombres_sin_persona: resueltos.sin });
  const planGastos = planDeGastos(gastosYo, miembros, resueltos.ids, o.hoy);
  const patchesYo = new Map(quehaceresYo.map((q) => [q.id, quehacerDeYo(q, resueltos.ids, o.hoy)] as const));

  const lote = randomUUID();
  const informe: Informe = { ...vacio, ya_convertida: false, colecciones: { creadas: [], adoptadas: [], restauradas: [], con_campos_nuevos: [] }, lote };
  const ids: Record<string, string> = {};

  for (const clave of claves) {
    const c = existentes.get(clave);
    const def = definicion[clave]!;
    if (!c) {
      const schema = { campos: def.campos, orden: Object.keys(def.campos) };
      ids[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason: o.motivo, ownerModule: "casa", moduleWritesOnly: def.soloModulo === true, ...(def.propios ? { ownRules: def.propios } : {}), batch: lote })).id;
      informe.colecciones.creadas.push(clave);
      continue;
    }
    ids[clave] = c.id;
    if (c.owner_module === "casa") continue;
    const { schema, anadidos, aflojados, cambia } = esquemaFusionado(clave, c);
    let version = c.version;
    if (cambia) {
      const hecho = await updateCollection(tx, { collectionId: c.id, version, reason: o.motivo, schema, batch: lote });
      version = (hecho.snapshot as { version: number }).version;
      if (anadidos.length) informe.colecciones.con_campos_nuevos.push({ coleccion: clave, campos: anadidos });
      if (aflojados.length) (informe.colecciones.aflojados ??= []).push({ coleccion: clave, campos: aflojados });
    }
    if (c.archived) {
      await updateCollection(tx, { collectionId: c.id, version, reason: o.motivo, archived: false, batch: lote });
      informe.colecciones.restauradas.push(clave);
    }
    informe.colecciones.adoptadas.push(clave);
  }

  // quehaceres de la plantilla: «Yo» es quien lo escribió, un nombre del área es esa persona y «Semanal» es cada 7 días
  const porNombre = new Map<string, string>(gente.flatMap((p) => [[normalizeConcept(p.name), p.user_id], [normalizeConcept(p.username), p.user_id]] as [string, string][]));
  const { rows: quehaceres } = await tx.query("select id, version, data, created_by from records where collection_id = $1 and not archived order by id", [ids.quehaceres]);
  for (const r of quehaceres) {
    const d = r.data as Record<string, unknown>;
    const patch: Record<string, unknown> = { ...(patchesYo.get(r.id) ?? {}) };
    if (patchesYo.get(r.id)) informe.desde_yo.quehaceres++;
    if (!patch.responsable_id && !d.responsable_id && typeof d.responsable === "string" && d.responsable.trim()) {
      const texto = normalizeConcept(d.responsable);
      const quien = /^(yo|tu)$/.test(texto) ? (gente.some((p) => p.user_id === r.created_by) ? (r.created_by as string) : undefined) : porNombre.get(texto);
      if (quien) {
        patch.responsable_id = quien;
        informe.quehaceres.con_responsable++;
      } else informe.quehaceres.sin_responsable.push({ quehacer: r.id, tarea: String(d.tarea ?? "") });
    }
    if (patch.cada_dias === undefined && d.cada_dias == null && d.hecho !== true && typeof d.frecuencia === "string" && DIAS_DE_FRECUENCIA[d.frecuencia]) {
      patch.cada_dias = DIAS_DE_FRECUENCIA[d.frecuencia];
      informe.quehaceres.con_frecuencia++;
    }
    if (Object.keys(patch).length) await applyChange(tx, { collectionId: ids.quehaceres!, recordId: r.id, change: { kind: "update", patch, version: r.version }, reason: o.motivo, unit: "centavos", batch: lote });
  }

  // gastos de «yo»: cada uno lleva ahora sus partes; un pago entre personas pasa a ser una liquidación
  for (const g of planGastos.gastos) {
    await applyChange(tx, { collectionId: ids.gastos!, recordId: g.id, change: { kind: "update", patch: { pago: g.pago, moneda: g.moneda, fecha: g.fecha }, version: g.version }, reason: o.motivo, unit: "centavos", batch: lote });
    for (const p of g.partes) await applyChange(tx, { collectionId: ids.partes!, change: { kind: "create", data: { gasto: g.id, persona: p.persona, monto: p.monto, moneda: g.moneda } }, reason: o.motivo, unit: "centavos", batch: lote });
    informe.desde_yo.gastos++;
    informe.desde_yo.partes += g.partes.length;
  }
  for (const l of planGastos.liquidaciones) {
    await applyChange(tx, { collectionId: ids.liquidaciones!, change: { kind: "create", data: { fecha: l.fecha, de: l.de, a: l.a, monto: l.monto, moneda: l.moneda, nota: "Pago de «yo»" } }, reason: o.motivo, unit: "centavos", batch: lote });
    await applyChange(tx, { collectionId: ids.gastos!, recordId: l.gasto, change: { kind: "archive", version: l.version }, reason: o.motivo, batch: lote });
    informe.desde_yo.liquidaciones++;
  }
  informe.desde_yo.omitidos = planGastos.omitidos;

  // desde aquí las colecciones son del módulo: la base impone sus reglas
  await tx.query("select app.casa_adopt($1, $2::text[], $3::text[], $4::jsonb)", [areaId, claves, claves.includes("miembros") ? [...SOLO_MODULO, "miembros"] : SOLO_MODULO, JSON.stringify(PROPIOS)]);

  // tableros: los de Casa que falten se crean; el de la plantilla que nadie editó se reemplaza; uno editado se deja y el nuevo va aparte
  const notas = (await tx.query("select id from collections where area_id = $1 and key = 'notas'", [areaId])).rows[0]?.id as string | undefined;
  const { rows: tableros } = await tx.query("select id, name, version, definition, visible from dashboards where area_id = $1 order by id", [areaId]);
  const bloquesDe = (def: { bloques?: { id: string }[] }) => (def.bloques ?? []).map((b) => b.id);
  const DE_PLANTILLA: Record<string, string[]> = {
    "Hoy en casa": ["pendientes", "vence", "nota", "quehaceres", "turnos", "super", "por-lugar", "caduca"],
    "Vencimientos y despensa": ["calendario", "garantias", "costo-tipo", "despensa-lugar", "caduca-pronto"],
  };
  const reemplazados = new Set<string>();
  for (const nuevo of tablerosCasa({ ...ids, ...(notas ? { notas } : {}) })) {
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
      reemplazados.add(intacto.id);
      informe.tableros.reemplazados.push(nuevo.nombre);
      continue;
    }
    const nombre = tableros.some((t) => t.visible && t.name === nuevo.nombre) ? `${nuevo.nombre} (Casa)` : nuevo.nombre;
    await createDashboard(tx, { areaId, name: nombre, definition, reason: o.motivo, batch: lote });
    informe.tableros.creados.push(nombre);
  }
  await ajustarTablerosPrevios(tx, areaId, tableros.filter((t) => !reemplazados.has(t.id)), informe, o.motivo, lote);
  return informe;
}

/** Los campos que nombra un bloque (o una cifra de una tira), sin contar las columnas de «campos». */
const camposQueNombra = (o: Record<string, any>): unknown[] => [o.campo, o.campo_etiqueta, o.campo_meta, o.campo_titulo, o.campo_fecha, o.campo_valor, o.orden?.campo, o.agrupar_por?.campo, o.agrupar_por?.campo_fecha, o.tendencia?.campo_fecha, ...(o.filtro ?? []).map((f: Record<string, unknown>) => f.campo)];

/**
 * Los tableros que el área ya tenía (los de «yo») no pueden mostrar los campos que ahora guardan una persona por su id: en
 * una lista se quita esa columna; un bloque que agrupa, filtra u ordena por uno se quita, y un tablero que se queda sin
 * bloques se oculta. Todo con el lote, así que deshacer la conversión los deja como estaban.
 */
async function ajustarTablerosPrevios(tx: Tx, areaId: string, tableros: { id: string; name: string; version: number; definition: any; visible: boolean }[], informe: Informe, motivo: string, lote: string): Promise<void> {
  const { rows } = await tx.query("select id, schema from collections where area_id = $1 and owner_module = 'casa'", [areaId]);
  const ocultos = new Map<string, Set<string>>(rows.map((c) => [c.id as string, new Set(Object.entries((c.schema as Schema).campos).filter(([, d]) => d.oculto).map(([k]) => k))]));
  for (const t of tableros.filter((x) => x.visible)) {
    let columnas = 0;
    const bloques = (t.definition.bloques ?? []).flatMap((b: { tipo: string; opciones: Record<string, any> }) => {
      const subs: Record<string, any>[] = b.tipo === "tira" ? (b.opciones.cifras ?? []) : [b.opciones];
      if (subs.some((s) => camposQueNombra(s).some((k) => typeof k === "string" && ocultos.get(s.coleccion)?.has(k)))) return [];
      if (b.tipo === "tira" || !Array.isArray(b.opciones.campos) || !ocultos.has(b.opciones.coleccion)) return [b];
      const campos = b.opciones.campos.filter((k: string) => !ocultos.get(b.opciones.coleccion)!.has(k));
      const sin = { ...b, opciones: { ...b.opciones, campos } };
      // sin esa columna, el bloque puede dejar de valer (otra opción la nombraba): entonces se quita entero
      const vale = (() => { try { return Boolean(validateDashboard({ bloques: [sin] })); } catch { return false; } })();
      if (!campos.length || !vale) return [];
      columnas += b.opciones.campos.length - campos.length;
      return [sin];
    });
    const quitados = (t.definition.bloques ?? []).length - bloques.length;
    if (!columnas && !quitados) continue;
    const ids = new Set(bloques.map((b: { id: string }) => b.id));
    const definition = bloques.length ? validateDashboard({ ...t.definition, bloques, ...(t.definition.orden_movil ? { orden_movil: t.definition.orden_movil.filter((id: string) => ids.has(id)) } : {}) }) : undefined;
    const hecho = await updateDashboard(tx, { dashboardId: t.id, version: t.version, reason: motivo, batch: lote, ...(definition ? { definition } : { visible: false }) });
    t.version = (hecho.snapshot as { version: number }).version;
    if (definition) t.definition = definition;
    else t.visible = false;
    (informe.tableros.ajustados ??= []).push({ tablero: t.name, columnas_quitadas: columnas, bloques_quitados: quitados, oculto: !definition });
  }
}

/**
 * Deshace una conversión: las colecciones vuelven a ser del área y se deshace, del renglón más nuevo al más viejo, todo lo del lote.
 * Los campos que la conversión añadió quedan ocultos (los datos no se borran) y el área sigue siendo de Casa.
 */
export async function deshacerConversion(tx: Tx, areaId: string, lote: string, motivo: string): Promise<{ deshechos: number }> {
  const { rows } = await tx.query(
    `select count(*) filter (where l.area_id = $2) as propios, count(*) filter (where l.area_id is distinct from $2) as ajenos,
            count(*) filter (where l.area_id = $2 and l.target_type = 'collection' and exists (select 1 from collections c where c.id = l.target_id and c.owner_module = 'casa')) as colecciones
     from ledger l where l.batch = $1`,
    [lote, areaId],
  );
  if (Number(rows[0].ajenos) > 0 || Number(rows[0].propios) === 0) throw new DomainError("no_existe", "no hay ninguna conversión con ese lote en esta área, o no la puedes ver");
  // una conversión siempre toca colecciones de Casa; el lote de cualquier otra carga no, y soltarlas quitaría las reglas del módulo
  if (Number(rows[0].colecciones) === 0) throw new DomainError("invalido", "ese lote no es el de una conversión de Casa: «deshacer_conversion» solo deshace la que respondió «convertir_area»");
  await tx.query("select app.casa_release_area($1)", [areaId]);
  return { deshechos: await undoBatch(tx, lote, motivo) };
}
