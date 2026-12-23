import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";

// Las reglas de un módulo sobre sus colecciones se imponen en la puerta de escritura, no acción por acción:
// con una llave de datos o de definición, ninguna acción genérica del núcleo escribe en una colección «solo módulo».

const registry = createRegistry([...acciones, ...accionesFinanzas]);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let personal = "";
let area = "";
const col: Record<string, string> = {};
const llaves: Record<"datos" | "definicion", Actor> = {} as never;

const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registry, actor, id, entrada) as Promise<any>;
const falla = (code: string, re?: RegExp) => (e: unknown) => e instanceof DomainError && e.code === code && (!re || re.test(e.message));
const consulta = <T = any>(sql: string, p: unknown[] = []) => withActor(pool, ana, (tx) => tx.query(sql, p)).then((r) => r.rows as T[]);

const GENERICAS = ["crear_registro", "crear_registros", "cambiar_registro", "archivar_registro", "restaurar_registro", "deshacer", "deshacer_carga"];

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 6);
  personal = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws);
  const f = await correr(ana, "finanzas.crear_finanzas", { espacio: personal, nombre: "Finanzas", motivo: "prueba" });
  area = f.area;
  Object.assign(col, f.colecciones);
  for (const nivel of ["datos", "definicion"] as const) {
    llaves[nivel] = await withActor(pool, ana, async (tx) => {
      const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $2, 'llave', $3, 'nodo_xxxxx') returning id", [ana.userId, nivel, randomUUID()])).rows[0].id;
      await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, personal, nivel === "datos" ? "write" : "define"]);
      return { userId: ana.userId, keyId: k as string };
    });
  }
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("el contrato de Finanzas declara solo movimientos, cuotas, rendimientos, retiro, tandas y cuentas entre amigos, y la base lo guarda igual", async () => {
  const declaradas = Object.entries((await import("@nodo/finanzas")).modulo.colecciones).filter(([, d]) => d.soloModulo).map(([k]) => k).sort();
  assert.deepEqual(declaradas, ["aportaciones_retiro", "condiciones", "cuotas", "grupo_gastos", "grupo_pagos", "grupo_partes", "grupo_personas", "grupos", "movimientos", "plan", "retenciones", "semanas_datos", "semanas_periodos", "semanas_reglas", "tanda_lugares", "tanda_pagos", "tandas", "topes_de_retiro", "umas"]);
  const enBase = (await consulta("select key from collections where area_id = $1 and module_writes_only order by key", [area])).map((r) => r.key);
  assert.deepEqual(enBase, declaradas);
});

