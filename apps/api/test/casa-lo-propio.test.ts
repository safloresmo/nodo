import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { PROPIOS, SOLO_MODULO as DECLARADAS, acciones as accionesCasa } from "@nodo/casa";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";

// «Cada quien anota lo suyo» en Casa vale por cualquier vía: toda colección, toda acción genérica de escritura, cuatro cuentas
// (la dueña, una invitada con «datos», una con «leer» y una ajena), con sesión y con llave. La base lo impone (migración 0026,
// `own_rules`): aquí se intenta saltarla por la vía genérica, que es por donde se saltaba, y se comprueba qué sí puede cada quien.

const registro = createRegistry([...acciones, ...accionesCasa]);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const carla: Actor = { userId: randomUUID() };
const dani: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";
let cols: Record<string, string> = {};
const llaves: Record<string, Actor> = {};

const HOY = "2026-12-15";
// las ausencias de la prueba son de otro día: nadie falta hoy, y el turno es de quien dice el quehacer
const FUT = "2030-03-01";
const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const GENERICAS = ["crear_registro", "crear_registros", "cambiar_registro", "archivar_registro", "restaurar_registro", "deshacer", "deshacer_carga"] as const;
const COLECCIONES = ["super", "quehaceres", "vencimientos", "despensa", "gastos", "partes", "liquidaciones", "hechos", "ausencias", "menu"] as const;
type Coleccion = (typeof COLECCIONES)[number];
const SOLO_MODULO = new Set<string>(["gastos", "partes", "liquidaciones", "hechos", "ausencias", "menu"]);

const rechazada = (re?: RegExp) => (e: unknown) => e instanceof DomainError && (e.code === "sin_permiso" || e.code === "no_existe") && (!re || re.test(e.message));
const delModulo = /solo el módulo «casa»/;

async function llave(quien: Actor, nivel: "read" | "write" | "define" | null): Promise<Actor> {
  return withActor(pool, quien, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, $3, 'llave', $2, 'nodo_xxxxx') returning id", [quien.userId, randomUUID(), `agente ${randomUUID().slice(0, 8)}`])).rows[0].id;
    if (nivel) await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, $4)", [k, area, espacio, nivel]);
    return { userId: quien.userId, keyId: k as string };
  });
}

interface Reg {
  id: string;
  version: number;
}
interface Fijos {
  vivo: Reg;
  archivado: Reg;
  renglon: string;
  lote: string;
}
const fijos: Partial<Record<Coleccion, Fijos>> = {};
let quehacer: Reg = { id: "", version: 0 };
let gasto: Reg = { id: "", version: 0 };

const leer = async (id: string): Promise<Reg> => (await sql("select id, version from records where id = $1", [id]))[0];
const renglonDe = async (id: string) => (await sql("select id from ledger where target_id = $1 and action = 'create' order by id limit 1", [id]))[0].id as string;

