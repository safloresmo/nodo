import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { espacios } from "../src/espacios.ts";
import { acciones } from "../src/index.ts";

const registro = createRegistry(acciones);

let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() }; // dueña de Casa
const beto: Actor = { userId: randomUUID() }; // miembro con lectura en Cocina
const caro: Actor = { userId: randomUUID() }; // ajena
const dani: Actor = { userId: randomUUID() }; // administradora
const eli: Actor = { userId: randomUUID() }; // miembro que se va
let casa = "";
let cocina = "";
let finanzas = "";

const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor | null, id: string, entrada: unknown) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const nombresDeAreas = async (actor: Actor) => (await correr(actor, "nucleo.listar_areas", {})).areas.map((a: { nombre: string }) => a.nombre).sort();
const invitar = (extra: object = {}) =>
  correr(ana, "nucleo.invitar", { espacio: casa, rol: "miembro", areas: [{ area: cocina, nivel: "leer" }], motivo: "prueba", ...extra });
const sql = async <T = any>(texto: string, params: unknown[] = []): Promise<T[]> => {
  const admin = await base.admin();
  try {
    return (await admin.query(texto, params)).rows;
  } finally {
    await admin.end();
  }
};
const unirse = async (actor: Actor, extra: object = {}) => {
  const { token } = await invitar(extra);
  await correr(actor, "nucleo.aceptar_invitacion", { token });
};

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  await withActor(pool, null, async (tx) => {
    for (const [actor, nombre] of [[ana, "ana"], [beto, "beto"], [caro, "caro"], [dani, "dani"], [eli, "eli"]] as const) {
      await tx.query("select app.register_user($1, $2, $2)", [actor.userId, nombre]);
    }
  });
  casa = (await correr(ana, "nucleo.crear_espacio", { nombre: "Casa" })).espacio;
  await withActor(pool, ana, async (tx) => {
    cocina = (await tx.query("insert into areas (workspace_id, module, name) values ($1, 'libre', 'Cocina') returning id", [casa])).rows[0].id;
    finanzas = (await tx.query("insert into areas (workspace_id, module, name) values ($1, 'libre', 'Finanzas') returning id", [casa])).rows[0].id;
  });
});

after(async () => {
  await pool?.end();
  await base?.stop();
});

test("recorrido: ana invita a beto a una sola área, beto entra y solo ve esa", async () => {
  const espaciosAna = (await correr(ana, "nucleo.listar_espacios", {})).espacios;
  assert.deepEqual(espaciosAna.map((e: any) => [e.nombre, e.tipo, e.rol]).sort(), [["Casa", "compartido", "dueno"], ["Personal", "personal", "dueno"]]);

  const invitacion = await invitar({ correo: "beto@ejemplo.test", dias: 3 });
  assert.ok(invitacion.token.length >= 43);
  const pendientes = (await correr(ana, "nucleo.listar_invitaciones", { espacio: casa })).invitaciones;
  assert.equal(pendientes[0].estado, "pendiente");
  assert.deepEqual(pendientes[0].areas, [{ area: cocina, nivel: "leer" }]);
  assert.equal(JSON.stringify(pendientes).includes(invitacion.token), false);

  assert.deepEqual(await nombresDeAreas(beto), []);
  const entro = await correr(beto, "nucleo.aceptar_invitacion", { token: invitacion.token });
  assert.deepEqual([entro.espacio, entro.nombre, entro.rol], [casa, "Casa", "miembro"]);
  assert.deepEqual(await nombresDeAreas(beto), ["Cocina"]);
  assert.deepEqual((await correr(ana, "nucleo.listar_invitaciones", { espacio: casa })).invitaciones, []);

  const misEspacios = (await correr(beto, "nucleo.listar_espacios", {})).espacios;
  assert.ok(misEspacios.some((e: any) => e.nombre === "Casa" && e.rol === "miembro"));

  // lo que no puede quien solo es miembro
  await assert.rejects(correr(beto, "nucleo.invitar", { espacio: casa, rol: "miembro", areas: [{ area: cocina, nivel: "leer" }], motivo: "x" }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "nucleo.cambiar_permiso", { espacio: casa, usuario: beto.userId, areas: [{ area: finanzas, nivel: "definicion" }], motivo: "x" }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "nucleo.listar_invitaciones", { espacio: casa }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "nucleo.quitar_miembro", { espacio: casa, usuario: ana.userId, motivo: "x" }), falla("sin_permiso"));

  // los miembros se ven entre sí, pero las concesiones solo las ve quien administra
  const paraBeto = (await correr(beto, "nucleo.listar_miembros", { espacio: casa })).miembros;
  assert.deepEqual(paraBeto.map((m: any) => m.nombre_de_usuario).sort(), ["ana", "beto"]);
  assert.ok(paraBeto.every((m: any) => m.areas === undefined));
  const paraAna = (await correr(ana, "nucleo.listar_miembros", { espacio: casa })).miembros;
  assert.deepEqual(paraAna.find((m: any) => m.nombre_de_usuario === "beto").areas, [{ area: cocina, nivel: "leer" }]);
  assert.equal(paraAna.find((m: any) => m.nombre_de_usuario === "ana").rol, "dueno");
});

