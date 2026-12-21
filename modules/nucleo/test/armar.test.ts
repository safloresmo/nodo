import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";
import { COLECCIONES_DE_GUIA, DEFINICION_DE_EJEMPLO } from "../src/guia-ejemplos.ts";

// Armar un área de una pasada, con ensayo, deshacer, archivar, exportar y el permiso de crear áreas, con Postgres real.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() }; // dueña de «Casa» y de su espacio personal
const beto: Actor = { userId: randomUUID() }; // miembro de «Casa»: no la administra
const caro: Actor = { userId: randomUUID() }; // ajena
const ids = {} as Record<"casa" | "personal" | "betoPersonal" | "coche" | "hogar", string>;
const llaves = {} as Record<"definicion" | "crea", Actor>;

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor | null, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const libro = async () => Number((await withActor(pool, ana, (tx) => tx.query("select count(*) as n from ledger"))).rows[0].n);
const colecciones = async (area: string) => (await withActor(pool, ana, (tx) => tx.query("select key from collections where area_id = $1 and key <> 'notas' order by key", [area]))).rows.map((r) => r.key as string);
const errores = (e: unknown) => ((e as DomainError).detail as { errores: { donde: string; mensaje: string; arreglo: string }[] }).errores;
const nuevaLlave = async (actor: Actor, nombre: string, area: string, crearAreas: string[] = [], nivel = "definicion") => {
  const r = await correr(actor, "nucleo.crear_llave", { nombre, areas: [{ area, nivel }], ...(crearAreas.length ? { crear_areas: crearAreas } : {}) });
  return { userId: actor.userId, keyId: r.llave } as Actor;
};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [actor, nombre] of [[ana, "ana"], [beto, "beto"], [caro, "caro"]] as const) await tx.query("select app.register_user($1, $2, $2)", [actor.userId, nombre]);
  });
  ids.casa = await withActor(pool, ana, async (tx) => {
    const ws: string = (await tx.query("select app.create_workspace('Casa') as ws")).rows[0].ws;
    await tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ws, beto.userId]);
    return ws;
  });
  ids.personal = (await correr(ana, "nucleo.listar_espacios", {})).espacios.find((e: { tipo: string }) => e.tipo === "personal").espacio;
  ids.betoPersonal = (await correr(beto, "nucleo.listar_espacios", {})).espacios.find((e: { tipo: string }) => e.tipo === "personal").espacio;
  // un área en blanco, como la que crea la plantilla «En blanco»
  ids.coche = (await correr(ana, "nucleo.crear_area_desde_plantilla", { espacio: ids.personal, plantilla: "blanco", nombre: "Coche", motivo: "preparo la prueba" })).area;
  // un área de «Casa» donde Beto define, sin administrar el espacio
  ids.hogar = (await correr(ana, "nucleo.crear_area", { espacio: ids.casa, nombre: "Hogar", motivo: "preparo la prueba" })).area;
  await withActor(pool, ana, (tx) => tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'define')", [ids.hogar, ids.casa, beto.userId]));
  llaves.definicion = await nuevaLlave(ana, "mecanico", ids.coche);
  llaves.crea = await nuevaLlave(ana, "constructor", ids.coche, [ids.personal]);
});

after(async () => {
  await pool?.end();
  await base?.stop();
});

test("el ensayo de una definición con tres fallos los devuelve los tres juntos y no deja nada en el libro", async () => {
  const mala = {
    colecciones: { vehiculos: COLECCIONES_DE_GUIA.vehiculos, servicios: { campos: { vehiculo: { tipo: "relacion", coleccion: "coche" }, fecha: { tipo: "fecha" } } } },
    tableros: [{ nombre: "Inicio", bloques: [{ id: "a", tipo: "cifra", opciones: { coleccion: "servicios", operacion: "suma", campo: "gasto" } }, { id: "b", tipo: "pastel", opciones: {} }] }],
  };
  const antes = await libro();
  const e = await correr(llaves.definicion, "nucleo.ampliar_area", { area: ids.coche, definicion: mala, motivo: "ensayo", prueba: true }).then(
    () => assert.fail("debía fallar"),
    (x) => x,
  );
  assert.ok(falla("invalido")(e));
  assert.deepEqual(errores(e).map((x) => x.donde).sort(), ["colecciones.servicios.campos.vehiculo.coleccion", "tableros[0].bloques[0].opciones.campo", "tableros[0].bloques[1].tipo"]);
  for (const x of errores(e)) assert.ok(x.mensaje && x.arreglo);
  assert.match((e as Error).message, /y 2 problemas más/);
  assert.equal(await libro(), antes);
  assert.deepEqual(await colecciones(ids.coche), []);
});

