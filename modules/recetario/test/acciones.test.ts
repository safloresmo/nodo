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
  assert.deepEqual(v.ingredientes.map((i: any) => i.texto), ["3 tazas de arroz", "1 1/2 pollos"]);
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
  assert.deepEqual(r.agregados, [{ ingrediente: "Arroz", cantidad: 4, unidad: "taza", texto: "4 tazas de arroz", repetido: false }]);
  assert.equal((llamadas[0] as any).cantidad, "4 tazas");
  const pollo = await correr(beto, "receta_al_super", { receta: "Arroz con pollo", porciones: 16, ingredientes: ["pollo"] });
  assert.deepEqual(pollo.agregados, [{ ingrediente: "Pollo", cantidad: 2, unidad: "pieza", texto: "2 pollos", repetido: false }]);
  await assert.rejects(() => correr(beto, "receta_al_super", { receta: "Arroz con pollo", ingredientes: ["trufa"] }), falla("no_existe"));
  await assert.rejects(() => correr(ana, "receta_al_super", { receta: "Arroz con pollo" }), falla("sin_permiso"));
});

test("la revisión avisa sin cambiar nada y cada quien ve solo lo suyo", async () => {
  await correr(ana, "subir_receta", receta("Sopa sin nada", { pasos: ["Sofríe la cebolla con aceite y sal."], ingredientes: [{ cantidad: 1, unidad: "taza", nombre: "caldo" }] }));
  const antes = (await correr(ana, "ver_receta", { receta: "Sopa sin nada" })).version;
  const mia = (await correr(ana, "validar_recetario", {})).avisos.find((a: any) => a.nombre === "Sopa sin nada");
  assert.deepEqual([mia.faltan_en_la_lista, mia.datos_vacios], [["sal", "aceite", "cebolla"], ["tipo de cocina", "tiempos", "foto"]]);
  assert.equal((await correr(ana, "ver_receta", { receta: "Sopa sin nada" })).version, antes, "no cambió nada");
  assert.equal((await correr(beto, "validar_recetario", {})).avisos.some((a: any) => a.nombre === "Sopa sin nada"), false);
  await assert.rejects(() => correr(beto, "validar_recetario", { receta: "Sopa sin nada" }), falla("no_existe"));
  assert.equal((await correr(ana, "validar_recetario", { receta: "Sopa sin nada" })).revisadas, 1);
});

const chilaquiles = (extra: object = {}) =>
  receta("Chilaquiles", { porciones: 4, ingredientes: [{ cantidad: 500, unidad: "g", nombre: "Tortillas" }, { cantidad: 4, unidad: "pieza", nombre: "Huevos" }, { cantidad: 2, unidad: "pieza", nombre: "Chile serrano" }, { cantidad: 1, unidad: "rama", nombre: "Epazote" }], ...extra });
const linea = (c: any, nombre: string) => c.ingredientes.find((i: any) => i.ingrediente === nombre);

test("costo de cocinar: precios por presentación, «al menos», por porción y escalado", async () => {
  await correr(ana, "subir_receta", chilaquiles());
  let c = await correr(ana, "costo_receta", { receta: "Chilaquiles" });
  assert.deepEqual([c.total_centavos, c.por_porcion_centavos, c.faltan, c.al_menos], [null, null, 4, false], "sin ningún precio no se inventa nada");
  await correr(ana, "poner_precio", { ingrediente: "tortilla", precio: 24, por: "kilo" });
  await correr(ana, "poner_precio", { ingrediente: "huevo", precio: "48", por: "docena" });
  await correr(ana, "poner_precio", { ingrediente: "chile serrano", precio: 50, por: "kilo" });
  c = await correr(ana, "costo_receta", { receta: "Chilaquiles" });
  assert.deepEqual([c.total_centavos, c.por_porcion_centavos, c.faltan, c.al_menos, c.con_precio], [2800, 700, 2, true, 2]);
  assert.equal(linea(c, "Tortillas").costo_centavos, 1200);
  assert.equal(linea(c, "Tortillas").precio.frase, "$24 el kilo");
  assert.match(linea(c, "Tortillas").precio.origen, /^Lo anotaste el \d+ de \w+$/);
  assert.equal(linea(c, "Chile serrano").estado, "sin_conversion", "piezas de un ingrediente que se compra por kilo");
  assert.equal(linea(c, "Epazote").estado, "sin_precio");
  await correr(ana, "poner_precio", { ingrediente: "chile serrano", precio: 3, por: "pieza" });
  await correr(ana, "poner_precio", { ingrediente: "epazote", precio: 2, por: "unidad", unidad: "rama" });
  c = await correr(ana, "costo_receta", { receta: "Chilaquiles" });
  assert.deepEqual([c.total_centavos, c.completo, c.faltan, c.al_menos], [3600, true, 0, false]);
  const doble = await correr(ana, "costo_receta", { receta: "Chilaquiles", porciones: 8 });
  assert.equal(doble.total_centavos, 2 * 1200 + 2 * 1600 + 2 * 600 + 2 * 200, "al duplicar las porciones cambia el total");
  assert.equal(doble.por_porcion_centavos, c.por_porcion_centavos);
});

