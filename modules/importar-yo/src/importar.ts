import { randomUUID } from "node:crypto";
import { checkBlockAgainstSchemas, collectionsOf, validateDashboard } from "@nodo/blocks";
import type { Schema } from "@nodo/core";
import { applyChange, createArea, createCollection, createDashboard, undoBatch, updateArea } from "@nodo/db";
import type { Tx } from "@nodo/db";
import { type OpcionesPlan, type Plan, calcularTableros, canonico, huellaDe, planDeImportacion, refDe, resolverBloque, sumaDeControl } from "./plan.ts";
import type { Aviso, ExportacionYo } from "./tipos.ts";

export interface Verificacion {
  regla: string;
  ok: boolean;
  detalle: string;
}
export interface CuentaColeccion {
  area: string;
  clave: string;
  /** Lo que el plan esperaba y lo que hay en la base: vivos, archivados y suma de control. */
  esperado: { vivos: number; archivados: number; suma: string };
  real: { vivos: number; archivados: number; suma: string };
  /** Registros de «yo» que no pasaron la validación de Nodo, por campo. */
  rechazados: number;
}
export interface ResultadoImportacion {
  /** Uno por área: con él, `deshacerImportacion` archiva lo importado vivo. */
  lotes: { area_yo: string; area: string; lote: string }[];
  creados: number;
  repetidos: number;
  /** Colecciones donde algo ya importado cambió en «yo» desde entonces: no se toca, se avisa. */
  cambiados: { area: string; clave: string; n: number }[];
  tableros_creados: number;
  tableros_repetidos: number;
  libro_importado: number;
  cuentas: CuentaColeccion[];
  avisos: Aviso[];
  omitidas: ExportacionYo["omitidas"];
  verificacion: Verificacion[];
  ok: boolean;
}

// como lo guarda la base: un texto en blanco es null
const norma = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : (v ?? null));
const igual = (a: unknown, b: unknown) => canonico(norma(a)) === canonico(norma(b));

/**
 * Escribe el plan en áreas nuevas del espacio, por la puerta de siempre y en la transacción de quien llama. Con las
 * mismas huellas (`yo|registros|<id>`) y las mismas marcas de área, repetirlo no duplica nada. Lo vivo de cada área comparte
 * un lote; lo que ya venía archivado se escribe sin lote y queda archivado.
 */