test("el ensayo bueno dice qué crearía, sin escribir nada; el armado real lo escribe todo de una pasada, con un solo lote", async () => {
  const antes = await libro();
  const ensayo = await correr(llaves.definicion, "nucleo.ampliar_area", { area: ids.coche, definicion: DEFINICION_DE_EJEMPLO, motivo: "ensayo", prueba: true });
  assert.equal(ensayo.prueba, true);
  assert.deepEqual(Object.keys(ensayo.colecciones), ["vehiculos", "servicios"]);
  assert.equal(await libro(), antes);
  assert.deepEqual(await colecciones(ids.coche), []);

  const hecho = await correr(llaves.definicion, "nucleo.ampliar_area", { area: ids.coche, definicion: DEFINICION_DE_EJEMPLO, motivo: "armo el control del coche" });
  assert.equal(hecho.prueba, undefined);
  assert.deepEqual(await colecciones(ids.coche), ["servicios", "vehiculos"]);
  assert.equal(hecho.notas, 1);
  assert.equal(hecho.registros, 0, "sin con_registros no se crea ningún registro");
  assert.equal(hecho.tableros.length, 1);
  const renglones = (await withActor(pool, ana, (tx) => tx.query("select target_type, key_id from ledger where batch = $1 order by id", [hecho.lote]))).rows;
  assert.deepEqual(renglones.map((r) => r.target_type), ["collection", "collection", "dashboard", "record"]);
  assert.ok(renglones.every((r) => r.key_id === llaves.definicion.keyId), "cada renglón lleva la llave");
  // la relación y los bloques quedaron con ids reales
  const rel = (await correr(llaves.definicion, "nucleo.describir_coleccion", { coleccion: hecho.colecciones.servicios })).campos.vehiculo;
  assert.deepEqual([rel.tipo, rel.coleccion], ["relacion", "vehiculos"]);
  const t = await correr(llaves.definicion, "nucleo.ver_tablero", { tablero: hecho.tableros[0].tablero });
  assert.equal(t.definicion.bloques[0].opciones.coleccion, hecho.colecciones.servicios);
  // repetirlo: las claves ya están en uso, con la ruta y el arreglo
  const otra = await correr(llaves.definicion, "nucleo.ampliar_area", { area: ids.coche, definicion: DEFINICION_DE_EJEMPLO, motivo: "otra vez" }).then(() => assert.fail(), (x) => x);
  assert.deepEqual(errores(otra).map((x) => x.donde), ["colecciones.vehiculos", "colecciones.servicios"]);
});