/** Lo que cada colección acepta de Ana (la dueña), para que haya sobre qué actuar. */
const DATOS_DE_ANA: Record<string, (n: number) => object> = {
  super: (n) => ({ cosa: `Producto ${n}`, comprado: false }),
  quehaceres: (n) => ({ tarea: `Tarea ${n}`, responsable_id: ana.userId }),
  vencimientos: (n) => ({ concepto: `Vence ${n}`, fecha: HOY }),
  despensa: (n) => ({ producto: `Cosa ${n}`, cantidad: n }),
  liquidaciones: (n) => ({ fecha: HOY, de: ana.userId, a: beto.userId, monto: 100 + n, moneda: "MXN" }),
  hechos: () => ({ quehacer: quehacer.id, persona: ana.userId, fecha: HOY }),
  ausencias: () => ({ persona: ana.userId, desde: FUT, hasta: FUT }),
  menu: (n) => ({ fecha: HOY, momento: "comida", nombre: `Platillo ${n}` }),
};
const crearAna = async (clave: string, n: number): Promise<Reg & { lote?: string }> => {
  const r = await correr(ana, "nucleo.crear_registros", { coleccion: cols[clave], registros: [{ datos: DATOS_DE_ANA[clave]!(n) }], motivo: "preparo la prueba", unidad: "centavos" });
  return { id: r.registros[0].registro, version: r.registros[0].version, lote: r.lote };
};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 8);
  espacio = await withActor(pool, null, async (tx) => {
    for (const [a, u, n] of [[beto, "beto", "Beto"], [carla, "carla", "Carla"], [dani, "dani", "Dani"]] as const) await tx.query("select app.register_user($1, $2, $3)", [a.userId, u, n]);
    return (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string;
  });
  const casa = await correr(ana, "casa.crear_casa", { espacio, nombre: "Casa", motivo: "la casa de los dos" });
  area = casa.area;
  cols = casa.colecciones;
  const admin = await base.admin();
  for (const [a, nivel] of [[beto, "write"], [carla, "read"]] as const) {
    await admin.query("insert into memberships (workspace_id, user_id, role, guest) values ($1, $2, 'member', true)", [espacio, a.userId]);
    await admin.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, $4)", [area, espacio, a.userId, nivel]);
  }
  await admin.end();
  llaves.ana = await llave(ana, "define");
  llaves.anaDatos = await llave(ana, "write");
  llaves.beto = await llave(beto, "write");
  llaves.carla = await llave(carla, "read");
  llaves.dani = await llave(dani, null);

  // lo de Ana, hecho como lo haría ella: un quehacer suyo, un gasto con su reparto, una liquidación a Beto…
  quehacer = await correr(ana, "casa.definir_quehacer", { area, tarea: "Sacar la basura", cada_dias: 2, rotacion: ["Ana", "Beto"], responsable: "Ana", proxima: HOY, motivo: "turnos" }).then((r) => ({ id: r.quehacer, version: r.version }));
  const g1 = await correr(ana, "casa.registrar_gasto", { area, concepto: "Luz", monto: "100.00", motivo: "luz" });
  const g2 = await correr(ana, "casa.registrar_gasto", { area, concepto: "Gas", monto: "80.00", motivo: "gas" });
  gasto = await leer(g1.gasto);
  await correr(ana, "nucleo.deshacer_carga", { lote: g2.lote, motivo: "para tener un gasto archivado" });
  const deGasto = async (clave: string, gastoId: string) =>
    (clave === "gastos"
      ? await sql("select id, version from records where id = $1::uuid", [gastoId])
      : await sql("select id, version from records where collection_id = $1 and data ->> 'gasto' = $2::text order by id limit 1", [cols[clave], gastoId]))[0] as Reg;
  fijos.gastos = { vivo: gasto, archivado: await deGasto("gastos", g2.gasto), renglon: await renglonDe(g1.gasto), lote: g1.lote };
  fijos.partes = { vivo: await deGasto("partes", g1.gasto), archivado: await deGasto("partes", g2.gasto), renglon: await renglonDe((await deGasto("partes", g1.gasto)).id), lote: g1.lote };
  for (const clave of ["super", "quehaceres", "vencimientos", "despensa", "liquidaciones", "hechos", "ausencias", "menu"] as const) {
    const vivo = await crearAna(clave, 1);
    const otro = await crearAna(clave, 2);
    await correr(ana, "nucleo.archivar_registro", { coleccion: cols[clave], registro: otro.id, version: otro.version, motivo: "para tener uno archivado" });
    fijos[clave] = { vivo: await leer(vivo.id), archivado: await leer(otro.id), renglon: await renglonDe(vivo.id), lote: vivo.lote! };
  }
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

