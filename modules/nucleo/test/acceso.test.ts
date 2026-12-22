import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, findWidgetByToken, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// Compartir con cuentas que existen (ADR 0007), por las acciones y con Postgres real.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
const beto: Actor = { userId: randomUUID() };
const caro: Actor = { userId: randomUUID() };
const dani: Actor = { userId: randomUUID() };
let personal = "";
let casa = "";
let finanzas = "";
let lista = "";
let tablero = "";

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor | null, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const areasDe = async (actor: Actor) => (await correr(actor, "nucleo.listar_areas", {})).areas as any[];
const nombres = async (actor: Actor) => (await areasDe(actor)).map((a) => a.nombre).sort();
const invitarACasa = (usuario: string, nivel = "datos", extra: object = {}) => correr(ana, "nucleo.invitar_a_area", { usuario, area: casa, nivel, motivo: "prueba", ...extra });
const aceptar = (actor: Actor, invitacion: string) => correr(actor, "nucleo.responder_invitacion", { invitacion, respuesta: "aceptar" });

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [a, n, nombre] of [[ana, "ana", "Ana"], [beto, "beto", "Beto"], [caro, "caro", "Caro"], [dani, "dani", "Dani"]] as const) await tx.query("select app.register_user($1, $2, $3)", [a.userId, n, nombre]);
  });
  personal = (await correr(ana, "nucleo.listar_espacios", {})).espacios.find((e: any) => e.tipo === "personal").espacio;
  casa = (await correr(ana, "nucleo.crear_area", { espacio: personal, nombre: "Casa", modulo: "casa", motivo: "prueba" })).area;
  finanzas = (await correr(ana, "nucleo.crear_area", { espacio: personal, nombre: "Finanzas", motivo: "prueba" })).area;
  lista = (await correr(ana, "nucleo.crear_coleccion", { area: casa, clave: "super", nombre: "Súper", campos: { cosa: { tipo: "texto", requerido: true }, comprado: { tipo: "booleano" } }, motivo: "prueba" })).coleccion;
  const cuentas = (await correr(ana, "nucleo.crear_coleccion", { area: finanzas, clave: "cuentas", nombre: "Cuentas", campos: { nombre: { tipo: "texto" } }, motivo: "prueba" })).coleccion;
  await correr(ana, "nucleo.crear_registro", { coleccion: cuentas, datos: { nombre: "Banco" }, motivo: "prueba" });
  await correr(ana, "nucleo.crear_registro", { coleccion: lista, datos: { cosa: "Leche" }, motivo: "prueba" });
  tablero = (await correr(ana, "nucleo.crear_tablero", { area: casa, nombre: "Súper", definicion: { bloques: [{ id: "super", tipo: "lista", ancho: 6, opciones: { coleccion: lista, campos: ["cosa"] } }] }, motivo: "prueba" })).tablero;
});

after(async () => {
  await pool?.end();
  await base?.stop();
});

