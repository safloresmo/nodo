import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { validateDashboard } from "@nodo/blocks";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { aprobarSolicitud, createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// Impuestos con Postgres real y solo lo que se carga aquí (lo que se lee de Finanzas y de Trabajo está en apps/api/test). Todo con
// ejercicios y cifras INVENTADOS y fijos: nada depende de la fecha de hoy.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";
let cols: Record<string, string> = {};
let tableros: string[] = [];
let llave: Actor;
let lector: Actor;

const EJ = 2098;
const HOY = "2098-06-15";
const motivo = "preparo la prueba";
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, `impuestos.${id}`, { area, ...(entrada as object) }) as Promise<any>;
const tablero = (actor: Actor, entrada: object) => runAction(pool, registro, actor, "impuestos.ver_tablero_impuestos", entrada) as Promise<any>;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const registrosDe = (clave: string) => sql("select id, version, data, archived from records where collection_id = $1 order by created_at, id", [cols[clave]]);
const vivos = async (clave: string) => (await registrosDe(clave)).filter((r) => !r.archived);

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
  const nueva = (await runAction(pool, registro, ana, "impuestos.crear_impuestos", { espacio, nombre: "Impuestos", motivo })) as any;
  area = nueva.area;
  cols = nueva.colecciones;
  tableros = nueva.tableros;
  const llaveDe = (nivel: string) =>
    withActor(pool, ana, async (tx) => {
      const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, `llave-${nivel}`, randomUUID()])).rows[0].id;
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
      return { userId: ana.userId, keyId: k as string };
    });
  llave = await llaveDe("write");
  lector = await llaveDe("read");
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("crear_impuestos: catorce colecciones del módulo (tres del cotejo) sin ningún régimen ni cifra cargados, y cinco tableros", async () => {
  assert.equal(Object.keys(cols).length, 14);
  assert.equal(tableros.length, 5);
  const filas = await sql("select key, owner_module, module_writes_only from collections where area_id = $1 and key <> 'notas' order by key", [area]);
  assert.ok(filas.every((f) => f.owner_module === "impuestos"));
  const selladas = filas.filter((f) => f.module_writes_only).map((f) => f.key).sort();
  assert.deepEqual(selladas, ["cotejo_cargas", "cotejo_comprobantes", "cotejo_notas", "deducciones", "fuentes", "pagos", "parametros", "perfil_fiscal", "tramos"]);
  for (const k of ["regimenes", "perfil_fiscal", "parametros", "tramos", "fuentes", "tipos_de_deduccion"]) assert.deepEqual(await registrosDe(k), [], k);
});

test("sin nada cargado el módulo funciona y dice qué falta: no hay estimado ni ceros", async () => {
  const e = await correr(ana, "estimado_anual", { ejercicio: EJ });
  assert.equal(e.calculable, false);
  assert.equal(e.estimado, true);
  assert.equal(e.saldo, null);
  assert.deepEqual(e.pasos, []);
  assert.match(e.aviso, /no es asesoría fiscal/);
  assert.ok(e.faltan.some((f: any) => /perfil fiscal/.test(f.que) && /definir_perfil/.test(f.como)));
  assert.ok(e.faltan.some((f: any) => /fuente de ingreso/.test(f.que) && /asignar_fuente/.test(f.como)));
  const r = await correr(ana, "resumen_impuestos", { ejercicio: EJ, hoy: HOY });
  assert.equal(r.perfil, null);
  assert.deepEqual(r.ingresos.por_fuente, []);
  assert.match(r.aviso, /no es asesoría fiscal/);
});

test("los cinco tableros son válidos y, sin datos, dicen cómo empezar en vez de mostrar ceros", async () => {
  for (const t of tableros) {
    const def = (await withActor(pool, ana, (tx) => tx.query("select definition from dashboards where id = $1", [t]))).rows[0].definition;
    assert.doesNotThrow(() => validateDashboard(def));
    const v = await tablero(ana, { tablero: t, hoy: HOY });
    assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), [], v.nombre);
  }
  const hoy = await tablero(ana, { tablero: tableros[0], hoy: HOY, ejercicio: EJ });
  assert.deepEqual(Object.keys(hoy.datos).sort(), ["fuentes", "libres", "tope"]);
  const ded = await tablero(ana, { tablero: tableros[1], hoy: HOY, ejercicio: EJ });
  assert.equal(ded.datos.aplicadas.valor, null);
  const presentadas = await tablero(ana, { tablero: tableros[2], hoy: HOY, ejercicio: EJ });
  assert.deepEqual(Object.keys(presentadas.datos), ["presentadas"]);
  const docs = await tablero(ana, { tablero: tableros[3], hoy: HOY, ejercicio: EJ });
  assert.equal(docs.datos.guardados.valor, null);
});

