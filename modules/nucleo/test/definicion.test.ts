import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { type Example, createRegistry, runAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { definicion } from "../src/definicion.ts";
import { acciones } from "../src/index.ts";

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() }; // dueña
const beto: Actor = { userId: randomUUID() }; // solo lee
const caro: Actor = { userId: randomUUID() }; // ajena
const dani: Actor = { userId: randomUUID() }; // miembro con permiso de definir
let ids: Example;

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor | null, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const libro = (objetivo: string) =>
  withActor(pool, ana, async (tx) => (await tx.query("select actor_user_id, action, target_type, before, after, reason from ledger where target_id = $1 order by id", [objetivo])).rows);
const campos = { cosa: { tipo: "texto", requerido: true }, comprado: { tipo: "booleano" } };
const bloqueLista = (coleccion: string, extra: object = {}) => ({ id: "super", tipo: "lista", opciones: { coleccion, campos: ["cosa"], ...extra } });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [actor, nombre] of [[ana, "ana"], [beto, "beto"], [caro, "caro"], [dani, "dani"]] as const) await tx.query("select app.register_user($1, $2, $2)", [actor.userId, nombre]);
  });
  const espacio = await withActor(pool, ana, async (tx) => {
    const ws: string = (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws;
    for (const u of [beto, dani]) await tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, u.userId]);
    return ws;
  });
  const area = await correr(ana, "nucleo.crear_area", { espacio, nombre: "Hogar", motivo: "preparo la prueba" });
  await withActor(pool, ana, async (tx) => {
    await tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read'), ($1, $2, $4, 'define')", [area.area, espacio, beto.userId, dani.userId]);
  });
  const col = await correr(ana, "nucleo.crear_coleccion", { area: area.area, clave: "super", nombre: "Súper", campos, motivo: "preparo la prueba" });
  const tab = await correr(ana, "nucleo.crear_tablero", { area: area.area, nombre: "Inicio", definicion: { bloques: [bloqueLista(col.coleccion)] }, motivo: "preparo la prueba" });
  ids = { espacio, area: area.area, coleccion: col.coleccion, registro: randomUUID(), version: tab.version, renglon: randomUUID(), lote: randomUUID(), tablero: tab.tablero, invitacion: randomUUID() };
});

after(async () => {
  await pool?.end();
  await base?.stop();
});

test("cada acción de definición tiene un ejemplo válido y las que escriben exigen motivo", () => {
  assert.equal(definicion.length, 18);
  for (const a of definicion) {
    assert.ok(a.entrada.safeParse(a.ejemplo(ids)).success, `el ejemplo de ${a.id}`);
    if (a.permiso === "leer") continue;
    const forma = z.toJSONSchema(a.entrada, { io: "input" }) as { required?: string[]; oneOf?: { required?: string[] }[]; anyOf?: { required?: string[] }[] };
    const requeridos = forma.required ?? (forma.oneOf ?? forma.anyOf)?.[0]?.required;
    assert.ok(requeridos?.includes("motivo"), `${a.id} escribe sin pedir motivo`);
    assert.equal(a.entrada.safeParse({ ...(a.ejemplo(ids) as object), motivo: "  " }).success, false, a.id);
  }
});

test("quien solo lee recibe sin_permiso al definir; una cuenta ajena, no_existe en todo", async () => {
  for (const a of definicion.filter((x) => x.permiso !== "leer")) await assert.rejects(correr(beto, a.id, a.ejemplo(ids)), falla("sin_permiso"), a.id);
  for (const a of definicion.filter((x) => x.area || x.espacio)) await assert.rejects(correr(caro, a.id, a.ejemplo(ids)), falla("no_existe"), a.id);
  assert.equal((await correr(beto, "nucleo.describir_coleccion", { coleccion: ids.coleccion })).clave, "super");
});

