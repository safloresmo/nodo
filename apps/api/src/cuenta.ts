import { Readable } from "node:stream";
import { DomainError } from "@nodo/core";
import { type Actor, type Pool, withActor } from "@nodo/db";
import { type ActionDef } from "@nodo/plugin-sdk";
import { type AlmacenDeExportaciones, descifrarArchivo } from "@nodo/worker";
import type { Hono } from "hono";

// Lo de la cuenta de una persona que solo la API puede hacer: pedir que la sesión sea reciente, dejar a una cuenta con el
// borrado pedido solo con lo que necesita (ver su estado, exportar y cancelar) y entregar una exportación una sola vez.

/** Lo único que una sesión puede hacer con el borrado de su cuenta pedido: es como en el mostrador de «Tu cuenta se borrará el…». */
export const PERMITIDAS_EN_BORRADO = new Set(["nucleo.quien_soy", "nucleo.estado_de_cuenta", "nucleo.cancelar_borrado_de_cuenta", "nucleo.exportar_mis_datos", "nucleo.ver_mis_exportaciones"]);

export interface SesionDeAcceso {
  user: { id: string };
  session: { createdAt: Date | string };
}

const haceMinutos = (sesion: SesionDeAcceso | null): number => (sesion ? (Date.now() - new Date(sesion.session.createdAt).getTime()) / 60_000 : Infinity);

export function guardiaDeCuenta(pool: Pool) {
  // shortcut: memoria de un solo proceso y 10 s de vida; la base es la que manda (llaves, widgets y trabajos ya no sirven por su cuenta)
  const memoria = new Map<string, { enBorrado: boolean; hasta: number }>();
  const enBorrado = async (userId: string): Promise<boolean> => {
    const visto = memoria.get(userId);
    if (visto && visto.hasta > Date.now()) return visto.enBorrado;
    const { rows } = await withActor(pool, { userId }, (tx) => tx.query("select requested_at from app.account_state()"));
    const hay = Boolean(rows[0]?.requested_at);
    if (memoria.size > 2000) memoria.clear();
    memoria.set(userId, { enBorrado: hay, hasta: Date.now() + 10_000 });
    return hay;
  };
  return {
    /** Antes de ejecutar una acción: sesión reciente si la acción la pide, y nada de lo demás con el borrado pedido. */
    async revisar(actor: Actor, accion: ActionDef | undefined, sesion: SesionDeAcceso | null): Promise<void> {
      if (actor.keyId || !accion) return;
      if (accion.sesionReciente && haceMinutos(sesion) > accion.sesionReciente) {
        throw new DomainError("sin_permiso", `esta acción pide que hayas iniciado sesión hace menos de ${accion.sesionReciente} minutos: vuelve a entrar y repítela`, { reautenticar: true, minutos: accion.sesionReciente });
      }
      if (!PERMITIDAS_EN_BORRADO.has(accion.id) && (await enBorrado(actor.userId))) {
        throw new DomainError("sin_permiso", "tu cuenta tiene el borrado pedido: puedes exportar tus datos o cancelarlo desde «Tu cuenta»", { cuenta: "en_borrado" });
      }
    },
    /** Tras ejecutar: lo que cambia el estado de la cuenta se ve en la siguiente petición, no en diez segundos. */
    olvidar(userId: string): void {
      memoria.delete(userId);
    },
  };
}

export interface ConfigDeDescargas {
  pool: Pool;
  almacen: AlmacenDeExportaciones;
  sesion: (headers: Headers) => Promise<SesionDeAcceso | null>;
  /** Minutos desde que la persona inició sesión para poder bajar su archivo. */
  sesionRecienteMin?: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Bajar una exportación: solo su dueña, con sesión (nunca con llave) abierta hace poco, por POST (un enlace de otro sitio no
 * la gasta) y una sola vez. El archivo se descifra al pasar y se borra al terminar, se complete la descarga o no.
 */
export function montarDescargas(app: Hono, o: ConfigDeDescargas): void {
  const minutos = o.sesionRecienteMin ?? 10;
  app.post("/api/v1/exportaciones/:id/descargar", async (c) => {
    if (c.req.header("authorization")) throw new DomainError("sin_permiso", "una exportación se baja con tu sesión, no con una llave");
    const sesion = await o.sesion(c.req.raw.headers);
    if (!sesion) throw new DomainError("sin_sesion", "hace falta iniciar sesión");
    if (haceMinutos(sesion) > minutos) throw new DomainError("sin_permiso", `para bajar tus datos hace falta haber iniciado sesión hace menos de ${minutos} minutos: vuelve a entrar`, { reautenticar: true, minutos });
    // el sondeo del cliente comprueba la sesión antes de la descarga real y no gasta nada
    if (c.req.header("x-nodo-sondeo")) return c.body(null, 204);
    const id = c.req.param("id");
    const actor = { userId: sesion.user.id };
    const entrega = UUID.test(id) ? (await withActor(o.pool, actor, (tx) => tx.query("select * from app.export_claim($1)", [id]))).rows[0] : undefined;
    if (!entrega) throw new DomainError("no_existe", "esa exportación no está lista, ya se bajó o caducó");
    const cifrado = o.almacen.abrir(id);
    const claro = cifrado.pipe(descifrarArchivo(Buffer.from(entrega.out_key)));
    cifrado.once("error", (error) => claro.destroy(error));
    claro.once("close", () => {
      void o.almacen.borrar(id).catch(() => {});
      void withActor(o.pool, actor, (tx) => tx.query("select app.export_discard($1)", [id])).catch(() => {});
    });
    const dia = new Date().toISOString().slice(0, 10);
    return new Response(Readable.toWeb(claro) as ReadableStream, {
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="nodo-datos-${dia}.zip"`,
        "cache-control": "no-store",
        "x-nodo-sha256": entrega.out_sha,
      },
    });
  });
}