test("actualizar_impuestos: un área con el tablero viejo sin editar lo recibe nuevo, y repetirla no cambia nada", async () => {
  const igual = await correr(ana, "actualizar_impuestos", { motivo });
  assert.deepEqual(igual, { reemplazados: [], anadidos: [], conservados: [] });
  const viejo = { bloques: [{ id: "saldo", tipo: "cifra", ancho: 5, opciones: { titulo: "Saldo", resumen: { clave: "saldo_estimado" } } }, { id: "fuentes", tipo: "lista", ancho: 7, opciones: { titulo: "Ingresos por fuente", resumen: { clave: "fuentes" }, campos: ["fuente"] } }] };
  await sql("update dashboards set definition = $2 where id = $1", [tableros[0], JSON.stringify(viejo)]);
  const r = await correr(ana, "actualizar_impuestos", { motivo });
  assert.deepEqual(r, { reemplazados: ["Este año"], anadidos: [], conservados: [] });
  const def = (await sql("select definition, version from dashboards where id = $1", [tableros[0]]))[0];
  assert.deepEqual(def.definition.bloques.map((b: any) => b.id), ["fuentes", "tope", "libres"]);
  // lo que dejó esta puesta al día sigue sin editar: una segunda con otra definición lo reemplaza sin copia
  await sql("update dashboards set definition = $2 where id = $1", [tableros[0], JSON.stringify(viejo)]);
  assert.deepEqual(await correr(ana, "actualizar_impuestos", { motivo, automatico: true }), { reemplazados: ["Este año"], anadidos: [], conservados: [] });
  // ya editado (versión por encima de la de fábrica): se conserva y el nuevo va aparte
  await sql("update dashboards set definition = $2, version = version + 1 where id = $1", [tableros[0], JSON.stringify(viejo)]);
  const e = await correr(ana, "actualizar_impuestos", { motivo });
  assert.deepEqual(e, { reemplazados: [], anadidos: ["Este año (nuevo)"], conservados: ["Este año"] });
  // automática: lo editado se respeta, sin copia nueva, y lo archivado no vuelve
  await sql("update dashboards set visible = false where area_id = $1 and name = 'Este año (nuevo)'", [area]);
  assert.deepEqual(await correr(ana, "actualizar_impuestos", { motivo, automatico: true }), { reemplazados: [], anadidos: [], conservados: ["Este año"] });
  assert.equal((await sql("select count(*)::int as n from dashboards where area_id = $1 and name = 'Este año (nuevo)'", [area]))[0].n, 1);
  await sql("update dashboards set visible = false where id = $1", [tableros[0]]);
  assert.deepEqual((await correr(ana, "actualizar_impuestos", { motivo, automatico: true })).anadidos, []);
  await sql("update dashboards set visible = true where id = $1", [tableros[0]]);
  await sql("update dashboards set definition = $2 where id = $1", [tableros[0], JSON.stringify(def.definition)]);
  await sql("update dashboards set visible = false where area_id = $1 and name = 'Este año (nuevo)'", [area]);
});

