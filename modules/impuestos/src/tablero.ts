import { type Source, type Summaries, comprobarRespuesta, computeBlock, coleccionesDelTablero, presupuestoDeLectura } from "@nodo/blocks";
import { DomainError, type Schema } from "@nodo/core";
import type { Tx } from "@nodo/db";
import { perfilVigente } from "./calculos.ts";
import { type Datos, hoyDe, leer } from "./leer.ts";
import { leerOrigen } from "./origen.ts";
import { acumulableAnterior } from "./contexto.ts";
import { calcularResumen, paraBloques } from "./resumen.ts";

// Un tablero con lo que pinta cada bloque, calculado en el momento desde quien lo pide. shortcut: es la misma lectura que hacen
// los demás módulos (un módulo no importa de otro); pasar a un ayudante común del SDK si llega otro módulo.

export async function verTablero(tx: Tx, tablero: string, hoyPedido?: string, ejercicioPedido?: number) {
  const t = (await tx.query("select id, area_id, name, version, definition from dashboards where id = $1", [tablero])).rows[0];
  const bloques = (t.definition as { bloques: { id: string; tipo: string; opciones: Record<string, any> }[] }).bloques;
  const hoy = hoyPedido ?? (await hoyDe(tx));
  // un área de la plantilla genérica todavía no es del módulo: se pinta con sus colecciones y los bloques de resumen salen con error
  let resumenes: Summaries | undefined;
  try {
    const datos: Datos = await leer(tx, t.area_id);
    const ejercicio = ejercicioPedido ?? Number(hoy.slice(0, 4));
    const perfil = perfilVigente(datos.perfiles, ejercicio);
    const origen = await leerOrigen(tx, datos, ejercicio, { finanzas: perfil?.d.area_finanzas ?? null, trabajo: perfil?.d.area_trabajo ?? null });
    resumenes = paraBloques(calcularResumen(datos, origen, ejercicio, hoy, await acumulableAnterior(tx, datos, ejercicio)));
  } catch (error) {
    if (!(error instanceof DomainError && error.code === "invalido")) throw error;
  }
  const pedidas = coleccionesDelTablero(bloques as never);
  const lectura = presupuestoDeLectura();
  const { rows: cols } = await tx.query("select id, schema from collections where id = any($1::uuid[]) and not archived", [pedidas]);
  const fuentes = new Map<string, Source>();
  for (const c of cols) {
    const pedidos = lectura.siguiente();
    const { rows } = await tx.query("select r.id, r.version, r.data, r.created_at from records r where r.collection_id = $1 and not r.archived order by r.id desc limit $2", [c.id, pedidos]);
    lectura.leidos(rows.length, pedidos);
    // el texto de lo apuntado por cada campo «relacion» (su primer campo)
    const etiquetas: Record<string, string> = {};
    const ids = new Set<string>();
    for (const [k, def] of Object.entries((c.schema as Schema).campos)) if (def.tipo === "relacion") for (const r of rows) if (typeof r.data[k] === "string") ids.add(r.data[k]);
    if (ids.size) {
      const { rows: apuntados } = await tx.query("select r.id, r.data, c.schema from records r join collections c on c.id = r.collection_id where r.id = any($1::uuid[])", [[...ids]]);
      for (const p of apuntados) {
        const primero = ((p.schema as Schema).orden ?? Object.keys((p.schema as Schema).campos))[0]!;
        etiquetas[p.id] = String(p.data[primero] ?? "");
      }
    }
    fuentes.set(c.id, { esquema: c.schema, etiquetas, registros: rows.map((x) => ({ id: x.id, version: x.version, datos: x.data, creado: x.created_at.toISOString() })) });
  }
  const datosDeBloques = Object.fromEntries(bloques.map((b) => [b.id, computeBlock(b as never, (c) => fuentes.get(c), hoy, resumenes)]));
  comprobarRespuesta(datosDeBloques);
  return { tablero: t.id as string, nombre: t.name as string, version: t.version as number, definicion: t.definition, datos: datosDeBloques };
}
