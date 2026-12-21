import { randomUUID } from "node:crypto";
import { DomainError } from "@nodo/core";
import { type Tx, applyChange, createCollection } from "@nodo/db";
import { saldoAhora } from "./comun.ts";
import { type Datos, leer } from "./leer.ts";
import { type ExportacionYo, type Plan, planDeImportacion } from "./migracion.ts";
import { validarFinanzas } from "./validar.ts";

export interface Verificacion {
  regla: string;
  ok: boolean;
  detalle: string;
}
export interface ResultadoImportacion {
  lote: string;
  creados: number;
  repetidos: number;
  /** Ids de «yo» de lo que ya estaba importado y cambió desde entonces: no se toca, se avisa. */
  cambiados: string[];
  libro_importado: number;
  aperturas: Plan["reporte"]["aperturas"];
  categorias_creadas: string[];
  advertencias: string[];
  verificacion: Verificacion[];
  ok: boolean;
}

// como lo guarda la base: un texto en blanco es null
const norma = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : (v ?? null));
const igual = (a: unknown, b: unknown) => JSON.stringify(norma(a)) === JSON.stringify(norma(b));

/**
 * Escribe el plan en un área de Finanzas, todo por la puerta de siempre y en la transacción de quien llama.
 * Con las mismas huellas (`yo|<id>`), repetirlo no duplica nada. Lo creado vivo comparte un lote que
 * `deshacer_carga` archiva entero; lo que ya venía archivado de «yo» se escribe sin lote y queda archivado.
 */