test("definir_perfil: añade los regímenes que faltan, no pisa otro ejercicio, corrige el mismo y se deshace", async () => {
  const uno = await correr(ana, "definir_perfil", { desde_ejercicio: 2090, regimenes: ["Régimen Uno", "régimen uno", "Régimen Dos"], rfc: "ejem800101ab1", presenta_anual: true, motivo });
  assert.equal(uno.creado, true);
  assert.deepEqual(uno.regimenes, ["Régimen Uno", "Régimen Dos"]);
  assert.deepEqual(uno.regimenes_nuevos, ["Régimen Uno", "Régimen Dos"]);
  assert.equal((await vivos("regimenes")).length, 2);
  assert.equal((await vivos("perfil_fiscal"))[0].data.rfc, "EJEM800101AB1");
  assert.equal((await vivos("perfil_fiscal"))[0].data.presenta_anual, "sí");

  const dos = await correr(ana, "definir_perfil", { desde_ejercicio: EJ, regimenes: ["Régimen Uno"], motivo });
  assert.equal(dos.creado, true);
  assert.deepEqual(dos.regimenes_nuevos, []);
  assert.equal((await vivos("perfil_fiscal")).length, 2);
  const r = await correr(ana, "resumen_impuestos", { ejercicio: EJ, campos: ["perfil"] });
  assert.deepEqual(r.perfil.regimenes, ["Régimen Uno"]);
  assert.equal((await correr(ana, "resumen_impuestos", { ejercicio: 2095, campos: ["perfil"] })).perfil.desde_ejercicio, 2090);

  const corregido = await correr(ana, "definir_perfil", { desde_ejercicio: EJ, regimenes: ["Régimen Uno", "Régimen Dos"], rfc: null, motivo });
  assert.equal(corregido.creado, false);
  assert.equal((await vivos("perfil_fiscal")).length, 2);

  await assert.rejects(correr(ana, "definir_perfil", { desde_ejercicio: 2091, regimenes: ["X"], rfc: "no es un rfc", motivo }), falla("invalido", /RFC/));
  await assert.rejects(correr(ana, "definir_perfil", { desde_ejercicio: 2091, regimenes: ["X"], area_finanzas: randomUUID(), motivo }), falla("invalido"));

  // «deshacer_impuestos» revierte el lote entero: el perfil y los regímenes que añadió
  const antes = (await vivos("regimenes")).length;
  const tres = await correr(ana, "definir_perfil", { desde_ejercicio: 2093, regimenes: ["Régimen Tres"], motivo });
  assert.equal((await vivos("regimenes")).length, antes + 1);
  assert.equal((await correr(ana, "deshacer_impuestos", { lote: tres.lote, motivo })).deshechos, 2);
  assert.equal((await vivos("regimenes")).length, antes);
  assert.equal((await vivos("perfil_fiscal")).length, 2);
});

test("fijar_parametros: reglas como datos, nunca pisadas, con tarifa validada y todo en un lote", async () => {
  const tarifa = [{ limite_inferior: "0.01", cuota_fija: "0", porcentaje: 10 }, { limite_inferior: "10000.00", cuota_fija: "1000.00", porcentaje: 20 }];
  const hecho = await correr(ana, "fijar_parametros", {
    ejercicio: EJ,
    uma_anual: "1000.00",
    tarifa: [...tarifa].reverse(),
    tope_global: { porcentaje: 15, umas: 5 },
    regimenes: [{ regimen: "Régimen Uno", metodo: "tarifa_anual" }, { regimen: "Régimen Dos", metodo: "tasa_fija", porcentaje: "2.5" }],
    fundamento: "ejemplo inventado",
    fuente: "ejemplo",
    comprobado_el: "2098-01-02",
    motivo,
  });
  assert.deepEqual(hecho.creados.map((c: any) => c.clase), ["uma", "tarifa", "tope_global", "regimen", "regimen"]);
  assert.equal(hecho.creados[1].tramos, 2);
  const tramos = await vivos("tramos");
  assert.deepEqual(tramos.map((t) => [t.data.orden, t.data.limite_inferior, t.data.cuota_fija, t.data.porcentaje]), [[1, 1, 0, 10], [2, 1_000_000, 100_000, 20]]);
  const uma = (await vivos("parametros")).find((p) => p.data.clase === "uma")!;
  assert.deepEqual([uma.data.monto, uma.data.fundamento, uma.data.comprobado_el], [100_000, "ejemplo inventado", "2098-01-02"]);

  // no se pisa: ni por la acción ni por la base
  await assert.rejects(correr(ana, "fijar_parametros", { ejercicio: EJ, uma_anual: "1100.00", motivo }), falla("invalido", /no se pisan/));
  await assert.rejects(sql("insert into records (workspace_id, area_id, collection_id, data) select workspace_id, area_id, collection_id, data from records where id = $1", [uma.id]), /ya hay un parámetro igual/);
  // otro ejercicio sí
  await correr(ana, "fijar_parametros", { ejercicio: EJ + 1, uma_anual: "1100.00", motivo });

  // validaciones de lo que se carga
  await assert.rejects(correr(ana, "fijar_parametros", { ejercicio: 2097, tarifa: [{ limite_inferior: "500.00", cuota_fija: "0", porcentaje: 10 }], motivo }), falla("invalido", /primera fila/));
  await assert.rejects(correr(ana, "fijar_parametros", { ejercicio: 2097, tarifa: [{ limite_inferior: "0", cuota_fija: "0", porcentaje: 10 }, { limite_inferior: "0", cuota_fija: "0", porcentaje: 20 }], motivo }), falla("invalido", /mismo límite/));
  await assert.rejects(correr(ana, "fijar_parametros", { ejercicio: 2097, tarifa: [{ limite_inferior: "0", cuota_fija: "0", porcentaje: 101 }], motivo }), falla("invalido"));
  await assert.rejects(correr(ana, "fijar_parametros", { ejercicio: 2097, regimenes: [{ regimen: "X", metodo: "tasa_fija" }], motivo }), falla("invalido", /porcentaje/));
  await assert.rejects(correr(ana, "fijar_parametros", { ejercicio: 2097, regimenes: [{ regimen: "X", metodo: "tabla_marginal" }], motivo }), falla("invalido", /tramos/));
  await assert.rejects(correr(ana, "fijar_parametros", { ejercicio: 2097, topes_de_tipo: [{ tipo: "No existe", limites: { monto: "10" } }], motivo }), falla("invalido", /definir_tipo_de_deduccion/));
  await assert.rejects(correr(ana, "fijar_parametros", { ejercicio: 2097, motivo }), falla("invalido"));
  await assert.rejects(correr(ana, "fijar_parametros", { ejercicio: 2097, uma_anual: "-5", motivo }), falla("invalido"));
  assert.equal((await vivos("parametros")).filter((p) => p.data.ejercicio === 2097).length, 0);

  // la base también cuida lo que le llegue por otra vía
  await assert.rejects(sql("update records set data = jsonb_set(data, '{porcentaje}', '12.34567') where id = (select id from records where collection_id = $1 and data->>'clase' = 'regimen' and data->>'metodo' = 'tasa_fija')", [cols.parametros]), /4 decimales/);

  // el lote se deshace entero, tramos incluidos
  const otro = await correr(ana, "fijar_parametros", { ejercicio: 2096, tarifa, motivo });
  assert.equal((await vivos("tramos")).length, 4);
  assert.equal((await correr(ana, "deshacer_impuestos", { lote: otro.lote, motivo })).deshechos, 3);
  assert.equal((await vivos("tramos")).length, 2);
  await correr(ana, "fijar_parametros", { ejercicio: 2096, uma_anual: "999.00", motivo });
});

