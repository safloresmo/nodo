import { type Actor, type Pool, withActor } from "@nodo/db";
import { type ResultadoImportacion, importarDeYo } from "./importar.ts";
import type { OpcionesPlan } from "./plan.ts";
import type { ExportacionYo } from "./tipos.ts";

// Una importación es una sola transacción: si no cuadra, o es un ensayo, se deshace entera y solo queda el informe.

class Revertida extends Error {
  resultado: ResultadoImportacion;
  constructor(resultado: ResultadoImportacion) {
    super("importación revertida");
    this.resultado = resultado;
  }
}

export async function correrImportacion(pool: Pool, actor: Actor, o: { espacio: string; exportacion: ExportacionYo; motivo: string; prueba?: boolean } & OpcionesPlan): Promise<{ resultado: ResultadoImportacion; guardado: boolean }> {
  try {
    const resultado = await withActor(pool, actor, async (tx) => {
      const r = await importarDeYo(tx, o);
      // una corrida real que no cuadra no deja nada: es peor un dato a medias que ninguno
      if (o.prueba || !r.ok) throw new Revertida(r);
      return r;
    });
    return { resultado, guardado: true };
  } catch (e) {
    if (e instanceof Revertida) return { resultado: e.resultado, guardado: false };
    throw e;
  }
}

/** El espacio del usuario: el único donde es miembro, o el que se pida. */
export async function espacioDe(pool: Pool, actor: Actor, pedido?: string): Promise<string> {
  const { rows } = await withActor(pool, actor, (tx) => tx.query("select workspace_id from memberships where user_id = $1", [actor.userId]));
  const ids = rows.map((r) => r.workspace_id as string);
  if (pedido) {
    if (!ids.includes(pedido)) throw new Error("ese usuario no es miembro del espacio pedido");
    return pedido;
  }
  if (ids.length !== 1) throw new Error(`el usuario es miembro de ${ids.length} espacios: elige uno con --espacio <uuid>`);
  return ids[0]!;
}
