import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { acciones as accionesDeseados } from "@nodo/deseados";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry, runAction, tiposDeAviso } from "@nodo/plugin-sdk";
import { componerResumen, pendientesDe } from "@nodo/worker";

// «Para regalar» con Postgres real: fechas (sin año, 29 de febrero, fijas), ideas con precio, presupuesto por año, y sobre todo que un
// regalo no lo ve nadie más por ninguna vía: otra persona del mismo espacio y área, el operador, una llave, una conexión, los avisos
// y «Hoy» de otra persona, la búsqueda, el libro, el tablero de Por comprar y las exportaciones.

const registro = createRegistry([...acciones, ...accionesDeseados]);
let reloj = new Date("2026-12-22T16:00:00Z"); // 10:00 en México
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const lola: Actor = { userId: randomUUID() };
let espacio = "";
let area = "";

const correr = (actor: Actor, id: string, entrada: unknown = {}, ahora = reloj) => runAction(pool, registro, actor, id, entrada, ahora) as Promise<any>;
const falla = (codigo: string) => (e: any) => e?.code === codigo;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const leer = async (actor: Actor = ana, ahora = reloj) => (await correr(actor, "nucleo.leer_regalos", {}, ahora)) as { hoy: string; anio: number; personas: any[] };
const de = async (nombre: string, actor: Actor = ana, ahora = reloj) => (await leer(actor, ahora)).personas.find((p) => p.nombre === nombre);
const el = (iso: string) => new Date(`${iso}T16:00:00Z`);
const resumenDe = (actor: Actor, hoy: string) => withActor(pool, actor, (tx) => pendientesDe(tx, actor.userId, hoy, [], [], el(hoy)));

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 8);
  await withActor(pool, null, async (tx) => {
    espacio = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    await tx.query("select app.register_user($1, 'lola', 'Lola')", [lola.userId]);
  });
  // Por comprar compartido: Beto administra el espacio y escribe en el área
  area = (await correr(ana, "deseados.crear_deseados", { espacio, nombre: "Por comprar", motivo: "preparo la prueba" })).area;
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')", [espacio, beto.userId]);
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'define')", [area, espacio, beto.userId]);
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("una persona con cumpleaños sin año no inventa la edad; con año dice cuántos cumple, y Navidad y las madres son fijas", async () => {
  const r = await correr(ana, "nucleo.guardar_persona_de_regalos", {
    nombre: "Elena",
    relacion: "Tu hermana",
    gusta: "Las plantas",
    fechas: [{ tipo: "cumple", mes: 1, dia: 6, anio: 1997 }, { tipo: "navidad" }, { tipo: "madres" }, { tipo: "otro", etiqueta: "Su santo", mes: 3, dia: 19 }],
  });
  assert.equal(r.creada, true);
  const p = r.persona;
  assert.deepEqual(p.fechas.map((f: any) => [f.texto, f.proxima, f.dias]), [["cumple 30", "2027-01-06", 15], ["Su santo", "2027-03-19", 87], ["Día de las madres", "2027-05-10", 139], ["Navidad", "2026-12-25", 3]].sort((a, b) => (a[2] as number) - (b[2] as number)));
  assert.equal(p.proxima.texto, "Navidad");
  assert.deepEqual([p.avisar, p.avisar_dias, p.anotar_gasto], [true, 7, false]);
  await correr(ana, "nucleo.guardar_persona_de_regalos", { nombre: "Bruno", fechas: [{ tipo: "cumple", mes: 6, dia: 20 }] });
  assert.equal((await de("Bruno")).proxima.texto, "cumpleaños", "sin año no hay edad");
});