test("recorrido: toda colección de Finanzas, toda acción genérica de escritura, llave de datos y de definición", async () => {
  // lo que la persona escribe por la vía genérica sigue valiendo, en todas las colecciones
  const persona = (coleccion: string, datos: object) => correr(ana, "nucleo.crear_registro", { coleccion: col[coleccion], datos, motivo: "prueba", unidad: "centavos" });
  const nomina = (await persona("cuentas", { nombre: "Nómina", clase: "corriente", moneda: "MXN" })).registro;
  const azul = (await persona("cuentas", { nombre: "Azul", clase: "credito", moneda: "MXN", dia_corte: 5, dia_pago: 25 })).registro;
  await correr(ana, "finanzas.saldo_inicial", { area, cuenta: "Nómina", saldo: "1000.00", fecha: "2026-11-30", motivo: "arranque" });
  const compra = await correr(ana, "finanzas.registrar_compra_a_meses", { area, tarjeta: "Azul", monto: "300.00", meses: 3, concepto: "Tele", fecha: "2026-12-01", motivo: "compra" });
  const hecho = await persona("movimientos", { fecha: "2026-12-02", cuenta: nomina, importe: -5000, moneda: "MXN", concepto: "Café", clase: "gasto" });
  const meta = (await persona("metas", { nombre: "Viaje", moneda: "MXN" })).registro;
  const afore = (await persona("cuentas", { nombre: "Afore", clase: "retiro", moneda: "MXN", retiro_tipo: "afore" })).registro;
  const regimen = (await persona("regimenes_de_retiro", { nombre: "Régimen base" })).registro;

  const datos: Record<string, any> = {
    cuentas: { nombre: "Otra", clase: "efectivo", moneda: "MXN" },
    movimientos: { fecha: "2026-12-03", cuenta: nomina, importe: -9000000, moneda: "MXN", concepto: "Directo", clase: "gasto" },
    cuotas: { cuenta: azul, fecha: "2027-05-25", monto: 100, moneda: "MXN" },
    categorias: { nombre: "Comida" },
    recurrentes: { nombre: "Luz", monto: 10000, moneda: "MXN", siguiente_fecha: "2026-12-20" },
    metas: { nombre: "Casa", moneda: "MXN" },
    aportes: { meta, fecha: "2026-12-04", monto: 100, moneda: "MXN" },
    por_confirmar: { concepto: "Tienda", monto: 100, moneda: "MXN" },
    tipos_de_cambio: { fecha: "2026-12-04", moneda: "USD", pesos: 18 },
    ingresos_recurrentes: { nombre: "Sueldo", monto: 100000, moneda: "MXN", siguiente_fecha: "2026-12-15" },
    valuaciones: { cuenta: azul, fecha: "2026-12-04", valor: 100, moneda: "MXN" },
    condiciones: { cuenta: nomina, desde: "2020-01-01", tramos: [":13"], base_dias: 360, moneda: "MXN" },
    retenciones: { desde: "2020-01-01", tasa: 0.9 },
    regimenes_de_retiro: { nombre: "Régimen" },
    aportaciones_retiro: { cuenta: afore, fecha: "2026-12-04", monto: 100, moneda: "MXN", origen: "gobierno", ejercicio: 2026, deducible: false },
    topes_de_retiro: { regimen, desde_ejercicio: 2026, porcentaje: 10 },
    umas: { ejercicio: 2026, valor_anual: 100000 },
    semanas_periodos: { nombre: "Papelería", desde: "2020-01-06", hasta: "2020-12-27" },
    semanas_datos: { total: 600, constancia_fecha: "2026-12-01", regimen: "ley97" },
    semanas_reglas: { regimen: "ley97", desde_ejercicio: 2026, hasta_ejercicio: 2026, semanas: 875 },
    plan: { gasto: "50_30_20" },
  };
  // las de tandas y cuentas entre amigos van ligadas entre sí (números seguidos, partes que suman): las escribe su acción. Una de cada queda viva y otra, quitada
  for (const cual of ["viva", "quitada"]) {
    await correr(ana, "finanzas.crear_tanda", { area, nombre: `Tanda ${cual}`, rol: "participo", aportacion: "100.00", frecuencia: "mensual", primera_fecha: "2027-01-10", participantes: [{ nombre: "Yo", tuyo: true }, { nombre: "Eva" }], motivo: "prueba" });
    await correr(ana, "finanzas.anotar_pago_de_tanda", { area, tanda: `Tanda ${cual}`, sin_movimiento: true, motivo: "prueba" });
    await correr(ana, "finanzas.crear_cuenta_de_amigos", { area, nombre: `Viaje ${cual}`, tu_nombre: "Ana", amigos: ["Eva"], motivo: "prueba" });
    await correr(ana, "finanzas.anotar_gasto_de_amigos", { area, grupo: `Viaje ${cual}`, concepto: "Cena", monto: "100.00", division: "igual", anotar: false, motivo: "prueba" });
    await correr(ana, "finanzas.anotar_pago_de_amigos", { area, grupo: `Viaje ${cual}`, de: "Eva", a: "yo", anotar: false, motivo: "prueba" });
  }
  await correr(ana, "finanzas.quitar_tanda", { area, tanda: "Tanda quitada", motivo: "prueba" });
  await correr(ana, "finanzas.quitar_cuenta_de_amigos", { area, grupo: "Viaje quitada", motivo: "prueba" });
  const porAccion = new Set(["tandas", "tanda_lugares", "tanda_pagos", "grupos", "grupo_personas", "grupo_gastos", "grupo_partes", "grupo_pagos"]);
  const deLaAccion = async (clave: string, archivado: boolean) => (await consulta("select id, version, data from records where collection_id = $1 and archived = $2 order by id limit 1", [col[clave], archivado]))[0];
  for (const clave of porAccion) datos[clave] = (await deLaAccion(clave, false)).data;
  // las condiciones y las reglas no se pisan: cada registro de la prueba lleva su propia fecha de vigencia
  let dia = 0;
  let otro = 0;
  const unico = (clave: string, d: object) => {
    if (clave === "condiciones" || clave === "retenciones") return { ...d, desde: `2020-01-${String(++dia).padStart(2, "0")}` };
    const n = ++otro;
    if (clave === "regimenes_de_retiro") return { ...d, nombre: `Régimen ${n}` };
    if (clave === "topes_de_retiro") return { ...d, desde_ejercicio: 2000 + n };
    if (clave === "umas") return { ...d, ejercicio: 2000 + n };
    if (clave === "semanas_reglas") return { ...d, desde_ejercicio: 2000 + n, hasta_ejercicio: 2000 + n };
    return d;
  };
  assert.deepEqual(Object.keys(datos).sort(), Object.keys(col).sort(), "una colección nueva de Finanzas necesita su fila en este recorrido");
  const solo = new Set((await consulta("select key from collections where area_id = $1 and module_writes_only", [area])).map((r) => r.key as string));

  const libro = async () => Number((await consulta("select count(*) as n from ledger where area_id = $1", [area]))[0].n);
  const antesLibro = await libro();

  for (const nivel of ["datos", "definicion"] as const) {
    const llave = llaves[nivel];
    for (const clave of Object.keys(datos)) {
      const donde = col[clave]!;
      // un registro vivo, uno archivado y un lote de esa colección, escritos por la persona, para que cada acción tenga sobre qué actuar
      const vivo = porAccion.has(clave) ? (await deLaAccion(clave, false)).id : (await persona(clave, unico(clave, datos[clave]))).registro;
      const archivado = porAccion.has(clave) ? (await deLaAccion(clave, true)).id : (await persona(clave, unico(clave, { ...datos[clave], ...(clave === "cuentas" ? { nombre: `Vieja ${nivel}` } : {}) }))).registro;
      const [{ version }] = await consulta("select version from records where id = $1", [vivo]);
      const [{ version: vA }] = await consulta("select version from records where id = $1", [archivado]);
      const cerrado = solo.has(clave) ? "bloqueada" : "abierta";
      if (!porAccion.has(clave)) await correr(ana, "nucleo.archivar_registro", { coleccion: donde, registro: archivado, version: vA, motivo: "para restaurar" }).catch(() => undefined);
      const [{ id: renglon }] = await consulta("select id from ledger where target_id = $1 and action = 'create'", [vivo]);
      const lote = randomUUID();
      const entradas: Record<string, unknown> = {
        crear_registro: { coleccion: donde, datos: datos[clave], motivo: "agente", unidad: "centavos" },
        crear_registros: { coleccion: donde, registros: [{ datos: datos[clave] }], motivo: "agente", unidad: "centavos", lote },
        cambiar_registro: { coleccion: donde, registro: vivo, campos: { nota: "agente" }, version, motivo: "agente" },
        archivar_registro: { coleccion: donde, registro: vivo, version, motivo: "agente" },
        restaurar_registro: { coleccion: donde, registro: archivado, version: porAccion.has(clave) ? vA : vA + 1, motivo: "agente" },
        deshacer: { renglon, motivo: "agente" },
        deshacer_carga: { lote: solo.has(clave) ? compra.operacion : lote, motivo: "agente" },
      };
      for (const accion of GENERICAS) {
        const intento = correr(llave, `nucleo.${accion}`, entradas[accion]);
        if (cerrado === "bloqueada") await assert.rejects(intento, falla("sin_permiso", /solo el módulo «finanzas»/), `${nivel} · ${accion} · ${clave}`);
        else await intento.catch((e) => assert.ok(!/solo el módulo/.test(e.message), `${nivel} · ${accion} · ${clave}: ${e.message}`));
      }
    }
  }

  // nada de lo anterior escribió dinero: ningún renglón del libro con llave en las colecciones cerradas
  const cerradas = [...solo];
  const escritos = await consulta("select count(*) as n from ledger l join records r on r.id = l.target_id where l.key_id is not null and r.collection_id = any($1::uuid[])", [cerradas.map((k) => col[k])]);
  assert.equal(Number(escritos[0].n), 0, "una llave dejó renglones en una colección cerrada");
  assert.ok((await libro()) >= antesLibro);
  assert.ok(compra.operacion && hecho.registro);
});

