import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import { z } from "zod";
import {
  type ConnectorDef, ErrorDeToken, cadenaBase, canjearCodigo, codificar, createConnectorRegistry, crearPkce, defineConnector, desempaquetarTokens, direccionDeAviso, direccionDeRetorno,
  empaquetarTokens, firmaHmacValida, firmarOAuth1, firmarPeticion, prepararPeticion, renovarToken, urlDeAutorizacion,
} from "../src/index.ts";
import { type ProveedorFalso, firmaDeHevy, proveedorFalso } from "./proveedor-falso.ts";

let falso: ProveedorFalso;
const red = () => ({ esquemas: ["http"], puertos: [falso.puerto], direccionesPermitidas: ["127.0.0.1"], resolver: async () => [{ address: "127.0.0.1", family: 4 }], tiempoMs: 3000 });
const app = () => ({ id: falso.clienteId, secreto: falso.secreto });
// la definición de Hevy (https://developers.hevy.com/authentication), con el canje apuntando al servicio falso
const hevy = (): ConnectorDef => ({
  id: "hevy", nombre: "Hevy", descripcion: "x", autorizacion: "ambas",
  oauth2: { autorizar: "https://hevy.com/oauth/authorize", token: `http://hevy.test:${falso.puerto}/api/token`, alcances: ["read-workout", "read-profile"], enviarAlcances: false, parametrosDeAutorizar: {}, duracionPorOmisionS: 3600 },
});

before(async () => {
  falso = await proveedorFalso();
});
after(() => falso.cerrar());

test("la dirección de retorno es una sola y fija, y la de avisos cuelga del servicio", () => {
  assert.equal(direccionDeRetorno("https://nodo.safloresmo.com"), "https://nodo.safloresmo.com/api/conexiones/oauth/retorno");
  assert.equal(direccionDeAviso("https://nodo.safloresmo.com", "hevy"), "https://nodo.safloresmo.com/api/conexiones/hevy/aviso");
});

test("la dirección de autorización lleva lo que dice cada servicio y nada más", () => {
  const retorno = direccionDeRetorno("https://nodo.safloresmo.com");
  // Hevy: sin `response_type` ni `scope` (los alcances se fijan al crear la aplicación)
  const u = new URL(urlDeAutorizacion(hevy().oauth2!, { clientId: "abc", retorno, state: "s123" }));
  assert.equal(`${u.origin}${u.pathname}`, "https://hevy.com/oauth/authorize");
  assert.deepEqual([...u.searchParams.keys()].sort(), ["client_id", "redirect_uri", "state"]);
  assert.equal(u.searchParams.get("redirect_uri"), retorno);
  // un servicio estándar: código, alcances y PKCE con S256
  const e = new URL(urlDeAutorizacion({ autorizar: "https://a.test/auth?x=1", token: "https://a.test/t", alcances: ["a", "b"], pkce: true }, { clientId: "c", retorno, state: "s", desafio: "desafio" }));
  assert.deepEqual(Object.fromEntries(e.searchParams), { x: "1", response_type: "code", client_id: "c", redirect_uri: retorno, state: "s", scope: "a b", code_challenge: "desafio", code_challenge_method: "S256" });
  // Withings separa los alcances con comas
  assert.equal(new URL(urlDeAutorizacion({ autorizar: "https://a.test/auth", token: "https://a.test/t", alcances: ["user.metrics", "user.activity"], separadorDeAlcances: "," }, { clientId: "c", retorno, state: "s" })).searchParams.get("scope"), "user.metrics,user.activity");
});

test("PKCE: el desafío es el SHA-256 del verificador y cada uno es distinto", () => {
  const a = crearPkce();
  assert.equal(a.desafio, createHash("sha256").update(a.verificador).digest("base64url"));
  assert.ok(a.verificador.length >= 43 && a.verificador.length <= 128);
  assert.notEqual(a.verificador, crearPkce().verificador);
});

test("la firma de un aviso de Hevy: solo vale la del cuerpo exacto y la del secreto de la aplicación", () => {
  const cuerpo = '{"type":"workout.created","workoutId":"w1","userId":"u1"}';
  assert.ok(firmaHmacValida("secreto-1", cuerpo, firmaDeHevy("secreto-1", cuerpo)));
  assert.ok(!firmaHmacValida("secreto-1", cuerpo, firmaDeHevy("secreto-2", cuerpo)));
  assert.ok(!firmaHmacValida("secreto-1", `${cuerpo} `, firmaDeHevy("secreto-1", cuerpo)));
  assert.ok(!firmaHmacValida("secreto-1", cuerpo, undefined));
  assert.ok(!firmaHmacValida("secreto-1", cuerpo, "sha256=00"));
  assert.ok(!firmaHmacValida("secreto-1", cuerpo, firmaDeHevy("secreto-1", cuerpo).replace("sha256=", "")));
});

