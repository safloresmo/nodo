import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, defineAction, runAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { accionesRecetario, guiaRecetario } from "../src/index.ts";

// Dos cuentas sin espacio en común usan el Recetario por sus acciones. «Casa» es un doble: este módulo no importa de otro.

const llamadas: unknown[] = [];
const casaDoble = defineAction({
  id: "casa.anadir_al_super",
  descripcion: "doble",
  permiso: "datos",
  entrada: z.strictObject({ area: z.uuid(), cosa: z.string(), cantidad: z.string().optional(), nota: z.string().optional(), motivo: z.string(), prueba: z.boolean().optional() }),
  salida: z.object({ repetido: z.boolean() }),
  ejemplo: () => ({ area: randomUUID(), cosa: "x", motivo: "x" }),
  async ejecutar(_, e) {
    llamadas.push(e);
    return { repetido: llamadas.filter((l) => (l as { cosa: string }).cosa === e.cosa).length > 1 };
  },
});
const registro = createRegistry(accionesRecetario([casaDoble]));
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() };
let espacioBeto = "";
const correr = (a: Actor, id: string, entrada: unknown = {}) => runAction(pool, registro, a, `recetario.${id}`, entrada) as Promise<any>;
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  const ws: Record<string, string> = {};
  await withActor(pool, null, async (tx) => {
    for (const [a, n] of [[ana, "ana"], [beto, "beto"], [caro, "caro"]] as const) ws[n] = (await tx.query("select app.register_user($1, $2, $2) as ws", [a.userId, n])).rows[0].ws;
  });
  espacioBeto = ws.beto!;
  await correr(ana, "agregar_recetario", { espacio: ws.ana });
  await correr(beto, "agregar_recetario", { espacio: ws.beto });
  const admin = await base.admin();
  await admin.query("insert into areas (workspace_id, module, name) values ($1, 'casa', 'Casa')", [ws.beto]);
  await admin.end();
});
after(async () => {
  await pool.end();
  await base.stop();
});

const receta = (nombre: string, extra: object = {}) => ({ nombre, tipo_comida: "comida", ingredientes: [{ cantidad: 2, unidad: "taza", nombre: "Arroz" }, { cantidad: 1, unidad: "pieza", nombre: "Pollo" }], pasos: ["Cocer."], ...extra });

test("agregar es idempotente y quien no lo agregó no ve nada", async () => {
  assert.equal((await correr(ana, "agregar_recetario", { espacio: (await withActor(pool, ana, async (tx) => (await tx.query("select workspace_id from areas where module = 'recetario'")).rows[0].workspace_id)) })).ya_estaba, true);
  await assert.rejects(() => correr(caro, "buscar_recetas", {}), falla("no_existe"));
});

test("subir, buscar con filtros y ver escalada, con nombres en vez de ids", async () => {
  await correr(ana, "subir_receta", receta("Arroz con pollo", { cocina: "Mexicana", minutos_coccion: 40, porciones: 4 }));
  await correr(ana, "subir_receta", receta("Té de limón", { tipo_comida: "bebida", ingredientes: [{ nombre: "Limón" }], pasos: ["Hervir."], minutos_coccion: 5 }));
  const todas = await correr(beto, "buscar_recetas", {});
  assert.deepEqual(todas.recetas.map((r: any) => [r.nombre, r.autor]), [["Té de limón", "ana"], ["Arroz con pollo", "ana"]]);
  assert.equal((await correr(beto, "buscar_recetas", { texto: "ARROZ", ingredientes: ["pollo", "ARROZ"] })).recetas.length, 1);
  assert.equal((await correr(beto, "buscar_recetas", { ingredientes: ["limon"] })).recetas.length, 1, "sin acentos");
  assert.equal((await correr(beto, "buscar_recetas", { tiempo: "hasta_15" })).recetas[0].nombre, "Té de limón");
  assert.equal((await correr(beto, "buscar_recetas", { tipo_comida: "comida", cocina: "mexicana" })).recetas.length, 1);
  assert.equal((await correr(beto, "buscar_recetas", { orden: "rapidas" })).recetas[0].nombre, "Té de limón");
  const v = await correr(beto, "ver_receta", { receta: "arroz CON pollo", porciones: 6 });
  assert.equal(v.autor, "ana");
  assert.deepEqual(v.ingredientes.map((i: any) => i.texto), ["3 tazas de Arroz", "1 1/2 × Pollo"]);
  assert.equal((await correr(beto, "ver_receta", { receta: "Arroz con pollo" })).ingredientes[0].cantidad, 2, "la receta no cambia");
});