export async function importarDeYo(tx: Tx, o: { espacio: string; exportacion: ExportacionYo; motivo: string } & OpcionesPlan): Promise<ResultadoImportacion> {
  const plan = planDeImportacion(o.exportacion, o);
  const motivo = o.motivo;
  const coleccionId = new Map<string, string>();
  const esquemaDe = new Map<string, Schema>();
  const nuevoId = new Map<string, string>();
  const areaNodo = new Map<string, string>();
  const lotes: ResultadoImportacion["lotes"] = [];
  const cambiados: ResultadoImportacion["cambiados"] = [];
  const avisos: Aviso[] = [...plan.avisos];
  let creados = 0;
  let repetidos = 0;
  const ledger = async (area: string, fuente: string, registro: string | null, cuando: string | null, quien: string, tipo: string, accion: string, antes: unknown, despues: unknown, razon: string | null) =>
    (
      await tx.query(
        `insert into imported_ledger (workspace_id, area_id, source, source_id, record_id, at, actor_label, target_type, action, before, after, reason)
         values ($1, $2, 'yo', $3, $4, coalesce($5::timestamptz, now()), $6, $7, $8, $9, $10, $11) on conflict (area_id, source, source_id) do nothing`,
        [o.espacio, area, fuente, registro, cuando, quien, tipo, accion, JSON.stringify(antes ?? null), JSON.stringify(despues ?? null), razon],
      )
    ).rowCount ?? 0;

  for (const a of plan.areas) {
    const marca = `yo|areas|${a.ref}`;
    const previa = (await tx.query("select i.area_id from imported_ledger i join areas ar on ar.id = i.area_id where i.workspace_id = $1 and i.source = 'yo' and i.source_id = $2 and not ar.archived", [o.espacio, marca])).rows[0];
    let area: string = previa?.area_id;
    if (!area) {
      area = (await createArea(tx, { workspaceId: o.espacio, name: a.nombre, module: a.modulo, reason: motivo })).id;
      await ledger(area, marca, null, null, "yo · importación", "area", "importar", null, null, motivo);
    }
    areaNodo.set(a.ref, area);
    const lote = randomUUID();
    lotes.push({ area_yo: a.ref, area, lote });

    for (const c of a.colecciones) {
      const hallada = (await tx.query("select id, schema from collections where area_id = $1 and key = $2", [area, c.clave])).rows[0];
      const id: string = hallada?.id ?? (await createCollection(tx, { areaId: area, key: c.clave, name: c.nombre, schema: c.esquema, reason: motivo })).id;
      if (hallada && !c.existente && canonico(hallada.schema) !== canonico(c.esquema)) avisos.push({ codigo: "esquema_cambiado_desde_la_importacion", donde: `${a.ref}.${c.clave}` });
      coleccionId.set(refDe(a.ref, c.clave), id);
      esquemaDe.set(id, c.esquema);

      let cambios = 0;
      for (const r of c.registros) {
        const hecho = await applyChange(tx, { collectionId: id, change: { kind: "create", data: r.datos }, reason: motivo, unit: "centavos", fingerprint: huellaDe(r.ref, r.huella, o), archivedCounts: true, batch: r.archivado ? undefined : lote });
        nuevoId.set(`${a.ref}|${r.ref}`, hecho.recordId);
        if (hecho.repeated) {
          repetidos++;
          if (Object.keys(r.datos).some((k) => !igual(r.datos[k], hecho.record.data[k])) || hecho.record.archived !== r.archivado) cambios++;
        } else {
          creados++;
          if (r.archivado) await applyChange(tx, { collectionId: id, recordId: hecho.recordId, change: { kind: "archive", version: 1 }, reason: motivo });
        }
      }
      if (cambios) cambiados.push({ area: a.ref, clave: c.clave, n: cambios });
    }
  }

  // los tableros, cuando ya existen las colecciones de todas las áreas (un bloque puede leer otra área)
  let tablerosCreados = 0;
  let tablerosRepetidos = 0;
  for (const a of plan.areas) {
    const area = areaNodo.get(a.ref)!;
    for (const t of a.tableros) {
      if ((await tx.query("select 1 from dashboards where area_id = $1 and name = $2", [area, t.nombre])).rowCount) {
        tablerosRepetidos++;
        continue;
      }
      const def = validateDashboard({ bloques: t.bloques.map((b) => resolverBloque(b, coleccionId)) });
      for (const b of def.bloques) checkBlockAgainstSchemas(b, (c) => esquemaDe.get(c));
      await createDashboard(tx, { areaId: area, name: t.nombre, definition: def, reason: motivo });
      tablerosCreados++;
    }
  }

  // el libro de «yo»: historial de solo lectura, ligado al registro de Nodo cuando lo hay
  let libro = 0;
  for (const a of plan.areas) {
    for (const r of a.libro) libro += await ledger(areaNodo.get(a.ref)!, `yo|libro|${r.id}`, r.registro ? (nuevoId.get(`${a.ref}|${r.registro}`) ?? null) : null, r.cuando, `yo · ${r.autor}`, r.tipo, r.accion, r.antes, r.despues, r.motivo);
  }

  const { cuentas, verificacion } = await verificar(tx, plan, areaNodo, coleccionId, nuevoId, tablerosCreados + tablerosRepetidos);
  return { lotes, creados, repetidos, cambiados, tableros_creados: tablerosCreados, tableros_repetidos: tablerosRepetidos, libro_importado: libro, cuentas, avisos, omitidas: plan.omitidas, verificacion, ok: verificacion.every((v) => v.ok) };
}