test("con registros: ver el tablero, la vista previa sin guardar, y deshacer el tablero con la llave", async () => {
  const cols = await correr(ana, "nucleo.listar_colecciones", { area: ids.coche });
  const id = Object.fromEntries(cols.colecciones.map((c: { clave: string; coleccion: string }) => [c.clave, c.coleccion]));
  const coche = await correr(llaves.definicion, "nucleo.crear_registro", { coleccion: id.vehiculos, datos: { nombre: "Mi coche" }, motivo: "alta" });
  const hoy = new Date().toISOString().slice(0, 10);
  const cargas = [
    { vehiculo: coche.registro, fecha: hoy, tipo: "Aceite", costo: 85000, proximo: hoy },
    { vehiculo: coche.registro, fecha: hoy, tipo: "Frenos", costo: 120000 },
  ];
  await correr(llaves.definicion, "nucleo.crear_registros", { coleccion: id.servicios, registros: cargas.map((datos) => ({ datos })), motivo: "servicios", unidad: "centavos" });

  const tableros = (await correr(llaves.definicion, "nucleo.listar_tableros", { area: ids.coche })).tableros;
  const vista = await correr(llaves.definicion, "nucleo.ver_tablero", { tablero: tableros[0].tablero });
  assert.deepEqual(Object.values(vista.datos).map((d: any) => d.estado), ["ok", "ok", "ok", "ok", "ok"]);
  assert.equal(vista.datos.gastado.valor, 205000);

  // lo mismo sin guardar: la definición con claves, con los datos reales y los mismos permisos
  const previa = await correr(llaves.definicion, "nucleo.ver_tablero", { area: ids.coche, definicion: DEFINICION_DE_EJEMPLO.tableros[0] });
  assert.equal(previa.tablero, null);
  assert.equal(previa.datos.gastado.valor, 205000);
  await assert.rejects(correr(llaves.definicion, "nucleo.ver_tablero", { area: ids.coche, definicion: { bloques: [{ id: "x", tipo: "cifra", opciones: { coleccion: "nada", operacion: "cuenta" } }] } }), (e) => falla("invalido")(e) && errores(e)[0]!.donde === "bloques[0].opciones.coleccion");
  await assert.rejects(correr(caro, "nucleo.ver_tablero", { area: ids.coche, definicion: DEFINICION_DE_EJEMPLO.tableros[0] }), falla("no_existe"));
  await assert.rejects(correr(llaves.definicion, "nucleo.ver_tablero", { tablero: tableros[0].tablero, area: ids.coche }), falla("invalido"));

  // deshacer el tablero: archiva, deja su renglón y se puede restaurar
  const alta = (await withActor(pool, ana, (tx) => tx.query("select id from ledger where target_id = $1 and action = 'create'", [tableros[0].tablero]))).rows[0].id;
  const deshecho = await correr(llaves.definicion, "nucleo.deshacer", { renglon: alta, motivo: "no era este" });
  assert.deepEqual([deshecho.tipo, deshecho.archivado], ["tablero", true]);
  assert.equal((await correr(llaves.definicion, "nucleo.listar_tableros", { area: ids.coche })).tableros.length, 0);
  assert.equal((await correr(llaves.definicion, "nucleo.listar_tableros", { area: ids.coche, archivados: true })).tableros[0].archivado, true);
  const reglon = (await withActor(pool, ana, (tx) => tx.query("select undoes, action from ledger where id = $1", [deshecho.renglon]))).rows[0];
  assert.deepEqual([reglon.undoes, reglon.action], [alta, "archive"]);
  // ya no se puede deshacer lo mismo dos veces: la versión cambió
  await assert.rejects(correr(llaves.definicion, "nucleo.deshacer", { renglon: alta, motivo: "otra vez" }), falla("conflicto"));
  const archivado = (await correr(ana, "nucleo.listar_tableros", { area: ids.coche, archivados: true })).tableros[0];
  const restaurado = await correr(llaves.definicion, "nucleo.restaurar_tablero", { tablero: archivado.tablero, version: archivado.version, motivo: "sí era" });
  assert.equal(restaurado.version, archivado.version + 1);
  assert.equal((await correr(llaves.definicion, "nucleo.listar_tableros", { area: ids.coche })).tableros.length, 1);
});