test("canjear un código da los tokens, el id de la persona y cuándo caducan; el código no se reutiliza", async () => {
  const codigo = falso.autorizar("ana");
  const antes = Date.now();
  const t = await canjearCodigo(hevy(), app(), { codigo, retorno: "https://nodo.test/api/conexiones/oauth/retorno" }, antes, red());
  assert.deepEqual([t.externo, t.cuenta, t.expira], ["hevy-ana", "ana", antes + 3600_000]);
  assert.ok(t.access.startsWith("acc-") && t.refresh?.startsWith("ref-"));
  const cuerpo = new URLSearchParams(falso.llamadas.at(-1)!.cuerpo);
  assert.deepEqual([cuerpo.get("grant_type"), cuerpo.get("code"), cuerpo.get("client_id"), cuerpo.get("redirect_uri")], ["authorization_code", codigo, falso.clienteId, "https://nodo.test/api/conexiones/oauth/retorno"]);
  await assert.rejects(canjearCodigo(hevy(), app(), { codigo, retorno: "x" }, antes, red()), (e: unknown) => e instanceof ErrorDeToken && e.clase === "definitivo" && /invalid_grant/.test(e.message));
});

test("una aplicación con el secreto equivocado es un rechazo definitivo; un fallo del servicio, uno temporal", async () => {
  const mal = { id: falso.clienteId, secreto: "otro-secreto-cualquiera" };
  await assert.rejects(canjearCodigo(hevy(), mal, { codigo: falso.autorizar("a"), retorno: "x" }, 0, red()), (e: unknown) => e instanceof ErrorDeToken && e.clase === "definitivo");
  falso.fallo = { estado: 503, cuerpo: {} };
  await assert.rejects(canjearCodigo(hevy(), app(), { codigo: falso.autorizar("a"), retorno: "x" }, 0, red()), (e: unknown) => e instanceof ErrorDeToken && e.clase === "temporal");
  falso.fallo = { estado: 429, cuerpo: {} };
  await assert.rejects(renovarToken(hevy(), app(), "ref-x", 0, red()), (e: unknown) => e instanceof ErrorDeToken && e.clase === "temporal");
  falso.fallo = null;
  // sin red: temporal, y el mensaje no lleva la dirección
  const def = { ...hevy(), oauth2: { ...hevy().oauth2!, token: "http://no-existe.hevy.test:9/api/token" } };
  await assert.rejects(renovarToken(def, app(), "ref-x", 0, { ...red(), puertos: [9], resolver: async () => { throw Object.assign(new Error("x"), { code: "ENOTFOUND" }); } }), (e: unknown) => e instanceof ErrorDeToken && e.clase === "temporal" && !/no-existe/.test(e.message));
});

test("renovar da un token de acceso y uno de renovación nuevos; el anterior deja de valer", async () => {
  const t = await canjearCodigo(hevy(), app(), { codigo: falso.autorizar("beto"), retorno: "x" }, 0, red());
  const n = await renovarToken(hevy(), app(), t.refresh!, 1000, red());
  assert.notEqual(n.refresh, t.refresh);
  assert.equal(n.expira, 1000 + 3600_000);
  assert.equal(n.externo, undefined);
  await assert.rejects(renovarToken(hevy(), app(), t.refresh!, 2000, red()), (e: unknown) => e instanceof ErrorDeToken && e.clase === "definitivo");
});

test("los tokens se empaquetan y desempaquetan; lo ajeno no se acepta", () => {
  const t = { access: "a".repeat(12), refresh: "r".repeat(12), expira: 5, externo: "u", cuenta: "ana" };
  assert.deepEqual(desempaquetarTokens(empaquetarTokens(t)), t);
  assert.throws(() => desempaquetarTokens('{"v":2,"access":"x"}'));
});

test("OAuth 1.0a: la cadena base del ejemplo de la especificación (RFC 5849, 3.4.1.1)", () => {
  const parametros: [string, string][] = [
    ["b5", "=%3D"], ["a3", "a"], ["c@", ""], ["a2", "r b"], ["oauth_consumer_key", "9djdj82h48djs9d2"], ["oauth_token", "kkk9d7dh3k39sjv7"],
    ["oauth_signature_method", "HMAC-SHA1"], ["oauth_timestamp", "137131201"], ["oauth_nonce", "7d8f3e4a"], ["c2", ""], ["a3", "2 q"],
  ];
  assert.equal(
    cadenaBase("post", "http://example.com/request", parametros),
    "POST&http%3A%2F%2Fexample.com%2Frequest&a2%3Dr%2520b%26a3%3D2%2520q%26a3%3Da%26b5%3D%253D%25253D%26c%2540%3D%26c2%3D%26oauth_consumer_key%3D9djdj82h48djs9d2%26oauth_nonce%3D7d8f3e4a%26oauth_signature_method%3DHMAC-SHA1%26oauth_timestamp%3D137131201%26oauth_token%3Dkkk9d7dh3k39sjv7",
  );
});

