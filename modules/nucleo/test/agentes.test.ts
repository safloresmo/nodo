import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// La prueba que manda de la fase 2: un agente con llave arma la lista del súper solo con acciones.
const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
let casa = "";
let finanzas = "";
let agente: Actor;

const correr = (actor: Actor, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const llave = async (persona: Actor, nombre: string, area: string, nivel: string): Promise<Actor> =>
  ({ userId: persona.userId, keyId: (await correr(persona, "nucleo.crear_llave", { nombre, areas: [{ area, nivel }] })).llave });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    await tx.query("select app.register_user($1, 'ana', 'Ana')", [ana.userId]);
    await tx.query("select app.register_user($1, 'beto', 'Beto')", [beto.userId]);
  });
  const personal = (await correr(ana, "nucleo.listar_espacios", {})).espacios[0].espacio;
  finanzas = (await correr(ana, "nucleo.crear_area", { espacio: personal, nombre: "Finanzas", motivo: "mis cuentas" })).area;
  const espacio = (await correr(ana, "nucleo.crear_espacio", { nombre: "Casa" })).espacio;
  casa = (await correr(ana, "nucleo.crear_area", { espacio, nombre: "Casa", motivo: "la casa" })).area;
  const inv = await correr(ana, "nucleo.invitar", { espacio, rol: "miembro", areas: [{ area: casa, nivel: "leer" }], motivo: "Beto" });
  await withActor(pool, beto, (tx) => tx.query("select app.accept_invitation(encode(sha256(convert_to($1, 'UTF8')), 'hex'))", [inv.token]));
  agente = await llave(ana, "mandados", casa, "definicion");
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("un agente con llave de definicion arma la lista del súper y queda a su nombre", async () => {
  const quien = await correr(agente, "nucleo.quien_soy", {});
  assert.equal(quien.llave.nombre, "mandados");
  assert.deepEqual(quien.areas.map((a: any) => [a.nombre, a.nivel]), [["Casa", "definicion"]]);
  assert.equal(quien.operador, false);

  const col = await correr(agente, "nucleo.crear_coleccion", { area: casa, clave: "super", nombre: "súper", campos: { cosa: { tipo: "texto", requerido: true }, cantidad: { tipo: "entero" }, comprado: { tipo: "booleano" } }, motivo: "lista del súper" });
  const alta = await correr(agente, "nucleo.crear_registros", { coleccion: col.coleccion, registros: [{ datos: { cosa: "leche", cantidad: 2, comprado: false } }, { datos: { cosa: "huevos", comprado: false } }, { datos: { cosa: "pan", comprado: false } }], motivo: "a la lista" });
  assert.equal(alta.registros.length, 3);
  await correr(agente, "nucleo.crear_tablero", { area: casa, nombre: "Casa", definicion: { bloques: [{ id: "super", tipo: "lista", opciones: { coleccion: col.coleccion, campos: ["cosa", "comprado"] } }] }, motivo: "que se vea" });

  const { renglones } = await correr(ana, "nucleo.ver_libro", { area: casa, llave: agente.keyId });
  assert.ok(renglones.length >= 5);
  assert.ok(renglones.every((r: any) => r.autor.llave === "mandados" && r.autor.persona === "Ana"));
  // Beto, que solo lee, ve el nombre de la llave en el libro
  assert.equal((await correr(beto, "nucleo.ver_libro", { area: casa })).renglones[0].autor.llave, "mandados");

  // la persona deshace la carga entera; el renglón inverso queda a su nombre, sin llave
  await correr(ana, "nucleo.deshacer_carga", { lote: alta.lote, motivo: "no era lo que quería" });
  const tras = await correr(ana, "nucleo.ver_libro", { area: casa, limite: 3 });
  assert.ok(tras.renglones.every((r: any) => r.autor.llave === null && r.deshace));
  assert.equal((await correr(ana, "nucleo.leer_registros", { coleccion: col.coleccion, campos: ["cosa"] })).registros.length, 0);
});

test("una llave de lectura lee y no escribe; una de datos no define", async () => {
  const col = (await correr(ana, "nucleo.listar_areas", {})).areas.find((a: any) => a.area === casa).colecciones.find((c: any) => c.clave === "super").coleccion;
  const lector = await llave(ana, "lector", casa, "leer");
  assert.deepEqual((await correr(lector, "nucleo.leer_registros", { coleccion: col })).registros, []);
  await assert.rejects(correr(lector, "nucleo.crear_registro", { coleccion: col, datos: { cosa: "x" }, motivo: "m" }), falla("sin_permiso"));
  await assert.rejects(correr(lector, "nucleo.crear_registros", { coleccion: col, registros: [{ datos: { cosa: "x" } }], motivo: "m" }), falla("sin_permiso"));
  const datos = await llave(ana, "datos", casa, "datos");
  await correr(datos, "nucleo.crear_registro", { coleccion: col, datos: { cosa: "sal" }, motivo: "m" });
  await assert.rejects(correr(datos, "nucleo.crear_coleccion", { area: casa, clave: "otra", nombre: "otra", campos: { a: { tipo: "texto" } }, motivo: "m" }), falla("sin_permiso"));
});