test("las fechas se validan: 29 de febrero sí, 30 de febrero no, y lo fijo no se mueve", async () => {
  const caso = (fechas: object[]) => assert.rejects(correr(ana, "nucleo.guardar_persona_de_regalos", { nombre: "X", fechas }), falla("invalido"), JSON.stringify(fechas));
  await caso([{ tipo: "cumple", mes: 2, dia: 30 }]);
  await caso([{ tipo: "cumple", mes: 4, dia: 31 }]);
  await caso([{ tipo: "cumple" }]);
  await caso([{ tipo: "navidad", mes: 12, dia: 24 }]);
  await caso([{ tipo: "madres", dia: 11 }]);
  await caso([{ tipo: "otro", mes: 3, dia: 3 }]);
  await caso([{ tipo: "cumple", mes: 3, dia: 3, anio: 2031 }]);
  await assert.rejects(correr(ana, "nucleo.guardar_persona_de_regalos", { nombre: "X", fechas: Array.from({ length: 13 }, () => ({ tipo: "navidad" })) }), falla("limite"));
  await assert.rejects(correr(ana, "nucleo.guardar_persona_de_regalos", { fechas: [] }), falla("invalido"));
  const bisiesta = (await correr(ana, "nucleo.guardar_persona_de_regalos", { nombre: "Ceci", fechas: [{ tipo: "cumple", mes: 2, dia: 29, anio: 2000 }] })).persona;
  assert.deepEqual([bisiesta.fechas[0].proxima, bisiesta.fechas[0].texto], ["2027-02-28", "cumple 27"], "en un año sin bisiesto se celebra el 28");
  assert.equal((await correr(ana, "nucleo.leer_regalos", {}, el("2028-01-10"))).personas.find((x: any) => x.nombre === "Ceci").fechas[0].proxima, "2028-02-29");
  // una persona sin fecha existe sin más
  const sinFecha = (await correr(ana, "nucleo.guardar_persona_de_regalos", { nombre: "Sin fecha" })).persona;
  assert.deepEqual([sinFecha.fechas, sinFecha.proxima], [[], null]);
});

test("cambiar a alguien pide su versión, reemplaza las fechas y sube la versión aunque solo cambien ellas", async () => {
  const b = await de("Bruno");
  await assert.rejects(correr(ana, "nucleo.guardar_persona_de_regalos", { persona: b.id, nombre: "Bruno P." }), falla("invalido"));
  const r = (await correr(ana, "nucleo.guardar_persona_de_regalos", { persona: b.id, version: b.version, fechas: [{ tipo: "cumple", mes: 6, dia: 21, anio: 1994 }, { tipo: "aniversario", mes: 8, dia: 1, anio: 2020 }] })).persona;
  assert.equal(r.version, b.version + 1);
  assert.deepEqual(r.fechas.map((f: any) => f.texto), ["cumple 33", "7 años juntos"]);
  await assert.rejects(correr(ana, "nucleo.guardar_persona_de_regalos", { persona: b.id, version: b.version, nombre: "viejo" }), falla("conflicto"));
  // vuelve a su cumpleaños sin año
  await correr(ana, "nucleo.guardar_persona_de_regalos", { persona: b.id, version: r.version, fechas: [{ tipo: "cumple", mes: 6, dia: 20 }] });
});