test("paginación de 24 en 24 desde la última vista", async () => {
  for (let i = 0; i < 25; i++) await correr(beto, "subir_receta", receta(`Pagina ${String(i).padStart(2, "0")}`));
  const uno = await correr(ana, "buscar_recetas", { texto: "pagina" });
  assert.equal(uno.recetas.length, 24);
  assert.ok(uno.siguiente);
  const dos = await correr(ana, "buscar_recetas", { texto: "pagina", despues: uno.siguiente });
  assert.equal(dos.recetas.length, 1);
  assert.equal(dos.siguiente, null);
  assert.equal(new Set([...uno.recetas, ...dos.recetas].map((r: any) => r.id)).size, 25);
  for (const orden of ["rapidas", "guardadas"]) {
    const a = await correr(ana, "buscar_recetas", { texto: "pagina", orden });
    const b = await correr(ana, "buscar_recetas", { texto: "pagina", orden, despues: a.siguiente });
    assert.equal(new Set([...a.recetas, ...b.recetas].map((r: any) => r.id)).size, 25, orden);
  }
  assert.equal((await correr(ana, "buscar_recetas", { pestana: "mias" })).recetas.length, 2);
});

test("solo el autor cambia, archiva y restaura; el conflicto se avisa", async () => {
  await assert.rejects(() => correr(beto, "cambiar_receta", { receta: "Arroz con pollo", porciones: 2 }), falla("no_existe"));
  await assert.rejects(() => correr(beto, "archivar_receta", { receta: "Arroz con pollo" }), falla("no_existe"));
  const v = (await correr(ana, "ver_receta", { receta: "Arroz con pollo" })).version;
  const c = await correr(ana, "cambiar_receta", { receta: "Arroz con pollo", porciones: 8, version: v });
  assert.equal(c.version, v + 1);
  await assert.rejects(() => correr(ana, "cambiar_receta", { receta: "Arroz con pollo", porciones: 2, version: v }), falla("conflicto"));
  await assert.rejects(() => correr(ana, "cambiar_receta", { receta: "Arroz con pollo" }), falla("invalido"));
  await correr(ana, "archivar_receta", { receta: "Té de limón" });
  assert.equal((await correr(beto, "buscar_recetas", { texto: "limon" })).recetas.length, 0);
  assert.equal((await correr(ana, "buscar_recetas", { pestana: "mias", texto: "limon" })).recetas[0].archivada, true);
  await correr(ana, "restaurar_receta", { receta: "Té de limón" });
  assert.equal((await correr(beto, "buscar_recetas", { texto: "limon" })).recetas.length, 1);
});

test("guardar en favoritos y reportar (uno por receta)", async () => {
  await correr(beto, "guardar_receta", { receta: "Arroz con pollo" });
  assert.deepEqual((await correr(beto, "buscar_recetas", { pestana: "guardadas" })).recetas.map((r: any) => [r.nombre, r.guardada, r.guardadas]), [["Arroz con pollo", true, 1]]);
  assert.equal((await correr(ana, "buscar_recetas", { pestana: "guardadas" })).recetas.length, 0);
  assert.equal((await correr(beto, "buscar_recetas", { orden: "guardadas" })).recetas[0].nombre, "Arroz con pollo");
  await correr(beto, "guardar_receta", { receta: "Arroz con pollo", guardada: false });
  assert.equal((await correr(beto, "buscar_recetas", { pestana: "guardadas" })).recetas.length, 0);
  assert.equal((await correr(beto, "reportar_receta", { receta: "Arroz con pollo", motivo: "spam" })).reportada, true);
  await assert.rejects(() => correr(beto, "reportar_receta", { receta: "Arroz con pollo", motivo: "otro" }), falla("repetido"));
});