test("lo que la persona hace por la vía genérica sigue valiendo, y la acción del módulo con llave también", async () => {
  const [{ id: nomina }] = await consulta("select id from records where collection_id = $1 and data->>'nombre' = 'Nómina'", [col.cuentas]);
  const hecho = await correr(ana, "nucleo.crear_registro", { coleccion: col.movimientos, datos: { fecha: "2026-12-05", cuenta: nomina, importe: -100, moneda: "MXN", concepto: "A mano", clase: "gasto" }, motivo: "yo", unidad: "centavos" });
  await correr(ana, "nucleo.cambiar_registro", { coleccion: col.movimientos, registro: hecho.registro, campos: { concepto: "A mano, corregido" }, version: hecho.version, motivo: "yo" });
  // con llave, por la acción del módulo (que sí confirma lo grande y deja su libro)
  const porModulo = await correr(llaves.datos, "finanzas.registrar_movimiento", { area, cuenta: "Nómina", monto: "12.00", concepto: "Por el módulo", motivo: "agente" });
  assert.equal(porModulo.importe, "-12.00");
  // y un ajuste no lo escribe una llave de ninguna forma
  await assert.rejects(correr(llaves.definicion, "finanzas.ajustar_saldo", { area, cuenta: "Nómina", saldo_real: "1.00", motivo: "agente" }), falla("sin_permiso"));
  await assert.rejects(correr(llaves.definicion, "nucleo.crear_registro", { coleccion: col.movimientos, datos: { fecha: "2026-12-05", cuenta: nomina, importe: 500, moneda: "MXN", concepto: "Ajuste", clase: "ajuste" }, motivo: "agente", unidad: "centavos" }), falla("sin_permiso"));
});