test("áreas: crear, cambiar, archivar, con versión y renglón del libro", async () => {
  const nueva = await correr(ana, "nucleo.crear_area", { espacio: ids.espacio, nombre: "Viajes", motivo: "nueva" });
  assert.deepEqual([nueva.modulo, nueva.version], ["libre", 1]);
  await assert.rejects(correr(ana, "nucleo.crear_area", { espacio: ids.espacio, nombre: "X", motivo: " " }), falla("invalido"));
  const cambiada = await correr(ana, "nucleo.cambiar_area", { area: nueva.area, nombre: "Viajes 2027", version: 1, motivo: "renombro" });
  assert.equal(cambiada.version, 2);
  await assert.rejects(correr(ana, "nucleo.cambiar_area", { area: nueva.area, nombre: "Otro", version: 1, motivo: "vieja" }), falla("conflicto"));
  const archivada = await correr(ana, "nucleo.archivar_area", { area: nueva.area, version: 2, motivo: "ya no" });
  assert.equal(archivada.archivada, true);
  const [alta, cambio, archivo] = await libro(nueva.area);
  assert.deepEqual([alta!.action, alta!.target_type, alta!.before, alta!.after.name, alta!.actor_user_id], ["create", "area", null, "Viajes", ana.userId]);
  assert.deepEqual([cambio!.before.name, cambio!.after.name, cambio!.reason], ["Viajes", "Viajes 2027", "renombro"]);
  assert.deepEqual([archivo!.action, archivo!.before.archived, archivo!.after.archived], ["archive", false, true]);
});

test("colecciones: crear, describir, cambiar, y las reglas de §5", async () => {
  const nueva = await correr(ana, "nucleo.crear_coleccion", { area: ids.area, clave: "libros", nombre: "Libros", campos: { titulo: { tipo: "texto", requerido: true }, paginas: { tipo: "entero" } }, motivo: "nueva" });
  await assert.rejects(correr(ana, "nucleo.crear_coleccion", { area: ids.area, clave: "libros", nombre: "Otra", campos, motivo: "repetida" }), falla("repetido"));
  await assert.rejects(correr(ana, "nucleo.crear_coleccion", { area: ids.area, clave: "x", nombre: "X", campos: { Mal: { tipo: "texto" } }, motivo: "m" }), falla("invalido"));
  await assert.rejects(correr(ana, "nucleo.crear_coleccion", { area: ids.area, clave: "y", nombre: "Y", campos, motivo: "" }), falla("invalido"));
  const d = await correr(ana, "nucleo.describir_coleccion", { coleccion: nueva.coleccion });
  assert.deepEqual([d.clave, d.nombre, d.version, Object.keys(d.campos)], ["libros", "Libros", 1, ["titulo", "paginas"]]);

  const todos = { titulo: { tipo: "texto", requerido: true, etiqueta: "Título" }, paginas: { tipo: "entero", oculto: true }, leido: { tipo: "fecha", alta: true } };
  const cambiada = await correr(ana, "nucleo.cambiar_coleccion", { coleccion: nueva.coleccion, campos: todos, nombre: "Mis libros", version: 1, motivo: "añado leído" });
  assert.deepEqual([cambiada.version, cambiada.nombre, cambiada.campos.paginas.oculto], [2, "Mis libros", true]);
  await assert.rejects(correr(ana, "nucleo.cambiar_coleccion", { coleccion: nueva.coleccion, nombre: "Vieja", version: 1, motivo: "m" }), falla("conflicto"));
  await assert.rejects(correr(ana, "nucleo.cambiar_coleccion", { coleccion: nueva.coleccion, campos: { titulo: todos.titulo, leido: todos.leido }, version: 2, motivo: "m" }), (e) => falla("invalido")(e) && /paginas.*oculto/.test((e as Error).message));
  await assert.rejects(correr(ana, "nucleo.cambiar_coleccion", { coleccion: nueva.coleccion, campos: { ...todos, titulo: { tipo: "entero" } }, version: 2, motivo: "m" }), (e) => falla("invalido")(e) && /tipo/.test((e as Error).message));
  await assert.rejects(correr(ana, "nucleo.cambiar_coleccion", { coleccion: nueva.coleccion, campos: { ...todos, nuevo: { tipo: "texto", requerido: true } }, version: 2, motivo: "m" }), (e) => falla("invalido")(e) && /alta: true/.test((e as Error).message));
  await assert.rejects(correr(ana, "nucleo.cambiar_coleccion", { coleccion: nueva.coleccion, version: 2, motivo: "m" }), falla("invalido"));

  const [alta, cambio] = await libro(nueva.coleccion);
  assert.deepEqual([alta!.target_type, alta!.before, alta!.after.key, cambio!.before.version, cambio!.after.version, cambio!.after.name], ["collection", null, "libros", 1, 2, "Mis libros"]);
  assert.ok(cambio!.after.schema.campos.leido);
});