test("al súper: escala, filtra por ingrediente y usa la acción de Casa", async () => {
  llamadas.length = 0;
  const r = await correr(beto, "receta_al_super", { receta: "Arroz con pollo", porciones: 16, ingredientes: ["arroz"] });
  assert.deepEqual(r.agregados, [{ ingrediente: "Arroz", repetido: false }]);
  assert.equal((llamadas[0] as any).cantidad, "4 tazas");
  await assert.rejects(() => correr(beto, "receta_al_super", { receta: "Arroz con pollo", ingredientes: ["trufa"] }), falla("no_existe"));
  await assert.rejects(() => correr(ana, "receta_al_super", { receta: "Arroz con pollo" }), falla("sin_permiso"));
});

test("quitar archiva el área y borra solo la pertenencia", async () => {
  await correr(beto, "quitar_recetario");
  await assert.rejects(() => correr(beto, "buscar_recetas", {}), falla("no_existe"));
  assert.equal((await correr(ana, "buscar_recetas", { texto: "pagina" })).recetas.length, 24, "sus recetas siguen publicadas");
  await correr(beto, "agregar_recetario", { espacio: espacioBeto });
  assert.equal((await correr(beto, "buscar_recetas", { pestana: "mias" })).recetas.length, 24);
});

test("la guía existe", () => assert.ok(guiaRecetario.includes("buscar_recetas")));

test("reportadas y archivar_reportada: solo quien administra, con constancia", async () => {
  const mala = await correr(ana, "subir_receta", receta("Receta spam"));
  await correr(beto, "reportar_receta", { receta: mala.id, motivo: "spam" });
  await assert.rejects(() => correr(beto, "recetas_reportadas"), falla("sin_permiso"));
  await assert.rejects(() => correr(ana, "archivar_reportada", { receta: mala.id, motivo: "x" }), falla("sin_permiso"));
  const admin = await base.admin();
  await admin.query("update profiles set is_operator = true where user_id = $1", [caro.userId]);
  await admin.end();
  const lista = (await correr(caro, "recetas_reportadas")).reportadas;
  assert.deepEqual(lista.filter((r: any) => r.id === mala.id).map((r: any) => [r.nombre, r.autor, r.motivo, r.cuantos]), [["Receta spam", "ana", "spam", 1]]);
  await correr(caro, "archivar_reportada", { receta: mala.id, motivo: "spam" });
  assert.equal((await correr(caro, "recetas_reportadas")).reportadas.some((r: any) => r.id === mala.id), false);
  await assert.rejects(() => correr(caro, "archivar_reportada", { receta: mala.id, motivo: "otra" }), falla("no_existe"));
});

test("foto_url pide la foto en segundo plano y rechaza lo que no es https", async () => {
  await assert.rejects(() => correr(ana, "subir_receta", receta("Con foto mala", { foto_url: "http://x.com/a.jpg" })));
  const r = await correr(ana, "subir_receta", receta("Con foto", { foto_url: "https://x.com/a.jpg" }));
  const admin = await base.admin();
  assert.equal((await admin.query("select count(*)::int as n from jobs where kind = 'receta_foto' and key = $1", [`receta_foto:${r.id}`])).rows[0].n, 1);
  await admin.end();
});