test("«no contarlo» excluye el ingrediente y un precio solo de una receta no sale de ella", async () => {
  await correr(ana, "no_contar", { receta: "Chilaquiles", ingrediente: "epazote" });
  let c = await correr(ana, "costo_receta", { receta: "Chilaquiles" });
  assert.deepEqual([linea(c, "Epazote").estado, c.ingredientes_contados, c.completo, c.total_centavos], ["no_contada", 3, true, 3400]);
  await assert.rejects(() => correr(ana, "no_contar", { receta: "Chilaquiles", ingrediente: "trufa" }), falla("no_existe"));
  await correr(ana, "no_contar", { receta: "Chilaquiles", ingrediente: "epazote", contar: true });
  await correr(ana, "poner_precio", { ingrediente: "tortillas", precio: 30, por: "kilo", receta: "Chilaquiles", solo_esta_receta: true });
  c = await correr(ana, "costo_receta", { receta: "Chilaquiles" });
  assert.equal(linea(c, "Tortillas").costo_centavos, 1500, "el precio de la receta gana al de todas");
  await correr(ana, "quitar_precio", { ingrediente: "tortillas", receta: "Chilaquiles", solo_esta_receta: true });
  assert.equal(linea(await correr(ana, "costo_receta", { receta: "Chilaquiles" }), "Tortillas").costo_centavos, 1200);
  await assert.rejects(() => correr(ana, "poner_precio", { ingrediente: "x", precio: 0, por: "kilo" }), falla("invalido"));
  await assert.rejects(() => correr(ana, "poner_precio", { ingrediente: "x", precio: 5, por: "unidad" }), falla("invalido"));
});

test("los precios son de cada quien aunque la receta sea pública", async () => {
  const deBeto = await correr(beto, "costo_receta", { receta: "Chilaquiles" });
  assert.deepEqual([deBeto.total_centavos, deBeto.con_precio, deBeto.ingredientes.every((i: any) => i.precio === null)], [null, 0, true]);
  await correr(beto, "poner_precio", { ingrediente: "tortillas", precio: 100, por: "kilo" });
  assert.equal(linea(await correr(ana, "costo_receta", { receta: "Chilaquiles" }), "Tortillas").costo_centavos, 1200, "lo de beto no mueve lo de ana");
  assert.equal(linea(await correr(beto, "costo_receta", { receta: "Chilaquiles" }), "Tortillas").costo_centavos, 5000);
  assert.equal(await correr(beto, "quitar_precio", { ingrediente: "tortillas" }).then((r) => r.quitados), 1);
  assert.equal(linea(await correr(ana, "costo_receta", { receta: "Chilaquiles" }), "Tortillas").costo_centavos, 1200);
});

test("la lista de recetas trae el costo por porción y el tope solo cuenta recetas con todos los precios", async () => {
  const lista = (extra: object) => correr(ana, "buscar_recetas", { texto: "chilaquiles", ...extra });
  assert.equal((await lista({})).recetas[0].costo, undefined);
  const r = (await lista({ con_costo: true })).recetas[0];
  assert.deepEqual([r.costo.por_porcion_centavos, r.costo.completo], [900, true]);
  assert.equal((await lista({ hasta_por_porcion: 9 })).recetas.length, 1);
  assert.equal((await lista({ hasta_por_porcion: "8.99" })).recetas.length, 0);
  await correr(ana, "quitar_precio", { ingrediente: "epazote" });
  assert.equal((await lista({ hasta_por_porcion: 100 })).recetas.length, 0, "con un precio que falta no cuenta, aunque lo que suma sea poco");
  assert.equal((await lista({ con_costo: true })).recetas[0].costo.completo, false);
  await assert.rejects(() => lista({ hasta_por_porcion: "mucho" }), falla("invalido"));
});

test("los precios que ya anota Casa se reutilizan, sin copiarlos, y se dice de dónde y cuándo", async () => {
  const admin = await base.admin();
  const casa = (await admin.query("select id from areas where workspace_id = $1 and module = 'casa'", [espacioBeto])).rows[0].id;
  const col = (await admin.query("insert into collections (workspace_id, area_id, key, name, schema, owner_module) values ($1, $2, 'super', 'Súper', '{}', 'casa') returning id", [espacioBeto, casa])).rows[0].id;
  const compra = (d: object) => admin.query("insert into records (workspace_id, area_id, collection_id, data, created_by) values ($1, $2, $3, $4, $5)", [espacioBeto, casa, col, JSON.stringify({ comprado: true, ...d }), beto.userId]);
  await compra({ cosa: "Tortillas", cantidad: "2 kg", precio: 4800, lugar: "Mercado", comprado_el: "2026-12-19" });
  await compra({ cosa: "Huevos", cantidad: "12", precio: 5000, comprado_el: "2026-12-05" });
  await compra({ cosa: "Epazote", cantidad: "algo", precio: 900, comprado_el: "2026-12-05" });
  await admin.end();
  const c = await correr(beto, "costo_receta", { receta: "Chilaquiles" });
  assert.deepEqual(linea(c, "Tortillas").precio, { centavos: 4800, frase: "$48 por 2000 g", origen: "Mercado, 19 de diciembre", fuente: "casa", fecha: "2026-12-19" });
  assert.equal(linea(c, "Tortillas").costo_centavos, 1200);
  assert.equal(linea(c, "Huevos").costo_centavos, 1667, "12 piezas a $50");
  assert.equal(linea(c, "Epazote").estado, "sin_precio", "una cantidad que no se entiende no se usa");
  assert.equal((await withActor(pool, beto, async (tx) => (await tx.query("select count(*) as n from recetas_precios")).rows[0].n)), "0", "no se copió nada");
  await correr(beto, "poner_precio", { ingrediente: "tortillas", precio: 20, por: "kilo" });
  assert.equal(linea(await correr(beto, "costo_receta", { receta: "Chilaquiles" }), "Tortillas").precio.fuente, "propio", "lo que anotas aquí gana a lo de Casa");
  assert.equal(linea(await correr(ana, "costo_receta", { receta: "Chilaquiles" }), "Huevos").precio.fuente, "propio", "Casa de beto no llega a ana");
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
