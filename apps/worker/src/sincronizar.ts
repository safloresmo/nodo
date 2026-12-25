import { randomUUID } from "node:crypto";
import { DomainError } from "@nodo/core";
import { type Actor, type Llavero, type Pool, type Tx, applyChange, datosAsociados, withActor } from "@nodo/db";
import { type ConnectorRegistry, type OpcionesRed, type RegistroExterno, type SinInstanteDef, type SincronizacionDef, PREFIJO_OAUTH1, PREFIJO_OAUTH2, desempaquetarTokens, ejecutarConConexion, esDeOAuth1, esDeOAuth2, taparSecreto } from "@nodo/plugin-sdk";
import type { Manejador } from "./cola.ts";

// Sincronizaciones de los conectores: un trabajo por conexión que actúa como la persona
// con la llave propia de la conexión («Hevy · Ana» en el libro). Primero trae lo del servicio, sin transacción
// abierta; luego lo escribe todo por la puerta de siempre (`applyChange`) con una huella por id externo y un lote por
// corrida, y avanza la posición solo si todo se escribió: o entra todo o no entra nada.

export interface ConfigDeSync {
  pool: Pool;
  conectores: ConnectorRegistry;
  llavero: Llavero;
  red?: OpcionesRed;
  /** Fallos seguidos tras los que la conexión queda «con error» y deja de programarse. */
  maxFallos?: number;
}

export interface ResumenDeSync {
  creados: number;
  cambiados: number;
  archivados: number;
  lote: string;
  /** Ya existían (con el mismo origen e instante, sin el identificador externo): se reconocen y solo se completan en lo que les falta. */
  adoptados: number;
  /** Chocaron con una regla de la base o dependían de uno omitido: no entran, y la corrida sigue con el resto. */
  saltados: number;
  /** Por qué se saltaron (los primeros, sin cifras). */
  motivos: string[];
  /** Migrados sin hora que una corrida anterior había duplicado: se archivaron (se pueden restaurar). */
  reparados: number;
  /** Migrados sin hora que no coinciden con los del servicio de ese día: se dejan como están para que la persona los revise. */
  revisar: number;
}

/** Un registro que no puede entrar sin que eso tumbe la corrida: lo demás sigue. */
class RegistroOmitido extends Error {}
const esChoque = (e: unknown): boolean => e instanceof RegistroOmitido || (e instanceof DomainError && ["invalido", "repetido", "conflicto"].includes(e.code));

type Posiciones = Record<string, unknown>;

const vacio = (v: unknown): boolean => v === null || v === undefined || v === "";
const num = (v: unknown): number | null => (typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? (Number.isFinite(Number(v)) ? Number(v) : null) : null);
const igual = (a: unknown, b: unknown): boolean => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

/** Cuál de los candidatos (los migrados sin hora de ese día) corresponde a `dato`: el que más se acerque, o el del mismo texto. */
function elegir(si: SinInstanteDef, dato: Record<string, unknown>, candidatos: { id: string; data: Record<string, unknown> }[]): string | null {
  if (si.medida) {
    const n = num(dato[si.medida.campo]);
    let mejor: { id: string; d: number } | null = null;
    for (const c of candidatos) {
      const m = num(c.data[si.medida.campo]);
      if (n === null || m === null) continue;
      const d = Math.abs(m - n);
      if (d <= si.medida.tolerancia && (!mejor || d < mejor.d)) mejor = { id: c.id, d };
    }
    return mejor?.id ?? null;
  }
  if (si.texto) return candidatos.find((c) => igual(c.data[si.texto!], dato[si.texto!]))?.id ?? null;
  return null;
}

/** Los registros del día que el servicio trae sin hora: ya hay uno migrado que es el mismo, y se le asigna. */
async function asignarSinHora(tx: Tx, coleccion: string, si: SinInstanteDef, pendientes: RegistroExterno[]): Promise<Map<RegistroExterno, string>> {
  const asignados = new Map<RegistroExterno, string>();
  const porDia = new Map<string, RegistroExterno[]>();
  for (const r of pendientes) {
    const clave = si.claves.map((k) => String(r.datos[k] ?? "")).join("|");
    porDia.set(clave, [...(porDia.get(clave) ?? []), r]);
  }
  for (const delDia of porDia.values()) {
    const cond = si.claves.map((_, i) => `coalesce(data ->> $${2 + 2 * i}, '') = $${3 + 2 * i}`).join(" and ");
    const args = si.claves.flatMap((k) => [k, String(delDia[0]!.datos[k] ?? "")]);
    const candidatos: { id: string; data: Record<string, unknown> }[] = (await tx.query(`select id, data from records where collection_id = $1 and not archived and coalesce(data ->> '${si.vacio.replace(/[^\w]/g, "")}', '') = '' and ${cond} order by id`, [coleccion, ...args])).rows;
    const usados = new Set<string>();
    const libres = () => candidatos.filter((c) => !usados.has(c.id));
    const sinAsignar: RegistroExterno[] = [];
    for (const r of delDia) {
      const id = elegir(si, r.datos, libres());
      if (id) {
        usados.add(id);
        asignados.set(r, id);
      } else sinAsignar.push(r);
    }
    // ninguno coincide: el primero del día, si el servicio lo pide así
    for (const r of sinAsignar) {
      const resto = libres();
      if (si.primero && resto.length > 0) {
        usados.add(resto[0]!.id);
        asignados.set(r, resto[0]!.id);
      }
    }
  }
  return asignados;
}