test("un token usado, revocado, caducado o inventado da siempre no_existe, y no sirve dos veces", async () => {
  const usado = await invitar();
  await correr(caro, "nucleo.aceptar_invitacion", { token: usado.token });
  await assert.rejects(correr(dani, "nucleo.aceptar_invitacion", { token: usado.token }), falla("no_existe"));
  await assert.rejects(correr(caro, "nucleo.aceptar_invitacion", { token: usado.token }), falla("no_existe"), "ni siquiera quien ya entró");
  await correr(ana, "nucleo.quitar_miembro", { espacio: casa, usuario: caro.userId, motivo: "limpio la prueba" });

  const revocado = await invitar();
  await correr(ana, "nucleo.revocar_invitacion", { invitacion: revocado.invitacion, motivo: "me equivoqué" });
  await assert.rejects(correr(dani, "nucleo.aceptar_invitacion", { token: revocado.token }), falla("no_existe"));
  await assert.rejects(correr(ana, "nucleo.revocar_invitacion", { invitacion: revocado.invitacion, motivo: "otra vez" }), falla("no_existe"));

  const caducado = await invitar();
  await sql("update invitations set expires_at = now() - interval '1 minute' where id = $1", [caducado.invitacion]);
  const lista = (await correr(ana, "nucleo.listar_invitaciones", { espacio: casa })).invitaciones;
  assert.equal(lista.find((i: any) => i.invitacion === caducado.invitacion).estado, "caducada");
  await assert.rejects(correr(dani, "nucleo.aceptar_invitacion", { token: caducado.token }), falla("no_existe"));

  await assert.rejects(correr(dani, "nucleo.aceptar_invitacion", { token: "token-inventado-que-no-existe" }), falla("no_existe"));
  await assert.rejects(correr(beto, "nucleo.aceptar_invitacion", { token: (await invitar()).token }), falla("repetido"), "quien ya es miembro no entra otra vez");
});

test("el token en claro no queda en ninguna columna de invitations ni en el libro", async () => {
  const { token, invitacion } = await invitar({ correo: "x@ejemplo.test" });
  await correr(ana, "nucleo.revocar_invitacion", { invitacion, motivo: "solo para la prueba" });
  const texto = [...(await sql("select i::text as t from invitations i")), ...(await sql("select l::text as t from ledger l"))].map((r) => r.t).join("\n");
  assert.equal(texto.includes(token), false);
  assert.equal((await sql("select l::text as t from ledger l")).some((r) => r.t.includes(hash(token))), false, "ni su hash en el libro");
  assert.equal((await sql("select count(*)::int as n from invitations where token_hash = $1", [hash(token)]))[0]?.n, 1);
});

test("una cuenta ajena no ve invitaciones ni miembros de un espacio que no es suyo", async () => {
  const { invitacion } = await invitar();
  for (const [id, entrada] of [
    ["nucleo.listar_invitaciones", { espacio: casa }],
    ["nucleo.listar_miembros", { espacio: casa }],
    ["nucleo.invitar", { espacio: casa, rol: "miembro", areas: [{ area: cocina, nivel: "leer" }], motivo: "x" }],
    ["nucleo.revocar_invitacion", { invitacion, motivo: "x" }],
    ["nucleo.cambiar_permiso", { espacio: casa, usuario: beto.userId, rol: "administrador", motivo: "x" }],
    ["nucleo.quitar_miembro", { espacio: casa, usuario: beto.userId, motivo: "x" }],
  ] as const) {
    await assert.rejects(correr(caro, id, entrada), falla("no_existe"), id);
  }
  await assert.rejects(correr(caro, "nucleo.salir_de_espacio", { espacio: casa }), falla("no_existe"));
});