test("con una llave el perfil y las reglas solo se proponen; una persona los aprueba", async () => {
  const entrada = { desde_ejercicio: 2080, regimenes: ["Régimen Uno"], motivo };
  const propuesta = await correr(llave, "definir_perfil", entrada).catch((e) => e);
  assert.ok(propuesta instanceof DomainError && propuesta.code === "invalido" && (propuesta.detail as any)?.solicitud);
  assert.equal((await vivos("perfil_fiscal")).some((p) => p.data.desde_ejercicio === 2080), false);
  // con «prueba» se ve lo que quedaría sin pedir aprobación
  assert.equal((await correr(llave, "definir_perfil", { ...entrada, prueba: true })).prueba, true);
  assert.equal(await withActor(pool, ana, (tx) => aprobarSolicitud(tx, (propuesta.detail as any).solicitud)), true);
  assert.equal((await correr(llave, "definir_perfil", entrada)).creado, true);
  const regla = await correr(llave, "fijar_parametros", { ejercicio: 2080, uma_anual: "10.00", motivo }).catch((e) => e);
  assert.ok(regla instanceof DomainError && (regla.detail as any)?.solicitud);
  // lo que no es perfil ni regla va directo, con el nivel de datos
  const tipo = await correr(llave, "definir_tipo_de_deduccion", { nombre: "Tipo de la llave", entra_al_tope: true, motivo });
  assert.equal(tipo.creado, true);
  // un lector no escribe
  await assert.rejects(correr(lector, "definir_tipo_de_deduccion", { nombre: "Otro", entra_al_tope: true, motivo }), falla("sin_permiso"));
  // y con una llave no hay vía genérica a lo sellado
  await assert.rejects(
    withActor(pool, llave, (tx) => tx.query("insert into records (workspace_id, area_id, collection_id, data, created_by) select workspace_id, area_id, id, '{\"ejercicio\":2070,\"clase\":\"uma\",\"monto\":100}', $2 from collections where id = $1", [cols.parametros, ana.userId])),
    /solo la escriben las acciones del módulo/,
  );
});

