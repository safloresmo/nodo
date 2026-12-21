import assert from "node:assert/strict";
import { test } from "node:test";
import { claveDeEnlaceValida, hashClaveDeEnlace, looksLikeKey, looksLikePublicLink, looksLikeWidget, newPublicLinkToken } from "../src/keys.ts";

test("la contraseña de un enlace se guarda con sal y solo la misma la abre", async () => {
  const a = await hashClaveDeEnlace("tres-palabras");
  const b = await hashClaveDeEnlace("tres-palabras");
  assert.notEqual(a, b);
  assert.doesNotMatch(a, /tres-palabras/);
  assert.equal(await claveDeEnlaceValida("tres-palabras", a), true);
  assert.equal(await claveDeEnlaceValida("tres-palabra", a), false);
  assert.equal(await claveDeEnlaceValida("", a), false);
  assert.equal(await claveDeEnlaceValida("x", "texto sin forma"), false);
});

test("el token de un enlace público no se confunde con una llave ni con un widget", () => {
  const { token, hash, prefix } = newPublicLinkToken();
  assert.match(token, /^nodo_e_[A-Za-z0-9]{40}$/);
  assert.equal(looksLikePublicLink(token), true);
  assert.equal(looksLikeKey(token) || looksLikeWidget(token), false);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(prefix, token.slice(0, 12));
});