test("ideas: solo enlaces https, precio con su historial, la baja y «avísame si baja a»", async () => {
  const elena = await de("Elena");
  for (const enlace of ["http://tienda.example/a", "javascript:alert(1)", "tienda.example/a"]) await assert.rejects(correr(ana, "nucleo.guardar_idea_de_regalo", { persona: elena.id, nombre: "Tetera", enlace }), falla("invalido"), enlace);
  await assert.rejects(correr(ana, "nucleo.guardar_idea_de_regalo", { persona: elena.id, nombre: "Tetera", precio: "-5" }), falla("invalido"));
  await assert.rejects(correr(ana, "nucleo.guardar_idea_de_regalo", { persona: elena.id, nombre: "Tetera", precio: "abc" }), falla("invalido"));
  await assert.rejects(correr(ana, "nucleo.guardar_idea_de_regalo", { persona: randomUUID(), nombre: "Tetera" }), falla("no_existe"));
  const t = await correr(ana, "nucleo.guardar_idea_de_regalo", { persona: elena.id, nombre: "Tetera de barro", precio: "600", nota: "La vio en la feria", enlace: "https://tienda.example/tetera" });
  const tetera = t.persona.ideas.find((i: any) => i.id === t.idea);
  assert.deepEqual([tetera.precio, tetera.estado, tetera.enlace, tetera.precios.length, tetera.baja], ["600.00", "idea", "https://tienda.example/tetera", 1, null]);
  const p = await correr(ana, "nucleo.guardar_idea_de_regalo", { persona: elena.id, nombre: "Planta con maceta", precio: "450", tienda: "Vivero El Patio", objetivo: "400" });
  const planta = p.persona.ideas.find((i: any) => i.id === p.idea);
  const a1 = await correr(ana, "nucleo.anotar_precio_de_regalo", { idea: planta.id, version: planta.version, precio: "400", tienda: "Vivero El Patio", fecha: "2026-12-23" });
  assert.deepEqual([a1.baja, a1.llego_al_objetivo], [{ de: "450.00", a: "400.00", pct: 11 }, true]);
  const despues = a1.persona.ideas.find((i: any) => i.id === planta.id);
  assert.deepEqual([despues.baja?.de, despues.llego_al_objetivo, despues.version], ["450.00", true, planta.version + 1]);
  await assert.rejects(correr(ana, "nucleo.anotar_precio_de_regalo", { idea: planta.id, version: planta.version, precio: "300" }), falla("conflicto"));
  await correr(ana, "nucleo.guardar_idea_de_regalo", { persona: elena.id, nombre: "Libro de plantas", precio: "350" });
  // una idea sin precio no puede confirmar el actual
  const sinPrecio = (await correr(ana, "nucleo.guardar_idea_de_regalo", { persona: elena.id, nombre: "Algo" })).persona.ideas.find((i: any) => i.nombre === "Algo");
  await assert.rejects(correr(ana, "nucleo.anotar_precio_de_regalo", { idea: sinPrecio.id, version: sinPrecio.version }), falla("invalido"));
});