test("asignar_fuente: repetir no hace nada, cambiar de régimen corrige y null la quita", async () => {
  const a = await correr(ana, "asignar_fuente", { tipo: "procedencia", valor: "Ganado", regimen: "Régimen Uno", motivo });
  assert.equal(a.repetido, false);
  const b = await correr(ana, "asignar_fuente", { tipo: "procedencia", valor: "ganado", regimen: "régimen uno", motivo });
  assert.equal(b.repetido, true);
  assert.equal((await vivos("fuentes")).length, 1);
  const c = await correr(ana, "asignar_fuente", { tipo: "procedencia", valor: "ganado", regimen: "Régimen Dos", motivo });
  assert.equal(c.repetido, false);
  assert.equal((await vivos("fuentes")).length, 1);
  await correr(ana, "asignar_fuente", { tipo: "nomina", regimen: "Régimen Uno", motivo });
  await assert.rejects(correr(ana, "asignar_fuente", { tipo: "categoria", regimen: "Régimen Uno", motivo }), falla("invalido"));
  await assert.rejects(sql("insert into records (workspace_id, area_id, collection_id, data) select workspace_id, area_id, collection_id, jsonb_set(data, '{valor}', '\"GANADO\"') from records where collection_id = $1 and not archived order by id limit 1", [cols.fuentes]), /ya va a un régimen/);
  const q = await correr(ana, "asignar_fuente", { tipo: "procedencia", valor: "ganado", regimen: null, motivo });
  assert.equal(q.quitada, true);
  assert.equal((await vivos("fuentes")).length, 1);
  await assert.rejects(correr(ana, "asignar_fuente", { tipo: "procedencia", valor: "ganado", regimen: null, motivo }), falla("no_existe"));
  // para el resto de las pruebas
  await correr(ana, "asignar_fuente", { tipo: "procedencia", valor: "ganado", regimen: "Régimen Uno", motivo });
});

test("deducciones y pagos: el tipo manda el tope global, sin él hay que decirlo, la huella no duplica y todo lleva su comprobante", async () => {
  await correr(ana, "definir_tipo_de_deduccion", { nombre: "Tipo A", entra_al_tope: true, motivo });
  const t = await correr(ana, "definir_tipo_de_deduccion", { nombre: "tipo a", entra_al_tope: false, motivo });
  assert.equal(t.creado, false);
  await correr(ana, "definir_tipo_de_deduccion", { nombre: "Tipo A", entra_al_tope: true, desde_finanzas: "aportaciones_retiro", motivo });
  await assert.rejects(correr(ana, "definir_tipo_de_deduccion", { nombre: "Tipo B", entra_al_tope: false, desde_finanzas: "aportaciones_retiro", motivo }), falla("invalido", /ya recibe/));

  const d = await correr(ana, "registrar_deduccion", { concepto: "Cosa de prueba", monto: "$1,234.50", fecha: `${EJ}-02-10`, tipo: "tipo a", comprobante: "https://ejemplo.invalid/c/1", huella: "ded-1", motivo });
  assert.equal(d.repetido, false);
  assert.equal(d.monto, "1234.50");
  assert.equal(d.entra_al_tope, true);
  assert.equal(d.ejercicio, EJ);
  const rep = await correr(ana, "registrar_deduccion", { concepto: "Cosa de prueba", monto: "$1,234.50", fecha: `${EJ}-02-10`, tipo: "tipo a", huella: "ded-1", motivo });
  assert.equal(rep.repetido, true);
  assert.equal((await vivos("deducciones")).length, 1);
  assert.equal((await vivos("deducciones"))[0].data.monto, 123_450);
  await assert.rejects(correr(ana, "registrar_deduccion", { concepto: "Suelta", monto: "10", fecha: `${EJ}-02-10`, motivo }), falla("invalido", /entra al tope/));
  await assert.rejects(correr(ana, "registrar_deduccion", { concepto: "Tipo raro", monto: "10", fecha: `${EJ}-02-10`, tipo: "No existe", motivo }), falla("invalido", /definir_tipo_de_deduccion/));
  await assert.rejects(correr(ana, "registrar_deduccion", { concepto: "Cero", monto: "0", fecha: `${EJ}-02-10`, entra_al_tope: false, motivo }), falla("invalido"));
  await assert.rejects(correr(ana, "registrar_deduccion", { concepto: "Texto", monto: "diez", fecha: `${EJ}-02-10`, entra_al_tope: false, motivo }), falla("invalido"));
  await correr(ana, "registrar_deduccion", { concepto: "Sin comprobante", monto: "10.00", fecha: `${EJ}-03-10`, entra_al_tope: false, ejercicio: EJ + 1, motivo });

  const p = await correr(ana, "registrar_pago_fiscal", { tipo: "pago_provisional", monto: "500", fecha: `${EJ}-03-17`, huella: "pago-1", motivo });
  assert.equal(p.ejercicio, EJ);
  assert.equal((await correr(ana, "registrar_pago_fiscal", { tipo: "pago_provisional", monto: "500", fecha: `${EJ}-03-17`, huella: "pago-1", motivo })).repetido, true);
  assert.equal((await vivos("pagos")).length, 1);

  const r = await correr(ana, "resumen_impuestos", { ejercicio: EJ, campos: ["deducciones", "pagos"] });
  assert.equal(r.deducciones.capturado, "1234.50");
  assert.equal(r.deducciones.registradas, 1);
  assert.equal(r.pagos.pagos, "500.00");
  const cat = await correr(ana, "resumen_impuestos", { ejercicio: EJ, campos: ["catalogo"] });
  assert.deepEqual(cat.catalogo.regimenes.sort(), ["Régimen Dos", "Régimen Uno"]);
  assert.deepEqual(cat.catalogo.tipos_de_deduccion.map((t: any) => t.nombre).sort(), ["Tipo A", "Tipo de la llave"]);
  // el estimado sigue sin número: no hay de dónde sacar ingresos
  assert.equal((await correr(ana, "estimado_anual", { ejercicio: EJ })).calculable, false);

  const v = await correr(ana, "validar_impuestos", { ejercicio: EJ });
  assert.ok(v.avisos.some((a: any) => /Sin comprobante/.test(a.mensaje)));
  assert.ok(v.avisos.some((a: any) => /es de .* y se cuenta en/.test(a.mensaje)));
  assert.deepEqual(v.errores, []);
});

