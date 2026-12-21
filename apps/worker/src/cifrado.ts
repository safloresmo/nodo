import { createCipheriv, createDecipheriv } from "node:crypto";
import { Transform } from "node:stream";

// Cifrado en flujo de un archivo grande: AES-256-GCM por bloques de 64 KB, cada uno con su nonce (un prefijo al azar y un
// contador) y marcado si es el último, así que nadie puede quitar el final ni reordenar bloques sin que falle al abrir.
// Formato: «NEX1» | prefijo (4) | { longitud (4, big endian) | cifrado | etiqueta (16) }…

const MAGIA = Buffer.from("NEX1");
const BLOQUE = 64 * 1024;
const ETIQUETA = 16;

const nonce = (prefijo: Buffer, n: number): Buffer => {
  const b = Buffer.alloc(12);
  prefijo.copy(b, 0);
  b.writeBigUInt64BE(BigInt(n), 4);
  return b;
};

export function cifrarArchivo(clave: Buffer, prefijo: Buffer): Transform {
  if (clave.length !== 32 || prefijo.length !== 4) throw new Error("clave o prefijo con medida incorrecta");
  let pendiente = Buffer.alloc(0);
  let n = 0;
  let cabecera = false;
  const bloque = (datos: Buffer, ultimo: boolean): Buffer => {
    const c = createCipheriv("aes-256-gcm", clave, nonce(prefijo, n++));
    c.setAAD(Buffer.from([ultimo ? 1 : 0]));
    const cifrado = Buffer.concat([c.update(datos), c.final()]);
    const largo = Buffer.alloc(4);
    largo.writeUInt32BE(cifrado.length);
    return Buffer.concat([largo, cifrado, c.getAuthTag()]);
  };
  return new Transform({
    transform(trozo: Buffer, _c, hecho) {
      if (!cabecera) {
        this.push(Buffer.concat([MAGIA, prefijo]));
        cabecera = true;
      }
      pendiente = Buffer.concat([pendiente, trozo]);
      // siempre se guarda algo para el último bloque
      while (pendiente.length > BLOQUE) {
        this.push(bloque(pendiente.subarray(0, BLOQUE), false));
        pendiente = pendiente.subarray(BLOQUE);
      }
      hecho();
    },
    flush(hecho) {
      if (!cabecera) this.push(Buffer.concat([MAGIA, prefijo]));
      this.push(bloque(pendiente, true));
      hecho();
    },
  });
}

export function descifrarArchivo(clave: Buffer): Transform {
  let buffer = Buffer.alloc(0);
  let prefijo: Buffer | null = null;
  let n = 0;
  let espera: Buffer | null = null; // el bloque anterior, que solo se sabe si era el último al llegar el siguiente o el final
  const abrir = (cuerpo: Buffer, ultimo: boolean): Buffer => {
    const d = createDecipheriv("aes-256-gcm", clave, nonce(prefijo!, n++));
    d.setAAD(Buffer.from([ultimo ? 1 : 0]));
    d.setAuthTag(cuerpo.subarray(cuerpo.length - ETIQUETA));
    return Buffer.concat([d.update(cuerpo.subarray(0, cuerpo.length - ETIQUETA)), d.final()]);
  };
  return new Transform({
    transform(trozo: Buffer, _c, hecho) {
      try {
        buffer = Buffer.concat([buffer, trozo]);
        if (!prefijo) {
          if (buffer.length < 8) return hecho();
          if (!buffer.subarray(0, 4).equals(MAGIA)) throw new Error("archivo cifrado con formato desconocido");
          prefijo = Buffer.from(buffer.subarray(4, 8));
          buffer = buffer.subarray(8);
        }
        for (;;) {
          if (buffer.length < 4) break;
          const largo = buffer.readUInt32BE(0) + ETIQUETA;
          if (largo > BLOQUE + ETIQUETA) throw new Error("bloque cifrado con una medida imposible");
          if (buffer.length < 4 + largo) break;
          if (espera) this.push(abrir(espera, false));
          espera = Buffer.from(buffer.subarray(4, 4 + largo));
          buffer = buffer.subarray(4 + largo);
        }
        hecho();
      } catch (error) {
        hecho(error as Error);
      }
    },
    flush(hecho) {
      try {
        if (!prefijo || !espera || buffer.length > 0) throw new Error("archivo cifrado incompleto");
        this.push(abrir(espera, true));
        hecho();
      } catch (error) {
        hecho(error as Error);
      }
    },
  });
}