test("la fuente se guarda, se ve, se quita con null y no se acepta sin nombre ni sin https", async () => {
  const fuente = { fuente_nombre: "Recetas de abuela", fuente_url: "https://ejemplo.mx/arroz", fuente_licencia: "CC BY 4.0" };
  const r = await correr(ana, "subir_receta", receta("Con fuente", fuente));
  const v = await correr(beto, "ver_receta", { receta: r.id });
  assert.deepEqual([v.fuente_nombre, v.fuente_url, v.fuente_licencia, v.autor], ["Recetas de abuela", "https://ejemplo.mx/arroz", "CC BY 4.0", "ana"]);
  assert.equal((await correr(beto, "ver_receta", { receta: "Arroz con pollo" })).fuente_nombre, null);
  for (const mala of [{ fuente_url: "http://ejemplo.mx/a" }, { fuente_url: "javascript:alert(1)" }, { fuente_url: "https://a b.mx" }, { fuente_nombre: "x".repeat(121) }, { fuente_nombre: "ok", fuente_licencia: "x".repeat(61) }]) {
    await assert.rejects(() => correr(ana, "subir_receta", receta("Mala fuente", { fuente_nombre: "ok", ...mala })));
  }
  await assert.rejects(() => correr(ana, "subir_receta", receta("Enlace huérfano", { fuente_url: "https://ejemplo.mx/a" })), falla("invalido"));
  await assert.rejects(() => correr(ana, "subir_receta", receta("Licencia huérfana", { fuente_licencia: "CC0" })), falla("invalido"));
  await assert.rejects(() => correr(ana, "cambiar_receta", { receta: r.id, fuente_nombre: null }), falla("invalido"), "quitar el nombre deja huérfanos al enlace y a la licencia");
  await assert.rejects(() => correr(ana, "cambiar_receta", { receta: r.id, fuente_url: "http://ejemplo.mx/a" }));
  await correr(ana, "cambiar_receta", { receta: r.id, fuente_licencia: null });
  assert.equal((await correr(ana, "ver_receta", { receta: r.id })).fuente_licencia, null);
  await correr(ana, "cambiar_receta", { receta: r.id, fuente_nombre: null, fuente_url: null });
  const sin = await correr(ana, "ver_receta", { receta: r.id });
  assert.deepEqual([sin.fuente_nombre, sin.fuente_url, sin.fuente_licencia], [null, null, null]);
  await assert.rejects(() => correr(beto, "cambiar_receta", { receta: r.id, fuente_nombre: "Mía" }), falla("no_existe"));
});

test("al súper: un nombre exacto elige solo ese; sin exacto vale la coincidencia parcial", async () => {
  const r = await correr(ana, "subir_receta", receta("Con ajos", { ingredientes: [{ nombre: "ajo en polvo" }, { nombre: "Ajo" }, { nombre: "aceite de oliva" }, { nombre: "aceite" }, { nombre: "sal" }] }));
  const pedir = async (ingredientes: string[]) => ((await correr(beto, "receta_al_super", { receta: r.id, ingredientes, prueba: true })).agregados as { ingrediente: string }[]).map((a) => a.ingrediente);
  assert.deepEqual(await pedir(["ajo"]), ["Ajo"], "«ajo» no trae «ajo en polvo»");
  assert.deepEqual(await pedir(["ACEITE"]), ["aceite"], "ni mayúsculas ni acentos cambian lo exacto");
  assert.deepEqual(await pedir(["aceite de"]), ["aceite de oliva"], "sin exacto, coincidencia parcial");
  assert.deepEqual(await pedir(["polvo"]), ["ajo en polvo"]);
  assert.deepEqual((await pedir(["ajo", "sal"])).sort(), ["Ajo", "sal"]);
  assert.deepEqual((await pedir(["ajo en polvo", "aceite"])).sort(), ["aceite", "ajo en polvo"]);
});

test("con_ingredientes agrega solo los nombres y no cambia quién ve qué", async () => {
  const sin = await correr(beto, "buscar_recetas", {});
  assert.ok(sin.recetas.every((r: any) => !("ingredientes" in r)), "sin la opción la respuesta no cambia");
  await correr(ana, "subir_receta", receta("Caldo de prueba", { ingredientes: [{ nombre: "Apio" }, { cantidad: 2, unidad: "pieza", nombre: "Nabo" }] }));
  const con = await correr(beto, "buscar_recetas", { con_ingredientes: true, texto: "caldo" });
  assert.deepEqual(con.recetas.filter((r: any) => r.nombre === "Caldo de prueba").map((r: any) => r.ingredientes), [["Apio", "Nabo"]]);
  // una receta archivada de otra persona no sale, con o sin la opción
  const oculta = await correr(ana, "subir_receta", receta("Secreta de ana", { ingredientes: [{ nombre: "Trufa" }] }));
  await correr(ana, "archivar_receta", { receta: oculta.id ?? "Secreta de ana" });
  assert.equal((await correr(beto, "buscar_recetas", { con_ingredientes: true, texto: "secreta" })).recetas.length, 0);
  assert.equal((await correr(beto, "buscar_recetas", { con_ingredientes: true, ingredientes: ["trufa"] })).recetas.length, 0);
  await assert.rejects(() => correr(caro, "buscar_recetas", { con_ingredientes: true }), falla("no_existe"));
});