test("los tableros con datos pintan lo cargado, y el aviso de que es un estimado va en la guía y en cada lectura", async () => {
  const ded = await tablero(ana, { tablero: tableros[1], hoy: HOY, ejercicio: EJ });
  assert.equal(ded.datos.lista.filas.length, 2);
  // sin ingresos acumulables el 15 % del tope es cero: nada se aplica todavía
  assert.equal(ded.datos.aplicadas.valor, 0);
  assert.equal(ded.datos.lista.filas[0].valores.monto === 123_450 || ded.datos.lista.filas[1].valores.monto === 123_450, true);
  const hoy = await tablero(ana, { tablero: tableros[0], hoy: HOY, ejercicio: EJ });
  assert.ok(hoy.datos.fuentes);
  assert.ok(hoy.datos.tope.filas.length >= 1);
  // un tipo sin tope propio no pinta una barra llena al 100 %: solo van los que tienen contra qué medirse
  assert.ok(hoy.datos.tope.filas.every((f: any) => f.meta !== null && !/sin tope propio/.test(f.etiqueta)));
  const lista = await correr(ana, "resumen_impuestos", { ejercicio: EJ });
  assert.match(lista.aviso, /estimado/);
});

test("fijar_parametros: las reglas anuales son datos del ejercicio, no se pisan y no pasan al año siguiente", async () => {
  const hecho = await correr(ana, "fijar_parametros", { ejercicio: EJ, reglas_anuales: [{ regla: "devolucion_automatica", fecha: `${EJ + 1}-07-31` }, { regla: "limite_para_declarar", monto: "400000.00" }], fundamento: "ejemplo inventado", motivo });
  assert.deepEqual(hecho.creados.map((c: any) => c.clase), ["regla_anual", "regla_anual"]);
  await assert.rejects(correr(ana, "fijar_parametros", { ejercicio: EJ, reglas_anuales: [{ regla: "devolucion_automatica", fecha: `${EJ + 1}-08-31` }], motivo }), falla("invalido", /no se pisan/));
  await assert.rejects(correr(ana, "fijar_parametros", { ejercicio: EJ, reglas_anuales: [{ regla: "limite_para_efirma", fecha: `${EJ + 1}-08-31` }], motivo }), falla("invalido"));
  await assert.rejects(correr(ana, "fijar_parametros", { ejercicio: EJ, reglas_anuales: [{ regla: "correccion_de_recibos" }], motivo }), falla("invalido"));
  // el siguiente ejercicio no hereda la fecha: la ve «por publicarse» con la anterior solo como referencia
  const sig = await correr(ana, "fechas_y_topes", { ejercicio: EJ + 1, hoy: `${EJ}-12-22` });
  const dev = sig.calendario.find((h: any) => h.clave === "devolucion_automatica");
  assert.deepEqual([dev.estado, dev.fecha, dev.referencia], ["por_publicarse", null, { ejercicio: EJ, fecha: `${EJ + 1}-07-31` }]);
  const propio = await correr(ana, "fechas_y_topes", { ejercicio: EJ, hoy: `${EJ}-12-22` });
  assert.equal(propio.calendario.find((h: any) => h.clave === "devolucion_automatica").estado, "firme");
  // este perfil no es de sueldos: no lleva la corrección de recibos de nómina
  assert.equal(propio.calendario.some((h: any) => h.clave === "correccion_de_recibos"), false);
});