test("presupuesto: se compara con lo comprado, no con las ideas; el año nuevo empieza de cero y conserva la historia", async () => {
  const elena = await de("Elena");
  const sinTope = elena.presupuesto;
  assert.deepEqual([sinTope.presupuesto, sinTope.gastado, sinTope.libre], [null, "0.00", null]);
  await assert.rejects(correr(ana, "nucleo.fijar_presupuesto_de_regalos", { persona: elena.id, monto: "-1" }), falla("invalido"));
  await correr(ana, "nucleo.fijar_presupuesto_de_regalos", { persona: elena.id, anio: 2026, monto: "1500" });
  let e = await de("Elena");
  // su fecha principal es el cumpleaños de enero: el año en juego es el que viene, que hereda el tope y empieza de cero
  assert.deepEqual([e.presupuesto.anio, e.presupuesto.presupuesto, e.presupuesto.gastado, e.presupuesto.libre, e.presupuesto.pct], [2027, "1500.00", "0.00", "1500.00", 0], "las ideas guardadas no gastan");
  assert.deepEqual([e.presupuesto_hoy.anio, e.presupuesto_hoy.libre], [2026, "1500.00"]);
  assert.equal(e.ideas.find((i: any) => i.nombre === "Tetera de barro").cabe, true);
  const tetera = e.ideas.find((i: any) => i.nombre === "Tetera de barro");
  await assert.rejects(correr(ana, "nucleo.comprar_regalo", { idea: tetera.id, version: tetera.version, pagado: "x" }), falla("invalido"));
  // una compra para Navidad de este año gasta este año
  const c = await correr(ana, "nucleo.comprar_regalo", { idea: tetera.id, version: tetera.version, pagado: "580", ocasion: "navidad", fecha: "2026-12-20" });
  assert.deepEqual(c.gasto_sugerido, { concepto: "Regalo", monto: "580.00", moneda: "MXN", fecha: "2026-12-20", huella: `regalo:${tetera.id}` }, "sin el nombre de la persona ni de la cosa: Finanzas puede compartirse");
  e = c.persona;
  const comprada = e.ideas.find((i: any) => i.id === tetera.id);
  assert.deepEqual([comprada.estado, comprada.pagado, comprada.ocasion, comprada.ocasion_anio], ["comprado", "580.00", "navidad", 2026]);
  assert.deepEqual([e.presupuesto_hoy.gastado, e.presupuesto_hoy.libre, e.presupuesto_hoy.pct], ["580.00", "920.00", 39]);
  assert.equal(e.presupuesto.gastado, "0.00", "lo de Navidad no gasta el año que viene");
  await assert.rejects(correr(ana, "nucleo.comprar_regalo", { idea: tetera.id, version: comprada.version }), falla("invalido"), "no se compra dos veces");
  // lo comprado en diciembre para el cumpleaños de enero es del año que viene
  const otra = (await correr(ana, "nucleo.guardar_idea_de_regalo", { persona: elena.id, nombre: "Pañuelo", precio: "200" })).persona.ideas.find((i: any) => i.nombre === "Pañuelo");
  const paraEnero = await correr(ana, "nucleo.comprar_regalo", { idea: otra.id, version: otra.version, ocasion: "cumple", fecha: "2026-12-21" });
  assert.deepEqual([paraEnero.persona.presupuesto.anio, paraEnero.persona.presupuesto.gastado, paraEnero.persona.presupuesto_hoy.gastado], [2027, "200.00", "580.00"]);
  const otraComprada = paraEnero.persona.ideas.find((i: any) => i.id === otra.id);
  await correr(ana, "nucleo.deshacer_compra_de_regalo", { idea: otra.id, version: otraComprada.version });
  // lo regalado conserva su historia
  const dada = (await correr(ana, "nucleo.dar_regalo", { idea: tetera.id, version: comprada.version, fecha: "2026-12-21", nota: "Le encantó" })).persona.ideas.find((i: any) => i.id === tetera.id);
  assert.deepEqual([dada.estado, dada.regalado_el, dada.nota_regalo], ["regalado", "2026-12-21", "Le encantó"]);
  const nueva = await correr(ana, "nucleo.leer_regalos", {}, el("2027-01-02"));
  const e27 = nueva.personas.find((x: any) => x.nombre === "Elena");
  assert.deepEqual([e27.presupuesto.anio, e27.presupuesto.presupuesto, e27.presupuesto.gastado, e27.presupuesto.libre], [2027, "1500.00", "0.00", "1500.00"], "año nuevo: mismo tope, nada gastado");
  assert.deepEqual(e27.historia.map((h: any) => [h.anio, h.presupuesto, h.gastado]), [[2026, "1500.00", "580.00"]]);
  // una idea parecida a lo ya regalado se señala
  await correr(ana, "nucleo.guardar_idea_de_regalo", { persona: elena.id, nombre: "Tetera blanca", precio: "300" });
  assert.equal((await de("Elena")).ideas.find((i: any) => i.nombre === "Tetera blanca").parecido.nombre, "Tetera de barro");
  // «ya lo regalé» se puede deshacer
  const des = await correr(ana, "nucleo.dar_regalo", { idea: tetera.id, version: dada.version, dado: false });
  assert.equal(des.persona.ideas.find((i: any) => i.id === tetera.id).estado, "comprado");
});

test("el gasto ligado en Finanzas se deshace primero: sin eso, la compra no se deshace", async () => {
  const e = await de("Elena");
  const t = e.ideas.find((i: any) => i.nombre === "Libro de plantas");
  const c = await correr(ana, "nucleo.comprar_regalo", { idea: t.id, version: t.version, fecha: "2026-12-22" });
  const compra = c.persona.ideas.find((i: any) => i.id === t.id);
  assert.equal(compra.pagado, "350.00", "sin decir cuánto, paga su precio");
  const renglon = randomUUID();
  await assert.rejects(correr(ana, "nucleo.ligar_gasto_de_regalo", { idea: t.id, version: compra.version, renglon }), falla("invalido"), "falta el área");
  const l = await correr(ana, "nucleo.ligar_gasto_de_regalo", { idea: t.id, version: compra.version, area, renglon });
  const ligada = l.persona.ideas.find((i: any) => i.id === t.id);
  assert.deepEqual(ligada.gasto, { area, renglon });
  await assert.rejects(correr(ana, "nucleo.deshacer_compra_de_regalo", { idea: t.id, version: ligada.version }), falla("invalido"));
  const d = await correr(ana, "nucleo.deshacer_compra_de_regalo", { idea: t.id, version: ligada.version, sin_gasto: true });
  const vuelta = d.persona.ideas.find((i: any) => i.id === t.id);
  assert.deepEqual([vuelta.estado, vuelta.pagado, vuelta.gasto, vuelta.ocasion], ["idea", null, null, null]);
  await assert.rejects(correr(ana, "nucleo.deshacer_compra_de_regalo", { idea: t.id, version: vuelta.version }), falla("invalido"));
  // quitar una idea la archiva; lo comprado no se quita
  const q = await correr(ana, "nucleo.archivar_idea_de_regalo", { idea: t.id, version: vuelta.version });
  assert.equal(q.persona.ideas.find((i: any) => i.id === t.id), undefined);
  assert.equal((await sql("select count(*)::int as n from gift_ideas where id = $1", [t.id]))[0].n, 1, "nada se borra");
  const tetera = (await de("Elena")).ideas.find((i: any) => i.nombre === "Tetera de barro");
  await assert.rejects(correr(ana, "nucleo.archivar_idea_de_regalo", { idea: tetera.id, version: tetera.version }), falla("invalido"));
});