/**
 * Lo que una corrida anterior duplicó: un migrado sin hora y, el mismo día, uno del servicio con su hora. Se archiva (nunca se borra:
 * se restaura desde el libro) el migrado que coincide; el que no coincide se deja y se cuenta para revisar.
 */
async function repararSinHora(tx: Tx, coleccion: string, si: SinInstanteDef, nombre: string, lote: string, total: ResumenDeSync): Promise<void> {
  const { rows } = await tx.query("select id, version, data, fingerprint from records where collection_id = $1 and not archived order by id", [coleccion]);
  const dias = new Map<string, { migrados: typeof rows; servicio: typeof rows }>();
  for (const r of rows) {
    const clave = si.claves.map((k) => String(r.data[k] ?? "")).join("|");
    const enServicio = !vacio(r.data[si.vacio]) && String(r.fingerprint ?? "").startsWith("conector:");
    const migrado = vacio(r.data[si.vacio]) && !String(r.fingerprint ?? "").startsWith("conector:");
    if (!enServicio && !migrado) continue;
    const d = dias.get(clave) ?? { migrados: [], servicio: [] };
    (enServicio ? d.servicio : d.migrados).push(r);
    dias.set(clave, d);
  }
  for (const d of dias.values()) {
    if (d.migrados.length === 0 || d.servicio.length === 0) continue;
    const libres = [...d.migrados];
    for (const del of d.servicio) {
      const id = elegir(si, del.data, libres) ?? (si.medida || si.texto ? null : libres[0]?.id ?? null);
      if (!id) continue;
      const m = libres.splice(libres.findIndex((x) => x.id === id), 1)[0]!;
      await tx.query("savepoint reparar");
      try {
        await applyChange(tx, { collectionId: coleccion, recordId: m.id, change: { kind: "archive", version: m.version }, reason: `Duplicado migrado sin hora: ya está con su hora desde ${nombre}`, batch: lote });
        await tx.query("release savepoint reparar");
        total.reparados++;
      } catch (error) {
        if (!esChoque(error)) throw error;
        await tx.query("rollback to savepoint reparar");
        libres.push(m);
      }
    }
    // los que quedan no coinciden con ninguno del servicio de ese día: no se tocan
    if (libres.length > 0) {
      total.revisar += libres.length;
      const motivo = "hay un registro migrado sin hora que no coincide con los del servicio del mismo día: revísalo";
      if (!total.motivos.includes(motivo) && total.motivos.length < 3) total.motivos.push(motivo);
    }
  }
}