test("fechas_y_topes: vasos en pesos con lo que cabe, ejercicio sin reglas, y quien no ve el área no ve nada", async () => {
  const v = await correr(ana, "fechas_y_topes", { ejercicio: EJ, hoy: `${EJ}-12-22` });
  assert.match(v.aviso, /estimado/);
  const global = v.vasos.find((x: any) => x.clave === "global");
  assert.ok(["vacio", "parcial", "lleno", "no_se_sabe"].includes(global.estado), global.estado);
  if (global.tope !== null) assert.match(global.tope, /^\d+\.\d{2}$/);
  assert.ok(v.reglas.some((r: any) => r.clase === "uma" && r.valor === "1000.00" && !r.heredada));
  const futuro = await correr(ana, "fechas_y_topes", { ejercicio: 2100, hoy: `${EJ}-12-22` });
  assert.equal(futuro.sin_reglas, true);
  assert.ok(futuro.vasos.every((x: any) => x.estado === "sin_tope" && x.tope === null));
  assert.ok(futuro.faltan.some((f: any) => f.clave === "uma"));
  const beto: Actor = { userId: randomUUID() };
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]));
  for (const id of ["fechas_y_topes", "declaracion"]) await assert.rejects(runAction(pool, registro, beto, `impuestos.${id}`, { area, ejercicio: EJ }), (e: unknown) => e instanceof DomainError && ["no_existe", "sin_permiso"].includes(e.code));
  await assert.rejects(runAction(pool, registro, beto, "impuestos.presentar_declaracion", { area, ejercicio: EJ, presentada: `${EJ + 1}-04-12`, saldo_sat: "1.00", sentido: "a_cargo", motivo }), (e: unknown) => e instanceof DomainError && ["no_existe", "sin_permiso"].includes(e.code));
});

