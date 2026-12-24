import { createHash } from "node:crypto";
import type { FieldDef } from "@nodo/core";
import { type DineroDeColeccion, type Tx, createCollection, createDashboard, declararDinero } from "@nodo/db";
import { type AvisosDeModulo, registrarAvisos } from "./avisos.ts";
import type { ContextoSync, ResultadoSync } from "./conectores.ts";
import type { ActionDef } from "./index.ts";

/** Una colección que un módulo siembra en cada área suya. Sus campos propios no cambian después. */
export interface ModuleCollection {
  nombre: string;
  campos: Record<string, FieldDef>;
  /**
   * Con una llave, solo las acciones del módulo escriben aquí (con sus confirmaciones y sus reglas); las genéricas del
   * núcleo, y deshacer por ellas, se rechazan. Una persona con sesión sigue editando sus registros. Lo impone la base.
   */
  soloModulo?: true;
  /** Lo que solo escribe la propia persona (con sesión o con llave); quien define el área corrige lo de cualquiera. Lo impone la base. */
  propios?: PropiosDeColeccion;
}

/**
 * Reglas de «cada quien anota lo suyo» de una colección (columna `own_rules`, migración 0026). Los campos de persona guardan
 * el id de la persona; las acciones del propio módulo se rigen por su código en lo de los campos, y por la base en lo demás.
 */
export interface PropiosDeColeccion {
  /** Editar, archivar o restaurar lo hace quien lo creó. */
  soloCreador?: true;
  /** El campo dice de quién es la fila: se crea a su nombre y solo esa persona la cambia. */
  filaDe?: string;
  /** Al escribirse, estos campos guardan a la propia persona (o nadie). */
  soloPropio?: string[];
  /** En cada grupo, al menos un campo es la propia persona (una liquidación: quien paga o quien recibe). */
  alMenosUno?: string[][];
  /** Solo cambia quien lo tiene (un turno); uno libre solo lo toma quien lo pide para sí. */
  cedible?: string[];
  /** Apuntan a un registro que creó la propia persona (las partes de su gasto). */
  relacionPropia?: string[];
}

/**
 * Un módulo es lo que hace especial a un área (docs/arquitectura.md §1): sus colecciones, sus tableros
 * por defecto y sus acciones. Vive en `modules/<id>` y no importa de otro módulo.
 */
export interface ModuleDef {
  id: string;
  version: number;
  colecciones: Record<string, ModuleCollection>;
  /** Los tableros por defecto; reciben el id de cada colección sembrada, por clave. */
  tableros(colecciones: Record<string, string>): { nombre: string; definicion: unknown }[];
  acciones: ActionDef[];
  /** Los avisos que aporta el módulo (el resumen de la mañana); sin ellos, no aporta ninguno. */
  avisos?: AvisosDeModulo;
  /** Qué registros suyos son gastos y cómo se leen, por colección: con eso se conectan con Finanzas (docs/plan/conexiones.md). */
  dinero?: Record<string, DineroDeColeccion>;
  /**
   * Lo que trae cada sincronización de un servicio a las colecciones del módulo, por «conector.sincronizacion»
   * (`hevy.entrenos`). El conector de la librería la declara y delega aquí: la librería no importa de los módulos.
   */
  sincronizadores?: Record<string, Sincronizador>;
}

export type Sincronizador = (ctx: ContextoSync) => Promise<ResultadoSync>;
const sincronizadores = new Map<string, Sincronizador>();
/** Lo que un módulo registró para «conector.sincronizacion»; undefined si ese módulo no está cargado. */
export const sincronizadorDe = (clave: string): Sincronizador | undefined => sincronizadores.get(clave);

export function defineModule(def: ModuleDef): ModuleDef {
  if (def.avisos) registrarAvisos(def.id, def.avisos);
  if (def.dinero) declararDinero(def.id, def.dinero);
  for (const [clave, f] of Object.entries(def.sincronizadores ?? {})) sincronizadores.set(clave, f);
  return def;
}

/**
 * Siembra en un área las colecciones (marcadas como del módulo) y los tableros de su módulo.
 * Quien llama ya comprobó que la persona define en esa área.
 */
export async function seedModule(tx: Tx, module: Pick<ModuleDef, "id" | "colecciones" | "tableros">, areaId: string, reason: string): Promise<{ colecciones: Record<string, string>; tableros: string[] }> {
  const colecciones: Record<string, string> = {};
  for (const [clave, def] of Object.entries(module.colecciones)) {
    const schema = { campos: def.campos, orden: Object.keys(def.campos) };
    colecciones[clave] = (await createCollection(tx, { areaId, key: clave, name: def.nombre, schema, reason, ownerModule: module.id, moduleWritesOnly: def.soloModulo === true, ...(def.propios ? { ownRules: def.propios } : {}) })).id;
  }
  const tableros: string[] = [];
  for (const t of module.tableros(colecciones)) tableros.push((await createDashboard(tx, { areaId, name: t.nombre, definition: t.definicion, reason })).id);
  return { colecciones, tableros };
}

/** Una huella corta de lo que el módulo siembra (versión, colecciones y tableros): cambia cuando cambia algo que sus áreas deben recibir. */
export function huellaDeModulo(m: Pick<ModuleDef, "version" | "colecciones" | "tableros">): string {
  const claves = Object.fromEntries(Object.keys(m.colecciones).map((k) => [k, k]));
  return createHash("sha256").update(JSON.stringify([m.version, m.colecciones, m.tableros(claves)])).digest("hex").slice(0, 16);
}
