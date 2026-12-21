import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// Cifrado en reposo de lo que una persona pega para conectar un servicio (docs/adr/0010-credenciales-de-conectores.md).
// AES-256-GCM con una clave del servidor que vive fuera de la base. Los datos asociados atan el cifrado a su fila:
// copiar el cifrado de una conexión a otra no lo abre. Formato: 0x01 | iv (12) | etiqueta (16) | cifrado.

const FORMATO = 1;

/** Identifica una clave sin revelarla: es lo que se guarda en cada fila para saber con cuál se cifró. */
export const versionDeClave = (clave: Buffer): string => createHash("sha256").update("nodo-clave-conectores").update(clave).digest("hex").slice(0, 8);

function leerClave(texto: string, nombre: string): Buffer {
  const clave = Buffer.from(texto.trim(), "base64");
  if (clave.length !== 32) throw new Error(`${nombre} debe ser de 32 bytes en base64 (se genera con: openssl rand -base64 32)`);
  return clave;
}

export class Llavero {
  readonly #claves = new Map<string, Buffer>();
  readonly #actual: string;

  /** La primera clave cifra; todas abren. Las anteriores existen mientras haya filas por volver a cifrar. */
  constructor(actual: Buffer, anteriores: Buffer[] = []) {
    this.#actual = versionDeClave(actual);
    for (const clave of [...anteriores, actual]) this.#claves.set(versionDeClave(clave), clave);
  }

  /** De texto en base64; las anteriores, separadas por coma. */
  static desdeTexto(actual: string, anteriores = ""): Llavero {
    const viejas = anteriores.split(",").filter((t) => t.trim());
    return new Llavero(leerClave(actual, "NODO_CLAVE_CONECTORES"), viejas.map((t) => leerClave(t, "NODO_CLAVE_CONECTORES_ANTERIOR")));
  }

  /** Una clave de usar y tirar: desarrollo y pruebas. Lo que se cifre con ella no sobrevive a un reinicio. */
  static efimero(): Llavero {
    return new Llavero(randomBytes(32));
  }

  get version(): string {
    return this.#actual;
  }

  cifrar(texto: string, datosAsociados: string): { enc: Buffer; version: string } {
    const iv = randomBytes(12);
    const cifra = createCipheriv("aes-256-gcm", this.#claves.get(this.#actual)!, iv);
    cifra.setAAD(Buffer.from(datosAsociados));
    const cifrado = Buffer.concat([cifra.update(texto, "utf8"), cifra.final()]);
    return { enc: Buffer.concat([Buffer.from([FORMATO]), iv, cifra.getAuthTag(), cifrado]), version: this.#actual };
  }

  /** Lanza si la clave no está, si el texto está alterado o si los datos asociados no son los de su fila. */
  abrir(enc: Buffer, version: string, datosAsociados: string): string {
    const clave = this.#claves.get(version);
    if (!clave) throw new Error("la clave con la que se cifró esta credencial ya no está disponible: hay que reconectar");
    if (enc.length < 30 || enc[0] !== FORMATO) throw new Error("credencial con formato desconocido");
    const descifra = createDecipheriv("aes-256-gcm", clave, enc.subarray(1, 13));
    descifra.setAAD(Buffer.from(datosAsociados));
    descifra.setAuthTag(enc.subarray(13, 29));
    return Buffer.concat([descifra.update(enc.subarray(29)), descifra.final()]).toString("utf8");
  }
}

/**
 * La clave del servidor, de `NODO_CLAVE_CONECTORES`. Sin ella devuelve null y las conexiones quedan «no disponibles»:
 * nunca se inventa una clave en producción, porque lo cifrado con ella se perdería al reiniciar.
 */
export function llaveroDeEntorno(env: Record<string, string | undefined> = process.env): Llavero | null {
  const actual = env.NODO_CLAVE_CONECTORES?.trim();
  return actual ? Llavero.desdeTexto(actual, env.NODO_CLAVE_CONECTORES_ANTERIOR ?? "") : null;
}

/** Ata el cifrado a la persona, el servicio y la conexión: copiarlo a otra fila no lo abre. */
export const datosAsociados = (usuario: string, conector: string, conexion: string): string => `nodo-conexion-v1|${usuario}|${conector}|${conexion}`;

/** Ata el secreto de firma de un webhook a su persona y a su fila. */
export const datosAsociadosWebhook = (usuario: string, webhook: string): string => `nodo-webhook-v1|${usuario}|${webhook}`;
/** Ata el cifrado de las credenciales de la aplicación del operador a su servicio. */
export const datosAsociadosApp = (conector: string): string => `nodo-aplicacion-v1|${conector}`;

/** Ata el verificador de una autorización en curso a su petición. */
export const datosAsociadosPeticion = (usuario: string, conector: string, peticion: string): string => `nodo-oauth-v1|${usuario}|${conector}|${peticion}`;

/** Lo único que se muestra de una llave pegada. */
export const terminacion = (secreto: string): string => secreto.slice(-4);
