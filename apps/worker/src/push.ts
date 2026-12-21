import { servicioDePush } from "@nodo/plugin-sdk";

// Web Push sin dependencias: cuerpo cifrado aes128gcm (RFC 8291) y firma VAPID (RFC 8292) con Web Crypto.
// Se probó contra el ejemplo del propio RFC 8291 (apps/worker/test/push.test.ts).

export interface Vapid {
  /** Punto P-256 sin comprimir (65 bytes) en base64url: lo que el navegador pide para suscribirse. */
  publica: string;
  /** Solo `d` (32 bytes) en base64url. Es un secreto. */
  privada: string;
  /** `mailto:` o `https:` de contacto; Apple lo exige. */
  asunto: string;
}
export interface Suscripcion {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Con un `ArrayBuffer` propio (no compartido), que es lo que piden Web Crypto y `fetch`. */
type Bytes = Uint8Array<ArrayBuffer>;
const enc = new TextEncoder();
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const deb64 = (s: string): Bytes => new Uint8Array(Buffer.from(s, "base64url"));
const unir = (...partes: Uint8Array[]): Bytes => new Uint8Array(Buffer.concat(partes));
const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;

export async function generarClavesVapid(): Promise<Pick<Vapid, "publica" | "privada">> {
  const par = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const { d } = await crypto.subtle.exportKey("jwk", par.privateKey);
  return { publica: b64(new Uint8Array(await crypto.subtle.exportKey("raw", par.publicKey))), privada: d! };
}

/** La clave privada de un par P-256 a partir de `d` y la pública sin comprimir. */
const importarPrivada = (privada: string, publica: string, uso: "ECDSA" | "ECDH", usos: KeyUsage[]) => {
  const pub = deb64(publica);
  return crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: b64(pub.slice(1, 33)), y: b64(pub.slice(33)), d: privada }, { name: uso, namedCurve: "P-256" }, false, usos);
};

// HKDF de Web Crypto ya hace extraer y expandir en un paso.
const hkdf = async (ikm: Bytes, salt: Bytes, info: Bytes, bytes: number): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), bytes * 8));

/** Lo que solo una prueba fija: la clave efímera del servidor y la sal. En el uso real se generan al azar. */
export interface Fijos {
  efimera?: { privada: string; publica: string };
  sal?: Bytes;
}

/** Cuerpo aes128gcm de un solo registro: sal(16) | tamaño(4) | largo de llave(1) | llave del servidor(65) | cifrado. */
export async function cifrar(sub: Pick<Suscripcion, "p256dh" | "auth">, texto: string | Uint8Array, fijos: Fijos = {}): Promise<Bytes> {
  const receptor = deb64(sub.p256dh);
  let privada: CryptoKey;
  let publica: Bytes;
  if (fijos.efimera) {
    privada = await importarPrivada(fijos.efimera.privada, fijos.efimera.publica, "ECDH", ["deriveBits"]);
    publica = deb64(fijos.efimera.publica);
  } else {
    const par = await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]);
    privada = par.privateKey;
    publica = new Uint8Array(await crypto.subtle.exportKey("raw", par.publicKey));
  }
  const clave = await crypto.subtle.importKey("raw", receptor, ECDH, false, []);
  const secreto = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: clave }, privada, 256));
  const ikm = await hkdf(secreto, deb64(sub.auth), unir(enc.encode("WebPush: info\0"), receptor, publica), 32);
  const sal = fijos.sal ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(ikm, sal, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(ikm, sal, enc.encode("Content-Encoding: nonce\0"), 12);
  // 0x02 marca el último (y único) registro
  const registro = unir(typeof texto === "string" ? enc.encode(texto) : texto, new Uint8Array([2]));
  const dentro = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]), registro));
  return unir(sal, new Uint8Array([0, 0, 16, 0, 65]), publica, dentro);
}

async function jwtVapid(vapid: Vapid, audiencia: string, ahora: number): Promise<string> {
  const llave = await importarPrivada(vapid.privada, vapid.publica, "ECDSA", ["sign"]);
  const parte = (o: object) => b64(enc.encode(JSON.stringify(o)));
  const firmando = `${parte({ typ: "JWT", alg: "ES256" })}.${parte({ aud: audiencia, exp: Math.floor(ahora / 1000) + 12 * 3600, sub: vapid.asunto })}`;
  return `${firmando}.${b64(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, llave, enc.encode(firmando))))}`;
}

/**
 * ok: el servicio lo aceptó. muerta: 404 o 410, la suscripción ya no existe. rechazada: el servicio lo rechazó
 * para siempre (400, 401, 403, 413…). reintentar: no se pudo saber (sin red, tiempo agotado, 429 o 5xx).
 */
export type Resultado = "ok" | "muerta" | "rechazada" | "reintentar";

/** Cabe en lo que el servicio acepta (4096 bytes) con el cifrado y la cabecera encima. */
const MAX_CARGA = 3500;

export async function enviarPush(opciones: { vapid: Vapid; sub: Suscripcion; carga: object; fetch?: typeof fetch; ahora?: () => number }): Promise<Resultado> {
  const { vapid, sub, carga } = opciones;
  // por si una suscripción vieja se coló: el servidor nunca visita una dirección que no sea de un servicio de push
  if (!servicioDePush(sub.endpoint)) return "rechazada";
  const texto = JSON.stringify(carga);
  if (enc.encode(texto).length > MAX_CARGA) throw new Error("el aviso es demasiado largo");
  const ahora = opciones.ahora?.() ?? Date.now();
  try {
    const res = await (opciones.fetch ?? fetch)(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: `vapid t=${await jwtVapid(vapid, new URL(sub.endpoint).origin, ahora)}, k=${vapid.publica}`,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "86400",
        Urgency: "normal",
      },
      body: await cifrar(sub, texto),
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    await res.body?.cancel();
    if (res.ok) return "ok";
    if (res.status === 404 || res.status === 410) return "muerta";
    return res.status === 429 || res.status >= 500 ? "reintentar" : "rechazada";
  } catch {
    return "reintentar";
  }
}