test("recorrido: Ana comparte Casa con Beto; él acepta, añade a la lista, no cambia la estructura ni ve más; ella sube su nivel y se lo retira", async () => {
  const enviada = await invitarACasa("beto");
  assert.deepEqual(await nombres(beto), [], "mientras no acepta, no ve nada");

  // la ve en su bandeja, con quién y a qué
  const [recibida] = (await correr(beto, "nucleo.mis_invitaciones", {})).invitaciones;
  assert.deepEqual([recibida.invitacion, recibida.de.usuario, recibida.espacio, recibida.alcance, recibida.area.nombre, recibida.nivel], [enviada.invitacion, "ana", "Personal de Ana", "area", "Casa", "datos"]);
  assert.deepEqual((await correr(caro, "nucleo.mis_invitaciones", {})).invitaciones, []);
  await assert.rejects(aceptar(caro, enviada.invitacion), falla("no_existe"), "nadie acepta la de otro");
  await assert.rejects(aceptar(ana, enviada.invitacion), falla("no_existe"), "ni quien la hizo");

  const dentro = await aceptar(beto, enviada.invitacion);
  assert.deepEqual([dentro.estado, dentro.area, dentro.nombre], ["aceptada", casa, "Casa"]);
  assert.deepEqual((await correr(beto, "nucleo.mis_invitaciones", {})).invitaciones, []);

  // ve esa área y nada más; no la cuenta como suya
  const [vista] = await areasDe(beto);
  assert.deepEqual([vista.nombre, vista.nivel, vista.personal, vista.espacio, vista.administras, vista.compartida], ["Casa", "datos", false, "Personal de Ana", false, true]);
  assert.deepEqual((await correr(beto, "nucleo.listar_espacios", {})).espacios.map((e: any) => e.nombre), ["Personal"], "el Personal de Ana no es un espacio suyo");
  assert.deepEqual((await correr(beto, "nucleo.listar_miembros", { espacio: personal })).miembros.map((m: any) => m.nombre_de_usuario), ["beto"], "no ve a nadie más");
  const cuentas = (await sql("select id from collections where area_id = $1 and key = 'cuentas'", [finanzas]))[0].id;
  await assert.rejects(correr(beto, "nucleo.describir_coleccion", { coleccion: cuentas }), falla("no_existe"));
  await assert.rejects(correr(beto, "nucleo.leer_registros", { coleccion: cuentas }), falla("no_existe"));
  assert.equal((await correr(beto, "nucleo.ver_libro", { area: finanzas })).renglones.length, 0);
  assert.ok((await correr(beto, "nucleo.ver_libro", { area: casa })).renglones.every((r: any) => r.area === casa));

  // añade a la lista del súper y su nombre queda en lo que hizo
  const pan = await correr(beto, "nucleo.crear_registro", { coleccion: lista, datos: { cosa: "Pan" }, motivo: "falta pan" });
  const leidos = (await correr(beto, "nucleo.leer_registros", { coleccion: lista })).registros;
  assert.deepEqual(leidos.map((r: any) => [r.datos.cosa, r.creado_por, r.cambiado_por]), [["Pan", "Beto", null], ["Leche", "Ana", null]]);
  assert.deepEqual((await correr(beto, "nucleo.ver_tablero", { tablero })).datos.super.filas.map((f: any) => f.autor), ["Beto", "Ana"], "las listas de un área compartida dicen quién añadió cada cosa");
  await correr(ana, "nucleo.cambiar_registro", { coleccion: lista, registro: pan.registro, campos: { comprado: true }, version: pan.version, motivo: "ya lo traje" });
  assert.equal((await correr(beto, "nucleo.leer_registros", { coleccion: lista })).registros[0].cambiado_por, "Ana");
  const libro = (await correr(beto, "nucleo.ver_libro", { objetivo: pan.registro })).renglones;
  assert.deepEqual(libro.map((r: any) => r.autor.persona), ["Ana", "Beto"], "el libro dice quién hizo cada cosa, también a él");

  // la estructura no es suya, ni administrar, ni subirse el nivel
  await assert.rejects(correr(beto, "nucleo.crear_coleccion", { area: casa, clave: "otra", nombre: "Otra", campos: {}, motivo: "x" }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "nucleo.cambiar_tablero", { operacion: "renombrar", tablero, nombre: "Mío", version: 1, motivo: "x" }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "nucleo.invitar_a_area", { usuario: "caro", area: casa, nivel: "leer", motivo: "x" }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "nucleo.ver_acceso", { area: casa }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "nucleo.cambiar_permiso", { espacio: personal, usuario: beto.userId, areas: [{ area: casa, nivel: "definicion" }], motivo: "x" }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "nucleo.cambiar_permiso", { espacio: personal, usuario: ana.userId, rol: "miembro", motivo: "x" }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "nucleo.quitar_miembro", { espacio: personal, usuario: ana.userId, motivo: "x" }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "nucleo.mover_area", { area: casa, espacio: (await correr(beto, "nucleo.listar_espacios", {})).espacios[0].espacio, motivo: "x" }), falla("sin_permiso"));

  // Ana ve quién tiene acceso y le sube el nivel
  const acceso = await correr(ana, "nucleo.ver_acceso", { area: casa });
  assert.deepEqual(acceso.personas.map((p: any) => [p.nombre_de_usuario, p.rol, p.nivel]), [["ana", "dueno", "definicion"], ["beto", "invitado", "datos"]]);
  await correr(ana, "nucleo.cambiar_permiso", { espacio: personal, usuario: beto.userId, areas: [{ area: casa, nivel: "definicion" }], motivo: "ahora arma el tablero" });
  assert.equal((await areasDe(beto))[0].nivel, "definicion");
  await correr(beto, "nucleo.crear_coleccion", { area: casa, clave: "tareas", nombre: "Tareas", campos: { que: { tipo: "texto" } }, motivo: "ya puede" });

  // una llave de Beto sobre Casa funciona mientras él tenga el área, y un widget de un bloque
  const llave = await correr(beto, "nucleo.crear_llave", { nombre: "mandados", areas: [{ area: casa, nivel: "datos" }] });
  const agente: Actor = { userId: beto.userId, keyId: llave.llave };
  assert.equal((await correr(agente, "nucleo.leer_registros", { coleccion: lista })).registros.length, 2);
  const widget = await correr(beto, "nucleo.crear_widget", { tablero, bloque: "super" });
  const enlace = widget.token as string;
  assert.ok(await findWidgetByToken(pool, enlace), "el widget sirve");

  // al retirarle el acceso, deja de ver Casa en la siguiente petición, y lo suyo se va con él
  await correr(ana, "nucleo.cambiar_permiso", { espacio: personal, usuario: beto.userId, areas: [{ area: casa, nivel: null }], motivo: "ya no lleva la casa" });
  assert.deepEqual(await nombres(beto), []);
  await assert.rejects(correr(beto, "nucleo.leer_registros", { coleccion: lista }), falla("no_existe"));
  await assert.rejects(correr(beto, "nucleo.crear_registro", { coleccion: lista, datos: { cosa: "Huevo" }, motivo: "x" }), falla("no_existe"));
  await assert.rejects(correr(beto, "nucleo.listar_miembros", { espacio: personal }), falla("no_existe"), "ni siquiera sabe ya que existe ese espacio");
  await assert.rejects(correr(agente, "nucleo.leer_registros", { coleccion: lista }), falla("no_existe"), "su llave tampoco");
  const enlaceVivo = await findWidgetByToken(pool, enlace);
  assert.ok(enlaceVivo, "el widget no se borra: responde «sin acceso»");
  await assert.rejects(correr({ userId: enlaceVivo.userId, keyId: enlaceVivo.keyId }, "nucleo.ver_tablero", { tablero }), falla("no_existe"), "pero ya no ve nada");
  assert.deepEqual((await correr(beto, "nucleo.listar_llaves", {})).llaves.find((l: any) => l.llave === llave.llave).areas, [], "la llave quedó sin áreas");
  assert.equal((await sql("select count(*)::int as n from memberships where user_id = $1 and workspace_id = $2", [beto.userId, personal]))[0].n, 0);

  // el libro de Ana cuenta todo el recorrido con su autor
  const acciones = (await sql("select action, actor_user_id from ledger where workspace_id = $1 and action in ('invite_user', 'accept_invite', 'change_permission')", [personal])).map((r) => `${r.action}:${r.actor_user_id === ana.userId ? "ana" : "beto"}`);
  assert.deepEqual(acciones.sort(), ["accept_invite:beto", "change_permission:ana", "change_permission:ana", "invite_user:ana"]);

  // y si vuelve a invitarlo, la llave de antes no revive
  const otra = await invitarACasa("beto", "datos");
  await aceptar(beto, otra.invitacion);
  await assert.rejects(correr(agente, "nucleo.leer_registros", { coleccion: lista }), falla("no_existe"));
  assert.equal((await correr(beto, "nucleo.leer_registros", { coleccion: lista })).registros.length, 2);
});

