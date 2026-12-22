import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { acciones as accionesAuto } from "@nodo/auto";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones } from "@nodo/nucleo";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { componerResumen, pendientesDe } from "@nodo/worker";
import { tiposDeAviso } from "@nodo/plugin-sdk";

// Documentos con Postgres real: lo que se guarda (solo los últimos 4 dígitos), «Ya la renové», la lista de renovar, privados para todos
// los demás, avisos que no repiten y no revelan datos, el reloj en la zona de la persona y el seguro que ya vive en Auto.

const registro = createRegistry([...acciones, ...accionesAuto]);
let reloj = new Date("2026-12-22T16:00:00Z"); // 10:00 en México
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const lola: Actor = { userId: randomUUID() };
let espacio = "";

const correr = (actor: Actor, id: string, entrada: unknown = {}) => runAction(pool, registro, actor, id, entrada, reloj) as Promise<any>;
const falla = (codigo: string) => (e: any) => e?.code === codigo;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const leer = async (actor: Actor = ana) => (await correr(actor, "nucleo.leer_documentos")) as { hoy: string; documentos: any[]; de_auto: any[] };
const de = async (nombre: string, actor: Actor = ana) => (await leer(actor)).documentos.find((x) => x.nombre === nombre);
const enDias = (n: number, desde = "2026-12-22") => new Date(Date.parse(`${desde}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Lo que el resumen de la mañana de esa persona juntaría ese día, como lo arma el trabajo en segundo plano. */
const resumenDe = async (actor: Actor, hoy: string) => withActor(pool, actor, (tx) => pendientesDe(tx, actor.userId, hoy, [], [], new Date(`${hoy}T16:00:00Z`)));

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 8);
  await withActor(pool, null, async (tx) => {
    espacio = (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws;
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
    await tx.query("select app.register_user($1, 'lola', 'Lola')", [lola.userId]);
  });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("un documento nuevo trae su lista de fábrica, sus avisos y solo los últimos dígitos", async () => {
  const hecho = await correr(ana, "nucleo.guardar_documento", { tipo: "licencia", vence: "2027-01-10", expedido: "2024-01-10", ultimos: "2040", detalle: "Automovilista" });
  assert.equal(hecho.creado, true);
  const d = hecho.documento;
  assert.deepEqual([d.nombre, d.ultimos, d.dias, d.falta, d.avisar_dias, d.agenda], ["Licencia", "2040", 19, "19 días", 30, false]);
  assert.equal(d.avance, 98);
  assert.deepEqual(d.avisos.map((a: any) => [a.etapa, a.fecha, a.ya]), [["primero", "2026-12-11", true], ["segundo", "2027-01-03", false], ["dia", "2027-01-10", false]]);
  assert.deepEqual(d.lista.map((p: any) => p.texto), ["Comprobante de domicilio", "Licencia anterior", "Sacar cita", "Pagar los derechos"]);
  assert.ok(d.lista.every((p: any) => !p.hecho));
  const pasaporte = (await correr(ana, "nucleo.guardar_documento", { tipo: "pasaporte", vence: "2027-08-20" })).documento;
  assert.equal(pasaporte.avisar_dias, 180);
  assert.match(pasaporte.nota, /6 meses de vigencia/);
});

test("el número completo se rechaza en el servidor y en la base: nunca se guarda", async () => {
  for (const ultimos of ["123456", "1234567890123456", "12-34", "AB 12 34"]) {
    await assert.rejects(correr(ana, "nucleo.guardar_documento", { tipo: "ine", vence: "2029-12-31", ultimos }), falla("invalido"), ultimos);
  }
  assert.deepEqual(await sql("select 1 from documents where kind = 'ine'"), []);
  const mal = await correr(ana, "nucleo.guardar_documento", { tipo: "ine", vence: "2029-12-31", ultimos: " 3 050 " });
  assert.equal(mal.documento.ultimos, "3050");
  await assert.rejects(correr(ana, "nucleo.guardar_documento", { documento: mal.documento.id, version: 1, ultimos: "30501" }), falla("invalido"));
  await assert.rejects(sql("update documents set last_digits = '30501'"), (e: any) => e.code === "23514", "ni con SQL directo");
  // quitarlos se puede
  const sin = await correr(ana, "nucleo.guardar_documento", { documento: mal.documento.id, version: 1, ultimos: null });
  assert.equal(sin.documento.ultimos, null);
});

test("las fechas, el tipo y el aviso se validan", async () => {
  const caso = (e: object) => assert.rejects(correr(ana, "nucleo.guardar_documento", e), falla("invalido"), JSON.stringify(e));
  await caso({ tipo: "visa", vence: "2027-02-30" });
  await caso({ tipo: "visa" });
  await caso({ vence: "2027-01-01" });
  await caso({ tipo: "visa", vence: "2027-01-01", expedido: "2027-02-01" });
  await caso({ tipo: "visa", vence: "2027-01-01", avisar_dias: 0 });
  await caso({ tipo: "pasaje", vence: "2027-01-01" });
  await assert.rejects(correr(ana, "nucleo.guardar_documento", { documento: randomUUID(), version: 1, nombre: "x" }), falla("no_existe"));
});

test("«Ya la renové»: guarda la fecha anterior, desmarca la lista y avisa con la fecha nueva", async () => {
  const lic = await de("Licencia");
  const lista = lic.lista.map((p: any, i: number) => ({ ...p, hecho: i < 2 }));
  const marcada = await correr(ana, "nucleo.cambiar_lista_de_documento", { documento: lic.id, version: lic.version, lista });
  assert.equal(marcada.documento.lista.filter((p: any) => p.hecho).length, 2);
  // una versión vieja no pisa
  await assert.rejects(correr(ana, "nucleo.cambiar_lista_de_documento", { documento: lic.id, version: lic.version, lista: [] }), falla("conflicto"));
  const v = marcada.documento.version;
  for (const vence of ["2027-01-10", "2026-12-22", "2026-12-01", "2031-02-30"]) await assert.rejects(correr(ana, "nucleo.renovar_documento", { documento: lic.id, version: v, vence }), falla("invalido"), vence);
  const r = (await correr(ana, "nucleo.renovar_documento", { documento: lic.id, version: v, vence: "2031-01-10" })).documento;
  assert.deepEqual([r.vence, r.expedido, r.dias], ["2031-01-10", "2026-12-22", 1480]);
  assert.deepEqual(r.renovaciones, [{ vencia: "2027-01-10", renovado: "2026-12-22" }]);
  assert.ok(r.lista.length === 4 && r.lista.every((p: any) => !p.hecho), "la lista se guarda para la próxima vez, sin marcar");
  assert.deepEqual(r.avisos.map((a: any) => a.fecha), ["2030-12-11", "2031-01-03", "2031-01-10"]);
  // una lista con pasos nuevos, uno sin texto y de más
  const nueva = await correr(ana, "nucleo.cambiar_lista_de_documento", { documento: lic.id, version: r.version, lista: [...r.lista, { texto: "Llevar una foto", detalle: "Fondo blanco" }] });
  assert.equal(nueva.documento.lista.length, 5);
  assert.ok(new Set(nueva.documento.lista.map((p: any) => p.id)).size === 5);
  await assert.rejects(correr(ana, "nucleo.cambiar_lista_de_documento", { documento: lic.id, version: nueva.documento.version, lista: [{ texto: "   " }] }), falla("invalido"));
  await assert.rejects(correr(ana, "nucleo.cambiar_lista_de_documento", { documento: lic.id, version: nueva.documento.version, lista: Array.from({ length: 13 }, (_, i) => ({ texto: `p${i}` })) }), falla("invalido"));
});

test("privados: nadie más los ve, ni en un espacio compartido, ni una llave, ni el operador", async () => {
  const area = (await withActor(pool, ana, (tx) => tx.query("insert into areas (workspace_id, module, name) values ($1, 'libre', 'Casa') returning id", [espacio]))).rows[0].id;
  await sql("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')", [espacio, beto.userId]);
  await sql("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'write')", [area, espacio, beto.userId]);
  assert.ok((await leer(ana)).documentos.length >= 2);
  assert.deepEqual((await leer(beto)).documentos, [], "ni quien administra el espacio de Ana");
  assert.deepEqual((await leer(lola)).documentos, []);
  const doc = (await de("Licencia"))!;
  await assert.rejects(correr(beto, "nucleo.guardar_documento", { documento: doc.id, version: doc.version, nombre: "Mía" }), falla("no_existe"));
  await assert.rejects(correr(beto, "nucleo.renovar_documento", { documento: doc.id, version: doc.version, vence: "2032-01-10" }), falla("no_existe"));
  await assert.rejects(correr(beto, "nucleo.archivar_documento", { documento: doc.id, version: doc.version }), falla("no_existe"));
  assert.deepEqual((await correr(beto, "nucleo.leer_documentos")).de_auto, []);
  // el operador es una persona más
  await sql("update profiles set is_operator = true where user_id = $1", [lola.userId]);
  assert.deepEqual((await leer(lola)).documentos, []);
  // una llave de Ana, con o sin áreas: nada
  const llave = (await sql("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'agente', 'llave', 'h-docs', 'nodo_docs1') returning id", [ana.userId]))[0].id;
  const conLlave = { userId: ana.userId, keyId: llave } as Actor;
  await assert.rejects(leer(conLlave), falla("sin_permiso"));
  await sql("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [llave, area, espacio]);
  await assert.rejects(leer(conLlave), falla("sin_permiso"));
  await assert.rejects(correr(conLlave, "nucleo.guardar_documento", { tipo: "visa", vence: "2031-05-05" }), falla("sin_permiso"));
});

test("avisos: una vez por etapa, el día que toca, sin datos del documento, y sin repetir", async () => {
  const lic = (await de("Licencia"))!; // vence 2031-01-10, avisa 30 días antes
  const dia = (n: number) => enDias(n, lic.vence);
  const texto = async (hoy: string) => (await resumenDe(ana, hoy)).filter((p) => p.clave.startsWith(`documentos:${lic.id}`));
  assert.deepEqual(await texto(dia(-31)), []);
  const primero = await texto(dia(-30));
  assert.equal(primero.length, 1);
  assert.equal(primero[0]!.texto, "Tu licencia vence en 30 días");
  assert.equal(primero[0]!.tipo, "documento");
  assert.ok(!JSON.stringify(primero).includes("2040") && !JSON.stringify(primero).includes("Automovilista"), "ni dígitos ni detalles");
  assert.deepEqual(await texto(dia(-29)), [], "al día siguiente no se repite");
  assert.equal((await texto(dia(-7)))[0]!.texto, "Tu licencia vence en 7 días");
  assert.equal((await texto(dia(0)))[0]!.texto, "Tu licencia vence hoy");
  assert.deepEqual(await texto(dia(1)), [], "pasado el día no insiste en el aviso");
  // el mismo resumen dos veces el mismo día no duplica
  assert.equal((await texto(dia(-30))).length, 1);
  // el aviso que ve la pantalla bloqueada solo cuenta
  const tipos = new Map(tiposDeAviso().map((t) => [t.id, t]));
  const msg = componerResumen(await resumenDe(ana, dia(-30)), tipos, dia(-30), false, false)!;
  assert.match(msg.titulo, /Hoy vence 1 documento/);
  assert.ok(!msg.titulo.includes("licencia") && !msg.cuerpo.includes("licencia"));
  // un tipo apagado no se avisa
  assert.deepEqual((await withActor(pool, ana, (tx) => pendientesDe(tx, ana.userId, dia(-30), [], ["documento"], reloj))).filter((p) => p.clave.startsWith("documentos:")), []);
  // otra persona no recibe los de Ana
  assert.deepEqual((await resumenDe(beto, dia(-30))).filter((p) => p.clave.startsWith("documentos:")), []);
});

test("«Hoy»: la agenda suma lo que ya entró en su ventana y lo vencido siempre, sin duplicar el aviso del día", async () => {
  await correr(ana, "nucleo.guardar_documento", { tipo: "visa", vence: "2031-05-05" });
  const visa = (await de("Visa"))!; // vence 2031-05-05, avisa 180 días antes
  const hoy = async (ahora: string) => ((await runAction(pool, registro, ana, "nucleo.hoy", {}, new Date(`${ahora}T16:00:00Z`))) as any).renglones.filter((r: any) => r.modulo === "documentos");
  const dentro = enDias(-100, visa.vence);
  assert.deepEqual((await hoy(dentro)).filter((r: any) => r.texto.includes("visa")), [], "sin agenda no sale antes de su aviso");
  const conAgenda = await correr(ana, "nucleo.guardar_documento", { documento: visa.id, version: visa.version, agenda: true });
  assert.equal(conAgenda.documento.agenda, true);
  const filas = (await hoy(dentro)).filter((r: any) => r.texto.includes("visa"));
  assert.equal(filas.length, 1);
  assert.deepEqual([filas[0].texto, filas[0].urgencia, filas[0].nombre, filas[0].ir], ["Tu visa vence en 100 días", "info", "Documentos", `/documentos/${visa.id}`]);
  // el día del primer aviso sale una sola vez
  const primero = enDias(-180, visa.vence);
  assert.equal((await hoy(primero)).filter((r: any) => r.texto.includes("visa")).length, 1);
  // lo vencido sale aunque no tenga agenda
  const lic = (await de("Licencia"))!;
  const vencido = (await hoy(enDias(3, lic.vence))).filter((r: any) => r.texto.includes("licencia"));
  assert.deepEqual([vencido[0].texto, vencido[0].urgencia], ["Tu licencia venció hace 3 días", "ahora"]);
});

test("las fechas siguen la zona de la persona", async () => {
  await sql("update profiles set timezone = 'Pacific/Auckland' where user_id = $1", [beto.userId]);
  await correr(beto, "nucleo.guardar_documento", { tipo: "otro", nombre: "Carnet", vence: "2026-12-23" });
  const noche = new Date("2026-12-22T14:00:00Z"); // 03:00 del 23 en Auckland, 08:00 del 22 en México
  const enAuckland = (await runAction(pool, registro, beto, "nucleo.leer_documentos", {}, noche)) as any;
  assert.deepEqual([enAuckland.hoy, enAuckland.documentos[0].dias], ["2026-12-23", 0]);
  const enMexico = (await runAction(pool, registro, ana, "nucleo.leer_documentos", {}, noche)) as any;
  assert.equal(enMexico.hoy, "2026-12-22");
});

test("el seguro que ya lleva Auto se ve desde Auto, de solo lectura, sin duplicar dato ni aviso", async () => {
  const au = await correr(ana, "auto.crear_auto", { espacio, nombre: "Auto", motivo: "preparo la prueba" });
  await correr(ana, "auto.definir_auto", { area: au.area, nombre: "Norvia", motor: "Gasolina", moneda: "MXN", motivo: "auto" });
  // sin seguro en Auto, es un documento como cualquiera
  assert.deepEqual((await leer(ana)).de_auto, []);
  const propio = await correr(ana, "nucleo.guardar_documento", { tipo: "seguro", vence: enDias(10), detalle: "Aseguradora de prueba" });
  assert.equal(propio.creado, true);
  assert.ok((await resumenDe(ana, enDias(3))).some((p) => p.clave.startsWith(`documentos:${propio.documento.id}`)), "sin Auto, avisa");
  // con el seguro en Auto, aparece de solo lectura y el propio ya no avisa ni se puede crear otro
  await correr(ana, "auto.definir_tramite", { area: au.area, tipo: "Seguro", vence: "2027-01-15", quien: "Seguros de prueba", motivo: "Seguro" });
  const { de_auto } = await leer(ana);
  assert.deepEqual(de_auto.map((s) => [s.auto, s.vence, s.dias, s.quien, s.area]), [["Norvia", "2027-01-15", 24, "Seguros de prueba", au.area]]);
  assert.equal((await resumenDe(ana, enDias(3))).some((p) => p.clave.startsWith(`documentos:${propio.documento.id}`)), false, "no se repite el aviso que ya da Auto");
  await assert.rejects(correr(ana, "nucleo.guardar_documento", { tipo: "seguro", vence: "2027-02-01" }), falla("invalido"));
  // renovarlo en Auto se ve aquí con la fecha nueva
  await correr(ana, "auto.cumplir_tramite", { area: au.area, tramite: "Seguro", auto: "Norvia", siguiente_vence: "2028-01-15", sin_gasto: true, motivo: "renové el seguro" });
  assert.deepEqual((await leer(ana)).de_auto.map((s) => s.vence), ["2028-01-15"]);
  // Lola, que no ve esa área, no ve el seguro
  assert.deepEqual((await leer(lola)).de_auto, []);
});

test("archivar quita el documento de la lista sin borrarlo, y se puede traer de vuelta", async () => {
  const d = (await de("Carnet", beto))!;
  const a = await correr(beto, "nucleo.archivar_documento", { documento: d.id, version: d.version });
  assert.equal(a.archivado, true);
  assert.equal(await de("Carnet", beto), undefined);
  assert.equal((await sql("select count(*)::int as n from documents where id = $1", [d.id]))[0].n, 1);
  await assert.rejects(correr(beto, "nucleo.archivar_documento", { documento: d.id, version: a.version }), falla("no_existe"));
  await correr(beto, "nucleo.archivar_documento", { documento: d.id, version: a.version, archivado: false });
  assert.ok(await de("Carnet", beto));
});

test("hasta 30 documentos por persona", async () => {
  for (let i = 0; i < 40; i++) {
    try {
      await correr(lola, "nucleo.guardar_documento", { tipo: "otro", nombre: `Papel ${i}`, vence: "2030-01-01" });
    } catch (e: any) {
      assert.equal(e.code, "limite");
      assert.equal(i, 30);
      return;
    }
  }
  assert.fail("no puso tope");
});