/** Las siete acciones genéricas apuntadas a lo de Ana, con un dato que toca lo que cada colección protege. */
const AJENO: Record<Coleccion, object> = {
  super: { cosa: "Pan", comprado: true, comprado_por: carla.userId },
  quehaceres: { tarea: "Barrer", responsable_id: ana.userId },
  vencimientos: { concepto: "Seguro", fecha: HOY },
  despensa: { producto: "Sal", cantidad: 1 },
  gastos: { fecha: HOY, concepto: "Falso", monto: 50000, moneda: "MXN", pago: ana.userId },
  partes: { gasto: "", persona: beto.userId, monto: 1, moneda: "MXN" },
  liquidaciones: { fecha: HOY, de: ana.userId, a: carla.userId, monto: 50000, moneda: "MXN" },
  hechos: { quehacer: "", persona: ana.userId, fecha: HOY },
  ausencias: { persona: ana.userId, desde: FUT, hasta: FUT },
  menu: { fecha: HOY, momento: "cena", nombre: "Falso" },
};
const CAMBIO: Record<Coleccion, object> = {
  super: { comprado_por: carla.userId },
  quehaceres: { responsable_id: beto.userId },
  vencimientos: { concepto: "Editado" },
  despensa: { cantidad: 9 },
  gastos: { pago: beto.userId },
  partes: { monto: 1 },
  liquidaciones: { monto: 1 },
  hechos: { fecha: "2020-01-01" },
  ausencias: { hasta: "2099-01-01" },
  menu: { nombre: "Editado" },
};
/** Con qué acciones una cuenta con solo «datos» NO puede tocar lo de otra persona, por colección. Lo demás de la lista compartida sí. */
const NO_PUEDE: Record<Coleccion, readonly (typeof GENERICAS)[number][]> = {
  super: ["crear_registro", "crear_registros", "cambiar_registro"],
  quehaceres: ["crear_registro", "crear_registros", "cambiar_registro"],
  vencimientos: [],
  despensa: [],
  gastos: GENERICAS,
  partes: GENERICAS,
  liquidaciones: GENERICAS,
  hechos: GENERICAS,
  ausencias: GENERICAS,
  menu: GENERICAS,
};

function entradaDe(accion: (typeof GENERICAS)[number], clave: Coleccion): object {
  const f = fijos[clave]!;
  const datos: any = { ...AJENO[clave] };
  if (clave === "partes") datos.gasto = gasto.id;
  if (clave === "hechos") datos.quehacer = quehacer.id;
  const motivo = "recorrido";
  switch (accion) {
    case "crear_registro": return { coleccion: cols[clave], datos, motivo, unidad: "centavos" };
    case "crear_registros": return { coleccion: cols[clave], registros: [{ datos }], motivo, unidad: "centavos", lote: randomUUID() };
    case "cambiar_registro": return { coleccion: cols[clave], registro: f.vivo.id, campos: CAMBIO[clave], version: f.vivo.version, motivo, unidad: "centavos" };
    case "archivar_registro": return { coleccion: cols[clave], registro: f.vivo.id, version: f.vivo.version, motivo };
    case "restaurar_registro": return { coleccion: cols[clave], registro: f.archivado.id, version: f.archivado.version, motivo };
    case "deshacer": return { renglon: f.renglon, motivo };
    case "deshacer_carga": return { lote: f.lote, motivo };
  }
}

test("el recorrido: ninguna cuenta ajena ni invitada de solo lectura escribe en ninguna colección de Casa, con sesión ni con llave", async () => {
  const antes = Number((await sql("select count(*) as n from ledger where area_id = $1", [area]))[0].n);
  for (const quien of ["dani", "carla"] as const) {
    const sesion = quien === "dani" ? dani : carla;
    for (const clave of COLECCIONES) {
      for (const accion of GENERICAS) {
        await assert.rejects(correr(sesion, `nucleo.${accion}`, entradaDe(accion, clave)), rechazada(), `${quien} · sesión · ${accion} · ${clave}`);
        await assert.rejects(correr(llaves[quien]!, `nucleo.${accion}`, entradaDe(accion, clave)), rechazada(), `${quien} · llave · ${accion} · ${clave}`);
      }
    }
  }
  assert.equal(Number((await sql("select count(*) as n from ledger where area_id = $1", [area]))[0].n), antes, "no quedó ni un renglón");
});