export async function importarDeYo(tx: Tx, area: string, exp: ExportacionYo, motivo: string): Promise<ResultadoImportacion> {
  const plan = planDeImportacion(exp);
  const datos = await leer(tx, area);
  if ((plan.ingresos.length || plan.valuaciones.length) && !(datos.colecciones.ingresos_recurrentes && datos.colecciones.valuaciones)) throw new DomainError("invalido", "esta área de Finanzas es anterior a los ingresos recurrentes y a las inversiones: corre «actualizar_area» antes de importar");
  const cols: Record<string, string> = { ...datos.colecciones };
  for (const r of (await tx.query("select key, id from collections where area_id = $1 and not archived and owner_module is null", [area])).rows) cols[r.key] = r.id;
  const lote = randomUUID();
  const ids = new Map<string, string>();
  const cambiados: string[] = [];
  let creados = 0;
  let repetidos = 0;

  // `luego`: se archiva al final, cuando ya no la apunta nada (las cuentas)
  async function escribir(clave: string, ref: string, data: Record<string, unknown>, huella: string, archivado: boolean, luego = false): Promise<string> {
    const hecho = await applyChange(tx, { collectionId: cols[clave]!, change: { kind: "create", data }, reason: motivo, unit: "centavos", fingerprint: huella, archivedCounts: true, batch: archivado ? undefined : lote });
    ids.set(ref, hecho.recordId);
    if (hecho.repeated) {
      repetidos++;
      // el operacion de una segunda corrida es nuevo: no cuenta como cambio
      const distinto = Object.keys(data).some((k) => k !== "operacion" && !igual(data[k], hecho.record.data[k]));
      if (distinto || hecho.record.archived !== archivado) cambiados.push(ref);
    } else {
      creados++;
      if (archivado && !luego) await applyChange(tx, { collectionId: cols[clave]!, recordId: hecho.recordId, change: { kind: "archive", version: 1 }, reason: motivo });
    }
    return hecho.recordId;
  }
  const id = (ref: string | null) => (ref ? (ids.get(ref) ?? null) : null);

  for (const c of plan.categorias) await escribir("categorias", c.ref, c.datos, `yo|${c.ref}`, c.archivado);
  for (const c of plan.cuentas) await escribir("cuentas", c.ref, { ...c.datos, ...(c.paga_con ? { paga_con: id(c.paga_con) } : {}) }, `yo|${c.ref}`, c.archivada, true);

  const operaciones = new Map<string, string>();
  const operacion = (k: string | null) => (k ? (operaciones.get(k) ?? (operaciones.set(k, randomUUID()), operaciones.get(k)!)) : null);
  const todos = [...plan.aperturas, ...[...plan.movimientos].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0))];
  for (const m of todos) {
    const data = { fecha: m.fecha, cuenta: id(m.cuenta), importe: m.importe, moneda: m.moneda, concepto: m.concepto, clase: m.clase, categoria: id(m.categoria), operacion: operacion(m.operacion), tipo_cambio: m.tipo_cambio, ...m.extra };
    await escribir("movimientos", m.ref, data, m.huella, m.archivado);
  }
  for (const q of plan.cuotas) await escribir("cuotas", q.ref, { cuenta: id(q.cuenta), fecha: q.fecha, monto: q.monto, moneda: q.moneda, concepto: q.concepto }, `yo|${q.ref}`, false);
  for (const v of plan.valuaciones) await escribir("valuaciones", v.ref, { cuenta: id(v.cuenta), fecha: v.fecha, valor: v.valor, moneda: v.moneda }, `yo|${v.ref}`, false);
  for (const m of plan.metas) {
    const meta = await escribir("metas", m.ref, { ...m.datos, cuenta: id(m.cuenta) }, `yo|${m.ref}`, m.archivado);
    if (m.guardado > 0 && !m.archivado) await escribir("aportes", `aporte:${m.ref}`, { meta, fecha: exp.fecha, monto: m.guardado, moneda: m.datos.moneda }, `yo|aporte|${m.ref}`, false);
  }
  for (const r of plan.recurrentes) await escribir("recurrentes", r.ref, { ...r.datos, cuenta: id(r.cuenta), categoria: id(r.categoria) }, `yo|${r.ref}`, r.archivado);
  for (const i of plan.ingresos) await escribir("ingresos_recurrentes", i.ref, { ...i.datos, cuenta: id(i.cuenta), categoria: id(i.categoria) }, `yo|${i.ref}`, i.archivado);
  for (const c of plan.cuentas.filter((x) => x.archivada)) {
    const r = (await tx.query("select version, archived from records where id = $1", [id(c.ref)])).rows[0];
    if (!r.archived) await applyChange(tx, { collectionId: cols.cuentas!, recordId: id(c.ref)!, change: { kind: "archive", version: r.version }, reason: motivo });
  }
  for (const p of plan.porConfirmar) await escribir("por_confirmar", p.ref, p.datos, `yo|${p.ref}`, p.archivado);
  for (const n of plan.notas) await escribir("notas", n.ref, n.datos, `yo|${n.ref}`, n.archivado);
  for (const g of plan.genericas) {
    cols[g.clave] ??= (await createCollection(tx, { areaId: area, key: g.clave, name: g.nombre, schema: g.esquema, reason: motivo })).id;
    for (const r of g.registros) await escribir(g.clave, r.ref, r.datos, `yo|${r.ref}`, r.archivado);
  }

  // el libro de «yo»: historial de solo lectura, ligado al registro de Nodo cuando lo hay
  const a = (await tx.query("select workspace_id from areas where id = $1", [area])).rows[0];
  let libro = 0;
  for (const r of plan.libro) {
    const { rowCount } = await tx.query(
      `insert into imported_ledger (workspace_id, area_id, source, source_id, record_id, at, actor_label, target_type, action, before, after, reason)
       values ($1, $2, 'yo', $3, $4, $5, $6, $7, $8, $9, $10, $11) on conflict (area_id, source, source_id) do nothing`,
      [a.workspace_id, area, r.id, id(r.registro), r.cuando, `yo · ${r.autor}`, r.tipo, r.accion, JSON.stringify(r.antes), JSON.stringify(r.despues), r.motivo],
    );
    libro += rowCount ?? 0;
  }

  const verificacion = await verificar(tx, area, plan, await leer(tx, area), ids, cols);
  return { lote, creados, repetidos, cambiados, libro_importado: libro, aperturas: plan.reporte.aperturas, categorias_creadas: plan.reporte.categorias_creadas, advertencias: plan.reporte.advertencias, verificacion, ok: verificacion.every((v) => v.ok) };
}