test("archivar una colección no pierde sus registros; deshacer un cambio de colección oculta el campo añadido en vez de borrarlo", async () => {
  const cols = (await correr(ana, "nucleo.listar_colecciones", { area: ids.coche })).colecciones;
  const servicios = cols.find((c: { clave: string }) => c.clave === "servicios");
  const archivada = await correr(llaves.definicion, "nucleo.archivar_coleccion", { coleccion: servicios.coleccion, version: servicios.version, motivo: "pruebo" });
  assert.equal((await correr(ana, "nucleo.listar_colecciones", { area: ids.coche })).colecciones.some((c: { clave: string }) => c.clave === "servicios"), false);
  assert.equal((await correr(ana, "nucleo.listar_colecciones", { area: ids.coche, archivadas: true })).colecciones[0].clave, "servicios");
  const restaurada = await correr(llaves.definicion, "nucleo.restaurar_coleccion", { coleccion: servicios.coleccion, version: archivada.version, motivo: "vuelve" });
  assert.equal((await correr(ana, "nucleo.leer_registros", { coleccion: servicios.coleccion })).registros.length, 2, "los registros siguen ahí");

  // «agregar» manda solo el campo nuevo; un ensayo no lo guarda
  const cambio = { coleccion: servicios.coleccion, agregar: { aceite: { tipo: "texto" } }, version: restaurada.version, motivo: "añado" };
  const ensayo = await correr(llaves.definicion, "nucleo.cambiar_coleccion", { ...cambio, prueba: true });
  assert.equal(ensayo.prueba, true);
  assert.equal((await correr(ana, "nucleo.describir_coleccion", { coleccion: servicios.coleccion })).campos.aceite, undefined);
  const cambiada = await correr(llaves.definicion, "nucleo.cambiar_coleccion", cambio);
  assert.ok(cambiada.campos.aceite);
  await assert.rejects(correr(llaves.definicion, "nucleo.cambiar_coleccion", { coleccion: servicios.coleccion, agregar: { aceite: { tipo: "texto" } }, version: cambiada.version, motivo: "otra" }), (e) => falla("invalido")(e) && errores(e)[0]!.donde === "agregar.aceite");

  const renglon = (await withActor(pool, ana, (tx) => tx.query("select id from ledger where target_id = $1 and action = 'update' order by id desc limit 1", [servicios.coleccion]))).rows[0].id;
  const deshecho = await correr(llaves.definicion, "nucleo.deshacer", { renglon, motivo: "no lo quiero" });
  assert.equal(deshecho.tipo, "coleccion");
  assert.equal(deshecho.datos.campos.aceite.oculto, true, "el campo no desaparece: se oculta");
  assert.equal(deshecho.version, cambiada.version + 1);
  // con otro cambio en medio, no se deshace lo viejo
  await assert.rejects(correr(llaves.definicion, "nucleo.deshacer", { renglon, motivo: "de nuevo" }), falla("conflicto"));
  // un agente con solo «datos» no deshace definiciones
  const soloDatos = await nuevaLlave(ana, "solo-datos", ids.coche, [], "datos");
  await assert.rejects(correr(soloDatos, "nucleo.deshacer", { renglon, motivo: "intento" }), falla("sin_permiso"));
});

test("deshacer el alta de una colección la archiva y sus registros se quedan; se restaura con su versión", async () => {
  const nueva = await correr(llaves.definicion, "nucleo.crear_coleccion", { area: ids.coche, clave: "temporal", nombre: "Temporal", campos: { nombre: { tipo: "texto" } }, motivo: "pruebo" });
  const dato = await correr(llaves.definicion, "nucleo.crear_registro", { coleccion: nueva.coleccion, datos: { nombre: "no se pierde" }, motivo: "alta" });
  const alta = (await withActor(pool, ana, (tx) => tx.query("select id from ledger where target_id = $1 and action = 'create'", [nueva.coleccion]))).rows[0].id;
  const deshecho = await correr(llaves.definicion, "nucleo.deshacer", { renglon: alta, motivo: "no la quiero" });
  assert.deepEqual([deshecho.tipo, deshecho.archivado, deshecho.version], ["coleccion", true, 2]);
  assert.equal((await correr(ana, "nucleo.listar_colecciones", { area: ids.coche })).colecciones.some((c: { clave: string }) => c.clave === "temporal"), false);
  // los registros siguen donde estaban y se leen
  assert.equal((await correr(ana, "nucleo.leer_registros", { coleccion: nueva.coleccion })).registros[0].registro, dato.registro);
  // una colección archivada no se pinta ni admite registros nuevos
  await assert.rejects(correr(llaves.definicion, "nucleo.crear_registro", { coleccion: nueva.coleccion, datos: { nombre: "otro" }, motivo: "alta" }), falla("no_existe"));
  // su clave sigue ocupada: el error lo dice
  await assert.rejects(correr(llaves.definicion, "nucleo.crear_coleccion", { area: ids.coche, clave: "temporal", nombre: "Otra", campos: { nombre: { tipo: "texto" } }, motivo: "m" }), (e) => falla("repetido")(e) && /restaurar_coleccion/.test((e as Error).message));
  const vuelta = await correr(llaves.definicion, "nucleo.restaurar_coleccion", { coleccion: nueva.coleccion, version: deshecho.version, motivo: "sí la quiero" });
  assert.equal(vuelta.version, 3);
  // se archiva otra vez para que no entre en lo que sigue
  await correr(llaves.definicion, "nucleo.archivar_coleccion", { coleccion: nueva.coleccion, version: 3, motivo: "ya no" });
});

