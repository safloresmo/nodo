import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, listarPlantillas, runAction } from "@nodo/plugin-sdk";
import { acciones, aplicarPlantilla, validarPlantilla } from "../src/index.ts";

const registro = createRegistry(acciones);
const NECESARIAS = ["auto", "blanco", "casa", "deseados", "estudio", "finanzas", "mascotas", "proyectos", "salud", "trabajo", "ver", "viajes"];
const PROPIAS = listarPlantillas().filter((p) => !p.via);

let base: Base;
let pool: Pool;
let espacio = "";
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() }; // miembro sin permiso de administrar
const caro: Actor = { userId: randomUUID() }; // ajena

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor | null, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const crear = (plantilla: string, extra: object = {}) => correr(ana, "nucleo.crear_area_desde_plantilla", { espacio, plantilla, motivo: "prueba", ...extra });
const contar = (actor: Actor, tabla: string) => withActor(pool, actor, async (tx) => Number((await tx.query(`select count(*) as n from ${tabla}`)).rows[0].n));

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"], [caro, "caro"]] as const) await tx.query("select app.register_user($1, $2, $2)", [a.userId, n]);
  });
  espacio = (await correr(ana, "nucleo.crear_espacio", { nombre: "Hogar" })).espacio;
  await withActor(pool, ana, (tx) => tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [espacio, beto.userId]));
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("el registro trae las plantillas pedidas y cada una es válida", () => {
  assert.deepEqual(listarPlantillas().map((p) => p.id).sort(), NECESARIAS);
  for (const p of listarPlantillas()) assert.doesNotThrow(() => validarPlantilla(p), p.id);
  // distintas entre sí: no hay dos con la misma estructura de tableros
  const formas = PROPIAS.filter((p) => p.tableros?.length).map((p) => JSON.stringify(p.tableros!.map((t) => t.bloques.map((b) => `${b.tipo}${b.ancho}`))));
  assert.equal(new Set(formas).size, formas.length);
});

test("una plantilla mal armada se rechaza con lo que falla", () => {
  const casa = PROPIAS.find((p) => p.id === "casa")!;
  const mala = (cambio: object) => () => validarPlantilla({ ...casa, ...cambio });
  assert.throws(mala({ tableros: [{ nombre: "x", para: "x", bloques: [{ id: "a", tipo: "lista", opciones: { coleccion: "no_hay", campos: ["cosa"] } }] }] }), falla("invalido"));
  assert.throws(mala({ tableros: [{ nombre: "x", para: "x", bloques: [{ id: "a", tipo: "lista", opciones: { coleccion: "super", campos: ["no_existe"] } }] }] }), falla("invalido"));
  assert.throws(mala({ ejemplos: { super: [{ cosa: "Leche (ejemplo)", comprado: "sí" }] } }), falla("invalido"));
  assert.throws(mala({ ejemplos: { super: [{ cosa: "Leche" }] } }), /marca/);
  assert.throws(mala({ colecciones: { notas: casa.colecciones!.super! } }), falla("invalido"));
});

for (const p of PROPIAS) {
  test(`«${p.nombre}» se crea, y cada bloque de sus tableros se calcula sin error, con y sin ejemplos`, async () => {
    for (const ejemplos of [false, true]) {
      const r = await crear(p.id, { nombre: `${p.nombre} ${ejemplos}`, ejemplos });
      assert.deepEqual(Object.keys(r.colecciones), Object.keys(p.colecciones ?? {}));
      assert.deepEqual(r.tableros.map((t: any) => t.nombre), (p.tableros ?? []).map((t) => t.nombre));
      const area = (await correr(ana, "nucleo.listar_areas", {})).areas.find((a: any) => a.area === r.area);
      assert.equal(area.modulo, p.modulo);
      assert.equal(area.nivel, "definicion");
      for (const t of r.tableros) {
        const visto = await correr(ana, "nucleo.ver_tablero", { tablero: t.tablero });
        for (const [bloque, datos] of Object.entries<any>(visto.datos)) assert.equal(datos.estado, "ok", `${p.id}/${t.nombre}/${bloque}: ${datos.mensaje ?? datos.estado}`);
      }
      const esperados = Object.values(p.ejemplos ?? {}).reduce((n, f) => n + f.length, 0);
      assert.equal(r.ejemplos, ejemplos ? esperados : 0);
      assert.equal(r.lote === null, !(ejemplos && esperados > 0));
      if (ejemplos && p.ejemplos) {
        for (const clave of Object.keys(p.ejemplos)) {
          const { registros } = await correr(ana, "nucleo.leer_registros", { coleccion: r.colecciones[clave] });
          assert.equal(registros.length, p.ejemplos[clave]!.length);
          assert.ok(registros.every((x: any) => JSON.stringify(x.datos).includes("(ejemplo)")));
        }
      }
    }
  });
}

test("En blanco es un área libre, sin colecciones ni tableros", async () => {
  const r = await crear("blanco", { nombre: "Cosas" });
  assert.deepEqual(r.colecciones, {});
  assert.deepEqual(r.tableros, []);
  assert.equal(r.lote, null);
});