/** Las comprobaciones contra lo que quedó en la base. */
async function verificar(tx: Tx, area: string, plan: Plan, datos: Datos, ids: Map<string, string>, cols: Record<string, string>): Promise<Verificacion[]> {
  const v: Verificacion[] = [];
  const regla = (nombre: string, mal: string[], bien: string) => v.push({ regla: nombre, ok: mal.length === 0, detalle: mal.length ? mal.join("; ") : bien });

  const malos: string[] = [];
  for (const c of plan.cuentas) {
    const saldo = await saldoAhora(tx, datos, ids.get(c.ref)!);
    if (saldo !== c.esperado) malos.push(`${c.nombre}: ${saldo} en lugar de ${c.esperado}`);
  }
  regla("1. el saldo de cada cuenta, tarjeta y préstamo es el de «yo», al centavo", malos, `${plan.cuentas.length} cuentas cuadran`);

  const vivos = (l: { archivado: boolean }[]) => l.filter((x) => !x.archivado).length;
  const esperados: [string, number, number][] = [
    ["categorias", vivos(plan.categorias), plan.categorias.length - vivos(plan.categorias)],
    ["cuentas", plan.cuentas.filter((c) => !c.archivada).length, plan.cuentas.filter((c) => c.archivada).length],
    ["movimientos", vivos(plan.movimientos) + plan.aperturas.length, plan.movimientos.length - vivos(plan.movimientos)],
    ["cuotas", plan.cuotas.length, 0],
    ["metas", vivos(plan.metas), plan.metas.length - vivos(plan.metas)],
    ["aportes", plan.metas.filter((m) => m.guardado > 0 && !m.archivado).length, 0],
    ["recurrentes", vivos(plan.recurrentes), plan.recurrentes.length - vivos(plan.recurrentes)],
    ["ingresos_recurrentes", vivos(plan.ingresos), plan.ingresos.length - vivos(plan.ingresos)],
    ["valuaciones", plan.valuaciones.length, 0],
    ["por_confirmar", vivos(plan.porConfirmar), plan.porConfirmar.length - vivos(plan.porConfirmar)],
    ["notas", vivos(plan.notas), plan.notas.length - vivos(plan.notas)],
    ...plan.genericas.map((g): [string, number, number] => [g.clave, vivos(g.registros), g.registros.length - vivos(g.registros)]),
  ];
  const conteos: string[] = [];
  const hechos: string[] = [];
  for (const [clave, vivos, archivados] of esperados) {
    if (!cols[clave] && vivos === 0 && archivados === 0) continue;
    const { rows } = await tx.query("select count(*) filter (where not archived) as v, count(*) filter (where archived) as a from records where collection_id = $1", [cols[clave]]);
    const real = [Number(rows[0].v), Number(rows[0].a)];
    hechos.push(`${clave} ${real[0]}+${real[1]}`);
    if (real[0] !== vivos || real[1] !== archivados) conteos.push(`${clave}: ${real[0]} vivos y ${real[1]} archivados, se esperaban ${vivos} y ${archivados}`);
  }
  const lados = (await tx.query("select data->>'operacion' as op, count(*) as n from records where collection_id = $1 and data->>'operacion' is not null group by 1", [cols.movimientos])).rows;
  const operaciones = new Set(plan.movimientos.filter((m) => m.operacion).map((m) => m.operacion)).size;
  if (lados.length !== operaciones || lados.some((l) => Number(l.n) !== 2)) conteos.push(`los traspasos y pagos no dieron exactamente dos lados cada uno (${lados.length} de ${operaciones})`);
  regla("2. los conteos por colección coinciden y cada traspaso o pago dio dos lados", conteos, `vivos+archivados: ${hechos.join(", ")}; ${operaciones} operaciones de dos lados`);

  const cuotas: string[] = [];
  for (const c of plan.cuentas) {
    const esperado = plan.cuotas.filter((q) => q.cuenta === c.ref).reduce((a, q) => a + q.monto, 0);
    const real = datos.cuotas.filter((q) => q.d.cuenta === ids.get(c.ref)).reduce((a, q) => a + q.d.monto, 0);
    if (esperado !== real) cuotas.push(`${c.nombre}: ${real} en lugar de ${esperado}`);
  }
  regla("3. la suma de cuotas pendientes es la de los pagos pendientes de «yo», por tarjeta", cuotas, `${plan.cuotas.length} cuotas`);

  const metas: string[] = [];
  for (const m of plan.metas.filter((x) => !x.archivado)) {
    const guardado = datos.aportes.filter((a) => a.d.meta === ids.get(m.ref)).reduce((s, a) => s + a.d.monto, 0);
    if (guardado !== m.guardado) metas.push(`${String(m.datos.nombre)}: ${guardado} en lugar de ${m.guardado}`);
  }
  regla("4. lo guardado de cada meta es el de «yo»", metas, `${plan.metas.length} metas cuadran`);

  const errores = validarFinanzas(datos).filter((h) => h.nivel === "error").map((h) => h.mensaje);
  regla("5. «validar» no encuentra errores", errores, "sin errores");

  const importados = Number((await tx.query("select count(*) as n from imported_ledger where area_id = $1 and source = 'yo'", [area])).rows[0].n);
  regla("6. los renglones del libro importados son los de «yo»", importados === plan.libro.length ? [] : [`${importados} en lugar de ${plan.libro.length}`], `${importados} renglones`);
  return v;
}