test("B10. dos saldos iniciales a la vez en la misma cuenta: solo uno se escribe; con llave, un saldo grande espera a una persona", async () => {
  await correr(ana, "nucleo.crear_registro", { coleccion: col.cuentas, datos: { nombre: "Nueva", clase: "ahorro", moneda: "MXN" }, motivo: "prueba", unidad: "centavos" });
  const uno = () => correr(ana, "finanzas.saldo_inicial", { area, cuenta: "Nueva", saldo: "500.00", fecha: "2026-12-01", motivo: "arranque" });
  const resultados = await Promise.allSettled([uno(), uno(), uno()]);
  assert.deepEqual(resultados.map((r) => r.status).sort(), ["fulfilled", "rejected", "rejected"]);
  const saldo = (await correr(ana, "finanzas.resumen", { area, campos: ["cuentas"], hoy: "2026-12-13" })).cuentas.find((c: any) => c.nombre === "Nueva").saldo;
  assert.equal(saldo, "500.00", "el saldo no se duplica");
  await correr(ana, "nucleo.crear_registro", { coleccion: col.cuentas, datos: { nombre: "Otra nueva", clase: "ahorro", moneda: "MXN" }, motivo: "prueba", unidad: "centavos" });
  const grande = { area, cuenta: "Otra nueva", saldo: "-9000.00", fecha: "2026-12-01", motivo: "agente" };
  await assert.rejects(correr(llaves.datos, "finanzas.saldo_inicial", grande), falla("invalido", /necesita que una persona la apruebe/));
  // la persona, sin confirmación, como siempre
  assert.equal((await correr(ana, "finanzas.saldo_inicial", grande)).saldo, "-9000.00");
});
