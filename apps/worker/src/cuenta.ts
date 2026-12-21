import { createHash, randomBytes } from "node:crypto";
import { PassThrough, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type Pool, type Tx, withActor } from "@nodo/db";
import type { AlmacenDeExportaciones } from "./almacen.ts";
import { cifrarArchivo } from "./cifrado.ts";
import { type Manejador, motivoDeFallo } from "./cola.ts";
import { ZipEnFlujo } from "./zip.ts";

// Los trabajos de la privacidad de una persona: armar su exportación, borrarla a su hora y borrar
// una cuenta pasado su plazo. Cada uno actúa como la persona (la seguridad por filas decide qué entra al archivo) o,
// para el borrado definitivo, sin actor, por una función que solo corre con el plazo cumplido.

/** Lo que el núcleo sabe escribir en un archivo: se pasa desde afuera para que el trabajo no dependa de él. */
export interface SalidaDeExportacion {
  archivo(ruta: string, producir: (escribir: (trozo: string | Uint8Array) => Promise<void>) => Promise<void>): Promise<void>;
}
export type Exportador = (tx: Tx, salida: SalidaDeExportacion, identidad: { correo: string | null } | null) => Promise<void>;

export interface ConfigDeExportaciones {
  pool: Pool;
  almacen: AlmacenDeExportaciones;
  exportador: Exportador;
  /** Lo que solo el servicio de acceso sabe de la persona (su correo). */
  identidad?: (userId: string) => Promise<{ correo: string | null } | null>;
  /** Lo que más puede pesar un archivo ya comprimido y cifrado (200 MB por omisión). */
  topeDeArchivo?: number;
  /** Lo que más pueden ocupar a la vez todos los archivos listos (500 MB por omisión). */
  topeTotal?: number;
}

const HORA_MS = 3_600_000;
const sinActor = <T>(pool: Pool, fn: (tx: Tx) => Promise<T>) => withActor(pool, null, fn);

export const TOPE_DE_ARCHIVO = 200 * 1024 * 1024;
export const TOPE_TOTAL = 500 * 1024 * 1024;

/** Cuenta, mide y firma lo que pasa, y corta si el archivo se pasa del tope. */
function medidor(tope: number) {
  const hash = createHash("sha256");
  let bytes = 0;
  const t = new Transform({
    transform(trozo: Buffer, _c, hecho) {
      bytes += trozo.length;
      if (bytes > tope) return hecho(new Error(`la exportación pasa de ${tope >= 1_048_576 ? `${Math.round(tope / 1_048_576)} MB` : `${Math.round(tope / 1024)} KB`}`));
      hash.update(trozo);
      hecho(null, trozo);
    },
  });
  return { t, huella: () => hash.digest("hex") };
}

async function barrer(o: Pick<ConfigDeExportaciones, "pool" | "almacen">): Promise<void> {
  const vivas = new Set((await sinActor(o.pool, (tx) => tx.query("select id from app.export_live()"))).rows.map((r) => r.id as string));
  // lo que no es una exportación lista y lleva más de una hora (un parcial que quedó, un archivo ya bajado o caducado)
  for (const f of await o.almacen.listar()) if (!vivas.has(f.id) && Date.now() - f.tocado.getTime() > HORA_MS) await o.almacen.borrar(f.id);
}

export function manejadorDeExportacion(o: ConfigDeExportaciones): Manejador {
  const tope = o.topeDeArchivo ?? TOPE_DE_ARCHIVO;
  return async (t) => {
    const id = t.key.replace(/^exportar:/, "");
    const estado = (await t.actuar((tx) => tx.query("select state from export_files where id = $1", [id]))).rows[0]?.state;
    if (estado !== "pending") return; // ya se hizo, falló o la persona se fue
    const falla = (motivo: string) => t.actuar((tx) => tx.query("select app.export_failed($1, $2)", [id, motivo]));

    const usado = Number((await sinActor(o.pool, (tx) => tx.query("select coalesce(sum(size), 0) as n from app.export_live()"))).rows[0].n);
    if (usado + tope > (o.topeTotal ?? TOPE_TOTAL)) {
      await falla("no hay espacio ahora: vuelve a pedirla en un rato");
      return;
    }
    const clave = randomBytes(32);
    const destino = await o.almacen.nuevo(id);
    try {
      const plano = new PassThrough();
      const { t: medida, huella } = medidor(tope);
      const tuberia = pipeline(plano, medida, cifrarArchivo(clave, randomBytes(4)), destino.salida);
      tuberia.catch(() => {}); // si falla antes de que se la espere, no es un rechazo sin atender; abajo se espera de verdad
      // si la tubería falla (disco lleno, tope), el zip deja de esperar «drain» porque `plano` emite el error
      const zip = new ZipEnFlujo(plano);
      const identidad = o.identidad ? await o.identidad(t.userId) : null;
      try {
        await t.actuar((tx) => o.exportador(tx, zip, identidad));
        await zip.cerrar();
        plano.end();
      } catch (error) {
        plano.destroy(error as Error);
        await tuberia.catch(() => {});
        throw error;
      }
      await tuberia;
      const tamano = await destino.confirmar();
      try {
        await t.actuar((tx) => tx.query("select app.export_ready($1, $2, $3, $4, '24 hours'::interval)", [id, tamano, huella(), clave]));
      } catch (error) {
        await o.almacen.borrar(id);
        throw error;
      }
    } catch (error) {
      await destino.descartar().catch(() => {});
      console.error(`exportación falló: ${error instanceof Error ? error.name : "error"}`);
      await falla(motivoDeFallo(error));
    }
    // de paso, lo que algún cierre brusco dejó a medias
    await barrer(o).catch(() => {});
  };
}

/** A su hora (24 horas después), o cuando se pide limpiar: el archivo se va de disco y la clave de la base. */
export function manejadorDeLimpieza(o: Pick<ConfigDeExportaciones, "pool" | "almacen">): Manejador {
  return async (t) => {
    const id = t.key.replace(/^limpiar:/, "");
    await o.almacen.borrar(id);
    await t.actuar((tx) => tx.query("select app.export_discard($1)", [id]));
    await barrer(o);
  };
}

/** El borrado definitivo de una cuenta cuyo plazo se cumplió: sus archivos de exportación primero, luego la base. */
export function manejadorDeBorrado(o: Pick<ConfigDeExportaciones, "pool" | "almacen">): Manejador {
  return async (t) => {
    for (const r of (await t.actuar((tx) => tx.query("select id from export_files"))).rows) await o.almacen.borrar(r.id);
    const hecho = (await sinActor(o.pool, (tx) => tx.query("select app.purge_account($1, $2) as hecho", [t.userId, t.ahora]))).rows[0].hecho as boolean;
    if (hecho) console.log("cuenta borrada tras su plazo");
    await barrer(o);
  };
}