test("colecciones: el orden de los campos se guarda aparte, con versión y renglón", async () => {
  const f = (etiqueta: string) => ({ tipo: "texto", etiqueta });
  const nueva = await correr(ana, "nucleo.crear_coleccion", { area: ids.area, clave: "orden", nombre: "Orden", campos: { largo_largo: f("A"), z: f("B"), medio: f("C") }, motivo: "nueva" });
  // la base guarda el objeto por longitud de clave; el orden pedido sale de «orden»
  assert.deepEqual(Object.keys((await correr(ana, "nucleo.describir_coleccion", { coleccion: nueva.coleccion })).campos), ["largo_largo", "z", "medio"]);

  const r = await correr(ana, "nucleo.cambiar_coleccion", { coleccion: nueva.coleccion, orden: ["medio", "largo_largo", "z"], version: 1, motivo: "reordeno" });
  assert.deepEqual([r.version, Object.keys(r.campos), r.orden], [2, ["medio", "largo_largo", "z"], ["medio", "largo_largo", "z"]]);
  assert.deepEqual(Object.keys((await correr(beto, "nucleo.describir_coleccion", { coleccion: nueva.coleccion })).campos), ["medio", "largo_largo", "z"]);
  await assert.rejects(correr(ana, "nucleo.cambiar_coleccion", { coleccion: nueva.coleccion, orden: ["z", "medio"], version: 2, motivo: "m" }), falla("invalido"));
  await assert.rejects(correr(ana, "nucleo.cambiar_coleccion", { coleccion: nueva.coleccion, orden: ["z", "medio", "largo_largo"], version: 1, motivo: "vieja" }), falla("conflicto"));
  await assert.rejects(correr(beto, "nucleo.cambiar_coleccion", { coleccion: nueva.coleccion, orden: ["z", "medio", "largo_largo"], version: 2, motivo: "m" }), falla("sin_permiso"));

  // un campo nuevo se suma al final sin tocar el orden vigente
  const con = await correr(ana, "nucleo.cambiar_coleccion", { coleccion: nueva.coleccion, campos: { ...r.campos, aa: { tipo: "fecha", alta: true } }, version: 2, motivo: "añado" });
  assert.deepEqual(Object.keys(con.campos), ["medio", "largo_largo", "z", "aa"]);
  const [, cambio] = await libro(nueva.coleccion);
  assert.deepEqual([cambio!.reason, cambio!.before.schema.orden, cambio!.after.schema.orden], ["reordeno", ["largo_largo", "z", "medio"], ["medio", "largo_largo", "z"]]);
});

test("tableros: crear valida los bloques contra las colecciones que se pueden leer", async () => {
  const def = (b: object) => ({ bloques: [b] });
  const crear = (definicion: unknown, actor = ana) => correr(actor, "nucleo.crear_tablero", { area: ids.area, nombre: "T", definicion, motivo: "prueba" });
  await assert.rejects(crear(def(bloqueLista(ids.coleccion, { campos: ["nada"] }))), (e) => falla("invalido")(e) && /«super».*«nada»/.test((e as Error).message));
  await assert.rejects(crear(def({ id: "c", tipo: "cifra", opciones: { coleccion: ids.coleccion, operacion: "suma", campo: "cosa" } })), (e) => falla("invalido")(e) && /«c»/.test((e as Error).message));
  await assert.rejects(crear(def({ id: "z", tipo: "pastel", opciones: {} })), falla("invalido"));
  // una colección de otra cuenta no se distingue de una inexistente
  const ajena = await withActor(pool, caro, async (tx) => {
    const ws = (await tx.query("select id from workspaces where owner_id = $1", [caro.userId])).rows[0].id;
    const a = (await tx.query("insert into areas (workspace_id, module, name) values ($1, 'libre', 'Mia') returning id", [ws])).rows[0].id;
    return (await tx.query("insert into collections (workspace_id, area_id, key, name, schema) values ($1, $2, 'x', 'X', $3) returning id", [ws, a, JSON.stringify({ campos })])).rows[0].id as string;
  });
  await assert.rejects(crear(def(bloqueLista(ajena))), (e) => falla("invalido")(e) && /«super».*no existe/.test((e as Error).message));
  await assert.rejects(correr(ana, "nucleo.crear_tablero", { area: ids.area, nombre: "T", definicion: def(bloqueLista(ids.coleccion)), motivo: "  " }), falla("invalido"));

  const ok = await crear(def(bloqueLista(ids.coleccion)));
  assert.equal(ok.definicion.bloques[0].ancho, 6);
  assert.deepEqual((await libro(ok.tablero)).map((r) => [r.action, r.target_type, r.before, r.after.name]), [["create", "dashboard", null, "T"]]);
});