test("invitar a un nombre que no existe responde igual que a uno que existe, y en el mismo tiempo", async () => {
  const medir = async (usuario: string) => {
    const t = performance.now();
    const r = await invitarACasa(usuario, "leer");
    return { r, ms: performance.now() - t };
  };
  const reales: number[] = [];
  const falsos: number[] = [];
  const formas = new Set<string>();
  for (const [real, falso] of [["caro", "nadie_aqui"], ["dani", "ni_idea"]] as const) {
    const a = await medir(real);
    const b = await medir(falso);
    reales.push(a.ms);
    falsos.push(b.ms);
    for (const x of [a.r, b.r]) formas.add(JSON.stringify(Object.keys(x).sort().concat(Object.keys(x).map((k) => typeof x[k]))));
    assert.deepEqual([a.r.usuario, b.r.usuario], [real, falso]);
    assert.equal(new Date(a.r.caduca).getTime() - new Date(b.r.caduca).getTime() < 5000, true);
  }
  assert.equal(formas.size, 1, "la misma forma de respuesta");
  assert.ok(Math.min(...reales, ...falsos) >= 140, "ninguna es más rápida que el piso");
  // el menor de cada lado: una máquina cargada solo suma tiempo
  assert.ok(Math.abs(Math.min(...reales) - Math.min(...falsos)) < 120, `tiempos parecidos: ${reales} / ${falsos}`);
  // en la lista de Ana son indistinguibles
  const lista_ = (await correr(ana, "nucleo.ver_acceso", { area: casa })).invitaciones;
  const dePrueba = lista_.filter((i: any) => ["caro", "nadie_aqui"].includes(i.para)).map(({ invitacion: _, para: __, creada: ___, caduca: ____, ...resto }: any) => resto);
  assert.equal(dePrueba.length, 2);
  assert.deepEqual(dePrueba[0], dePrueba[1]);
  // pasa lo mismo al cancelarlas
  for (const i of lista_.filter((x: any) => ["caro", "nadie_aqui", "dani", "ni_idea"].includes(x.para))) await correr(ana, "nucleo.cancelar_invitacion", { invitacion: i.invitacion, motivo: "limpio" });
  assert.deepEqual((await correr(ana, "nucleo.ver_acceso", { area: casa })).invitaciones, []);
});