/** Las comprobaciones del plan, contra lo que quedó en la base. Todo sale en conteos y nombres de estructura. */
async function verificar(tx: Tx, plan: Plan, areaNodo: Map<string, string>, coleccionId: Map<string, string>, nuevoId: Map<string, string>, tableros: number) {
  const v: Verificacion[] = [];
  const regla = (nombre: string, mal: string[], bien: string) => v.push({ regla: nombre, ok: mal.length === 0, detalle: mal.length ? mal.join("; ") : bien });
  const cuentas: CuentaColeccion[] = [];

  const sinArea: string[] = [];
  for (const a of plan.areas) {
    const r = (await tx.query("select module, archived from areas where id = $1", [areaNodo.get(a.ref)])).rows[0];
    if (!r || r.archived || r.module !== a.modulo) sinArea.push(a.ref);
  }
  regla("1. cada área de «yo» existe en Nodo, viva y con su módulo", sinArea, `${plan.areas.length} áreas`);

  const conteos: string[] = [];
  const sumas: string[] = [];
  const rechazos: string[] = [];
  let colecciones = 0;
  for (const a of plan.areas) {
    for (const c of a.colecciones) {
      colecciones++;
      const id = coleccionId.get(refDe(a.ref, c.clave))!;
      const filas = (await tx.query("select data, archived from records where collection_id = $1", [id])).rows as { data: Record<string, unknown>; archived: boolean }[];
      const real = { vivos: filas.filter((f) => !f.archived).length, archivados: filas.filter((f) => f.archived).length, suma: sumaDeControl(filas.map((f) => ({ datos: f.data, archivado: f.archived }))) };
      const vivos = c.registros.filter((r) => !r.archivado).length;
      const esperado = { vivos, archivados: c.registros.length - vivos, suma: sumaDeControl(c.registros.map((r) => ({ datos: r.datos, archivado: r.archivado }))) };
      const rechazados = c.origen.vivos + c.origen.archivados - c.registros.length;
      cuentas.push({ area: a.ref, clave: c.clave, esperado, real, rechazados });
      if (real.vivos !== esperado.vivos || real.archivados !== esperado.archivados) conteos.push(`${a.ref}.${c.clave}: ${real.vivos}+${real.archivados} en lugar de ${esperado.vivos}+${esperado.archivados}`);
      if (real.suma !== esperado.suma) sumas.push(`${a.ref}.${c.clave}`);
      if (rechazados) rechazos.push(`${a.ref}.${c.clave}: ${rechazados} sin pasar el validador de Nodo`);
    }
  }
  regla("2. los conteos por colección (vivos y archivados) son los del plan", conteos, `${colecciones} colecciones`);
  regla("3. la suma de control de cada colección es la del plan", sumas, `${colecciones} sumas iguales`);
  regla("4. ningún registro de «yo» quedó fuera por no pasar el validador de Nodo", rechazos, "todos pasaron");

  // «yo» no tiene campos de relación: lo que apunta a algo son los bloques (a colecciones) y «moneda_en» (a un campo)
  const rotas: string[] = [];
  for (const a of plan.areas) {
    for (const c of a.colecciones) for (const [k, d] of Object.entries(c.esquema.campos)) if (d.moneda_en && !c.esquema.campos[d.moneda_en]) rotas.push(`${a.ref}.${c.clave}.${k}`);
    const filas = (await tx.query("select name, definition from dashboards where area_id = $1", [areaNodo.get(a.ref)])).rows as { name: string; definition: { bloques: { id: string; tipo: string; opciones: Record<string, any> }[] } }[];
    for (const f of filas) {
      for (const b of f.definition.bloques) {
        for (const col of collectionsOf(b)) if (!(await tx.query("select 1 from collections where id = $1", [col])).rowCount) rotas.push(`${a.ref}/${b.id}`);
      }
    }
  }
  regla("5. cada bloque lee una colección que existe y cada moneda_en apunta a un campo del esquema", rotas, "sin referencias rotas");

  const datos = new Map<string, { esquema: Schema; registros: Record<string, unknown>[] }>();
  const defs: { donde: string; bloques: any[] }[] = [];
  let n = 0;
  for (const a of plan.areas) {
    for (const f of (await tx.query("select definition from dashboards where area_id = $1 order by created_at, id", [areaNodo.get(a.ref)])).rows as { definition: { bloques: any[] } }[]) {
      n++;
      defs.push({ donde: `${a.ref}/tablero ${n}`, bloques: f.definition.bloques });
      for (const b of f.definition.bloques) {
        for (const col of collectionsOf(b)) {
          if (datos.has(col)) continue;
          const c = (await tx.query("select schema from collections where id = $1", [col])).rows[0];
          const filas = (await tx.query("select data from records where collection_id = $1 and not archived", [col])).rows;
          if (c) datos.set(col, { esquema: c.schema as Schema, registros: filas.map((x) => x.data) });
        }
      }
    }
  }
  const calculo = calcularTableros(defs, datos, new Date().toISOString().slice(0, 10));
  regla("6. los tableros importados validan y cada bloque se calcula sin error", [...(defs.length === tableros ? [] : [`${defs.length} tableros en la base y ${tableros} en el plan`]), ...calculo.errores.map((e) => `${e.donde}: ${e.mensaje}`)], `${defs.length} tableros, ${calculo.bloques} bloques`);

  const libro: string[] = [];
  let renglones = 0;
  for (const a of plan.areas) {
    const hay = Number((await tx.query("select count(*) as n from imported_ledger where area_id = $1 and source = 'yo' and source_id like 'yo|libro|%'", [areaNodo.get(a.ref)])).rows[0].n);
    const ligados = Number((await tx.query("select count(*) as n from imported_ledger where area_id = $1 and source = 'yo' and source_id like 'yo|libro|%' and record_id is not null", [areaNodo.get(a.ref)])).rows[0].n);
    const esperados = a.libro.length;
    const esperadosLigados = a.libro.filter((r) => r.registro && nuevoId.has(`${a.ref}|${r.registro}`)).length;
    renglones += hay;
    if (hay !== esperados || ligados !== esperadosLigados) libro.push(`${a.ref}: ${hay} renglones (${ligados} ligados) en lugar de ${esperados} (${esperadosLigados})`);
  }
  regla("7. los renglones del libro importados son los de «yo», ligados a su registro cuando lo hay", libro, `${renglones} renglones`);
  return { cuentas, verificacion: v };
}