test("ver_tablero y listar_tableros", async () => {
  const v = await correr(beto, "nucleo.ver_tablero", { tablero: ids.tablero });
  assert.deepEqual([v.nombre, v.definicion.bloques[0].id], ["Inicio", "super"]);
  const l = await correr(beto, "nucleo.listar_tableros", { area: ids.area });
  assert.ok(l.tableros.some((t: any) => t.tablero === ids.tablero));
});

test("cambiar_tablero: poner, mover, configurar, quitar, reemplazar y renombrar, uno por llamada", async () => {
  const t = await correr(ana, "nucleo.crear_tablero", { area: ids.area, nombre: "Cambios", definicion: { bloques: [bloqueLista(ids.coleccion)], orden_movil: ["super"] }, motivo: "base" });
  const op = (extra: object, version: number) => correr(ana, "nucleo.cambiar_tablero", { tablero: t.tablero, version, motivo: "prueba", ...extra });
  const cifra = { id: "total", tipo: "cifra", ancho: 3, opciones: { coleccion: ids.coleccion, operacion: "cuenta" } };
  let r = await op({ operacion: "poner", bloque: cifra, posicion: 0 }, 1);
  assert.deepEqual(r.definicion.bloques.map((b: any) => b.id), ["total", "super"]);
  r = await op({ operacion: "mover", bloque: "total", posicion: 1 }, 2);
  assert.deepEqual(r.definicion.bloques.map((b: any) => b.id), ["super", "total"]);
  r = await op({ operacion: "configurar", bloque: "super", opciones: { limite: 5 }, ancho: 12 }, 3);
  assert.deepEqual([r.definicion.bloques[0].opciones.limite, r.definicion.bloques[0].ancho], [5, 12]);
  await assert.rejects(op({ operacion: "configurar", bloque: "super", opciones: { campos: ["nada"] } }, 4), falla("invalido"));
  await assert.rejects(op({ operacion: "poner", bloque: cifra }, 4), falla("invalido"));
  await assert.rejects(op({ operacion: "quitar", bloque: "fantasma" }, 4), falla("invalido"));
  r = await op({ operacion: "quitar", bloque: "super" }, 4);
  assert.deepEqual([r.definicion.bloques.length, r.definicion.orden_movil], [1, []]);
  r = await op({ operacion: "reemplazar", definicion: { bloques: [bloqueLista(ids.coleccion)] } }, 5);
  assert.deepEqual(r.definicion.bloques.map((b: any) => b.id), ["super"]);
  r = await op({ operacion: "renombrar", nombre: "Nuevo nombre" }, 6);
  assert.deepEqual([r.nombre, r.version], ["Nuevo nombre", 7]);
  await assert.rejects(op({ operacion: "renombrar", nombre: "Viejo" }, 3), falla("conflicto"));
  await assert.rejects(correr(ana, "nucleo.cambiar_tablero", { operacion: "renombrar", tablero: t.tablero, nombre: "X", version: 7, motivo: "" }), falla("invalido"));

  const filas = await libro(t.tablero);
  assert.equal(filas.length, 7);
  assert.deepEqual([filas[1]!.before.definition.bloques.length, filas[1]!.after.definition.bloques.length, filas[1]!.after.version], [1, 2, 2]);
});