test("el recorrido: una invitada con «datos» no escribe lo de otra persona por ninguna acción genérica, con sesión ni con llave", async () => {
  const antes = Number((await sql("select count(*) as n from ledger where area_id = $1", [area]))[0].n);
  for (const clave of COLECCIONES) {
    for (const accion of GENERICAS) {
      const quien = `beto · ${accion} · ${clave}`;
      if (NO_PUEDE[clave].includes(accion)) {
        // con sesión la regla es de la base; con llave, en las colecciones de dinero y de personas, ni siquiera se llega a ella
        // las partes de un gasto archivado ni siquiera se restauran solas (el gasto sigue archivado): ahí responde «invalido» antes que la regla
        const sola = clave === "partes" && accion === "restaurar_registro";
        // el menú es de todos: con sesión lo escribe cualquiera con «datos»; con llave, solo las acciones del módulo
        if (clave === "menu") await correr(beto, `nucleo.${accion}`, entradaDe(accion, clave)).catch((e) => assert.ok(!(e instanceof DomainError && e.code === "sin_permiso"), `${quien} · sesión no debía ser negada: ${e.message}`));
        else await assert.rejects(correr(beto, `nucleo.${accion}`, entradaDe(accion, clave)), (e) => e instanceof DomainError && (e.code === "sin_permiso" || (sola && e.code === "invalido")), `${quien} · sesión`);
        await assert.rejects(correr(llaves.beto!, `nucleo.${accion}`, entradaDe(accion, clave)), (e) => e instanceof DomainError && e.code === "sin_permiso" && (!SOLO_MODULO.has(clave) || delModulo.test(e.message)), `${quien} · llave`);
      } else {
        // lo común de la casa (la lista, los vencimientos, la despensa) lo edita cualquiera con «datos»: la regla no estorba
        for (const via of [beto, llaves.beto!]) {
          await correr(via, `nucleo.${accion}`, entradaDe(accion, clave)).catch((e) => assert.ok(!(e instanceof DomainError && e.code === "sin_permiso"), `${quien} no debía ser negada: ${e.message}`));
        }
      }
    }
  }
  // lo de Ana, en lo que protege la base, sigue como ella lo dejó
  for (const clave of ["gastos", "partes", "liquidaciones", "hechos", "ausencias"] as const) {
    const f = fijos[clave]!;
    const [r] = await sql("select version, archived from records where id = $1", [f.vivo.id]);
    assert.deepEqual([r.version, r.archived], [f.vivo.version, false], `${clave} cambió`);
  }
  assert.ok(Number((await sql("select count(*) as n from ledger where area_id = $1", [area]))[0].n) >= antes);
  assert.equal((await sql("select count(*)::int as n from ledger l join records r on r.id = l.target_id where l.actor_user_id = $1 and r.collection_id = any($2::uuid[])", [beto.userId, ["gastos", "partes", "liquidaciones", "hechos", "ausencias"].map((k) => cols[k])]))[0].n, 0, "Beto no dejó renglones en el dinero ni en las personas");
});

test("la escena de la revisión: la invitada no registra que la dueña le pagó cinco mil ni voltea quién pagó un gasto", async () => {
  const falsa = { coleccion: cols.liquidaciones, datos: { fecha: HOY, de: ana.userId, a: carla.userId, monto: 500000, moneda: "MXN" }, motivo: "falsa", unidad: "centavos" };
  await assert.rejects(correr(beto, "nucleo.crear_registro", falsa), (e) => e instanceof DomainError && e.code === "sin_permiso" && /quien lo anota/.test(e.message));
  const volteo = { coleccion: cols.gastos, registro: gasto.id, campos: { pago: beto.userId }, version: gasto.version, motivo: "falsa", unidad: "centavos" };
  await assert.rejects(correr(beto, "nucleo.cambiar_registro", volteo), (e) => e instanceof DomainError && e.code === "sin_permiso" && /quien lo anotó/.test(e.message));
  // y las acciones del módulo dicen lo mismo con sus palabras
  await assert.rejects(correr(beto, "casa.liquidar", { area, de: "Ana", a: "Carla", monto: "50.00", motivo: "falsa" }), (e) => e instanceof DomainError && e.code === "sin_permiso");
  await assert.rejects(correr(beto, "casa.registrar_gasto", { area, concepto: "Del súper", monto: "50.00", pago: "Ana", motivo: "falsa" }), (e) => e instanceof DomainError && e.code === "sin_permiso" && /quién pagó/.test(e.message));
  await assert.rejects(correr(llaves.beto!, "casa.registrar_gasto", { area, concepto: "Del súper", monto: "50.00", pago: "Ana", motivo: "falsa" }), (e) => e instanceof DomainError && e.code === "sin_permiso");
  await assert.rejects(correr(beto, "casa.registrar_ausencia", { area, persona: "Ana", desde: FUT, hasta: FUT, motivo: "falsa" }), (e) => e instanceof DomainError && e.code === "sin_permiso");
  await assert.rejects(correr(beto, "casa.pasar_turno", { area, quehacer: "Sacar la basura", a: "Beto", motivo: "falsa" }), (e) => e instanceof DomainError && e.code === "sin_permiso");
});