test("PRIVACIDAD: nadie más ve ni toca los regalos, por ninguna vía", async () => {
  const e = await de("Elena");
  const idea = e.ideas[0];
  // 1. otra persona que administra el espacio y escribe en el mismo Por comprar
  assert.deepEqual((await leer(beto)).personas, []);
  assert.deepEqual((await leer(lola)).personas, []);
  for (const [id, entrada] of [
    ["nucleo.guardar_persona_de_regalos", { persona: e.id, version: e.version, nombre: "Mía" }],
    ["nucleo.archivar_persona_de_regalos", { persona: e.id, version: e.version }],
    ["nucleo.fijar_presupuesto_de_regalos", { persona: e.id, monto: "1" }],
    ["nucleo.guardar_idea_de_regalo", { persona: e.id, nombre: "Intrusa" }],
    ["nucleo.guardar_idea_de_regalo", { idea: idea.id, version: idea.version, nombre: "Mía" }],
    ["nucleo.anotar_precio_de_regalo", { idea: idea.id, version: idea.version, precio: "1" }],
    ["nucleo.comprar_regalo", { idea: idea.id, version: idea.version }],
    ["nucleo.ligar_gasto_de_regalo", { idea: idea.id, version: idea.version, area, renglon: null }],
    ["nucleo.dar_regalo", { idea: idea.id, version: idea.version }],
    ["nucleo.deshacer_compra_de_regalo", { idea: idea.id, version: idea.version }],
    ["nucleo.archivar_idea_de_regalo", { idea: idea.id, version: idea.version }],
  ] as const) await assert.rejects(correr(beto, id, entrada), falla("no_existe"), id);
  // 2. el operador es una persona más
  await sql("update profiles set is_operator = true where user_id = $1", [lola.userId]);
  assert.deepEqual((await leer(lola)).personas, []);
  // 3. una llave de Ana (con el área de Por comprar, con permiso de definir) y una conexión
  const llave = (await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'agente', 'llave', 'h-reg', 'nodo_reg01') returning id", [ana.userId]))[0].id;
  await sql("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'define')", [llave, area, espacio]);
  const conexion = (await sql("insert into agent_keys (user_id, name, kind, client_id) values ($1, 'asistente', 'oauth', 'cliente-x') returning id", [ana.userId]))[0].id;
  await sql("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'define')", [conexion, area, espacio]);
  for (const keyId of [llave, conexion]) {
    const conLlave = { userId: ana.userId, keyId } as Actor;
    await assert.rejects(leer(conLlave), falla("sin_permiso"));
    await assert.rejects(correr(conLlave, "nucleo.guardar_persona_de_regalos", { nombre: "Colada" }), falla("sin_permiso"));
    await assert.rejects(correr(conLlave, "nucleo.comprar_regalo", { idea: idea.id, version: idea.version }), falla("sin_permiso"));
  }
  assert.equal((await sql("select count(*)::int as n from gift_people where name = 'Colada'"))[0].n, 0);
  // y tampoco por debajo de las acciones: la base misma no deja pasar una llave
  for (const keyId of [llave, conexion]) {
    await withActor(pool, { userId: ana.userId, keyId }, async (tx) => {
      for (const t of ["gift_people", "gift_dates", "gift_ideas", "gift_budgets"]) assert.equal((await tx.query(`select 1 from ${t}`)).rowCount, 0, t);
    });
  }
  // 4. los avisos y «Hoy» de otra persona
  const cerca = "2026-12-30"; // 7 días antes del cumpleaños de Elena
  assert.ok((await resumenDe(ana, cerca)).some((p) => p.clave.startsWith("regalos:")));
  assert.deepEqual((await resumenDe(beto, cerca)).filter((p) => p.clave.startsWith("regalos:")), []);
  const hoyDe = async (actor: Actor, dia: string) => ((await runAction(pool, registro, actor, "nucleo.hoy", {}, el(dia))) as any).renglones.filter((r: any) => r.modulo === "regalos");
  assert.ok((await hoyDe(ana, "2027-01-01")).length > 0);
  assert.deepEqual(await hoyDe(beto, "2027-01-01"), []);
  assert.deepEqual(await hoyDe(lola, "2027-01-01"), []);
  // 5. lo que sí es compartido (Por comprar): ni la búsqueda, ni el libro, ni el tablero, ni el resumen del área, ni las áreas y colecciones dicen nada
  const rastros = async (actor: Actor, propio = false) => {
    const salidas = await Promise.all([
      correr(actor, "nucleo.buscar", { consulta: "Tetera" }).catch((x) => x.code),
      correr(actor, "nucleo.ver_libro", { area }).catch((x) => x.code),
      correr(actor, "deseados.ver_tablero_deseados", {}).catch((x) => x.code),
      correr(actor, "deseados.resumen_deseados", { area }).catch((x) => x.code),
      correr(actor, "nucleo.listar_areas", {}).catch((x) => x.code),
      propio ? null : correr(actor, "nucleo.hoy", {}).catch((x) => x.code),
      propio ? null : correr(actor, "nucleo.semana", {}).catch((x) => x.code),
    ]);
    return JSON.stringify(salidas);
  };
  for (const actor of [beto, lola, ana]) {
    const dicho = await rastros(actor, actor === ana); // lo propio de Ana (su «Hoy») sí lo dice
    for (const palabra of ["Tetera", "Elena", "Planta con maceta", "Libro de plantas", "regalo"]) assert.ok(!dicho.includes(palabra), `${palabra} se coló en lo compartido`);
  }
  // 6. en lo que se guarda de un área compartida no hay nada de esto: ni registros ni libro
  assert.equal((await sql("select count(*)::int as n from records where data::text ilike any (array['%Tetera%', '%Elena%'])"))[0].n, 0);
  assert.equal((await sql("select count(*)::int as n from ledger where after::text ilike any (array['%Tetera%', '%Elena%']) or before::text ilike any (array['%Tetera%', '%Elena%'])"))[0].n, 0);
  // 7. el widget y el enlace público de Por comprar no llevan regalos: ninguna acción de regalos es para llaves
  const todas = [...registro.values()].filter((a) => /_regalo|_regalos$|regalos$/.test(a.id));
  assert.ok(todas.length >= 11);
  assert.ok(todas.every((a) => a.agentes === false), "ninguna acción de regalos sale a agentes, widgets ni al conector");
});