test("nadie se invita a sí mismo, un miembro sin administración no invita, y hay un tope de intentos", async () => {
  await assert.rejects(invitarACasa("ana"), falla("invalido"));
  await assert.rejects(invitarACasa("@Ana"), falla("invalido"));
  await assert.rejects(invitarACasa("mal nombre"), falla("invalido"));
  await assert.rejects(invitarACasa("beto", "datos"), falla("invalido"), "ya tiene ese acceso");
  await assert.rejects(correr(caro, "nucleo.invitar_a_area", { usuario: "dani", area: casa, nivel: "leer", motivo: "x" }), falla("no_existe"), "una cuenta ajena no sabe que existe");
  // una miembra con nivel de datos tampoco invita
  const inv = await invitarACasa("dani", "datos");
  await aceptar(dani, inv.invitacion);
  await assert.rejects(correr(dani, "nucleo.invitar_a_area", { usuario: "caro", area: casa, nivel: "leer", motivo: "x" }), falla("sin_permiso"));
  await assert.rejects(correr(dani, "nucleo.invitar_a_espacio", { usuario: "caro", espacio: personal, rol: "administrador", motivo: "x" }), falla("sin_permiso"));
  await assert.rejects(correr(dani, "nucleo.cancelar_invitacion", { invitacion: randomUUID(), motivo: "x" }), falla("no_existe"));
  await correr(dani, "nucleo.salir_de_area", { area: casa });
  assert.deepEqual(await nombres(dani), []);
  // tope: 30 por hora, con las que ya hizo
  const hechas = (await sql("select count(*)::int as n from access_invites where invited_by = $1", [ana.userId]))[0].n;
  await sql("insert into access_invites (workspace_id, area_id, invited_by, invitee_username, role, level, expires_at) select $1, $2, $3, 'rel_' || g, 'member', 'read', now() + interval '1 day' from generate_series(1, $4) g", [personal, casa, ana.userId, 30 - hechas]);
  await assert.rejects(invitarACasa("caro", "leer"), falla("limite"));
  await sql("delete from access_invites where invitee_username like 'rel\\_%'");
  await sql("update access_invites set created_at = now() - interval '2 hours'");
});

