import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { type Actor, type Pool, createPool, withActor } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { createRegistry, runAction } from "@nodo/plugin-sdk";
import { acciones } from "../src/index.ts";

const registro = createRegistry(acciones);
let base: Base;
let pool: Pool;
const yo: Actor = { userId: randomUUID() };

before(async () => {
  base = await startDatabase();
  pool = createPool(base.appUrl, 4);
});
after(async () => {
  await pool?.end();
  await base?.stop();
});

// La prueba que manda de la fase 1: «créame una lista del súper», solo con acciones.
test("una cuenta nueva arma su lista del súper sin tocar código", async () => {
  const correr = (id: string, entrada: unknown) => runAction(pool, registro, yo, id, entrada) as Promise<any>;

  // lo único que no es una acción: el alta de la cuenta, que hace el registro
  await withActor(pool, null, (tx) => tx.query("select app.register_user($1, 'lupe', 'Lupe')", [yo.userId]));
  const { espacios } = await correr("nucleo.listar_espacios", {});
  assert.equal(espacios.length, 1);
  const espacio: string = espacios[0].espacio;

  const casa = await correr("nucleo.crear_area", { espacio, nombre: "Casa", motivo: "mi casa" });
  const coleccion = await correr("nucleo.crear_coleccion", {
    area: casa.area,
    clave: "super",
    nombre: "súper",
    campos: { cosa: { tipo: "texto", requerido: true, etiqueta: "Cosa" }, comprado: { tipo: "booleano", etiqueta: "Comprado" } },
    motivo: "lista del súper",
  });
  for (const cosa of ["leche", "huevos", "tortillas"]) {
    await correr("nucleo.crear_registro", { coleccion: coleccion.coleccion, datos: { cosa, comprado: false }, motivo: "a la lista" });
  }
  const tablero = await correr("nucleo.crear_tablero", {
    area: casa.area,
    nombre: "Casa",
    definicion: { bloques: [{ id: "super", tipo: "lista", opciones: { titulo: "Súper", coleccion: coleccion.coleccion, campos: ["cosa", "comprado"], limite: 20 } }] },
    motivo: "que se vea la lista",
  });

  const visto = await correr("nucleo.ver_tablero", { tablero: tablero.tablero });
  assert.equal(visto.definicion.bloques[0].tipo, "lista");
  assert.equal(visto.definicion.bloques[0].opciones.coleccion, coleccion.coleccion);
  assert.equal(visto.datos.super.estado, "ok");
  assert.equal(visto.datos.super.total, 3);
  assert.deepEqual(visto.datos.super.filas.map((f: any) => f.valores.cosa).sort(), ["huevos", "leche", "tortillas"]);
  assert.ok(visto.datos.super.filas.every((f: any) => f.valores.comprado === false));

  const { registros } = await correr("nucleo.leer_registros", { coleccion: coleccion.coleccion });
  assert.deepEqual(registros.map((r: any) => r.datos.cosa).sort(), ["huevos", "leche", "tortillas"]);
});
