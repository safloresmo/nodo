import assert from "node:assert/strict";
import { test } from "node:test";
import { cifrar, enviarPush, generarClavesVapid } from "../src/push.ts";
import { receptor, servicioFalso } from "./receptor.ts";

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");

test("el cifrado reproduce byte por byte el ejemplo del RFC 8291 (sección 5 y apéndice A)", async () => {
  const cuerpo = await cifrar(
    { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" },
    "When I grow up, I want to be a watermelon",
    {
      efimera: { privada: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", publica: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8" },
      sal: new Uint8Array(Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url")),
    },
  );
  assert.equal(
    b64(cuerpo),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  );
});

test("lo cifrado con llaves al azar lo descifra el dueño de la suscripción y nadie más", async () => {
  const yo = await receptor("https://fcm.googleapis.com/fcm/send/yo");
  const otro = await receptor("https://fcm.googleapis.com/fcm/send/otro");
  const cuerpo = await cifrar(yo.keys, JSON.stringify({ titulo: "Mañana vence 1 pago" }));
  assert.equal((await yo.descifrar(cuerpo)).titulo, "Mañana vence 1 pago");
  await assert.rejects(otro.descifrar(cuerpo));
  assert.notDeepEqual(await cifrar(yo.keys, "igual"), await cifrar(yo.keys, "igual"), "cada mensaje usa sal y llave nuevas");
});

test("la firma VAPID es un JWT ES256 válido para el origen del servicio, con las llaves generadas", async () => {
  const vapid = { ...(await generarClavesVapid()), asunto: "mailto:avisos@ejemplo.test" };
  assert.equal(Buffer.from(vapid.publica, "base64url").length, 65);
  const tel = await receptor("https://web.push.apple.com/abc");
  const servicio = servicioFalso();
  assert.equal(await enviarPush({ vapid, sub: tel.sub, carga: { titulo: "x" }, fetch: servicio.fetch, ahora: () => Date.UTC(2026, 11, 14, 13) }), "ok");
  const [llamada] = servicio.llamadas;
  const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(llamada!.headers.Authorization)!;
  assert.equal(k, vapid.publica);
  const [cabecera, carga, firma] = t!.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(cabecera!, "base64url").toString()), { typ: "JWT", alg: "ES256" });
  assert.deepEqual(JSON.parse(Buffer.from(carga!, "base64url").toString()), { aud: "https://web.push.apple.com", exp: Math.floor(Date.UTC(2026, 11, 14, 13) / 1000) + 12 * 3600, sub: "mailto:avisos@ejemplo.test" });
  const pub = Buffer.from(vapid.publica, "base64url");
  const llave = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, llave, Buffer.from(firma!, "base64url"), new TextEncoder().encode(`${cabecera}.${carga}`)));
  assert.equal(llamada!.headers["Content-Encoding"], "aes128gcm");
  assert.equal(llamada!.headers.TTL, "86400");
});

test("cada respuesta del servicio se clasifica: aceptada, muerta, rechazada o a reintentar", async () => {
  const vapid = { ...(await generarClavesVapid()), asunto: "mailto:avisos@ejemplo.test" };
  const tel = await receptor("https://fcm.googleapis.com/fcm/send/z");
  const servicio = servicioFalso();
  const como = async (estado: number | "red") => {
    servicio.estados.set(tel.endpoint, estado);
    return enviarPush({ vapid, sub: tel.sub, carga: { titulo: "x" }, fetch: servicio.fetch });
  };
  assert.equal(await como(201), "ok");
  assert.equal(await como(404), "muerta");
  assert.equal(await como(410), "muerta");
  for (const e of [400, 401, 403, 413, 301]) assert.equal(await como(e), "rechazada", String(e));
  for (const e of [429, 500, 503, "red" as const]) assert.equal(await como(e), "reintentar", String(e));
});

test("nunca se visita una dirección que no sea de un servicio de push conocido", async () => {
  const vapid = { ...(await generarClavesVapid()), asunto: "mailto:avisos@ejemplo.test" };
  const tel = await receptor("https://fcm.googleapis.com/x");
  const servicio = servicioFalso();
  for (const endpoint of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.malo.test/x", "https://127.0.0.1/x", "https://user@fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "no es una dirección"]) {
    assert.equal(await enviarPush({ vapid, sub: { ...tel.sub, endpoint }, carga: { titulo: "x" }, fetch: servicio.fetch }), "rechazada", endpoint);
  }
  assert.equal(servicio.llamadas.length, 0);
});

test("un aviso demasiado largo no se manda", async () => {
  const vapid = { ...(await generarClavesVapid()), asunto: "mailto:avisos@ejemplo.test" };
  const tel = await receptor("https://fcm.googleapis.com/x");
  await assert.rejects(enviarPush({ vapid, sub: tel.sub, carga: { titulo: "x".repeat(4000) }, fetch: servicioFalso().fetch }), /demasiado largo/);
});