test("invitar al espacio entero: rol y áreas; cancelar, rechazar, salirse y la propiedad del último dueño", async () => {
  const hogar = (await correr(ana, "nucleo.crear_espacio", { nombre: "Hogar" })).espacio;
  const cocina = (await correr(ana, "nucleo.crear_area", { espacio: hogar, nombre: "Cocina", motivo: "prueba" })).area;
  await correr(ana, "nucleo.crear_area", { espacio: hogar, nombre: "Jardín", motivo: "prueba" });
  await assert.rejects(correr(ana, "nucleo.invitar_a_espacio", { usuario: "caro", espacio: personal, rol: "administrador", motivo: "x" }), falla("invalido"), "el espacio personal no se comparte entero");
  await assert.rejects(correr(ana, "nucleo.invitar_a_espacio", { usuario: "caro", espacio: hogar, rol: "miembro", motivo: "x" }), falla("invalido"), "un miembro sin áreas no vería nada");
  await assert.rejects(correr(ana, "nucleo.invitar_a_espacio", { usuario: "caro", espacio: hogar, rol: "miembro", areas: [{ area: casa, nivel: "leer" }], motivo: "x" }), falla("invalido"), "un área de otro espacio");

  // rechazada: nadie queda agregado
  const a = await correr(ana, "nucleo.invitar_a_espacio", { usuario: "caro", espacio: hogar, rol: "miembro", areas: [{ area: cocina, nivel: "datos" }], motivo: "prueba" });
  assert.equal((await correr(caro, "nucleo.mis_invitaciones", {})).invitaciones[0].espacio, "Hogar");
  assert.equal((await correr(caro, "nucleo.responder_invitacion", { invitacion: a.invitacion, respuesta: "rechazar" })).estado, "rechazada");
  assert.deepEqual((await correr(caro, "nucleo.listar_espacios", {})).espacios.map((e: any) => e.nombre), ["Personal"]);
  await assert.rejects(aceptar(caro, a.invitacion), falla("no_existe"));

  // cancelada antes de contestar
  const b = await correr(ana, "nucleo.invitar_a_espacio", { usuario: "caro", espacio: hogar, rol: "miembro", areas: [{ area: cocina, nivel: "datos" }], motivo: "prueba" });
  await correr(ana, "nucleo.cancelar_invitacion", { invitacion: b.invitacion, motivo: "mejor no" });
  assert.deepEqual((await correr(caro, "nucleo.mis_invitaciones", {})).invitaciones, []);
  await assert.rejects(aceptar(caro, b.invitacion), falla("no_existe"));

  // aceptada: entra al espacio con su rol y solo con esa área
  const c = await correr(ana, "nucleo.invitar_a_espacio", { usuario: "caro", espacio: hogar, rol: "miembro", areas: [{ area: cocina, nivel: "datos" }], motivo: "prueba" });
  await aceptar(caro, c.invitacion);
  assert.deepEqual(await nombres(caro), ["Cocina"]);
  assert.ok((await correr(caro, "nucleo.listar_espacios", {})).espacios.some((e: any) => e.nombre === "Hogar" && e.rol === "miembro"));
  const quienes = await correr(ana, "nucleo.ver_acceso", { espacio: hogar });
  assert.deepEqual(quienes.personas.map((p: any) => [p.nombre_de_usuario, p.rol]), [["ana", "dueno"], ["caro", "miembro"]]);
  assert.deepEqual(quienes.personas[1].areas, [{ area: cocina, nivel: "datos" }]);

  // el dueño no se va sin dejar a otro: transfiere y ya puede salirse
  await assert.rejects(correr(ana, "nucleo.salir_de_espacio", { espacio: hogar }), falla("sin_permiso"));
  await assert.rejects(correr(caro, "nucleo.transferir_espacio", { espacio: hogar, usuario: caro.userId, motivo: "x" }), falla("sin_permiso"), "no es dueña");
  await assert.rejects(correr(ana, "nucleo.transferir_espacio", { espacio: hogar, usuario: dani.userId, motivo: "x" }), falla("invalido"), "dani no es miembro");
  await assert.rejects(correr(ana, "nucleo.transferir_espacio", { espacio: personal, usuario: caro.userId, motivo: "x" }), falla("invalido"), "el personal no se transfiere");
  await correr(ana, "nucleo.transferir_espacio", { espacio: hogar, usuario: caro.userId, motivo: "ella lo lleva" });
  assert.equal((await correr(caro, "nucleo.listar_espacios", {})).espacios.find((e: any) => e.nombre === "Hogar").rol, "dueno");
  assert.equal((await correr(ana, "nucleo.listar_espacios", {})).espacios.find((e: any) => e.nombre === "Hogar").rol, "administrador");
  await assert.rejects(correr(caro, "nucleo.salir_de_espacio", { espacio: hogar }), falla("sin_permiso"), "la nueva dueña tampoco se va sin transferir");
  await correr(ana, "nucleo.salir_de_espacio", { espacio: hogar });
  assert.deepEqual((await correr(caro, "nucleo.listar_miembros", { espacio: hogar })).miembros.map((m: any) => m.nombre_de_usuario), ["caro"]);

  // un invitado a una sola área solo puede cambiar de nivel o irse, no recibir más áreas ni un rol
  const jardin = (await correr(caro, "nucleo.crear_area", { espacio: hogar, nombre: "Terraza", motivo: "prueba" })).area;
  const d = await correr(caro, "nucleo.invitar_a_area", { usuario: "dani", area: cocina, nivel: "leer", motivo: "prueba" });
  await aceptar(dani, d.invitacion);
  assert.deepEqual(await nombres(dani), ["Cocina"]);
  assert.deepEqual((await correr(caro, "nucleo.listar_miembros", { espacio: hogar })).miembros.find((m: any) => m.nombre_de_usuario === "dani").invitado, true);
  await assert.rejects(correr(caro, "nucleo.cambiar_permiso", { espacio: hogar, usuario: dani.userId, areas: [{ area: jardin, nivel: "leer" }], motivo: "x" }), falla("invalido"));
  await assert.rejects(correr(caro, "nucleo.cambiar_permiso", { espacio: hogar, usuario: dani.userId, rol: "administrador", motivo: "x" }), falla("invalido"));
  assert.deepEqual((await correr(caro, "nucleo.ver_acceso", { espacio: hogar })).personas.find((p: any) => p.nombre_de_usuario === "dani").areas, [{ area: cocina, nivel: "leer" }]);
  await correr(dani, "nucleo.salir_de_area", { area: cocina });
  assert.deepEqual(await nombres(dani), []);
  await assert.rejects(correr(dani, "nucleo.salir_de_area", { area: cocina }), falla("no_existe"));
  await assert.rejects(correr(caro, "nucleo.salir_de_area", { area: cocina }), falla("invalido"), "quien administra no tiene concesión de la que salir");
});