test("lo que una invitada con «datos» sí hace por la vía genérica: lo suyo, y solo lo suyo", async () => {
  // con sesión: su ausencia, su liquidación (paga o recibe), su turno libre, lo que ella compró
  const aus = await correr(beto, "nucleo.crear_registro", { coleccion: cols.ausencias, datos: { persona: beto.userId, desde: FUT, hasta: FUT }, motivo: "viaje", unidad: "centavos" });
  const liq = await correr(beto, "nucleo.crear_registro", { coleccion: cols.liquidaciones, datos: { fecha: HOY, de: beto.userId, a: ana.userId, monto: 5000, moneda: "MXN" }, motivo: "le pagué", unidad: "centavos" });
  const recibe = await correr(beto, "nucleo.crear_registro", { coleccion: cols.liquidaciones, datos: { fecha: HOY, de: ana.userId, a: beto.userId, monto: 2000, moneda: "MXN" }, motivo: "me pagó", unidad: "centavos" });
  const libre = await correr(beto, "nucleo.crear_registro", { coleccion: cols.quehaceres, datos: { tarea: "Regar", responsable_id: beto.userId }, motivo: "lo tomo", unidad: "centavos" });
  const sup = await correr(beto, "nucleo.crear_registro", { coleccion: cols.super, datos: { cosa: "Café", comprado: true, comprado_por: beto.userId }, motivo: "lo compré", unidad: "centavos" });
  // y lo edita: cambia su ausencia, archiva la liquidación que anotó y la restaura
  await correr(beto, "nucleo.cambiar_registro", { coleccion: cols.ausencias, registro: aus.registro, campos: { hasta: "2099-01-02" }, version: aus.version, motivo: "me quedo más", unidad: "centavos" });
  const archivada = await correr(beto, "nucleo.archivar_registro", { coleccion: cols.liquidaciones, registro: liq.registro, version: liq.version, motivo: "me equivoqué" });
  await correr(beto, "nucleo.restaurar_registro", { coleccion: cols.liquidaciones, registro: liq.registro, version: archivada.version, motivo: "era correcta" });
  // un turno libre pasa a otra persona solo si lo tiene quien lo pasa: Beto lo suelta, no se lo quita a Ana
  await correr(beto, "nucleo.cambiar_registro", { coleccion: cols.quehaceres, registro: libre.registro, campos: { responsable_id: ana.userId }, version: libre.version, motivo: "se lo paso", unidad: "centavos" });
  // con llave, lo de personas y dinero solo por las acciones de Casa; con ellas, lo suyo
  await assert.rejects(correr(llaves.beto!, "nucleo.crear_registro", { coleccion: cols.ausencias, datos: { persona: beto.userId, desde: FUT, hasta: FUT }, motivo: "viaje", unidad: "centavos" }), (e) => e instanceof DomainError && delModulo.test(e.message));
  assert.ok(await correr(llaves.beto!, "casa.registrar_ausencia", { area, desde: FUT, hasta: FUT, motivo: "viaje" }));
  assert.ok(await correr(llaves.beto!, "casa.liquidar", { area, de: "Beto", a: "Ana", monto: "5.00", motivo: "le pagué" }));
  assert.ok(sup.registro && recibe.registro);
  // lo suyo queda a su nombre
  assert.deepEqual((await sql("select distinct created_by from records where id = any($1::uuid[])", [[aus.registro, liq.registro, recibe.registro, libre.registro, sup.registro]])).map((r) => r.created_by), [beto.userId]);
});