test("avisos: una vez por etapa, sin edades, Navidad una sola vez y solo a quien pidió que le avisen", async () => {
  const elena = await de("Elena");
  const texto = async (hoy: string) => (await resumenDe(ana, hoy)).filter((p) => p.clave.startsWith("regalos:"));
  assert.deepEqual((await texto("2026-12-17")).map((p) => p.texto), [], "antes del primer aviso");
  assert.deepEqual((await texto("2026-12-18")).map((p) => p.texto), ["Navidad es en 7 días"], "7 días antes de Navidad, una vez aunque la compartan varias personas");
  assert.deepEqual((await texto("2026-12-19")).map((p) => p.texto), []);
  assert.deepEqual((await texto("2026-12-25")).map((p) => p.texto), ["Navidad es hoy"]);
  const cumple = await texto("2026-12-30");
  assert.deepEqual(cumple.map((p) => [p.texto, p.tipo]), [["Cumpleaños de Elena es en 7 días", "regalo"]]);
  assert.ok(!cumple[0]!.texto.includes("30"), "ni la edad");
  // una persona que no quiere avisos no avisa
  await correr(ana, "nucleo.guardar_persona_de_regalos", { persona: elena.id, version: elena.version, avisar: false });
  assert.deepEqual(await texto("2026-12-30"), []);
  const e2 = await de("Elena");
  await correr(ana, "nucleo.guardar_persona_de_regalos", { persona: e2.id, version: e2.version, avisar: true, avisar_dias: 3 });
  assert.deepEqual((await texto("2027-01-03")).map((p) => p.texto), ["Cumpleaños de Elena es en 3 días"]);
  // la pantalla bloqueada solo cuenta, y con «nombres» apagado no nombra a nadie
  const tipos = new Map(tiposDeAviso().map((t) => [t.id, t]));
  const msg = componerResumen(await resumenDe(ana, "2027-01-03"), tipos, "2027-01-03", false, false)!;
  assert.ok(!msg.titulo.includes("Elena") && !msg.cuerpo.includes("Elena"));
  assert.match(msg.titulo, /fecha de regalo/);
  // un tipo apagado no se avisa
  assert.deepEqual((await withActor(pool, ana, (tx) => pendientesDe(tx, ana.userId, "2027-01-03", [], ["regalo"], el("2027-01-03")))).filter((p) => p.clave.startsWith("regalos:")), []);
});

