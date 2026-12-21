import { createReadStream, createWriteStream } from "node:fs";
import { chmod, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";

// Dónde viven los archivos de exportación. Hoy, un disco local (la máquina no tiene almacenamiento de objetos) con una
// carpeta de acceso solo para quien corre el servidor; el día que haya R2, otra implementación de esta misma interfaz
// guarda y lee de ahí sin cambiar nada más. Los archivos ya van cifrados: el almacén no sabe de claves.

export interface AlmacenDeExportaciones {
  /** Para escribir un archivo nuevo; no existe para quien lo lea hasta `confirmar`. */
  nuevo(id: string): Promise<{ salida: Writable; confirmar(): Promise<number>; descartar(): Promise<void> }>;
  abrir(id: string): Readable;
  borrar(id: string): Promise<void>;
  /** Los ids que hay (completos o a medias) y cuándo se tocaron por última vez, para limpiar lo huérfano. */
  listar(): Promise<{ id: string; tocado: Date; completo: boolean }[]>;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const comprobar = (id: string): string => {
  if (!ID.test(id)) throw new Error("id de exportación no válido");
  return id;
};

export function almacenEnDisco(carpeta: string): AlmacenDeExportaciones {
  const final = (id: string) => join(carpeta, `${comprobar(id)}.nex`);
  const parcial = (id: string) => join(carpeta, `${comprobar(id)}.nex.parcial`);
  return {
    async nuevo(id) {
      await mkdir(carpeta, { recursive: true, mode: 0o700 });
      await chmod(carpeta, 0o700);
      const salida = createWriteStream(parcial(id), { mode: 0o600, flags: "wx" });
      return {
        salida,
        async confirmar() {
          await rename(parcial(id), final(id));
          return (await stat(final(id))).size;
        },
        async descartar() {
          salida.destroy();
          await rm(parcial(id), { force: true });
        },
      };
    },
    abrir: (id) => createReadStream(final(id)),
    borrar: async (id) => {
      await rm(final(id), { force: true });
      await rm(parcial(id), { force: true });
    },
    async listar() {
      const salida: { id: string; tocado: Date; completo: boolean }[] = [];
      for (const nombre of await readdir(carpeta).catch(() => [] as string[])) {
        const m = /^([0-9a-f-]{36})\.nex(\.parcial)?$/.exec(nombre);
        if (m && ID.test(m[1]!)) salida.push({ id: m[1]!, tocado: (await stat(join(carpeta, nombre))).mtime, completo: !m[2] });
      }
      return salida;
    },
  };
}