test("mover un área a otro espacio conserva todo, respeta permisos y deja renglón; lo de Beto se queda donde está su acceso", async () => {
  const hogar = (await correr(ana, "nucleo.crear_espacio", { nombre: "Familia" })).espacio;
  const fuera = (await correr(caro, "nucleo.crear_espacio", { nombre: "Ajeno" })).espacio;
  const antes = {
    registros: (await correr(ana, "nucleo.leer_registros", { coleccion: lista, archivados: true })).registros.map((r: any) => [r.registro, r.version, r.datos]),
    libro: (await correr(ana, "nucleo.ver_libro", { area: casa, limite: 100 })).renglones.map((r: any) => r.renglon),
    colecciones: (await areasDe(ana)).find((a) => a.area === casa).colecciones.map((c: any) => c.clave),
    tablero: (await correr(ana, "nucleo.ver_tablero", { tablero })).definicion,
  };
  const llave = await correr(beto, "nucleo.crear_llave", { nombre: "casa", areas: [{ area: casa, nivel: "datos" }] });
  const agente: Actor = { userId: beto.userId, keyId: llave.llave };
  const widget = await correr(ana, "nucleo.crear_widget", { tablero, bloque: "super" });

  await assert.rejects(correr(ana, "nucleo.mover_area", { area: casa, espacio: fuera, motivo: "x" }), falla("sin_permiso"), "no administra el destino");
  await assert.rejects(correr(beto, "nucleo.mover_area", { area: casa, espacio: hogar, motivo: "x" }), falla("sin_permiso"));
  await assert.rejects(correr(ana, "nucleo.mover_area", { area: casa, espacio: personal, motivo: "x" }), falla("invalido"), "ya está ahí");
  await assert.rejects(correr(caro, "nucleo.mover_area", { area: casa, espacio: fuera, motivo: "x" }), falla("no_existe"));
  assert.equal((await areasDe(ana)).find((a) => a.area === casa).espacio_id, personal, "nada se movió");

  const hecho = await correr(ana, "nucleo.mover_area", { area: casa, espacio: hogar, motivo: "Casa va con la familia" });
  const nueva = (await areasDe(ana)).find((a) => a.area === casa);
  assert.deepEqual([nueva.espacio, nueva.personal, nueva.nivel], ["Familia", false, "definicion"]);
  assert.deepEqual((await correr(ana, "nucleo.leer_registros", { coleccion: lista, archivados: true })).registros.map((r: any) => [r.registro, r.version, r.datos]), antes.registros);
  assert.deepEqual((await areasDe(ana)).find((a) => a.area === casa).colecciones.map((c: any) => c.clave), antes.colecciones);
  assert.deepEqual((await correr(ana, "nucleo.ver_tablero", { tablero })).definicion, antes.tablero);
  const despues = (await correr(ana, "nucleo.ver_libro", { area: casa, limite: 100 })).renglones;
  assert.deepEqual(despues.slice(1).map((r: any) => r.renglon), antes.libro, "el historial entero sigue ahí");
  assert.deepEqual([despues[0].renglon, despues[0].accion, despues[0].motivo, despues[0].autor.persona], [hecho.renglon, "move", "Casa va con la familia", "Ana"]);
  const quedan = await sql("select (select count(*)::int from records where area_id = $1 and workspace_id <> $2) as r, (select count(*)::int from collections where area_id = $1 and workspace_id <> $2) as c, (select count(*)::int from ledger where area_id = $1 and workspace_id <> $2) as l", [casa, hogar]);
  assert.deepEqual(quedan[0], { r: 0, c: 0, l: 0 });
  // el renglón del espacio de origen lo ven quienes lo administran
  assert.equal((await sql("select count(*)::int as n from ledger where workspace_id = $1 and action = 'move_out'", [personal]))[0].n, 1);

  // Beto conserva su acceso (como invitado del espacio nuevo) y su llave; el widget de Ana también
  assert.deepEqual((await areasDe(beto)).map((a) => [a.nombre, a.espacio, a.nivel]), [["Casa", "Familia", "datos"]]);
  assert.equal((await correr(agente, "nucleo.leer_registros", { coleccion: lista })).registros.length, 2);
  assert.ok(await findWidgetByToken(pool, widget.token));
  await correr(beto, "nucleo.crear_registro", { coleccion: lista, datos: { cosa: "Café" }, motivo: "tras la mudanza" });
  assert.equal((await sql("select count(*)::int as n from memberships where user_id = $1 and workspace_id = $2", [beto.userId, personal]))[0].n, 0, "ya no es invitado del espacio de origen");
  assert.equal((await sql("select count(*)::int as n from memberships where user_id = $1 and workspace_id = $2 and guest", [beto.userId, hogar]))[0].n, 1);

  // el área sigue siendo de Ana: la puede devolver a su espacio personal
  await correr(ana, "nucleo.mover_area", { area: casa, espacio: personal, motivo: "me arrepentí" });
  assert.equal((await areasDe(beto))[0].espacio, "Personal de Ana");
  assert.equal((await correr(agente, "nucleo.leer_registros", { coleccion: lista })).registros.length, 3);
});