test("quien tiene permiso de definir sin ser administrador también puede (el RETURNING del alta no estorba)", async () => {
  const c = await correr(dani, "nucleo.crear_coleccion", { area: ids.area, clave: "de_dani", nombre: "De Dani", campos, motivo: "prueba" });
  const t = await correr(dani, "nucleo.crear_tablero", { area: ids.area, nombre: "De Dani", definicion: { bloques: [bloqueLista(c.coleccion)] }, motivo: "prueba" });
  assert.equal((await libro(t.tablero))[0]!.actor_user_id, dani.userId);
  assert.equal((await correr(dani, "nucleo.cambiar_area", { area: ids.area, nombre: "Hogar", version: 1, motivo: "prueba" })).version, 2);
  await assert.rejects(correr(dani, "nucleo.crear_area", { espacio: ids.espacio, nombre: "X", motivo: "m" }), falla("sin_permiso"));
});

test("nucleo.catalogo: los doce bloques, para cualquier cuenta", async () => {
  const c = await correr(caro, "nucleo.catalogo", {});
  assert.equal(c.bloques.length, 12);
  assert.ok(c.bloques.every((b: any) => b.descripcion && b.opciones.type === "object" && b.ejemplo));
});

test("un área en blanco arma un tablero con los doce bloques del catálogo, y los errores dicen cómo corregir", async () => {
  const espacio = ids.espacio as string;
  const { area } = await correr(ana, "nucleo.crear_area", { espacio, nombre: "Lienzo", motivo: "prueba" });
  const { coleccion } = await correr(ana, "nucleo.crear_coleccion", {
    area,
    clave: "gastos",
    nombre: "Gastos",
    campos: { cosa: { tipo: "texto" }, categoria: { tipo: "texto" }, monto: { tipo: "dinero", moneda: "MXN" }, fecha: { tipo: "fecha" }, kilos: { tipo: "numero" }, comprado: { tipo: "booleano" }, nota: { tipo: "texto" }, foto: { tipo: "imagen" }, estado: { tipo: "texto" }, enlace: { tipo: "enlace" }, precio: { tipo: "dinero", moneda: "MXN" } },
    motivo: "prueba",
  });
  const hoy = new Date().toISOString().slice(0, 10);
  for (const [i, categoria] of ["comida", "casa", "comida", "ocio"].entries()) {
    await correr(ana, "nucleo.crear_registro", { coleccion, datos: { cosa: `gasto ${i}`, categoria, monto: 1000 * (i + 1), fecha: hoy, kilos: 80 - i, comprado: i % 2 === 0 }, unidad: "centavos", motivo: "prueba" });
  }
  // los ejemplos del catálogo traen un id de colección de mentira: se cambia por el real y todo lo demás se usa tal cual
  const { bloques: catalogo } = await correr(ana, "nucleo.catalogo", {});
  assert.equal(catalogo.length, 12);
  const real = (o: any): any => (Array.isArray(o) ? o.map(real) : o && typeof o === "object" ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === "coleccion" ? coleccion : real(v)])) : o);
  const definicionDelCatalogo = { bloques: catalogo.map((b: any) => ({ id: b.tipo, tipo: b.tipo, ancho: 6, opciones: real(b.ejemplo) })) };
  const t = await correr(ana, "nucleo.crear_tablero", { area, nombre: "Todo", definicion: definicionDelCatalogo, motivo: "prueba" });
  const v = await correr(ana, "nucleo.ver_tablero", { tablero: t.tablero, hoy });
  assert.deepEqual(Object.entries(v.datos).filter(([, d]: any) => d.estado !== "ok"), []);
  assert.deepEqual(v.datos.composicion.partes.map((p: any) => p.etiqueta), ["comida", "ocio", "casa"]);
  assert.equal(v.datos.mapa.valores.at(-1), 10000);

  // cambiar la forma de una gráfica es un «configurar»
  const c = await correr(ana, "nucleo.cambiar_tablero", { operacion: "configurar", tablero: t.tablero, bloque: "composicion", opciones: { forma: "apilada" }, version: t.version, motivo: "prueba" });
  assert.equal(c.definicion.bloques.find((b: any) => b.id === "composicion").opciones.forma, "apilada");
  await assert.rejects(correr(ana, "nucleo.cambiar_tablero", { operacion: "configurar", tablero: t.tablero, bloque: "composicion", opciones: { forma: "pastel" }, version: c.version, motivo: "prueba" }), (e) => falla("invalido")(e) && /forma.*dona, filas, apilada/.test((e as Error).message));

  // un error dice qué falta y cómo arreglarlo
  const sin = (bloque: object) => correr(ana, "nucleo.crear_tablero", { area, nombre: "Mal", definicion: { bloques: [bloque] }, motivo: "prueba" });
  await assert.rejects(sin({ id: "c", tipo: "composicion", opciones: { coleccion, operacion: "cuenta" } }), (e) => falla("invalido")(e) && /agrupar_por.*por ejemplo/.test((e as Error).message));
  await assert.rejects(sin({ id: "m", tipo: "mapa", opciones: { coleccion } }), (e) => falla("invalido")(e) && /campo_fecha.*campo de fecha/.test((e as Error).message));
  await assert.rejects(sin({ id: "m", tipo: "mapa", opciones: { coleccion, campo_fecha: "dia" } }), (e) => falla("invalido")(e) && /campo «dia».*los campos son: .*fecha/.test((e as Error).message));
  await assert.rejects(sin({ id: "p", tipo: "pastel", opciones: {} }), (e) => falla("invalido")(e) && /composicion, comparacion, mapa/.test((e as Error).message));
});