test("una administradora puede invitar, pero no toca al dueño ni crea invitaciones de dueño", async () => {
  await unirse(dani, { rol: "administrador", areas: undefined });
  assert.deepEqual(await nombresDeAreas(dani), ["Cocina", "Finanzas"], "una administradora ve todas las áreas");
  const suya = await correr(dani, "nucleo.invitar", { espacio: casa, rol: "miembro", areas: [{ area: finanzas, nivel: "datos" }], motivo: "ayudo" });
  assert.ok(suya.token);

  await assert.rejects(correr(dani, "nucleo.cambiar_permiso", { espacio: casa, usuario: ana.userId, rol: "miembro", motivo: "x" }), falla("sin_permiso"));
  await assert.rejects(correr(dani, "nucleo.quitar_miembro", { espacio: casa, usuario: ana.userId, motivo: "x" }), falla("sin_permiso"));
  await assert.rejects(correr(dani, "nucleo.invitar", { espacio: casa, rol: "dueno", motivo: "x" }), falla("invalido"));
  await assert.rejects(correr(dani, "nucleo.invitar", { espacio: casa, rol: "owner", motivo: "x" }), falla("invalido"));
  await assert.rejects(sql("insert into invitations (workspace_id, invited_by, role, token_hash, expires_at) values ($1, $2, 'owner', 'h', now())", [casa, ana.userId]), (e: any) => e.code === "23514");
  await assert.rejects(correr(ana, "nucleo.salir_de_espacio", { espacio: casa }), falla("sin_permiso"), "el dueño no se va");
  assert.ok((await correr(ana, "nucleo.listar_miembros", { espacio: casa })).miembros.some((m: any) => m.rol === "dueno"));
});

test("las invitaciones se rechazan si no dejan ver nada o apuntan a un área de otro espacio", async () => {
  await assert.rejects(invitar({ areas: undefined }), falla("invalido"));
  await assert.rejects(invitar({ areas: [] }), falla("invalido"));
  await assert.rejects(invitar({ rol: "administrador" }), falla("invalido"), "un administrador no lleva áreas");
  await assert.rejects(invitar({ areas: [{ area: cocina, nivel: "leer" }, { area: cocina, nivel: "datos" }] }), falla("invalido"));
  await assert.rejects(invitar({ dias: 31 }), falla("invalido"));
  const ajena = await withActor(pool, ana, async (tx) => {
    const personal = (await tx.query("select id from workspaces where kind = 'personal'")).rows[0].id;
    return (await tx.query("insert into areas (workspace_id, module, name) values ($1, 'libre', 'Mía') returning id", [personal])).rows[0].id as string;
  });
  await assert.rejects(invitar({ areas: [{ area: ajena, nivel: "leer" }] }), falla("invalido"));
  await assert.rejects(invitar({ areas: [{ area: randomUUID(), nivel: "leer" }] }), falla("invalido"));
});

test("al aceptar, las áreas que ya no sirven se ignoran y las de otro espacio nunca entran", async () => {
  const archivada = await withActor(pool, ana, async (tx) => (await tx.query("insert into areas (workspace_id, module, name) values ($1, 'libre', 'Vieja') returning id", [casa])).rows[0].id as string);
  const { token, invitacion } = await invitar({ areas: [{ area: archivada, nivel: "leer" }, { area: cocina, nivel: "datos" }] });
  await sql("update areas set archived = true where id = $1", [archivada]);
  // una invitación alterada con un área de otro espacio: la función la cruza con el espacio de la invitación
  const ajena = (await sql("select a.id from areas a join workspaces w on w.id = a.workspace_id where w.kind = 'personal' limit 1"))[0].id;
  await sql("update invitations set grants = grants || $2::jsonb where id = $1", [invitacion, JSON.stringify([{ area: ajena, level: "read" }])]);

  await correr(eli, "nucleo.aceptar_invitacion", { token });
  const concesiones = await sql("select area_id, level from area_grants where user_id = $1", [eli.userId]);
  assert.deepEqual(concesiones.map((c) => [c.area_id, c.level]), [[cocina, "write"]]);
  await correr(ana, "nucleo.quitar_miembro", { espacio: casa, usuario: eli.userId, motivo: "limpio la prueba" });
});