test("declaración: sin resultado no hay números; presentarla congela la vista, se da seguimiento y se deshace", async () => {
  const antes = await correr(ana, "declaracion", { ejercicio: 2095, marcas: ["intereses"] });
  assert.equal(antes.estado, "sin_resultado");
  assert.deepEqual([antes.ganaste, antes.sales, antes.portal], [null, null, null]);
  assert.ok(antes.faltan.length > 0);
  assert.equal((await correr(ana, "declaracion", { ejercicio: 2095, marcas: ["liquidacion"] })).estado, "aparte");

  const e = 2094;
  await assert.rejects(correr(ana, "seguimiento_declaracion", { ejercicio: e, estado: "en_revision", motivo }), falla("no_existe"));
  const hecha = await correr(ana, "presentar_declaracion", { ejercicio: e, presentada: `${e + 1}-04-12`, saldo_sat: "211.19", sentido: "a_favor", sat: { retenido: "50.00" }, motivo });
  assert.equal(hecha.nodo_calculado, false);
  assert.equal(hecha.coincide, null);
  const [r] = (await vivos("declaraciones")).filter((x) => x.data.ejercicio === e);
  assert.deepEqual([r!.data.saldo, r!.data.estado, r!.data.sat_retenido, r!.data.tipo], [-21_119, "presentada", 5000, "anual"]);
  const vista = await correr(ana, "declaracion", { ejercicio: e });
  assert.equal(vista.estado, "presentada");
  assert.deepEqual([vista.presentada.registro.presentada, vista.presentada.registro.sat_saldo, vista.presentada.registro.estado], [`${e + 1}-04-12`, "-211.19", "presentada"]);
  await assert.rejects(correr(ana, "presentar_declaracion", { ejercicio: e, presentada: `${e + 1}-04-13`, saldo_sat: "1.00", sentido: "a_cargo", motivo }), falla("invalido", /ya hay una declaración presentada/));
  await assert.rejects(correr(ana, "seguimiento_declaracion", { ejercicio: e, estado: "en_revision", deposito: `${e + 1}-05-01`, motivo }), falla("invalido"));
  const dep = await correr(ana, "seguimiento_declaracion", { ejercicio: e, estado: "depositada", deposito: `${e + 1}-05-20`, motivo });
  assert.equal((await correr(ana, "declaracion", { ejercicio: e })).presentada.registro.deposito, `${e + 1}-05-20`);
  assert.equal((await correr(ana, "deshacer_impuestos", { lote: dep.lote, motivo })).deshechos, 1);
  assert.equal((await correr(ana, "declaracion", { ejercicio: e })).presentada.registro.estado, "presentada");
  // presentada por error: se deshace y el ejercicio vuelve a calcularse en vivo
  const otra = await correr(ana, "presentar_declaracion", { ejercicio: 2092, presentada: "2093-04-12", saldo_sat: "10.00", sentido: "a_cargo", motivo });
  assert.equal((await correr(ana, "declaracion", { ejercicio: 2092 })).estado, "presentada");
  await correr(ana, "deshacer_impuestos", { lote: otra.lote, motivo });
  assert.notEqual((await correr(ana, "declaracion", { ejercicio: 2092 })).estado, "presentada");
  // con pasos de seguimiento de por medio, se quita archivándola; también se recupera
  await correr(ana, "presentar_declaracion", { ejercicio: 2092, presentada: "2093-04-12", saldo_sat: "10.00", sentido: "a_cargo", motivo });
  await correr(ana, "seguimiento_declaracion", { ejercicio: 2092, estado: "en_revision", motivo });
  const quitada = await correr(ana, "quitar_declaracion", { ejercicio: 2092, motivo });
  assert.notEqual((await correr(ana, "declaracion", { ejercicio: 2092 })).estado, "presentada");
  await assert.rejects(correr(ana, "quitar_declaracion", { ejercicio: 2092, motivo }), falla("no_existe"));
  await correr(ana, "deshacer_impuestos", { lote: quitada.lote, motivo });
  assert.equal((await correr(ana, "declaracion", { ejercicio: 2092 })).estado, "presentada");
});

test("el aviso de regla publicada cuesta una consulta, no lleva cifras y respeta el área", async () => {
  const { modulo } = await import("../src/index.ts");
  const hoy = new Date().toISOString().slice(0, 10);
  await correr(ana, "fijar_parametros", { ejercicio: 2093, uma_anual: "777.00", fundamento: "inventado", motivo });
  const antes = await withActor(pool, ana, async (tx) => {
    let n = 0;
    const q = tx.query.bind(tx);
    (tx as any).query = (...a: unknown[]) => (n++, (q as any)(...a));
    const p = await modulo.avisos!.hoy({ tx, userId: ana.userId, area, hoy });
    return { n, p };
  });
  assert.equal(antes.n, 1);
  assert.ok(antes.p.some((x) => x.tipo === "impuestos_regla" && /UMA de 2093/.test(x.texto)));
  assert.ok(antes.p.every((x) => !/\d{3}\.\d{2}|\$/.test(x.texto)));
  assert.ok(modulo.avisos!.tipos.some((t) => t.id === "impuestos_regla"));
});

test("actualizar_impuestos: la pestaña «Deducciones» de antes sin editar pasa a ser «Fechas y topes»", async () => {
  await sql("update dashboards set name = 'Deducciones', definition = $2 where id = $1", [tableros[1], JSON.stringify({ bloques: [{ id: "aplicadas", tipo: "cifra", ancho: 12, opciones: { titulo: "Deducciones aplicadas", resumen: { clave: "deducciones_aplicadas" } } }] })]);
  const r = await correr(ana, "actualizar_impuestos", { motivo });
  assert.deepEqual(r.reemplazados, ["Fechas y topes"]);
  assert.equal((await sql("select name from dashboards where id = $1", [tableros[1]]))[0].name, "Fechas y topes");
  assert.deepEqual(await correr(ana, "actualizar_impuestos", { motivo }), { reemplazados: [], anadidos: [], conservados: [] });
});
