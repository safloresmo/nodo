import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { type ConnectorDef, createConnectorRegistry, defineConnector } from "../src/index.ts";

const base = (id: string): ConnectorDef => defineConnector({ id, nombre: "Báscula", descripcion: "Pesos de una báscula", autorizacion: "oauth", credencial: { tipo: "oauth2" }, oauth2: { autorizar: "https://cuenta.bascula.test/autorizar", token: "https://api.bascula.test/token" }, configurarAplicacion: ["Registra la aplicación"], escribe: { modulo: "salud", colecciones: ["pesos"] } });

test("el registro de conectores acepta ids válidos y rechaza repetidos o mal escritos", () => {
  assert.equal(createConnectorRegistry([base("withings"), base("hevy")]).size, 2);
  assert.equal(createConnectorRegistry([]).size, 0);
  assert.throws(() => createConnectorRegistry([base("hevy"), base("hevy")]), /repetido/);
  for (const malo of ["Hevy", "con-guion", "x", "1abc", "con espacio"]) assert.throws(() => createConnectorRegistry([base(malo)]), /inválido/, malo);
});

const servicio = (extra: Partial<ConnectorDef> = {}): ConnectorDef =>
  defineConnector({
    id: "clima",
    nombre: "Clima",
    descripcion: "El clima",
    autorizacion: "llave",
    credencial: { tipo: "consulta", nombre: "appid" },
    base: "https://api.clima.test",
    dominios: ["api.clima.test"],
    operaciones: { ahora: { descripcion: "Ahora", efecto: "lee", metodo: "GET", ruta: "/v1/ahora/{ciudad}", entrada: z.strictObject({ ciudad: z.string() }), respuesta: z.unknown() } },
    probar: { operacion: "ahora", entrada: { ciudad: "x" } },
    ...extra,
  });

test("el registro revisa los conectores con operaciones al arrancar, no en la primera llamada", () => {
  assert.equal(createConnectorRegistry([servicio()]).size, 1);
  const mal = (extra: Partial<ConnectorDef>, texto: RegExp) => assert.throws(() => createConnectorRegistry([servicio(extra)]), texto);
  mal({ probar: { operacion: "no_existe" } }, /la prueba usa/);
  mal({ probar: { operacion: "ahora" }, operaciones: { ahora: { descripcion: "x", efecto: "escribe", metodo: "POST", ruta: "/x", entrada: z.strictObject({}), respuesta: z.unknown() } } }, /lectura/);
  mal({ operaciones: { ahora: { descripcion: "x", efecto: "lee", metodo: "GET", ruta: "/v1/{falta}", entrada: z.strictObject({}), respuesta: z.unknown() } }, probar: undefined }, /no lo declara/);
  mal({ operaciones: { Mala: { descripcion: "x", efecto: "lee", metodo: "GET", ruta: "/x", entrada: z.strictObject({}), respuesta: z.unknown() } }, probar: undefined }, /id inválido/);
  mal({ operaciones: { ahora: { descripcion: "x", efecto: "lee", metodo: "POST", ruta: "/x", entrada: z.strictObject({}), respuesta: z.unknown() } }, probar: undefined }, /solo GET puede ser de lectura/);
  mal({ base: "http://api.clima.test" }, /https/);
  mal({ base: "https://otro.test" }, /no está en sus dominios/);
  mal({ credencial: undefined }, /necesita credencial/);
  mal({ sincronizaciones: [{ id: "a", descripcion: "x", cadaMinutos: 1 }] }, /cada 5 minutos/);
  mal({ sincronizaciones: [{ id: "a", descripcion: "x", cadaMinutos: 30, coleccion: "pesajes", traer: async () => ({ registros: [] }) }], escribe: { modulo: "salud", colecciones: ["otra"] } }, /no declara/);
});

test("las cabeceras fijas del conector salen en cada petición y la credencial va en su propia cabecera", async () => {
  const { prepararPeticion } = await import("../src/llamadas.ts");
  const def = servicio({ credencial: { tipo: "cabecera", nombre: "X-Api-Key" }, cabeceras: { "X-Version": "2" } });
  const op = def.operaciones!.ahora!;
  const p = prepararPeticion(def, op, { ciudad: "x" }, {}, "mi-llave");
  assert.equal(p.cabeceras["x-version"], "2");
  const salida: Record<string, string> = { ...p.cabeceras };
  p.autenticar(new URL(p.url), salida, p.metodo);
  assert.equal(salida["x-api-key"], "mi-llave");
  assert.equal(prepararPeticion(servicio(), op, { ciudad: "x" }, {}, "k").cabeceras["x-version"], undefined);
  assert.throws(() => prepararPeticion(servicio({ cabeceras: { a: "b\nc: d" } }), op, { ciudad: "x" }, {}, "k"), /cabecera fija/);
});