test("cambiar un permiso y quitar a un miembro dejan renglón con quién y por qué", async () => {
  const cambio = await correr(ana, "nucleo.cambiar_permiso", {
    espacio: casa, usuario: beto.userId, areas: [{ area: finanzas, nivel: "datos" }, { area: cocina, nivel: null }], motivo: "ahora lleva las cuentas",
  });
  assert.deepEqual(cambio.areas, [{ area: finanzas, nivel: "datos" }]);
  assert.deepEqual(await nombresDeAreas(beto), ["Finanzas"]);
  const ascenso = await correr(ana, "nucleo.cambiar_permiso", { espacio: casa, usuario: beto.userId, rol: "administrador", motivo: "me releva" });
  assert.equal(ascenso.rol, "administrador");
  await correr(ana, "nucleo.cambiar_permiso", { espacio: casa, usuario: beto.userId, rol: "miembro", motivo: "ya no" });
  await assert.rejects(correr(ana, "nucleo.cambiar_permiso", { espacio: casa, usuario: beto.userId, motivo: "nada" }), falla("invalido"));
  await assert.rejects(correr(ana, "nucleo.cambiar_permiso", { espacio: casa, usuario: caro.userId, rol: "miembro", motivo: "x" }), falla("no_existe"));

  const renglon = (await sql("select * from ledger where id = $1", [cambio.renglon]))[0];
  assert.equal(renglon.actor_user_id, ana.userId);
  assert.equal(renglon.reason, "ahora lleva las cuentas");
  assert.equal(renglon.target_id, beto.userId);
  assert.equal(renglon.before.grants[0].area, cocina);
  assert.equal(renglon.after.grants[0].area, finanzas);

  const quitado = await correr(ana, "nucleo.quitar_miembro", { espacio: casa, usuario: beto.userId, motivo: "se mudó" });
  const fila = (await sql("select * from ledger where id = $1", [quitado.renglon]))[0];
  assert.deepEqual([fila.actor_user_id, fila.reason, fila.action, fila.target_id], [ana.userId, "se mudó", "remove_member", beto.userId]);
  assert.deepEqual(await nombresDeAreas(beto), []);
  assert.equal((await sql("select count(*)::int as n from area_grants where user_id = $1 and workspace_id = $2", [beto.userId, casa]))[0].n, 0);
  assert.equal((await sql("select count(*)::int as n from memberships where user_id = $1 and workspace_id = $2", [beto.userId, casa]))[0].n, 0);
  await assert.rejects(correr(ana, "nucleo.quitar_miembro", { espacio: casa, usuario: ana.userId, motivo: "x" }), falla("sin_permiso"));
  await assert.rejects(correr(beto, "nucleo.salir_de_espacio", { espacio: casa }), falla("no_existe"));
});

test("quien acepta deja renglón, y un miembro puede salirse por su cuenta", async () => {
  await unirse(eli);
  const salio = await correr(eli, "nucleo.salir_de_espacio", { espacio: casa });
  assert.equal(salio.espacio, casa);
  assert.deepEqual(await nombresDeAreas(eli), []);
  assert.equal((await sql("select count(*)::int as n from area_grants where user_id = $1", [eli.userId]))[0].n, 0);
  const libro = await sql("select action, actor_user_id, reason from ledger where target_id = $1 order by id", [eli.userId]);
  assert.ok(libro.some((l) => l.action === "leave" && l.actor_user_id === eli.userId));
  const aceptaciones = await sql("select actor_user_id, reason from ledger where action = 'accept' and actor_user_id = $1", [eli.userId]);
  assert.ok(aceptaciones.length >= 1);
  assert.equal(aceptaciones[0].reason, "invitación aceptada");
});

test("sin sesión no se acepta nada, y toda entrada de más se rechaza", async () => {
  await assert.rejects(correr(null, "nucleo.aceptar_invitacion", { token: "abcdefghijklmnop" }), falla("sin_sesion"));
  await assert.rejects(correr(ana, "nucleo.crear_espacio", { nombre: "  " }), falla("invalido"));
  await assert.rejects(correr(ana, "nucleo.crear_espacio", { nombre: "X", dueno: caro.userId }), falla("invalido"));
});

test("cada acción de espacios declara su alcance y su ejemplo pasa su propia entrada", () => {
  const ids = { espacio: randomUUID(), area: randomUUID(), coleccion: randomUUID(), registro: randomUUID(), version: 1, renglon: randomUUID(), lote: randomUUID(), tablero: randomUUID(), invitacion: randomUUID() };
  assert.deepEqual(espacios.filter((a) => !a.area && !a.espacio).map((a) => a.id).sort(), ["nucleo.aceptar_invitacion", "nucleo.crear_espacio", "nucleo.listar_espacios", "nucleo.salir_de_espacio"]);
  for (const a of espacios) assert.ok(a.entrada.safeParse(a.ejemplo(ids)).success, a.id);
  for (const a of espacios.filter((x) => x.permiso === "definicion")) assert.ok(JSON.stringify(a.entrada.safeParse({}).error).includes("motivo") || a.id === "nucleo.listar_invitaciones", a.id);
});