test("deja sus renglones en el libro y los ejemplos se deshacen juntos; el área se archiva", async () => {
  const r = await crear("deseados", { nombre: "Por comprar del libro", ejemplos: true });
  const { renglones } = await correr(ana, "nucleo.ver_libro", { area: r.area, limite: 100 });
  const tipos = (t: string) => renglones.filter((x: any) => x.tipo === t).length;
  assert.equal(tipos("area"), 1);
  assert.equal(tipos("collection"), 1);
  assert.equal(tipos("dashboard"), 1);
  const conLote = renglones.filter((x: any) => x.lote === r.lote);
  assert.equal(conLote.length, r.ejemplos);
  assert.ok(conLote.every((x: any) => x.tipo === "record"));

  const nota = await correr(ana, "nucleo.leer_notas", { area: r.area });
  assert.match(nota.areas[0].notas[0].texto, new RegExp(r.lote));

  assert.equal((await correr(ana, "nucleo.deshacer_carga", { lote: r.lote, motivo: "ya no los quiero" })).deshechos, r.ejemplos);
  assert.deepEqual((await correr(ana, "nucleo.leer_registros", { coleccion: r.colecciones.deseados })).registros, []);

  await correr(ana, "nucleo.archivar_area", { area: r.area, version: r.version, motivo: "deshago la plantilla" });
  assert.ok(!(await correr(ana, "nucleo.listar_areas", {})).areas.some((a: any) => a.area === r.area));
});

test("es atómico: si un paso falla no queda ni el área, ni colecciones, ni tableros, ni renglones", async () => {
  const casa = PROPIAS.find((p) => p.id === "casa")!;
  // se salta la validación a propósito: el ejemplo falla ya con el área, las colecciones y los tableros escritos
  const rota = { ...casa, ejemplos: { ...casa.ejemplos, despensa: [{ producto: "Arroz (ejemplo)", cantidad: "muchos" }] } };
  const antes = { areas: await contar(ana, "areas"), colecciones: await contar(ana, "collections"), tableros: await contar(ana, "dashboards"), libro: await contar(ana, "ledger"), registros: await contar(ana, "records") };
  await assert.rejects(
    withActor(pool, ana, (tx) => aplicarPlantilla(tx, rota, { espacio, nombre: "Rota", motivo: "prueba", ejemplos: true, hoy: "2026-12-13" })),
    falla("invalido"),
  );
  assert.deepEqual({ areas: await contar(ana, "areas"), colecciones: await contar(ana, "collections"), tableros: await contar(ana, "dashboards"), libro: await contar(ana, "ledger"), registros: await contar(ana, "records") }, antes);
});

test("otra cuenta no ve nada del área creada", async () => {
  const r = await crear("trabajo", { nombre: "Solo mía", ejemplos: true });
  assert.deepEqual((await correr(caro, "nucleo.listar_areas", {})).areas, []);
  await assert.rejects(correr(caro, "nucleo.ver_tablero", { tablero: r.tableros[0].tablero }), falla("no_existe"));
  await assert.rejects(correr(caro, "nucleo.leer_registros", { coleccion: r.colecciones.tareas }), falla("no_existe"));
  assert.deepEqual((await correr(caro, "nucleo.ver_libro", { area: r.area })).renglones, []);
});

test("quien no administra el espacio no puede crear áreas con plantilla", async () => {
  const existente = await crear("blanco", { nombre: "Para la llave" });
  const antes = await contar(ana, "areas");
  const entrada = { espacio, plantilla: "casa", motivo: "intento" };
  await assert.rejects(correr(beto, "nucleo.crear_area_desde_plantilla", entrada), falla("sin_permiso"));
  await assert.rejects(correr(caro, "nucleo.crear_area_desde_plantilla", entrada), falla("no_existe"));
  await assert.rejects(correr(null, "nucleo.crear_area_desde_plantilla", entrada), falla("sin_sesion"));
  // ni un agente con la llave más amplia: es una acción de personas
  const llave = await correr(ana, "nucleo.crear_llave", { nombre: "todo", areas: [{ area: existente.area, nivel: "definicion" }] });
  await assert.rejects(correr({ userId: ana.userId, keyId: llave.llave }, "nucleo.crear_area_desde_plantilla", entrada), falla("sin_permiso"));
  assert.equal(await contar(ana, "areas"), antes);
});

test("una plantilla que no existe, o que tiene su propia acción, no crea nada", async () => {
  const antes = await contar(ana, "areas");
  await assert.rejects(crear("no_hay"), falla("no_existe"));
  await assert.rejects(crear("finanzas"), falla("invalido"));
  assert.equal(await contar(ana, "areas"), antes);
  const lista = (await correr(ana, "nucleo.listar_plantillas", {})).plantillas;
  assert.equal(lista.find((x: any) => x.plantilla === "finanzas").via, "finanzas.crear_finanzas");
  assert.ok(lista.find((x: any) => x.plantilla === "casa").colecciones.every((c: any) => c.campos.length > 0));
});
