import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { Llavero, datosAsociados, llaveroDeEntorno, terminacion, versionDeClave } from "../src/secretos.ts";

const AAD = datosAsociados("persona-1", "hevy", "conexion-1");

test("cifra y descifra con los datos asociados, y el cifrado no deja ver la llave", () => {
  const llavero = Llavero.efimero();
  const { enc, version } = llavero.cifrar("llave-super-secreta-1234", AAD);
  assert.equal(version, llavero.version);
  assert.ok(!enc.includes(Buffer.from("secreta")), "ni un trozo de la llave en claro");
  assert.equal(llavero.abrir(enc, version, AAD), "llave-super-secreta-1234");
  // cada cifrado lleva su propio vector: la misma llave no da el mismo texto
  assert.notDeepEqual(llavero.cifrar("llave-super-secreta-1234", AAD).enc, enc);
});

test("el cifrado queda atado a su fila: otra persona, otro servicio u otra conexión no lo abren", () => {
  const llavero = Llavero.efimero();
  const { enc, version } = llavero.cifrar("llave-super-secreta-1234", AAD);
  for (const otro of [datosAsociados("persona-2", "hevy", "conexion-1"), datosAsociados("persona-1", "banxico", "conexion-1"), datosAsociados("persona-1", "hevy", "conexion-2")]) {
    assert.throws(() => llavero.abrir(enc, version, otro));
  }
});

test("un cifrado alterado o con otra clave no se abre", () => {
  const llavero = Llavero.efimero();
  const { enc, version } = llavero.cifrar("llave-super-secreta-1234", AAD);
  for (const posicion of [0, 5, 20, enc.length - 1]) {
    const roto = Buffer.from(enc);
    roto[posicion] = roto[posicion]! ^ 1;
    assert.throws(() => llavero.abrir(roto, version, AAD), /./, `byte ${posicion}`);
  }
  assert.throws(() => Llavero.efimero().abrir(enc, version, AAD), /ya no está disponible/);
  assert.throws(() => llavero.abrir(Buffer.from("corto"), version, AAD), /formato/);
});

test("rotación: la clave nueva cifra, la anterior sigue abriendo lo viejo y cada fila dice con cuál se cifró", () => {
  const vieja = randomBytes(32);
  const nueva = randomBytes(32);
  const antes = new Llavero(vieja).cifrar("llave-vieja-1234", AAD);
  assert.equal(antes.version, versionDeClave(vieja));

  const rotado = new Llavero(nueva, [vieja]);
  assert.notEqual(rotado.version, antes.version);
  assert.equal(rotado.abrir(antes.enc, antes.version, AAD), "llave-vieja-1234");
  const despues = rotado.cifrar(rotado.abrir(antes.enc, antes.version, AAD), AAD);
  assert.equal(despues.version, versionDeClave(nueva));
  // quitada la anterior, lo nuevo se abre y lo viejo no
  const soloNueva = new Llavero(nueva);
  assert.equal(soloNueva.abrir(despues.enc, despues.version, AAD), "llave-vieja-1234");
  assert.throws(() => soloNueva.abrir(antes.enc, antes.version, AAD), /reconectar/);
});

test("las claves del entorno: base64 de 32 bytes, anteriores separadas por coma, y sin clave no se inventa ninguna", () => {
  assert.equal(llaveroDeEntorno({}), null);
  assert.equal(llaveroDeEntorno({ NODO_CLAVE_CONECTORES: "  " }), null);
  const a = randomBytes(32).toString("base64");
  const b = randomBytes(32).toString("base64");
  const llavero = llaveroDeEntorno({ NODO_CLAVE_CONECTORES: a, NODO_CLAVE_CONECTORES_ANTERIOR: b })!;
  assert.equal(llavero.version, versionDeClave(Buffer.from(a, "base64")));
  const cifrado = new Llavero(Buffer.from(b, "base64")).cifrar("x".repeat(12), AAD);
  assert.equal(llavero.abrir(cifrado.enc, cifrado.version, AAD), "x".repeat(12));
  assert.throws(() => llaveroDeEntorno({ NODO_CLAVE_CONECTORES: "corta" }), /32 bytes/);
});

test("de una llave solo se muestran los últimos 4 caracteres", () => {
  assert.equal(terminacion("abcdefgh-1234"), "1234");
});