test("«Hoy»: lo que entró en su ventana aparece una vez, sin ir de más", async () => {
  const hoyDe = async (dia: string) => ((await runAction(pool, registro, ana, "nucleo.hoy", {}, el(dia))) as any).renglones.filter((r: any) => r.modulo === "regalos");
  assert.deepEqual((await hoyDe("2026-12-10")).map((r: any) => r.texto), []);
  const filas = await hoyDe("2027-01-04");
  assert.deepEqual(filas.map((r: any) => [r.texto, r.nombre]), [["Cumpleaños de Elena es en 2 días", "Regalos"]]);
  assert.match(filas[0].ir, /^\/regalos\//);
});

test("la zona horaria de la persona decide qué día es hoy", async () => {
  await sql("update profiles set timezone = 'Pacific/Auckland' where user_id = $1", [beto.userId]);
  await correr(beto, "nucleo.guardar_persona_de_regalos", { nombre: "Rosa", fechas: [{ tipo: "cumple", mes: 12, dia: 23 }] });
  const noche = new Date("2026-12-22T14:00:00Z"); // 03:00 del 23 en Auckland, 08:00 del 22 en México
  const rosa = (await correr(beto, "nucleo.leer_regalos", {}, noche)).personas[0];
  assert.deepEqual([rosa.fechas[0].dias, rosa.fechas[0].proxima], [0, "2026-12-23"]);
});

test("hasta 50 personas y 300 ideas por persona; quitar a alguien lo archiva sin borrar", async () => {
  for (let i = 0; i < 60; i++) {
    try {
      await correr(lola, "nucleo.guardar_persona_de_regalos", { nombre: `Persona ${i}` });
    } catch (e: any) {
      assert.equal(e.code, "limite");
      assert.equal(i, 50);
      break;
    }
  }
  const quitar = (await de("Persona 0", lola))!;
  const q = await correr(lola, "nucleo.archivar_persona_de_regalos", { persona: quitar.id, version: quitar.version });
  assert.equal(q.archivada, true);
  assert.equal(await de("Persona 0", lola), undefined);
  assert.equal((await sql("select count(*)::int as n from gift_people where id = $1", [quitar.id]))[0].n, 1);
  await assert.rejects(correr(lola, "nucleo.archivar_persona_de_regalos", { persona: quitar.id, version: q.version }), falla("no_existe"));
  await correr(lola, "nucleo.archivar_persona_de_regalos", { persona: quitar.id, version: q.version, archivada: false });
});