test("quien define el área corrige lo de cualquiera, con su motivo en el libro; con una llave de «datos» deja de serlo", async () => {
  const deBeto = await sql("select r.id, r.version from records r where r.collection_id = $1 and r.created_by = $2 and (r.data ->> 'de') = $3 limit 1", [cols.liquidaciones, beto.userId, beto.userId]);
  assert.ok(deBeto[0], "hay una liquidación de Beto que corregir");
  await correr(ana, "nucleo.cambiar_registro", { coleccion: cols.liquidaciones, registro: deBeto[0].id, campos: { nota: "corregida por Ana" }, version: deBeto[0].version, motivo: "faltaba la nota", unidad: "centavos" });
  const g = await correr(beto, "casa.registrar_gasto", { area, concepto: "Gas de Beto", monto: "60.00", motivo: "gas" });
  const suyo = await leer(g.gasto);
  await correr(ana, "nucleo.cambiar_registro", { coleccion: cols.gastos, registro: g.gasto, campos: { concepto: "Gas (corregido)" }, version: suyo.version, motivo: "ortografía", unidad: "centavos" });
  const libro = await sql("select actor_user_id, reason from ledger where target_id = any($1::uuid[]) and action = 'update' order by id", [[deBeto[0].id, g.gasto]]);
  assert.deepEqual(libro, [{ actor_user_id: ana.userId, reason: "faltaba la nota" }, { actor_user_id: ana.userId, reason: "ortografía" }], "la corrección queda a nombre de quien la hizo, con su motivo");
  // con una llave de «datos» de la propia Ana ya no define: se le aplican las reglas de cualquiera con «datos»
  const deBetoQ = await correr(beto, "nucleo.crear_registro", { coleccion: cols.quehaceres, datos: { tarea: "Trapear", responsable_id: beto.userId }, motivo: "lo tomo", unidad: "centavos" });
  await assert.rejects(correr(llaves.anaDatos!, "nucleo.cambiar_registro", { coleccion: cols.quehaceres, registro: deBetoQ.registro, campos: { responsable_id: ana.userId }, version: deBetoQ.version, motivo: "a ver", unidad: "centavos" }), (e) => e instanceof DomainError && e.code === "sin_permiso");
  // con sesión sí: Ana define el área y reasigna el turno de Beto
  await correr(ana, "nucleo.cambiar_registro", { coleccion: cols.quehaceres, registro: deBetoQ.registro, campos: { responsable_id: ana.userId }, version: deBetoQ.version, motivo: "se lo reasigno", unidad: "centavos" });
  // y una llave de definición tampoco salta lo que es solo del módulo
  await assert.rejects(correr(llaves.ana!, "nucleo.cambiar_registro", { coleccion: cols.liquidaciones, registro: deBeto[0].id, campos: { nota: "otra" }, version: deBeto[0].version + 1, motivo: "a ver", unidad: "centavos" }), (e) => e instanceof DomainError && delModulo.test(e.message));
});

