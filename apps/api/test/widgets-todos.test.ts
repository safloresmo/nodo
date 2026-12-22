import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { acciones as accionesAuto } from "@nodo/auto";
import { acciones as accionesCasa } from "@nodo/casa";
import { type Pool, createPool } from "@nodo/db";
import { type Base, startDatabase } from "@nodo/db/testing";
import { acciones as accionesDeseados } from "@nodo/deseados";
import { acciones as accionesFinanzas } from "@nodo/finanzas";
import { acciones as accionesImpuestos } from "@nodo/impuestos";
import { acciones } from "@nodo/nucleo";
import { createRegistry } from "@nodo/plugin-sdk";
import { acciones as accionesProyectos } from "@nodo/proyectos";
import { acciones as accionesSalud } from "@nodo/salud";
import { acciones as accionesTrabajo } from "@nodo/trabajo";
import type { Hono } from "hono";
import type pg from "pg";
import { createApp } from "../src/app.ts";
import { INVITATION_HEADER, authPool, createAuth, migrateAuth } from "../src/auth.ts";

// Un widget por cada bloque de los tableros de muestra de todos los módulos: ninguno debe dar error ni salir sin sentido.
const ORIGEN = "http://localhost:3000";
const INVITACION = "codigo-de-prueba";

let base: Base;
let appDb: Pool;
let authDb: pg.Pool;
let app: Hono;
let cookie = "";

async function pedir(path: string, body?: unknown) {
  const res = await app.request(ORIGEN + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(cookie ? { cookie } : {}), origin: ORIGEN, [INVITATION_HEADER]: INVITACION },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const texto = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(texto);
  } catch {}
  return { status: res.status, json, texto, cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
}
const ana = async (accion: string, body: unknown = {}) => (await pedir(`/api/v1/acciones/${accion}`, body)).json;

before(async () => {
  base = await startDatabase();
  await migrateAuth(base.adminUrl);
  appDb = createPool(base.appUrl, 6);
  authDb = authPool(base.authUrl);
  const auth = createAuth({ authDb, appDb, baseURL: ORIGEN, secret: randomBytes(32).toString("hex"), invitation: INVITACION, rateLimit: false });
  const registry = createRegistry([...acciones, ...accionesFinanzas, ...accionesSalud, ...accionesCasa, ...accionesTrabajo, ...accionesProyectos, ...accionesDeseados, ...accionesImpuestos, ...accionesAuto]);
  app = createApp({ pool: appDb, auth, registry, origin: ORIGEN, maxPerMinute: 100000 });
  const r = await pedir("/api/auth/sign-up/email", { email: "ana@ejemplo.test", password: "una-clave-larga-de-prueba", name: "ana", username: "ana" });
  assert.equal(r.status, 200);
  cookie = r.cookie;
});

after(async () => {
  await appDb?.end();
  await authDb?.end();
  await base?.stop();
});

test("cada bloque de los tableros de muestra da un widget que se lee: sin error, sin «No disponible» y sin dinero en centavos", async () => {
  const espacio = (await ana("nucleo.listar_espacios")).espacios[0].espacio;
  const crear = ["auto", "casa", "deseados", "finanzas", "impuestos", "proyectos", "salud", "trabajo"];
  let bloques = 0;
  for (const modulo of crear) {
    const hecha = await ana(`${modulo}.crear_${modulo}`, { espacio, motivo: "prueba", ...(modulo === "trabajo" ? { partes: ["turnos", "nomina", "tareas"] } : {}) });
    assert.ok(hecha.area, `${modulo}: ${JSON.stringify(hecha)}`);
    for (const t of (await ana("nucleo.listar_tableros", { area: hecha.area })).tableros) {
      // los bloques que la persona ve son los del tablero que da el módulo, no siempre los guardados
      const def = (await ana(`${modulo}.ver_tablero_${modulo}`, { tablero: t.tablero })).definicion;
      for (const b of def.bloques as { id: string }[]) {
        const w = await ana("nucleo.crear_widget", { tablero: t.tablero, bloque: b.id });
        const que = `${modulo} / ${t.nombre} / ${b.id}`;
        assert.ok(w.token, `${que}: ${JSON.stringify(w)}`);
        for (const ext of ["json", "txt", "ics"]) {
          const r = await pedir(`/w/${w.token}.${ext}`);
          if (ext === "ics") {
            assert.ok([200, 400].includes(r.status), `${que} .ics: ${r.status}`);
            continue;
          }
          assert.equal(r.status, 200, `${que} .${ext}`);
          const vista = ext === "json" ? r.json : null;
          if (vista) {
            assert.equal(vista.estado, "ok", `${que}: ${vista.principal}`);
            // el servidor marca lo de Salud para que la pantalla de bloqueo lo oculte
            assert.equal(vista.sensible, modulo === "salud", que);
          }
          assert.doesNotMatch(r.texto, /No disponible|undefined|NaN|\[object/, que);
          // dinero sin formato: millares con coma y sin signo de pesos delante
          assert.doesNotMatch(r.texto, /(?<![$\d,.])\d{1,3}(,\d{3})+(?![\d,])(?!\.\d\d)/, `${que}: ${r.texto}`);
        }
        bloques++;
      }
    }
  }
  assert.ok(bloques > 40, `solo ${bloques} bloques`);
});