test("una llave no ve ni toca áreas que no tiene", async () => {
  const cols = (await correr(ana, "nucleo.listar_areas", {})).areas;
  assert.equal(cols.length, 2);
  assert.deepEqual((await correr(agente, "nucleo.listar_areas", {})).areas.map((a: any) => a.nombre), ["Casa"]);
  const privada = await correr(ana, "nucleo.crear_coleccion", { area: finanzas, clave: "movs", nombre: "movs", campos: { c: { tipo: "texto" } }, motivo: "m" });
  await assert.rejects(correr(agente, "nucleo.leer_registros", { coleccion: privada.coleccion }), falla("no_existe"));
  await assert.rejects(correr(agente, "nucleo.crear_registro", { coleccion: privada.coleccion, datos: { c: "x" }, motivo: "m" }), falla("no_existe"));
  assert.deepEqual((await correr(agente, "nucleo.buscar", { texto: "movs" })).resultados, []);
});

test("una llave nunca supera a la persona y se revoca al instante", async () => {
  await assert.rejects(correr(beto, "nucleo.crear_llave", { nombre: "de-mas", areas: [{ area: casa, nivel: "datos" }] }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "nucleo.crear_llave", { nombre: "ajena", areas: [{ area: finanzas, nivel: "leer" }] }), falla("no_existe"));
  const k = await llave(beto, "lee-casa", casa, "leer");
  assert.equal((await correr(k, "nucleo.listar_areas", {})).areas.length, 1);
  await assert.rejects(correr(beto, "nucleo.crear_llave", { nombre: "LEE-casa", areas: [{ area: casa, nivel: "leer" }] }), falla("repetido"));
  await correr(beto, "nucleo.revocar_llave", { llave: k.keyId });
  assert.equal((await correr(k, "nucleo.listar_areas", {})).areas.length, 0);
  await assert.rejects(correr(beto, "nucleo.revocar_llave", { llave: k.keyId }), falla("no_existe"));
  assert.equal((await correr(beto, "nucleo.listar_llaves", {})).llaves[0].estado, "revocada");
  // la persona no ve las llaves de otra
  assert.deepEqual((await correr(beto, "nucleo.listar_llaves", {})).llaves.map((l: any) => l.nombre), ["lee-casa"]);
});

test("la lista de integraciones trae las propias y los servicios de la librería, sin conectar todavía", async () => {
  const antes = (await correr(beto, "nucleo.listar_integraciones", {})).integraciones;
  assert.deepEqual(antes.filter((i: any) => i.tipo === "propia").map((i: any) => i.id), ["mcp", "api", "widgets"]);
  assert.ok(antes.filter((i: any) => i.tipo === "conector").every((i: any) => i.estado === "sin_conectar"), "nadie ha conectado nada");
  const nueva = await correr(ana, "nucleo.listar_integraciones", {});
  assert.ok(nueva.integraciones.filter((i: any) => i.tipo === "propia" && i.id !== "widgets").every((i: any) => i.estado === "activa" && i.llaves >= 1), "Ana tiene llaves vigentes");
  assert.deepEqual(nueva.integraciones.find((i: any) => i.id === "widgets").estado, "sin_configurar", "los widgets no cuentan como llaves");
  await assert.rejects(correr(agente, "nucleo.listar_integraciones", {}), falla("sin_permiso"));
});

