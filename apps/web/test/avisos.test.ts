import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { almacenEnMemoria } from "../src/sinconexion/almacen.ts";
import { VIGENCIA_MS, tomarDetalle } from "../src/avisos/detalle.ts";
import { aBytes, esIOS, etiquetaDeDispositivo, huellaDe, situacion } from "../src/avisos/push.ts";

const base = { clave: "K", ios: false, instalada: false, admite: true, permiso: "default" as const, suscrito: false };

test("la huella es la que calcula el servidor: 16 hexadecimales del SHA-256 de la dirección", async () => {
  const dir = "https://web.push.apple.com/QGxyz-abc";
  assert.equal(await huellaDe(dir), createHash("sha256").update(dir).digest("hex").slice(0, 16));
});

test("la clave pública del servidor se convierte a bytes (base64url sin relleno)", () => {
  assert.deepEqual([...aBytes("AQID_w")], [1, 2, 3, 255]);
});

test("qué mostrar: sin servidor, sin soporte, iPhone sin instalar, bloqueado, apagado y activo", () => {
  assert.equal(situacion({ ...base, clave: null }), "sin_servidor");
  assert.equal(situacion({ ...base, admite: false }), "no_admite");
  assert.equal(situacion({ ...base, ios: true, admite: false }), "instalar", "en Safari normal no hay PushManager: se explica cómo instalar");
  assert.equal(situacion({ ...base, ios: true, instalada: true }), "apagado");
  assert.equal(situacion({ ...base, permiso: "denied" }), "bloqueado");
  assert.equal(situacion({ ...base, permiso: "granted", suscrito: true }), "activo");
  assert.equal(situacion({ ...base, permiso: "default", suscrito: true }), "apagado");
});

test("el iPhone se reconoce, también un iPad que se anuncia como Mac", () => {
  assert.equal(esIOS("Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)", "iPhone", 5), true);
  assert.equal(esIOS("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 5), true);
  assert.equal(esIOS("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", 0), false);
  assert.equal(etiquetaDeDispositivo("Mozilla/5.0 (iPhone; CPU iPhone OS 17_4)", true), "iPhone · aplicación");
  assert.equal(etiquetaDeDispositivo("Mozilla/5.0 (X11; Linux x86_64)", false), "Linux · navegador");
});

test("el detalle de un aviso tocado se muestra una vez y caduca", async () => {
  const alm = almacenEnMemoria();
  await alm.poner("avisos", "ultimo", { tag: "t", detalle: "Luz $540.00", ruta: "/", persona: "ana", cuando: 1000 });
  assert.equal((await tomarDetalle(alm, 2000, "ana"))?.detalle, "Luz $540.00");
  assert.equal(await tomarDetalle(alm, 2000, "ana"), undefined, "ya no está");
  await alm.poner("avisos", "ultimo", { tag: "t", detalle: "viejo", ruta: "/", persona: "ana", cuando: 1000 });
  assert.equal(await tomarDetalle(alm, 1000 + VIGENCIA_MS + 1, "ana"), undefined);
  assert.equal(await alm.ver("avisos", "ultimo"), undefined, "lo caducado también se quita");
});

test("en un teléfono compartido, el detalle de un aviso no lo ve quien entra después ni se muestra sin sesión", async () => {
  const alm = almacenEnMemoria();
  const aviso = { tag: "t", detalle: "Dentista a las 10:00", ruta: "/", persona: "ana", cuando: 1000 };
  // sin sesión no se toca: espera a su dueña
  await alm.poner("avisos", "ultimo", aviso);
  assert.equal(await tomarDetalle(alm, 2000, null), undefined);
  assert.deepEqual(await alm.ver("avisos", "ultimo"), aviso, "sigue ahí para Ana");
  // otra persona entra: no lo ve y se descarta, ni Ana lo encuentra después
  assert.equal(await tomarDetalle(alm, 2000, "beto"), undefined);
  assert.equal(await alm.ver("avisos", "ultimo"), undefined);
  // un aviso que no dice de quién es no se le enseña a nadie
  await alm.poner("avisos", "ultimo", { tag: "t", detalle: "sin dueña", ruta: "/", cuando: 1000 });
  assert.equal(await tomarDetalle(alm, 2000, "ana"), undefined);
});