test("cambiar_opciones: solo en campos de lista propia, sin quitar una opción en uso, con motivo y libro", async () => {
  const col = await correr(ana, "nucleo.crear_coleccion", { area: ids.area, clave: "lugares", nombre: "Lugares", campos: { cosa: { tipo: "texto", requerido: true }, lugar: { tipo: "texto", opciones: ["Súper", "Otro"], opciones_propias: true }, fija: { tipo: "texto", opciones: ["a", "b"] } }, motivo: "preparo" });
  const cambio = (extra: object) => ({ coleccion: col.coleccion, campo: "lugar", opciones: ["Súper", "Costco", "Otro"], version: 1, motivo: "añado Costco", ...extra });
  await assert.rejects(correr(ana, "nucleo.cambiar_opciones", cambio({ campo: "fija" })), (e) => falla("invalido")(e) && /es fija/.test((e as Error).message));
  await assert.rejects(correr(ana, "nucleo.cambiar_opciones", cambio({ opciones: ["Súper", "súper"] })), falla("invalido"));
  await assert.rejects(correr(beto, "nucleo.cambiar_opciones", cambio({})), falla("sin_permiso"));
  const ensayo = await correr(ana, "nucleo.cambiar_opciones", cambio({ prueba: true }));
  assert.equal(ensayo.prueba, true);
  assert.equal((await correr(ana, "nucleo.describir_coleccion", { coleccion: col.coleccion })).version, 1);
  const hecha = await correr(ana, "nucleo.cambiar_opciones", cambio({}));
  assert.equal(hecha.version, 2);
  assert.deepEqual(hecha.campos.lugar.opciones, ["Súper", "Costco", "Otro"]);
  await correr(ana, "nucleo.crear_registro", { coleccion: col.coleccion, datos: { cosa: "Leche", lugar: "Costco" }, motivo: "uso Costco" });
  await assert.rejects(correr(ana, "nucleo.crear_registro", { coleccion: col.coleccion, datos: { cosa: "Pan", lugar: "Otra" }, motivo: "no existe" }), falla("invalido"));
  await assert.rejects(correr(ana, "nucleo.cambiar_opciones", cambio({ opciones: ["Súper", "Otro"], version: 2 })), (e) => falla("invalido")(e) && /«Costco».*1 registro/.test((e as Error).message));
  await assert.rejects(correr(ana, "nucleo.cambiar_opciones", cambio({ version: 1 })), falla("conflicto"));
});