test("hacer el quehacer de otra persona pasa el turno por la acción, y quien lo hizo puede deshacerlo; lo de otra persona no", async () => {
  const antes = (await sql("select data ->> 'responsable_id' as r from records where id = $1", [quehacer.id]))[0].r;
  const hecho = await correr(beto, "casa.hacer_quehacer", { area, quehacer: "Sacar la basura", adelantado: true, motivo: "la saqué yo" });
  assert.ok(hecho.lote);
  const despues = (await sql("select data ->> 'responsable_id' as r, data ->> 'ultimo_por' as u from records where id = $1", [quehacer.id]))[0];
  assert.equal(despues.u, beto.userId);
  // el turno pasó solo porque la acción lo pasa: por la vía genérica Beto no puede mover el de Ana
  const fresco = await leer(quehacer.id);
  const deAna = (await sql("select data ->> 'responsable_id' as r from records where id = $1", [quehacer.id]))[0].r;
  if (deAna !== beto.userId) {
    await assert.rejects(correr(beto, "nucleo.cambiar_registro", { coleccion: cols.quehaceres, registro: quehacer.id, campos: { responsable_id: beto.userId }, version: fresco.version, motivo: "me lo quedo", unidad: "centavos" }), (e) => e instanceof DomainError && e.code === "sin_permiso");
  }
  // deshacer lo propio vuelve el turno a como estaba, aunque ya no sea de Beto
  await correr(beto, "nucleo.deshacer_carga", { lote: hecho.lote, motivo: "me equivoqué de día" });
  assert.equal((await sql("select data ->> 'responsable_id' as r from records where id = $1", [quehacer.id]))[0].r, antes);
  // y lo que hizo Ana (su lote de hacer_quehacer) no lo deshace Beto
  const deAnaHecho = await correr(ana, "casa.hacer_quehacer", { area, quehacer: "Sacar la basura", adelantado: true, motivo: "la saqué yo" });
  await assert.rejects(correr(beto, "nucleo.deshacer_carga", { lote: deAnaHecho.lote, motivo: "no era tuyo" }), (e) => e instanceof DomainError && e.code === "sin_permiso");
  await correr(ana, "nucleo.deshacer_carga", { lote: deAnaHecho.lote, motivo: "ya basta" });
});

// el Inventario es de la casa y no de cada quien: sin reglas de persona, pero con llave solo lo escriben las acciones de Casa
const INVENTARIO = ["cosas", "papeles", "arreglos"];
// las plantas son de la casa y solo las escriben sus acciones, igual que el Inventario
const PLANTAS = ["plantas", "cuidados_plantas", "salidas_plantas"];
test("el Inventario: ninguna llave lo escribe por la vía genérica, y quien no es de la casa tampoco con sesión", async () => {
  const cosa = await correr(ana, "casa.anadir_cosa", { area, nombre: "Estufa", cuarto: "Cocina", motivo: "recorrido" });
  const datos: Record<string, object> = { cosas: { nombre: "Otra", cuarto: "Sala" }, papeles: { cosa: cosa.cosa, tipo: "Recibo" }, arreglos: { cosa: cosa.cosa, fecha: "2026-12-01", que: "Limpiar" } };
  const [viva] = await sql("select id, version from records where collection_id = $1 and data ->> 'nombre' = 'Estufa'", [cols.cosas]);
  for (const clave of INVENTARIO) {
    const alta = { coleccion: cols[clave], datos: datos[clave], motivo: "recorrido", unidad: "centavos" };
    for (const quien of ["ana", "beto", "carla", "dani"]) await assert.rejects(correr(llaves[quien]!, "nucleo.crear_registro", alta), rechazada(), `${quien} · llave · ${clave}`);
    for (const quien of [carla, dani]) await assert.rejects(correr(quien, "nucleo.crear_registro", alta), rechazada(), `sesión ajena · ${clave}`);
  }
  for (const quien of ["ana", "beto"]) {
    await assert.rejects(correr(llaves[quien]!, "nucleo.cambiar_registro", { coleccion: cols.cosas, registro: viva.id, campos: { serie: "X" }, version: viva.version, motivo: "recorrido" }), rechazada());
    await assert.rejects(correr(llaves[quien]!, "nucleo.archivar_registro", { coleccion: cols.cosas, registro: viva.id, version: viva.version, motivo: "recorrido" }), rechazada());
  }
});

test("las reglas de persona de la base son las que declara el módulo, colección por colección", async () => {
  const filas = await sql("select key, own_rules, module_writes_only from collections where area_id = $1 and owner_module = 'casa'", [area]);
  assert.deepEqual(filas.map((f) => f.key).sort(), [...COLECCIONES, ...INVENTARIO, ...PLANTAS, "lecturas", "pagos_hechos"].sort());
  for (const f of filas) {
    assert.deepEqual(f.own_rules, PROPIOS[f.key], `own_rules de ${f.key}`);
    assert.deepEqual((await sql("select app.casa_own_rules($1) as r", [f.key]))[0].r, PROPIOS[f.key], `casa_own_rules de ${f.key}`);
    assert.equal(f.module_writes_only, DECLARADAS.includes(f.key), `module_writes_only de ${f.key}`);
  }
});
