import { withActor } from "@nodo/db";
import type { Registry } from "@nodo/plugin-sdk";
import type { Pool } from "pg";

// quien ya pasó por aquí en este proceso: evita la consulta en cada petición
export const revisados = new Set<string>();

/**
 * Toda persona tiene un área de Finanzas en su espacio personal. Si nunca tuvo una (ni archivada), se crea con la misma acción de «Nueva área».
 * Idempotente y a prueba de pestañas simultáneas: el candado de la transacción serializa la revisión y la creación.
 * Devuelve true si la creó.
 */
export async function finanzasDeInicio(pool: Pool, registry: Registry, userId: string): Promise<boolean> {
  if (revisados.has(userId)) return false;
  const accion = registry.get("finanzas.crear_finanzas");
  if (!accion?.ejecutar) return false;
  const creada = await withActor(pool, { userId }, async (tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`finanzas-de-inicio:${userId}`]);
    const espacio = (await tx.query("select id from workspaces where owner_id = app.user_id() and kind = 'personal'")).rows[0]?.id as string | undefined;
    if (!espacio) return false;
    if ((await tx.query("select 1 from areas where workspace_id = $1 and module = 'finanzas' limit 1", [espacio])).rowCount) return false;
    await tx.query("select set_config('nodo.module', 'finanzas', true)");
    await accion.ejecutar!({ tx, userId }, accion.entrada.parse({ espacio, nombre: "Finanzas", motivo: "Finanzas de inicio" }));
    return true;
  });
  revisados.add(userId);
  return creada;
}
