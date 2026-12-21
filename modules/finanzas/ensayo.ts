import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pesosToCents } from "@nodo/core";
import { type Actor, createPool, undoBatch, withActor } from "@nodo/db";
import { startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "./src/index.ts";
import { leerArchivoYo } from "./src/lector.ts";

// node modules/finanzas/ensayo.ts <exportacion.sql>
// El ensayo completo de la migración en un Postgres desechable que vive en TMPDIR: crea una cuenta con su área de
// Finanzas, corre migrar.ts con --prueba y en serio, compara cada saldo con el que mostraba «yo» y con la suma de sus
// movimientos, lo corre otra vez y lo deshace. Imprime solo conteos y diferencias sin nombres ni cifras.

const archivo = process.argv[2];
if (!archivo) {
  console.error("uso: TMPDIR=<carpeta privada> node modules/finanzas/ensayo.ts <exportacion.sql>");
  process.exit(2);
}
const exp = leerArchivoYo(archivo, new Intl.DateTimeFormat("en-CA").format(new Date()));
const col = (n: string) => exp.colecciones[n] ?? [];
const fallas: string[] = [];
const revisa = (ok: boolean, que: string) => {
  console.log(`${ok ? "ok   " : "FALLA"} ${que}`);
  if (!ok) fallas.push(que);
};
// «−, 5 cifras»: el signo y cuántas cifras tiene en pesos, nunca el importe
const cifras = (c: number) => (c === 0 ? "cero" : `${c < 0 ? "−" : "+"}, ${String(Math.trunc(Math.abs(c) / 100)).length} cifras`);
const sinDatos = (t: string) => t.replace(/«[^»]*»/g, "«…»").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>").replace(/-?\$?\d[\d,]*(\.\d+)?/g, "#");

// ENSAYO_BASE: un archivo con { appUrl, usuario } de un servidor de ensayo que ya vive (para correr este ensayo y el de
// importar-yo sobre la misma base y la misma cuenta). ENSAYO_CONSERVAR=<archivo>: no deshace la importación y guarda su lote ahí.
const compartida = process.env.ENSAYO_BASE ? (JSON.parse(readFileSync(process.env.ENSAYO_BASE, "utf8")) as { appUrl: string; usuario: string }) : null;
const base = compartida ? { appUrl: compartida.appUrl, stop: async () => {} } : await startDatabase();
const pool = createPool(base.appUrl, 2, 0);
try {
  const dueno: Actor = { userId: compartida?.usuario ?? randomUUID() };
  const ws = compartida ? ((await withActor(pool, dueno, (tx) => tx.query("select workspace_id from memberships where user_id = $1", [dueno.userId]))).rows[0].workspace_id as string) : await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ensayo', 'Ensayo') as ws", [dueno.userId])).rows[0].ws as string);
  const correr = (id: string, e: unknown) => runAction(pool, createRegistry(acciones), dueno, id, e) as Promise<any>;
  const { area } = await correr("finanzas.crear_finanzas", { espacio: ws, motivo: "ensayo de la migración" });
  const q = async (sql: string, args: unknown[] = []) => (await withActor(pool, dueno, (tx) => tx.query(sql, [area, ...args]))).rows;
  const vivosPorColeccion = async () => JSON.stringify(await q("select c.key, count(*) as n from records r join collections c on c.id = r.collection_id where r.area_id = $1 and not r.archived group by 1 order by 1"));
  const antes = await vivosPorColeccion();

  let segundos = 0;
  const migrar = (...extra: string[]) => {
    const t0 = performance.now();
    try {
      return migrarSinMedir(...extra);
    } finally {
      segundos = (performance.now() - t0) / 1000;
    }
  };
  const migrarSinMedir = (...extra: string[]) => {
    const args = [fileURLToPath(new URL("./migrar.ts", import.meta.url)), ...extra, "--usuario", dueno.userId, "--area", area, archivo];
    try {
      return { codigo: 0, salida: execFileSync(process.execPath, args, { env: { ...process.env, DATABASE_URL_APP: base.appUrl }, encoding: "utf8" }) };
    } catch (e: any) {
      return { codigo: Number(e.status ?? 1), salida: String(e.stdout ?? "") };
    }
  };
  const resumir = (titulo: string, r: { codigo: number; salida: string }) => {
    const lineas = r.salida.split("\n");
    console.log(`\n== ${titulo}: salida ${r.codigo}, ${segundos.toFixed(1)} s`);
    for (const l of lineas) if (/^(creados|ok   )/.test(l)) console.log(l);
    for (const l of lineas) if (l.startsWith("FALLA")) console.log(l.split(":")[0]);
    console.log(`aperturas distintas de cero: ${lineas.filter((l) => /^ {2}.*apertura/.test(l)).length}; categorías creadas: ${(lineas.find((l) => l.startsWith("Categorías creadas")) ?? "").split(",").filter(Boolean).length}`);
    const avisos = new Map<string, number>();
    for (const l of lineas.filter((x) => x.startsWith("aviso: "))) {
      const a = l.replace(/(?<= )\S*\d\S*(?= )/g, "<id>").replace(/(?<!colección )«[^»]*»/g, "«…»");
      avisos.set(a, (avisos.get(a) ?? 0) + 1);
    }
    for (const [a, n] of avisos) console.log(`  ${n} × ${a}`);
    if (/cambiaron en «yo»/.test(r.salida)) console.log(`cambiados: ${(lineas.find((l) => l.startsWith("cambiaron")) ?? "").split(",").length}`);
  };

  const prueba = migrar("--prueba");
  resumir("migrar --prueba", prueba);
  revisa(prueba.codigo === 0 && (await vivosPorColeccion()) === antes, "el ensayo de migrar.ts verifica y no deja nada");

  const real = migrar();
  resumir("migrar (en esta base desechable)", real);
  const lote = /Lote para deshacer: ([0-9a-f-]{36})/.exec(real.salida)?.[1];
  revisa(real.codigo === 0 && Boolean(lote), "la importación verifica los seis puntos y da su lote");

  // la comprobación independiente: lo que «yo» mostraba (public/finanzas.js), leído de la exportación cruda
  const ids = Object.fromEntries((await q("select key, id from collections where area_id = $1")).map((r) => [r.key, r.id]));
  const nodo = new Map((await q("select fingerprint, id, archived from records where area_id = $1 and fingerprint like 'yo|%'")).map((r) => [r.fingerprint as string, r as { id: string; archived: boolean }]));
  const saldos = new Map((await q("select r.id, coalesce(sum((m.data->>'importe')::bigint) filter (where m.fingerprint not like 'yo|inicial|%'), 0) as movs, coalesce(sum((m.data->>'importe')::bigint), 0) as saldo from records r left join records m on m.collection_id = $2 and not m.archived and m.data->>'cuenta' = r.id::text where r.area_id = $1 and r.collection_id = $3 group by r.id", [ids.movimientos, ids.cuentas])).map((r) => [r.id as string, { movs: Number(r.movs), saldo: Number(r.saldo) }]));
  const k = (s: unknown) => String(s ?? "").trim().toLowerCase();
  const deudas = col("deudas");
  const ligadas = new Set<string>();
  const cuentas: { id: string; que: string; yo: number; nombres: string[] }[] = [
    ...col("cuentas").map((f) => ({ id: f.id, que: `cuenta ${f.datos.tipo}${f.archivado ? " archivada" : ""}`, yo: f.datos.saldo ?? 0, nombres: [k(f.datos.nombre)] })),
    ...col("tarjetas").map((f) => {
      const d = deudas.find((x) => k(x.datos.nombre) === k(f.datos.deuda ?? f.datos.nombre));
      if (d) ligadas.add(d.id);
      return { id: f.id, que: `tarjeta${f.datos.estado === "activa" ? "" : ` ${f.datos.estado}`}`, yo: -(d?.datos.restante ?? 0), nombres: [k(f.datos.nombre), k(f.datos.deuda)] };
    }),
  ];
  // una inversión es una cuenta cuyo saldo es lo aportado (o, sin eso, su valor); su valor queda en una valuación
  const inversiones = col("inversiones");
  const aportado = (f: (typeof inversiones)[number]) => f.datos.aportado ?? (f.datos.valor > 0 ? f.datos.valor : 0);
  cuentas.push(...inversiones.map((f) => ({ id: f.id, que: `inversión ${/afore|ppr/i.test(String(f.datos.tipo ?? "")) ? "retiro" : "inversion"}${f.archivado ? " archivada" : ""}`, yo: aportado(f), nombres: [k(f.datos.nombre)] })));
  cuentas.push(...deudas.filter((d) => !ligadas.has(d.id)).map((f) => ({ id: f.id, que: `préstamo${f.archivado ? " archivado" : ""}`, yo: -(f.datos.restante ?? 0), nombres: [k(f.datos.nombre)] })));
  // la suma de sus movimientos vivos como la contaba «yo»: un traspaso sale de «cuenta» y llega a «destino»; un pago de
  // tarjeta («pago_deuda») baja la deuda que nombra «destino» o, sin él, la única tarjeta que nombra el concepto; sin la
  // otra cuenta queda de un solo lado; lo demás entra o sale de «cuenta» según «sentido»; entre monedas, a «destino» llega
  // lo que dice el final del concepto
  const de = (nombre: string) => cuentas.find((c) => c.nombres.includes(nombre));
  const sumaYo = (propia: (typeof cuentas)[number]) =>
    col("movimientos").filter((m) => !m.archivado).reduce((s, { datos: d }) => {
      const sale = de(k(d.cuenta)) === propia ? 1 : 0;
      const pago = d.traspaso !== true && k(d.categoria) === "pago_deuda";
      if (d.traspaso !== true && !pago) return s + sale * (d.sentido === "entrada" ? d.monto : d.sentido === "salida" ? -d.monto : 0);
      const nombradas = cuentas.filter((c) => /tarjeta|préstamo/.test(c.que) && c.nombres.some((n) => n && k(d.concepto).includes(n)));
      const destino = pago && !d.destino ? (nombradas.length === 1 ? nombradas[0] : undefined) : de(k(d.destino));
      if (!destino || destino === de(k(d.cuenta))) return s + sale * (d.traspaso === true && d.sentido === "entrada" ? d.monto : -d.monto);
      const llegan = /\(llegan [^\d]{0,12}([\d,]{1,20}\.\d\d), TC [\d.]{1,12}\)$/.exec(String(d.concepto ?? "").slice(-100))?.[1];
      return s - sale * d.monto + (destino === propia ? (llegan ? (pesosToCents(llegan) ?? 0) : d.monto) : 0);
    }, 0);
  console.log("\n== saldos: Nodo contra «yo» y contra la suma de movimientos");
  let cuadran = 0;
  let aperturas = 0;
  for (const [i, c] of cuentas.entries()) {
    const r = nodo.get(`yo|${c.id}`);
    const s = r ? saldos.get(r.id) : undefined;
    const etiqueta = `cuenta ${i + 1} de ${cuentas.length} (${c.que})`;
    if (!r || !s) {
      revisa(false, `${etiqueta}: no llegó a Nodo`);
      continue;
    }
    const suma = sumaYo(c);
    const ok = s.saldo === c.yo && s.movs === suma;
    if (ok) cuadran++;
    if (s.saldo !== s.movs) aperturas++;
    console.log(`${ok ? "ok   " : "FALLA"} ${etiqueta}: saldo ${s.saldo === c.yo ? "igual al de «yo»" : `difiere de «yo» (${cifras(s.saldo - c.yo)})`}; movimientos ${s.movs === suma ? "iguales a los de «yo»" : `difieren (${cifras(s.movs - suma)})`}; apertura ${cifras(s.saldo - s.movs)}${r.archived ? "; archivada" : ""}`);
    if (!ok) fallas.push(etiqueta);
  }
  console.log(`cuadran ${cuadran} de ${cuentas.length}; con saldo de apertura distinto de cero: ${aperturas}`);

  console.log("\n== conteos por colección de «yo»: vivos+archivados en «yo» → encontrados en Nodo por su huella (vivos+archivados)");
  for (const [nombre, filas] of Object.entries(exp.colecciones)) {
    const vivos = filas.filter((f) => !f.archivado).length;
    const hallados = filas.map((f) => nodo.get(`yo|${f.id}`)).filter((x) => x !== undefined);
    const segundos = filas.filter((f) => nodo.has(`yo|${f.id}|2`)).length;
    console.log(`  ${nombre}: ${vivos}+${filas.length - vivos} → ${hallados.filter((x) => !x.archived).length}+${hallados.filter((x) => x.archived).length}${segundos ? ` (y ${segundos} segundos lados)` : ""}`);
  }
  const deCuenta = (nombre: unknown) => cuentas.find((c) => c.nombres.includes(k(nombre)));
  const pendientes = new Map<string, number>();
  for (const p of col("pagos_deuda").filter((x) => !x.archivado && x.datos.estado !== "pagado")) {
    const c = deCuenta(p.datos.deuda);
    if (c) pendientes.set(c.id, (pendientes.get(c.id) ?? 0) + p.datos.monto);
  }
  const cuotas = new Map((await q("select data->>'cuenta' as c, sum((data->>'monto')::bigint) as s from records where area_id = $1 and collection_id = $2 and not archived group by 1", [ids.cuotas])).map((r) => [r.c as string, Number(r.s)]));
  revisa([...pendientes].every(([c, s]) => cuotas.get(nodo.get(`yo|${c}`)?.id ?? "") === s) && cuotas.size === pendientes.size, `cuotas pendientes iguales a los pagos pendientes de «yo» en ${pendientes.size} tarjetas o préstamos`);
  const aportes = new Map((await q("select data->>'meta' as m, sum((data->>'monto')::bigint) as s from records where area_id = $1 and collection_id = $2 and not archived group by 1", [ids.aportes])).map((r) => [r.m as string, Number(r.s)]));
  const metas = col("metas").filter((m) => !m.archivado);
  revisa(metas.every((m) => (aportes.get(nodo.get(`yo|${m.id}`)?.id ?? "") ?? 0) === (m.datos.guardado ?? 0)), `lo guardado en ${metas.length} metas es lo de «yo»`);
  // lo que se separó en colecciones nuevas: valuaciones, ingresos recurrentes, cargos fijos, reglas y de dónde se paga cada deuda
  const cuentaNodo = (id: string) => nodo.get(`yo|${id}`)?.id;
  const valuaciones = await q("select data->>'cuenta' as c, (data->>'valor')::bigint as v from records where area_id = $1 and collection_id = $2 and not archived", [ids.valuaciones]);
  const conValor = inversiones.filter((f) => !f.archivado && f.datos.valor >= 0 && f.datos.valor !== null);
  revisa(valuaciones.length === conValor.length && conValor.every((f) => valuaciones.some((v) => v.c === cuentaNodo(f.id) && Number(v.v) === f.datos.valor)), `valuaciones: ${valuaciones.length} de ${conValor.length} inversiones con valor, cada una con el valor de «yo»`);
  const fijos = col("recurrentes").filter((f) => !f.archivado);
  const nomina = col("nomina").filter((f) => !f.archivado);
  const esperadosIngresos = fijos.filter((f) => f.datos.tipo === "ingreso").length + nomina.filter((f) => f.datos.clase === "anual").length + (nomina.some((f) => (f.datos.clase ?? "sueldo") === "sueldo") ? 1 : 0);
  const ingresos = Number((await q("select count(*) as n from records where area_id = $1 and collection_id = $2 and not archived", [ids.ingresos_recurrentes]))[0].n);
  revisa(ingresos === esperadosIngresos, `ingresos recurrentes: ${ingresos} de ${esperadosIngresos} (cargos fijos de tipo ingreso, el sueldo vigente y los pagos anuales de la nómina)`);
  const gastosFijos = Number((await q("select count(*) as n from records where area_id = $1 and collection_id = $2 and not archived", [ids.recurrentes]))[0].n);
  revisa(gastosFijos === fijos.filter((f) => (f.datos.tipo ?? "gasto") === "gasto").length, `cargos fijos de gasto: ${gastosFijos} de ${fijos.filter((f) => (f.datos.tipo ?? "gasto") === "gasto").length}`);
  const reglas = await q("select count(*) filter (where data->>'clase' = 'regla') as reglas, count(*) filter (where data->>'clase' = 'propuesta') as propuestas from records where area_id = $1 and collection_id = (select id from collections where area_id = $1 and key = 'notas')");
  const reglasYo = col("notas").filter((f) => !["pendiente", "observacion", "propuesta", undefined].includes(f.datos.clase)).length;
  revisa(Number(reglas[0].reglas) === 0 && Number(reglas[0].propuestas) === reglasYo + col("notas").filter((f) => f.datos.clase === "propuesta").length, `ninguna nota llegó como regla: ${reglas[0].propuestas} propuestas, ${reglasYo} de ellas eran reglas u otra clase`);
  const deuda = await q("select r.id, r.data->>'paga_con' as paga, r.data->>'clase' as clase, r.data->>'dia_corte' as corte, exists (select 1 from records m where m.collection_id = $2 and not m.archived and m.data->>'cuenta' = r.id::text and m.data->>'clase' = 'pago_tarjeta' and (m.data->>'importe')::bigint > 0) as pagada, exists (select 1 from records m join records o on o.collection_id = m.collection_id and o.data->>'operacion' = m.data->>'operacion' and o.id <> m.id where m.collection_id = $2 and not m.archived and m.data->>'cuenta' = r.id::text and m.data->>'clase' = 'pago_tarjeta' and (m.data->>'importe')::bigint > 0 and o.data->>'cuenta' = r.data->>'paga_con') as de_donde from records r where r.area_id = $1 and r.collection_id = $3 and not r.archived and r.data->>'clase' in ('credito', 'prestamo')", [ids.movimientos, ids.cuentas]);
  const pagan = deuda.filter((d) => d.paga);
  revisa(pagan.every((d) => d.de_donde), `«paga_con»: ${pagan.length} de ${deuda.length} deudas vivas dicen de dónde se pagan, y cada una tiene un pago hecho desde esa cuenta`);
  // un préstamo archivado en «yo» que se deja vivo no estrena «paga_con»: ya no se paga
  const viejas = new Set(cuentas.filter((c) => /archivad/.test(c.que)).map((c) => cuentaNodo(c.id)));
  revisa(deuda.filter((d) => d.pagada && !d.paga && !viejas.has(d.id)).length === 0, `ninguna deuda en uso con pagos quedó sin «paga_con» (${deuda.filter((d) => !d.pagada).length} no tienen pagos; ${deuda.filter((d) => viejas.has(d.id)).length} archivada en «yo»)`);
  const sinCorte = col("tarjetas").filter((t) => !t.archivado && !((t.datos.dia_corte ?? deudas.find((x) => k(x.datos.nombre) === k(t.datos.deuda ?? t.datos.nombre))?.datos.dia_corte) >= 1));
  revisa(deuda.filter((d) => d.clase === "credito" && !d.corte).length === sinCorte.length, `${sinCorte.length} tarjetas sin día de corte en «yo» quedan con el campo vacío`);
  const ajustes = Number((await q("select count(*) as n from records where area_id = $1 and collection_id = $2 and data->>'clase' = 'ajuste'", [ids.movimientos]))[0].n);
  const solos = col("movimientos").filter((m) => m.datos.traspaso === true && (!m.datos.destino || k(m.datos.destino) === k(m.datos.cuenta) || !cuentas.some((c) => c.nombres.includes(k(m.datos.destino))))).length;
  console.log(`movimientos de un solo lado como ajuste: ${ajustes} (traspasos de «yo» sin otra cuenta: ${solos}; los pagos sin tarjeta también entrarían aquí)`);
  const libro = Number((await q("select count(*) as n from imported_ledger where area_id = $1"))[0].n);
  revisa(libro === exp.libro.length, `renglones del libro importados: ${libro} de ${exp.libro.length}`);
  const v = await correr("finanzas.validar", { area });
  revisa(v.errores.length === 0, `«validar»: ${v.errores.length} errores, ${v.avisos.length} avisos`);
  const tipos = new Map<string, number>();
  for (const h of [...v.errores, ...v.avisos]) tipos.set(sinDatos(h.mensaje), (tipos.get(sinDatos(h.mensaje)) ?? 0) + 1);
  for (const [t, n] of tipos) console.log(`  ${n} × ${t}`);

  const vivos = await vivosPorColeccion();
  const otra = migrar();
  resumir("migrar otra vez", otra);
  revisa(/^creados 0, repetidos \d+, libro de «yo» importado 0$/m.test(otra.salida) && !/cambiaron en «yo»/.test(otra.salida) && (await vivosPorColeccion()) === vivos, "repetirla no crea, no cambia ni duplica nada");

  if (process.env.ENSAYO_CONSERVAR) {
    writeFileSync(process.env.ENSAYO_CONSERVAR, JSON.stringify({ lote, area }), { mode: 0o600 });
    console.log("\n== no se deshace: la importación queda viva para probarla junto a la de importar-yo");
  } else {
    console.log("\n== deshacer");
    const deshechos = await withActor(pool, dueno, (tx) => undoBatch(tx, lote!, "ensayo: deshacer la importación"));
    revisa((await vivosPorColeccion()) === antes, `deshacer el lote (${deshechos} renglones) deja el área sin nada vivo, como antes`);
    const queda = (await q("select (select count(*) from records where area_id = $1 and archived) as archivados, (select count(*) from imported_ledger where area_id = $1) as libro, (select count(*) from collections where area_id = $1 and owner_module is null and key <> 'notas') as colecciones"))[0];
    console.log(`quedan, por diseño: ${queda.archivados} registros archivados con su huella, ${queda.libro} renglones del libro de «yo» y ${queda.colecciones} colecciones vacías`);
  }
} finally {
  await pool.end();
  await base.stop();
}
console.log(fallas.length ? `\nENSAYO CON ${fallas.length} FALLAS` : "\nENSAYO EN VERDE");
process.exitCode = fallas.length ? 1 : 0;