test("relaciones por acción: la colección destino debe existir en el área", async () => {
  const area = (await correr(ana, "nucleo.crear_area", { espacio: ids.personal, nombre: "Relaciones", motivo: "prueba" })).area;
  await withActor(pool, ana, (tx) => tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1::uuid, $2::uuid, $3::uuid, 'define')", [llaves.definicion.keyId, area, ids.personal]));
  const mala = await correr(llaves.definicion, "nucleo.crear_coleccion", { area, clave: "servicios", nombre: "S", campos: { coche: { tipo: "relacion", coleccion: "coches" }, extra: { tipo: "color" } }, motivo: "m" }).then(() => assert.fail(), (e) => e);
  assert.deepEqual(errores(mala).map((x) => x.donde), ["campos.extra.tipo"]);
  await correr(llaves.definicion, "nucleo.crear_coleccion", { area, clave: "coches", nombre: "Coches", campos: { nombre: { tipo: "texto" }, padre: { tipo: "relacion", coleccion: "coches" } }, motivo: "se apunta a sí misma" });
  await assert.rejects(correr(llaves.definicion, "nucleo.crear_coleccion", { area, clave: "servicios", nombre: "S", campos: { coche: { tipo: "relacion", coleccion: "cochez" } }, motivo: "m" }), (e) => falla("invalido")(e) && errores(e)[0]!.donde === "campos.coche.coleccion" && /coches/.test(errores(e)[0]!.arreglo));
  const ok = await correr(llaves.definicion, "nucleo.crear_coleccion", { area, clave: "servicios", nombre: "S", campos: { coche: { tipo: "relacion", coleccion: "coches" }, fecha: { tipo: "fecha" } }, motivo: "ya sí" });
  assert.equal(ok.campos.coche.coleccion, "coches");
});

