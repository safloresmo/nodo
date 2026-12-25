import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

// Lo que la casa mide por su cuenta: se guarda lo último, el cuarto se busca por nombre y una llave de Casa no escribe en otra área.

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const ana: Actor = { userId: randomUUID() };
let area = "";
let otra = "";
let llave: Actor;
const m = { motivo: "prueba" };
const falla = (code: string) => (e: unknown) => e instanceof DomainError && e.code === code;
const correr = (actor: Actor, id: string, entrada: object) => runAction(pool, registro, actor, id, entrada) as Promise<any>;
const anotar = (e: object, actor = ana) => correr(actor, "casa.anotar_lectura", { area, ...m, ...e });
const hoy = new Date().toISOString().slice(0, 10);

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
  const espacio = await withActor(pool, null, async (tx) => (await tx.query("select app.register_user($1, 'ana', 'Ana') as ws", [ana.userId])).rows[0].ws as string);
  area = (await correr(ana, "casa.crear_casa", { espacio, ...m })).area;
  otra = (await correr(ana, "casa.crear_casa", { espacio, ...m })).area;
  llave = await withActor(pool, ana, async (tx) => {
    const k = (await tx.query("insert into agent_keys (user_id, name, kind, token_hash, prefix) values ($1, 'ha', 'llave', $2, 'nodo_xxxxx') returning id", [ana.userId, randomUUID()])).rows[0].id;
    await tx.query("insert into key_grants (key_id, area_id, workspace_id, level) values ($1, $2, $3, 'write')", [k, area, espacio]);
    return { userId: ana.userId, keyId: k as string };
  });
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

test("la temperatura de un cuarto se guarda por nombre y la última reemplaza a la anterior", async () => {
  const r = await anotar({ tipo: "temperatura", cuarto: "recamara", valor: 21.5 }, llave);
  assert.deepEqual([r.guardada, r.cuarto, r.unidad], [true, "Recámara", "°C"]);
  await anotar({ tipo: "humedad", cuarto: "Recámara", valor: 48 }, llave);
  await anotar({ tipo: "temperatura", cuarto: "Recámara", valor: 23, momento: new Date(Date.now() + 1000).toISOString() }, llave);
  const vista = await correr(ana, "casa.ver_cuartos", { area });
  const c = vista.cuartos.find((x: any) => x.nombre === "Recámara");
  assert.equal(c.lecturas.temperatura.valor, 23);
  assert.equal(c.lecturas.humedad.valor, 48);
  const { rows } = await withActor(pool, ana, (tx) => tx.query("select count(*)::int as n from records r join collections c on c.id = r.collection_id where c.area_id = $1 and c.key = 'lecturas' and not r.archived", [area]));
  assert.equal(rows[0].n, 2, "una por cuarto y tipo");
  const vieja = await anotar({ tipo: "temperatura", cuarto: "Recámara", valor: 5, momento: "2020-01-01T00:00:00Z" }, llave);
  assert.equal(vieja.guardada, false, "una lectura más vieja se ignora");
});

test("energía y solar suman por día en el mes y sin cuarto valen para toda la casa", async () => {
  await anotar({ tipo: "energia", valor: 5 });
  await anotar({ tipo: "energia", valor: 7.5 });
  await anotar({ tipo: "solar", valor: 3 });
  const vista = await correr(ana, "casa.ver_cuartos", { area });
  assert.deepEqual(vista.energia_mes, { mes: hoy.slice(0, 7), kwh: 7.5, dias: 1 }, "el último del día gana");
  assert.equal(vista.solar_mes.kwh, 3);
});

test("se rechaza lo que no es una lectura de la casa", async () => {
  await assert.rejects(anotar({ tipo: "temperatura", valor: 20 }), falla("invalido"));
  await assert.rejects(anotar({ tipo: "temperatura", cuarto: "Azotea", valor: 20 }), (e: any) => falla("invalido")(e) && /Cocina, Baño/.test(e.message));
  await assert.rejects(anotar({ tipo: "humedad", cuarto: "Sala", valor: 140 }), falla("invalido"));
  await assert.rejects(anotar({ tipo: "temperatura", cuarto: "Sala", valor: 20, unidad: "kWh" }), falla("invalido"));
  await assert.rejects(anotar({ tipo: "energia", valor: -1 }), falla("invalido"));
  await assert.rejects(anotar({ tipo: "temperatura", cuarto: "Sala", valor: 20, momento: "2999-01-01T00:00:00Z" }), falla("invalido"));
  await assert.rejects(anotar({ tipo: "temperatura", cuarto: "Sala", valor: 20, otro: 1 }));
});

test("una llave de Casa con datos no escribe en otra área ni define cuartos", async () => {
  await assert.rejects(correr(llave, "casa.anotar_lectura", { area: otra, tipo: "energia", valor: 1, ...m }));
  await assert.rejects(correr(llave, "casa.definir_cuartos", { area, cuartos: [{ nombre: "Sala" }], ...m }));
});