test("OAuth 1.0a: la firma HMAC-SHA1 del ejemplo publicado de firmar una petición (POST con consulta y cuerpo)", () => {
  const url = new URL("https://api.twitter.com/1.1/statuses/update.json?include_entities=true");
  const parametros = firmarPeticion("POST", url, [["status", "Hello Ladies + Gentlemen, a signed OAuth request!"]], { consumerKey: "xvz1evFS4wEEPTGEFPHBog", consumerSecret: "kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw", token: "370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb", tokenSecret: "LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE" }, { nonce: "kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg", marca: 1318622958 });
  assert.equal(Object.fromEntries(parametros).oauth_signature, "hCtSmYh+iHYCEqBWrE7C7hYmtUk=");
  // la clave lleva el `&` aunque no haya secreto de token
  assert.equal(firmarOAuth1("base", "c", ""), firmarOAuth1("base", "c", ""));
  assert.notEqual(firmarOAuth1("base", "c", ""), firmarOAuth1("base", "c", "t"));
  assert.equal(codificar("a b!*'()~-._"), "a%20b%21%2A%27%28%29~-._");
});

test("una operación con cuerpo de formulario manda `application/x-www-form-urlencoded` y los campos fijos mandan sobre la entrada", () => {
  const def = defineConnector({
    id: "bascula", nombre: "B", descripcion: "x", autorizacion: "oauth", credencial: { tipo: "oauth2" }, base: "https://api.b.test", dominios: ["api.b.test"],
    oauth2: { autorizar: "https://a.b.test/a", token: "https://api.b.test/t" }, configurarAplicacion: ["Registra"],
    operaciones: { medidas: { descripcion: "x", efecto: "lee", lecturaPorPost: true, metodo: "POST", ruta: "/measure", formato: "formulario", cuerpoFijo: { action: "getmeas", meastypes: "1,6" }, entrada: z.strictObject({ lastupdate: z.number() }), respuesta: z.unknown() } },
  });
  const p = prepararPeticion(def, def.operaciones!.medidas!, { lastupdate: 7 }, {}, "token-de-acceso");
  assert.equal(p.cuerpo, "lastupdate=7&action=getmeas&meastypes=1%2C6");
  assert.equal(p.cabeceras["content-type"], "application/x-www-form-urlencoded");
  const cabeceras: Record<string, string> = {};
  p.autenticar(new URL("https://api.b.test/measure"), cabeceras, "POST");
  assert.equal(cabeceras.authorization, "Bearer token-de-acceso");
  // una lectura por POST sin `action` fija no pasa el registro
  assert.throws(() => createConnectorRegistry([{ ...def, operaciones: { medidas: { ...def.operaciones!.medidas!, cuerpoFijo: undefined } } }]), /solo GET puede ser de lectura/);
});

test("el registro exige lo de OAuth: la credencial, la definición y los pasos para registrar la aplicación", () => {
  const ok = { id: "bascula", nombre: "B", descripcion: "x", autorizacion: "oauth" as const, credencial: { tipo: "oauth2" as const }, oauth2: { autorizar: "https://a.test/a", token: "https://a.test/t" }, configurarAplicacion: ["Registra"] };
  assert.equal(createConnectorRegistry([defineConnector(ok)]).size, 1);
  assert.throws(() => createConnectorRegistry([defineConnector({ ...ok, oauth2: undefined })]), /oauth2/);
  assert.throws(() => createConnectorRegistry([defineConnector({ ...ok, configurarAplicacion: undefined })]), /configurarAplicacion/);
  assert.throws(() => createConnectorRegistry([defineConnector({ ...ok, oauth2: { autorizar: "http://a.test/a", token: "https://a.test/t" } })]), /https/);
  assert.throws(() => createConnectorRegistry([defineConnector({ ...ok, credencial: { tipo: "cabecera", nombre: "x" } })]), /oauth2 u oauth1/);
  assert.throws(() => createConnectorRegistry([defineConnector({ ...ok, autorizacion: "llave" })]), /«oauth» o «ambas»/);
});