test("crear áreas: sin el permiso no, con él sí a nombre de su persona, y nunca en un espacio ajeno ni más que ella", async () => {
  const definicion = { colecciones: { vehiculos: COLECCIONES_DE_GUIA.vehiculos } };
  const entrada = (espacio: string) => ({ espacio, nombre: "Armada", definicion, motivo: "armo" });
  const antes = await libro();
  await assert.rejects(correr(llaves.definicion, "nucleo.armar_area", entrada(ids.personal)), falla("sin_permiso"));
  assert.equal(await libro(), antes, "sin el permiso no se escribe nada");
  // un espacio ajeno ni existe para ella
  await assert.rejects(correr(llaves.crea, "nucleo.armar_area", entrada(ids.betoPersonal)), falla("no_existe"));
  // un espacio suyo, pero donde la llave no tiene permiso ni áreas
  await assert.rejects(correr(llaves.crea, "nucleo.armar_area", entrada(ids.casa)), falla("no_existe"));
  // la persona no puede dar a su llave más de lo que tiene: Beto no administra «Casa»
  await assert.rejects(correr(beto, "nucleo.crear_llave", { nombre: "intruso", areas: [{ area: ids.hogar, nivel: "definicion" }], crear_areas: [ids.casa] }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "nucleo.permitir_crear_areas_a_llave", { llave: llaves.crea.keyId, espacio: ids.casa, permitir: true }), falla("no_existe"));
  // un agente no se da el permiso ni se lo da a otra llave
  await assert.rejects(correr(llaves.crea, "nucleo.permitir_crear_areas_a_llave", { llave: llaves.definicion.keyId, espacio: ids.personal, permitir: true }), falla("sin_permiso"));

  const quien = await correr(llaves.crea, "nucleo.quien_soy", {});
  assert.deepEqual(quien.crear_areas.map((e: { espacio: string }) => e.espacio), [ids.personal]);
  assert.deepEqual((await correr(llaves.definicion, "nucleo.quien_soy", {})).crear_areas, []);
  const lista = (await correr(ana, "nucleo.listar_llaves", {})).llaves.find((l: { llave: string }) => l.llave === llaves.crea.keyId);
  assert.deepEqual(lista.crear_areas.map((e: { espacio: string }) => e.espacio), [ids.personal]);

  const ensayo = await correr(llaves.crea, "nucleo.armar_area", { ...entrada(ids.personal), prueba: true });
  assert.equal(ensayo.prueba, true);
  assert.equal((await correr(ana, "nucleo.listar_areas", {})).areas.some((a: { nombre: string }) => a.nombre === "Armada"), false, "un ensayo no crea el área");

  const hecha = await correr(llaves.crea, "nucleo.armar_area", entrada(ids.personal));
  const area = (await correr(ana, "nucleo.listar_areas", {})).areas.find((a: { area: string }) => a.area === hecha.area);
  assert.deepEqual([area.nombre, area.modulo, area.nivel, area.espacio_id], ["Armada", "libre", "definicion", ids.personal]);
  // el libro dice quién: la persona y la llave
  const alta = (await withActor(pool, ana, (tx) => tx.query("select actor_user_id, key_id from ledger where target_id = $1 and action = 'create'", [hecha.area]))).rows[0];
  assert.deepEqual([alta.actor_user_id, alta.key_id], [ana.userId, llaves.crea.keyId]);
  // la llave ve su área nueva (define) y solo esa más las suyas
  const suyas = (await correr(llaves.crea, "nucleo.quien_soy", {})).areas.map((a: { nombre: string; nivel: string }) => `${a.nombre}:${a.nivel}`).sort();
  assert.deepEqual(suyas, ["Armada:definicion", "Coche:definicion"]);
  // solo una llave con el permiso crea áreas «libres»
  await assert.rejects(correr(llaves.crea, "nucleo.armar_area", { ...entrada(ids.personal), nombre: "Vacía", definicion: {} }), (e) => falla("invalido")(e) && /no trae nada que armar/.test((e as Error).message));

  // la base lo impone aunque se salte la acción: ni un insert directo ni la función sin permiso
  await withActor(pool, llaves.definicion, async (tx) => {
    await tx.query("savepoint a");
    await assert.rejects(tx.query("insert into areas (workspace_id, module, name) values ($1, 'libre', 'Directa')", [ids.personal]), (e: { code?: string }) => e.code === "42501");
    await tx.query("rollback to savepoint a");
    await assert.rejects(tx.query("select app.create_area_as_key($1, 'libre', 'Directa')", [ids.personal]), (e: { code?: string }) => e.code === "NI003");
  });
  await withActor(pool, llaves.crea, async (tx) => {
    await assert.rejects(tx.query("select app.create_area_as_key($1, 'finanzas', 'De módulo')", [ids.personal]), (e: { code?: string }) => e.code === "NI003");
  });

  // si la persona deja de administrar el espacio, la llave también deja de poder
  const cambiarRol = (rol: string) => withActor(pool, ana, (tx) => tx.query("update memberships set role = $3 where workspace_id = $1 and user_id = $2", [ids.casa, beto.userId, rol]));
  await cambiarRol("admin");
  const deBeto = await nuevaLlave(beto, "beto-crea", ids.hogar, [ids.casa]);
  await correr(deBeto, "nucleo.armar_area", { ...entrada(ids.casa), nombre: "En Casa" });
  await cambiarRol("member");
  await assert.rejects(correr(deBeto, "nucleo.armar_area", { ...entrada(ids.casa), nombre: "Ya no" }), falla("sin_permiso"));

  // quitar el permiso: la llave deja de poder, sus áreas se quedan
  await correr(ana, "nucleo.permitir_crear_areas_a_llave", { llave: llaves.crea.keyId, espacio: ids.personal, permitir: false });
  await assert.rejects(correr(llaves.crea, "nucleo.armar_area", entrada(ids.personal)), falla("sin_permiso"));
  assert.equal((await correr(llaves.crea, "nucleo.quien_soy", {})).areas.some((a: { nombre: string }) => a.nombre === "Armada"), true);
  const renglones = (await withActor(pool, ana, (tx) => tx.query("select action from ledger where target_type = 'key_space' and target_id = $1 order by id", [llaves.crea.keyId]))).rows.map((r) => r.action);
  assert.deepEqual(renglones, ["grant", "revoke"]);
  await correr(ana, "nucleo.permitir_crear_areas_a_llave", { llave: llaves.crea.keyId, espacio: ids.personal, permitir: true });
});

