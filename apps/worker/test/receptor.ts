import assert from "node:assert/strict";

// Un navegador de mentira: genera las llaves de una suscripción y descifra lo que le llega, como lo haría el
// navegador (RFC 8291), para comprobar de punta a punta lo que el servidor manda.

const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const t = (s: string) => new TextEncoder().encode(s);
type Bytes = Uint8Array<ArrayBuffer>;
const unir = (...p: Uint8Array[]): Bytes => new Uint8Array(Buffer.concat(p));
const hkdf = async (ikm: Bytes, salt: Bytes, info: Bytes, n: number): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8));

export interface Receptor {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** Con la forma que pide `enviarPush`. */
  sub: { endpoint: string; p256dh: string; auth: string };
  descifrar(cuerpo: Bytes): Promise<any>;
}

export async function receptor(endpoint: string): Promise<Receptor> {
  const par = await crypto.subtle.generateKey(ECDH, true, ["deriveBits"]);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const propia = new Uint8Array(await crypto.subtle.exportKey("raw", par.publicKey));
  return {
    endpoint,
    keys: { p256dh: b64(propia), auth: b64(auth) },
    sub: { endpoint, p256dh: b64(propia), auth: b64(auth) },
    async descifrar(cuerpo: Bytes) {
      const sal = cuerpo.slice(0, 16);
      const idlen = cuerpo[20]!;
      const servidor = cuerpo.slice(21, 21 + idlen);
      assert.equal(new DataView(cuerpo.buffer, cuerpo.byteOffset).getUint32(16), 4096);
      const clave = await crypto.subtle.importKey("raw", servidor, ECDH, false, []);
      const secreto = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: clave }, par.privateKey, 256));
      const ikm = await hkdf(secreto, auth, unir(t("WebPush: info\0"), propia, servidor), 32);
      const cek = await hkdf(ikm, sal, t("Content-Encoding: aes128gcm\0"), 16);
      const nonce = await hkdf(ikm, sal, t("Content-Encoding: nonce\0"), 12);
      const claro = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]), cuerpo.slice(21 + idlen)));
      assert.equal(claro.at(-1), 2);
      return JSON.parse(new TextDecoder().decode(claro.slice(0, -1)));
    },
  };
}

export interface Llamada {
  url: string;
  headers: Record<string, string> & { Authorization: string };
  body: Bytes;
}

/**
 * Un servicio de push de mentira: guarda lo que le mandan y responde con el estado que se le diga por dirección
 * (201 por omisión). Una función en `estados` decide según el número de llamada a esa dirección.
 */
export function servicioFalso() {
  const llamadas: Llamada[] = [];
  const estados = new Map<string, number | "red" | ((n: number) => number | "red")>();
  const cuenta = new Map<string, number>();
  const fetchFalso = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    llamadas.push({ url: u, headers: init!.headers as Llamada["headers"], body: new Uint8Array(init!.body as Uint8Array) as Bytes });
    const n = (cuenta.get(u) ?? 0) + 1;
    cuenta.set(u, n);
    const e = estados.get(u) ?? 201;
    const estado = typeof e === "function" ? e(n) : e;
    if (estado === "red") throw new TypeError("fetch failed");
    return new Response(null, { status: estado });
  }) as typeof fetch;
  return { llamadas, estados, fetch: fetchFalso, a: (endpoint: string) => llamadas.filter((l) => l.url === endpoint) };
}