test("quien no administra no ve invitaciones ajenas; la lista de una cuenta ajena no revela nada", async () => {
  await assert.rejects(correr(caro, "nucleo.ver_acceso", { area: casa }), falla("no_existe"));
  await assert.rejects(correr(caro, "nucleo.ver_acceso", { espacio: personal }), falla("no_existe"));
  await assert.rejects(correr(ana, "nucleo.ver_acceso", { espacio: personal, area: casa }), falla("invalido"));
  await assert.rejects(correr(ana, "nucleo.ver_acceso", {}), falla("invalido"));
  const x = await invitarACasa("caro", "leer");
  await assert.rejects(correr(beto, "nucleo.cancelar_invitacion", { invitacion: x.invitacion, motivo: "x" }), falla("no_existe"));
  await assert.rejects(correr(caro, "nucleo.cancelar_invitacion", { invitacion: x.invitacion, motivo: "x" }), falla("no_existe"), "quien recibe no la cancela");
  await correr(ana, "nucleo.cancelar_invitacion", { invitacion: x.invitacion, motivo: "ya no" });
  // las acciones de agentes: ninguna de estas se ofrece
  const llave = await correr(ana, "nucleo.crear_llave", { nombre: "todo", areas: [{ area: casa, nivel: "definicion" }] });
  for (const id of ["nucleo.invitar_a_area", "nucleo.mis_invitaciones", "nucleo.responder_invitacion", "nucleo.ver_acceso", "nucleo.mover_area", "nucleo.salir_de_area", "nucleo.transferir_espacio", "nucleo.cancelar_invitacion"]) {
    await assert.rejects(correr({ userId: ana.userId, keyId: llave.llave }, id, registro.get(id)!.ejemplo({ espacio: personal, area: casa, coleccion: lista, registro: randomUUID(), version: 1, renglon: randomUUID(), lote: randomUUID(), tablero, invitacion: randomUUID() })), falla("sin_permiso"), id);
  }
});