test("deshacer_carga quita un armado entero; el área misma solo la archiva su persona", async () => {
  const hecha = await correr(llaves.crea, "nucleo.armar_area", { espacio: ids.personal, nombre: "Temporal", definicion: DEFINICION_DE_EJEMPLO, con_registros: true, motivo: "armo con ejemplos" });
  assert.equal(hecha.registros, 2);
  const area = (await correr(ana, "nucleo.listar_areas", {})).areas.find((a: { area: string }) => a.area === hecha.area);
  assert.equal(area.colecciones.length, 3);
  // con la llave, el alta del área no se deshace (la política de áreas es de la persona): nada queda a medias
  const antes = await libro();
  await assert.rejects(correr(llaves.crea, "nucleo.deshacer_carga", { lote: hecha.lote, motivo: "quito todo" }), (e) => falla("sin_permiso")(e) || falla("conflicto")(e));
  assert.equal(await libro(), antes);
  const deshecho = await correr(ana, "nucleo.deshacer_carga", { lote: hecha.lote, motivo: "quito todo" });
  assert.ok(deshecho.deshechos >= 6, `deshizo ${deshecho.deshechos}`);
  assert.equal((await correr(ana, "nucleo.listar_areas", {})).areas.some((a: { area: string }) => a.area === hecha.area), false, "el área quedó archivada");
});

test("guardar el área como plantilla y armarla en otro espacio da lo mismo, sin registros salvo que se pidan", async () => {
  const salida = await correr(llaves.definicion, "nucleo.exportar_area", { area: ids.coche });
  assert.equal(salida.registros, 0);
  assert.deepEqual(Object.keys(salida.definicion.colecciones), ["vehiculos", "servicios"]);
  assert.equal(salida.definicion.registros, undefined);
  assert.ok(!JSON.stringify(salida.definicion).match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/), "ni un id viaja");
  const instalada = await correr(ana, "nucleo.armar_area", { espacio: ids.casa, nombre: "Coche de Casa", definicion: salida.definicion, motivo: "instalo la plantilla" });
  assert.deepEqual(Object.keys(instalada.colecciones), ["vehiculos", "servicios"]);
  const del = async (area: string) => {
    const cols = (await correr(ana, "nucleo.listar_colecciones", { area })).colecciones;
    return Promise.all(cols.map(async (c: { clave: string; coleccion: string }) => [c.clave, (await correr(ana, "nucleo.describir_coleccion", { coleccion: c.coleccion })).campos, (await correr(ana, "nucleo.leer_registros", { coleccion: c.coleccion })).registros.length]));
  };
  const [origen, copia] = [await del(ids.coche), await del(instalada.area)];
  // al armar, un campo sin etiqueta recibe la suya (la clave con otro aspecto): lo demás queda igual
  const sinNotas = (l: any[]) => JSON.parse(JSON.stringify(l.filter(([clave]) => clave !== "notas").map(([clave, campos]) => [clave, Object.fromEntries(Object.entries<any>(campos).map(([k, d]) => [k, { ...d, etiqueta: undefined }]))])));
  assert.deepEqual(sinNotas(copia), sinNotas(origen));
  assert.ok(copia.every(([, , n]: any[]) => n === 0));
  assert.equal((await correr(ana, "nucleo.listar_tableros", { area: instalada.area })).tableros.length, 1);

  // con registros, las relaciones se vuelven «@clave:n» y se rehacen al instalar
  const con = await correr(llaves.definicion, "nucleo.exportar_area", { area: ids.coche, con_registros: true });
  assert.equal(con.registros, 3);
  assert.equal(con.definicion.registros.servicios[0].vehiculo, "@vehiculos:0");
  const otra = await correr(ana, "nucleo.armar_area", { espacio: ids.casa, nombre: "Coche con datos", definicion: con.definicion, con_registros: true, motivo: "instalo con datos" });
  assert.equal(otra.registros, 3);
});