/**
 * Archiva lo importado vivo de cada lote y las áreas que la importación creó. Cada entrada es `<lote>@<área>`
 * (como la imprime la importación) o solo el lote. Los registros que venían archivados se quedan, con su huella.
 * Un área que después de deshacer aún tiene registros vivos (el lote era el de una repetición, o alguien escribió
 * en ella) no se archiva: se cuenta en `conservadas`.
 */
export async function deshacerImportacion(tx: Tx, entradas: string[], motivo: string): Promise<{ registros: number; areas: number; conservadas: number }> {
  const areas = new Set<string>();
  let registros = 0;
  for (const entrada of entradas) {
    const [lote = "", area] = entrada.split("@");
    if (area) areas.add(area);
    // un lote sin renglones (todo ya estaba importado) no tiene nada que deshacer
    const r = (await tx.query("select area_id from ledger where batch = $1 limit 1", [lote])).rows[0];
    if (!r) continue;
    areas.add(r.area_id);
    registros += await undoBatch(tx, lote, motivo);
  }
  let archivadas = 0;
  let conservadas = 0;
  for (const area of areas) {
    const a = (await tx.query("select version, archived, (select count(*) from records where area_id = $1 and not archived and collection_id in (select id from collections where area_id = $1 and key <> 'notas')) as vivos from areas where id = $1", [area])).rows[0];
    if (!a || a.archived) continue;
    if (Number(a.vivos) > 0) conservadas++;
    else {
      await updateArea(tx, { areaId: area, version: a.version, reason: motivo, archived: true });
      archivadas++;
    }
  }
  return { registros, areas: archivadas, conservadas };
}