async function escribir(tx: Tx, conexion: string, nombre: string, area: string, s: SincronizacionDef, permitidas: string[], registros: RegistroExterno[], lote: string, total: ResumenDeSync, otras: string[]): Promise<void> {
  const colecciones = new Map<string, string>();
  const coleccionDe = async (clave: string | undefined): Promise<string> => {
    if (clave && !colecciones.has(clave)) {
      if (clave !== s.coleccion && !permitidas.includes(clave)) throw new Error(`el conector no declara la colección «${clave}» en «escribe»`);
      const { rows } = await tx.query("select id from collections where area_id = $1 and key = $2 and not archived", [area, clave]);
      // sin tope de escritura la colección ni se ve: se distingue para decir la causa real
      if (!rows[0] && !(await tx.query("select app.can($1, 'write') as ok", [area])).rows[0].ok) throw new Error("la llave de la conexión no tiene permiso de escritura en el área");
      if (!rows[0]) throw new Error(`la colección «${clave}» no existe en el área`);
      colecciones.set(clave, rows[0].id);
    }
    return colecciones.get(clave!)!;
  };
  const prefijo = `conector:${conexion}:`;
  // los registros de esta corrida por colección e id externo: lo que otro registro de la corrida apunta (un ejercicio a su entrenamiento)
  const vistos = new Map<string, string>();
  // lo migrado sin hora (el día, sin el instante): se decide antes de recorrer, mirando todo el día a la vez
  let asignados = new Map<RegistroExterno, string>();
  const si = s.sinInstante;
  if (si && s.coleccion) {
    const principal = await coleccionDe(s.coleccion);
    const pendientes: RegistroExterno[] = [];
    for (const r of registros) {
      if (r.archivado || (r.coleccion ?? s.coleccion) !== s.coleccion || r.refs || vacio(r.datos[si.vacio])) continue;
      const ya = await tx.query("select 1 from records where collection_id = $1 and fingerprint = any($2::text[]) and not archived limit 1", [principal, [`${prefijo}${r.id}`, ...(r.huellasAnteriores ?? []), ...otras.map((o) => `conector:${o}:${r.id}`)]]);
      if (ya.rowCount) continue;
      if (r.igualA?.length) {
        const cond = r.igualA.map((_, i) => `coalesce(data ->> $${2 + 2 * i}, '') = $${3 + 2 * i}`).join(" and ");
        const args = r.igualA.flatMap((k) => [k, vacio(r.datos[k]) ? "" : String(r.datos[k])]);
        if ((await tx.query(`select 1 from records where collection_id = $1 and not archived and ${cond} limit 1`, [principal, ...args])).rowCount) continue;
      }
      pendientes.push(r);
    }
    if (pendientes.length > 0) asignados = await asignarSinHora(tx, principal, si, pendientes);
  }
  const uno = async (r: RegistroExterno): Promise<void> => {
    const clave = r.coleccion ?? s.coleccion!;
    const coleccion = await coleccionDe(clave);
    const huella = `${prefijo}${r.id}`;
    const datos: Record<string, unknown> = { ...r.datos };
    for (const [campo, ref] of Object.entries(r.refs ?? {})) {
      const id = vistos.get(`${ref.coleccion}|${ref.id}`) ?? (await tx.query("select id from records where collection_id = $1 and fingerprint = any($2::text[]) and not archived order by (fingerprint = $3) desc limit 1", [await coleccionDe(ref.coleccion), [`${prefijo}${ref.id}`, ...otras.map((o) => `conector:${o}:${ref.id}`)], `${prefijo}${ref.id}`])).rows[0]?.id;
      if (!id) {
        if (r.archivado) return;
        throw new RegistroOmitido("depende de un registro que no entró");
      }
      datos[campo] = id;
    }
    // una huella anterior (de una importación) cuenta como la de la conexión: lo ya traído se reconoce y no se duplica
    let actual = (await tx.query("select id, data, version, archived from records where collection_id = $1 and fingerprint = any($2::text[]) order by archived, (fingerprint = $3) desc, id desc limit 1", [coleccion, [huella, ...(r.huellasAnteriores ?? []), ...otras.map((o) => `conector:${o}:${r.id}`)], huella])).rows[0];
    // lo que ya está con el mismo origen e instante pero con otra huella (lo migrado de otra aplicación) es el mismo registro
    let adoptado = false;
    if (!actual && !r.archivado && r.igualA?.length) {
      const cond = r.igualA.map((_, i) => `coalesce(data ->> $${2 + 2 * i}, '') = $${3 + 2 * i}`).join(" and ");
      const args = r.igualA.flatMap((k) => [k, datos[k] === null || datos[k] === undefined ? "" : String(datos[k])]);
      actual = (await tx.query(`select id, data, version, archived from records where collection_id = $1 and not archived and ${cond} order by id limit 1`, [coleccion, ...args])).rows[0];
      adoptado = Boolean(actual);
    }
    // un migrado del mismo día, sin hora: se le pone la hora y se completa lo que le falta
    const sinHora = asignados.get(r);
    if (!actual && sinHora) {
      actual = (await tx.query("select id, data, version, archived from records where id = $1 and not archived", [sinHora])).rows[0];
      adoptado = Boolean(actual);
    }
    if (!actual) {
      if (r.archivado) return;
      const hecho = await applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: datos }, reason: `Sincronizado desde ${nombre}`, fingerprint: huella, batch: lote, unit: "centavos" });
      vistos.set(`${clave}|${r.id}`, hecho.recordId);
      total.creados++;
    } else if (r.archivado) {
      if (!actual.archived) {
        await archivarHijos(tx, conexion, otras, area, r, lote, total, coleccionDe, nombre);
        await applyChange(tx, { collectionId: coleccion, recordId: actual.id, change: { kind: "archive", version: actual.version }, reason: `Borrado en ${nombre}`, batch: lote });
        total.archivados++;
      }
      return;
    } else if (!actual.archived) {
      vistos.set(`${clave}|${r.id}`, actual.id);
      if (adoptado) total.adoptados++;
      // lo que la persona archivó o deshizo no se resucita; lo que el servicio corrigió se aplica con la versión leída. De uno adoptado solo se
      // completa lo que le falta: lo que la persona ya tenía o editó no se pisa
      const cambia = (k: string, v: unknown) => JSON.stringify(actual.data[k] ?? null) !== JSON.stringify(v ?? null);
      const llena = (k: string, v: unknown) => (actual.data[k] ?? null) === null && (v ?? null) !== null;
      const parche = Object.fromEntries(
        Object.entries(datos).filter(([k, v]) => (r.propios ? (r.propios.includes(k) ? cambia(k, v) : llena(k, v)) : adoptado ? llena(k, v) : cambia(k, v))),
      );
      if (Object.keys(parche).length > 0) {
        await applyChange(tx, { collectionId: coleccion, recordId: actual.id, change: { kind: "update", patch: parche, version: actual.version }, reason: adoptado ? `Completado desde ${nombre}` : `Cambiado en ${nombre}`, batch: lote, unit: "centavos" });
        total.cambiados++;
      }
    }
    if (!r.archivado) await archivarHijos(tx, conexion, otras, area, r, lote, total, coleccionDe, nombre);
  };
  for (const r of registros) {
    // cada registro en su punto de guardado: uno que la base rechaza se salta y el resto sigue
    await tx.query("savepoint registro");
    const antes = { ...total, motivos: [...total.motivos] };
    try {
      await uno(r);
      await tx.query("release savepoint registro");
    } catch (error) {
      if (!esChoque(error)) throw error;
      await tx.query("rollback to savepoint registro");
      Object.assign(total, antes);
      // uno que choca con otro del mismo instante y origen ya estaba: se cuenta como tal, no como fallo
      if (/^ya hay un/.test((error as Error).message)) {
        total.adoptados++;
        continue;
      }
      total.saltados++;
      const motivo = (error as Error).message.replace(/\d+([.,]\d+)?/g, "…").slice(0, 120);
      if (total.motivos.length < 3 && !total.motivos.includes(motivo)) total.motivos.push(motivo);
    }
  }
  // lo que una corrida anterior ya duplicó se repara en cada corrida, haya o no algo nuevo del servicio
  if (si?.reparar && s.coleccion) await repararSinHora(tx, await coleccionDe(s.coleccion), si, nombre, lote, total);
}