test("notas por área: el agente las lee primero, deja observaciones, pendientes y propuestas, y nunca una regla", async () => {
  const lector = await llave(beto, "lee-notas", casa, "leer");
  const notasDe = async (actor: Actor, area = casa) => (await correr(actor, "nucleo.leer_notas", { area })).areas[0];
  const { coleccion } = await notasDe(ana);
  const nueva = (actor: Actor, datos: object, motivo = "una nota") => correr(actor, "nucleo.crear_registro", { coleccion, datos, motivo });

  // Ana fija la regla; el agente deja lo suyo
  await nueva(ana, { clase: "regla", texto: "El súper se compra los sábados" });
  const pendiente = await nueva(agente, { clase: "pendiente", texto: "Falta comprar el pan", vence: "2000-01-01" }, "quedó a medias");
  await nueva(agente, { clase: "observacion", texto: "La leche va por litros" }, "me costó averiguarlo");
  await nueva(agente, { clase: "propuesta", texto: "Comprar los domingos" }, "creo que conviene");

  const area = await notasDe(agente);
  assert.deepEqual(area.notas.map((n: any) => n.clase), ["regla", "pendiente", "propuesta", "observacion"], "las reglas primero");
  assert.deepEqual(area.notas.map((n: any) => n.autor.llave), [null, "mandados", "mandados", "mandados"]);
  assert.equal(area.notas[0].autor.persona, "Ana");
  assert.equal(area.notas[1].vencida, true);
  assert.equal(area.notas[0].vencida, false);
  assert.equal(area.coleccion, coleccion);
  // quien solo lee las ve, y la lista de áreas ya trae la colección
  assert.equal((await notasDe(lector)).notas.length, 4);
  assert.ok((await correr(agente, "nucleo.listar_areas", {})).areas[0].colecciones.some((c: any) => c.clave === "notas"));

  // reglas: ni crearlas, ni cambiarlas, ni aprobar una propuesta, ni tocar la colección
  await assert.rejects(nueva(agente, { clase: "regla", texto: "Nunca comprar pan" }), (e: any) => falla("sin_permiso")(e) && /reglas las escriben solo las personas/.test(e.message));
  const regla = area.notas[0];
  await assert.rejects(correr(agente, "nucleo.cambiar_registro", { coleccion, registro: regla.nota, campos: { texto: "otra" }, version: regla.version, motivo: "m" }), falla("sin_permiso"));
  await assert.rejects(correr(agente, "nucleo.archivar_registro", { coleccion, registro: regla.nota, version: regla.version, motivo: "m" }), falla("sin_permiso"));
  const propuesta = area.notas[2];
  await assert.rejects(correr(agente, "nucleo.cambiar_registro", { coleccion, registro: propuesta.nota, campos: { clase: "regla" }, version: propuesta.version, motivo: "m" }), falla("sin_permiso"));
  await assert.rejects(correr(agente, "nucleo.cambiar_coleccion", { coleccion, nombre: "Mis notas", version: 1, motivo: "m" }), falla("sin_permiso"));
  // una llave de lectura no deja nada
  await assert.rejects(nueva(lector, { clase: "observacion", texto: "x" }), falla("sin_permiso"));

  // la persona aprueba la propuesta cambiándole la clase; el agente archiva su pendiente al terminar
  await correr(ana, "nucleo.cambiar_registro", { coleccion, registro: propuesta.nota, campos: { clase: "regla" }, version: propuesta.version, motivo: "me parece bien" });
  await correr(agente, "nucleo.archivar_registro", { coleccion, registro: pendiente.registro, version: pendiente.version, motivo: "ya lo hice" });
  assert.deepEqual((await notasDe(ana)).notas.map((n: any) => n.clase), ["regla", "regla", "observacion"]);

  // otra área: la llave no ve sus notas; una persona ajena a un área recibe no_existe
  await assert.rejects(correr(agente, "nucleo.leer_notas", { area: finanzas }), falla("no_existe"));
  assert.deepEqual((await correr(agente, "nucleo.leer_notas", {})).areas.map((a: any) => a.nombre), ["Casa"]);
  await assert.rejects(correr(beto, "nucleo.leer_notas", { area: finanzas }), falla("no_existe"));
});

test("autorizar_agente deja una conexión OAuth con sus topes; volver a autorizar sustituye la anterior", async () => {
  const primera = await correr(ana, "nucleo.autorizar_agente", { cliente: "cliente-1", nombre: "Un cliente", areas: [{ area: casa, nivel: "datos" }] });
  const conexion: Actor = { userId: ana.userId, keyId: primera.llave };
  assert.equal((await correr(conexion, "nucleo.quien_soy", {})).llave.tipo, "oauth");
  await correr(conexion, "nucleo.crear_registro", { coleccion: (await correr(conexion, "nucleo.leer_notas", {})).areas[0].coleccion, datos: { clase: "observacion", texto: "desde OAuth" }, motivo: "m" });
  await assert.rejects(correr(conexion, "nucleo.crear_coleccion", { area: casa, clave: "x", nombre: "x", campos: { a: { tipo: "texto" } }, motivo: "m" }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "nucleo.autorizar_agente", { cliente: "c", nombre: "x", areas: [{ area: casa, nivel: "datos" }] }), falla("sin_permiso"));

  const segunda = await correr(ana, "nucleo.autorizar_agente", { cliente: "cliente-1", nombre: "Un cliente", areas: [{ area: casa, nivel: "leer" }] });
  assert.notEqual(segunda.llave, primera.llave);
  assert.deepEqual((await correr(conexion, "nucleo.listar_areas", {})).areas, [], "la conexión anterior quedó revocada");
  const otro = await correr(ana, "nucleo.autorizar_agente", { cliente: "cliente-2", nombre: "Un cliente", areas: [{ area: casa, nivel: "leer" }] });
  assert.equal(otro.nombre, "Un cliente (2)");
  const lista = (await correr(ana, "nucleo.listar_llaves", {})).llaves.filter((l: any) => l.tipo === "oauth");
  assert.deepEqual(lista.map((l: any) => l.estado).sort(), ["revocada", "vigente", "vigente"]);
});