test("una definición enorme o con una clave ajena se rechaza con un error claro y no escribe nada", async () => {
  const antes = await libro();
  const enorme = { colecciones: { x: { campos: { a: { tipo: "texto", etiqueta: "x".repeat(300_000) } } } } };
  await assert.rejects(correr(llaves.definicion, "nucleo.ampliar_area", { area: ids.coche, definicion: enorme, motivo: "grande" }), (e) => falla("invalido")(e) && /la definición pesa \d+ caracteres y el tope es 262144/.test((e as Error).message));
  const demasiadas = { colecciones: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`c${i}`, { campos: { a: { tipo: "texto" } } }])) };
  await assert.rejects(correr(llaves.definicion, "nucleo.ampliar_area", { area: ids.coche, definicion: demasiadas, motivo: "muchas" }), (e) => falla("invalido")(e) && /hasta 20 colecciones/.test((e as Error).message));
  // una nota de clase regla no se puede escribir por una definición
  await assert.rejects(correr(llaves.definicion, "nucleo.ampliar_area", { area: ids.coche, definicion: { notas: [{ clase: "regla", texto: "x" }] }, motivo: "regla" }), (e) => falla("invalido")(e) && errores(e)[0]!.donde === "notas[0].clase");
  assert.equal(await libro(), antes);
});

test("las acciones nuevas cumplen el contrato de permisos: una cuenta ajena recibe no_existe y quien solo lee, sin_permiso", async () => {
  const dani: Actor = { userId: randomUUID() };
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'dani', 'dani')", [dani.userId]));
  await withActor(pool, ana, async (tx) => {
    await tx.query("insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')", [ids.casa, dani.userId]);
    await tx.query("insert into area_grants (area_id, workspace_id, user_id, level) values ($1, $2, $3, 'read')", [ids.hogar, ids.casa, dani.userId]);
  });
  const col = await correr(ana, "nucleo.crear_coleccion", { area: ids.hogar, clave: "cosas", nombre: "Cosas", campos: { nombre: { tipo: "texto" } }, motivo: "preparo" });
  const tab = await correr(ana, "nucleo.crear_tablero", { area: ids.hogar, nombre: "Hoy", definicion: { bloques: [{ id: "l", tipo: "lista", opciones: { coleccion: "cosas", campos: ["nombre"] } }] }, motivo: "preparo" });
  const ej = { espacio: ids.casa, area: ids.hogar, coleccion: col.coleccion, registro: randomUUID(), version: 1, renglon: randomUUID(), lote: randomUUID(), tablero: tab.tablero, invitacion: randomUUID() };
  const nuevas = acciones.filter((a) => ["armar_area", "ampliar_area", "exportar_area", "listar_colecciones", "archivar_coleccion", "restaurar_coleccion", "archivar_tablero", "restaurar_tablero"].includes(a.id.split(".")[1]!));
  assert.equal(nuevas.length, 8);
  for (const a of nuevas) {
    assert.ok(a.entrada.safeParse(a.ejemplo(ej)).success, `el ejemplo de ${a.id}`);
    await assert.rejects(correr(caro, a.id, a.ejemplo(ej)), falla("no_existe"), a.id);
    if (a.permiso !== "leer") await assert.rejects(correr(dani, a.id, a.ejemplo(ej)), falla("sin_permiso"), a.id);
  }
  assert.equal((await correr(dani, "nucleo.exportar_area", { area: ids.hogar })).definicion.colecciones.cosas.nombre, "Cosas");
  // con una llave de definicion en todo, lo reservado a personas sigue negado
  await assert.rejects(correr(llaves.definicion, "nucleo.permitir_crear_areas_a_llave", { llave: llaves.definicion.keyId, espacio: ids.personal, permitir: true }), falla("sin_permiso"));
});