/** Lo que el servicio quitó de un registro (o todo, si lo borró): los hijos vivos cuyo id externo ya no está. */
async function archivarHijos(tx: Tx, conexion: string, otras: string[], area: string, r: RegistroExterno, lote: string, total: ResumenDeSync, coleccionDe: (c: string) => Promise<string>, nombre: string): Promise<void> {
  for (const q of r.quita ?? []) {
    const coleccion = await coleccionDe(q.coleccion);
    // también lo que trajeron las otras conexiones de la persona con este servicio y área
    const prefijos = [conexion, ...otras].map((c) => `conector:${c}:${q.prefijo}`);
    const { rows } = await tx.query("select id, version, fingerprint from records where collection_id = $1 and not archived and exists (select 1 from unnest($2::text[]) p where starts_with(fingerprint, p)) order by id desc", [coleccion, prefijos]);
    const quedan = new Set(q.menos);
    for (const h of rows) {
      if (quedan.has(String(h.fingerprint).replace(/^conector:[0-9a-f-]{36}:/, ""))) continue;
      await applyChange(tx, { collectionId: coleccion, recordId: h.id, change: { kind: "archive", version: h.version }, reason: `Quitado en ${nombre}`, batch: lote });
      total.archivados++;
    }
  }
}

/** Una corrida de una conexión. Lanza si falla, después de anotar el fallo en la conexión. */
export async function sincronizarConexion(config: ConfigDeSync, actor: Actor, conexion: string): Promise<ResumenDeSync> {
  const max = config.maxFallos ?? 5;
  let clave = "";
  try {
    const { fila, zona } = await withActor(config.pool, actor, async (tx) => ({
      fila: (await tx.query("select * from app.connection_use($1)", [conexion])).rows[0],
      zona: ((await tx.query("select timezone from profiles where user_id = app.user_id()")).rows[0]?.timezone as string | undefined) ?? "UTC",
    }));
    if (!fila) throw new Error("la conexión ya no se puede usar");
    const def = config.conectores.get(fila.out_connector);
    const sincronizaciones = (def?.sincronizaciones ?? []).filter((s) => s.traer);
    if (!def || sincronizaciones.length === 0) throw new Error("el servicio ya no sincroniza");
    if (!fila.out_area) throw new Error("la conexión no tiene un área donde guardar");
    const secreto = config.llavero.abrir(fila.out_secret, fila.out_version, datosAsociados(fila.out_user, fila.out_connector, fila.out_id));
    // lo que no debe aparecer en un error: la llave, o el token de acceso y el de renovación por separado
    clave = esDeOAuth2(secreto)
      ? [desempaquetarTokens(secreto.slice(PREFIJO_OAUTH2.length))].flatMap((t) => [t.access, t.refresh ?? ""]).join("\u0000")
      : esDeOAuth1(secreto)
        ? Object.values(JSON.parse(secreto.slice(PREFIJO_OAUTH1.length)) as Record<string, string>).filter((v) => typeof v === "string" && v.length >= 4).join("\u0000")
        : secreto;
    // otras conexiones de esta persona con el mismo servicio y área (una de llave que ahora es de OAuth, una desconectada y vuelta a conectar): lo que trajeron no se duplica
    const otras = (await withActor(config.pool, actor, (tx) => tx.query("select app.connection_siblings($1) as id", [conexion]))).rows.map((r) => r.id as string);

    const antes: Posiciones = fila.out_position ?? {};
    const despues: Posiciones = { ...antes };
    const traidos: { s: SincronizacionDef; registros: RegistroExterno[] }[] = [];
    for (const s of sincronizaciones) {
      const llamar = async (operacion: string, entrada: Record<string, unknown> = {}): Promise<unknown> => {
        const r = await ejecutarConConexion({ pool: config.pool, llavero: config.llavero, red: config.red }, actor, fila, def, operacion, entrada);
        if (!r.ok) throw new Error(`el servicio respondió ${r.estado ?? r.error}`);
        return r.contenido;
      };
      const r = await s.traer!({ ajustes: fila.out_settings, posicion: antes[s.id] ?? null, ahora: new Date(), zona, llamar });
      traidos.push({ s, registros: r.registros });
      if (r.posicion !== undefined) despues[s.id] = r.posicion;
    }

    const resumen: ResumenDeSync = { creados: 0, cambiados: 0, archivados: 0, lote: randomUUID(), adoptados: 0, saltados: 0, motivos: [], reparados: 0, revisar: 0 };
    await withActor(config.pool, actor, async (tx) => {
      for (const { s, registros } of traidos) await escribir(tx, conexion, fila.out_name, fila.out_area, s, def.escribe?.colecciones ?? [], registros, resumen.lote, resumen, otras);
      // lo que pasó en esta corrida se queda con la conexión, para que la persona lo vea
      despues._ultima = { creados: resumen.creados, cambiados: resumen.cambiados, archivados: resumen.archivados, adoptados: resumen.adoptados, saltados: resumen.saltados, reparados: resumen.reparados, revisar: resumen.revisar, motivos: resumen.motivos, cuando: new Date().toISOString() };
      await tx.query("select app.connection_sync_result($1, true, $2::jsonb, null, $3)", [conexion, JSON.stringify(despues), max]);
      await tx.query("select app.connection_log($1, 'sincronizar', 'lee', true, null, null, null, null)", [conexion]);
    });
    return resumen;
  } catch (error) {
    // el error se anota aparte (la transacción de arriba ya se deshizo) y sin la llave, por si un servicio la repitiera
    const mensaje = clave.split("\u0000").reduce((m, c) => (c ? taparSecreto(m, c) : m), error instanceof Error ? error.message : "error").slice(0, 300);
    await withActor(config.pool, actor, (tx) => tx.query("select app.connection_sync_result($1, false, null, $2, $3)", [conexion, mensaje, max])).catch(() => {});
    throw new Error(mensaje);
  }
}

/** El manejador del trabajo `sincronizar`: la clave del trabajo lleva el id de la conexión. */
export function manejadorDeSync(config: ConfigDeSync): Manejador {
  return async (t) => {
    const conexion = /^sync:([0-9a-f-]{36}):/.exec(t.key)?.[1];
    if (!conexion) throw new Error("trabajo de sincronización sin conexión");
    const llave = (await withActor(config.pool, null, (tx) => tx.query("select app.sync_target($1, $2) as llave", [conexion, t.userId]))).rows[0].llave as string | null;
    // desconectada o borrada mientras esperaba: no hay nada que hacer
    if (!llave) return;
    await sincronizarConexion(config, { userId: t.userId, keyId: llave }, conexion);
  };
}
