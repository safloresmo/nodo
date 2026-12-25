import { createHash, randomUUID } from "node:crypto";
import { DomainError } from "@nodo/core";
import { applyChange, createCollection } from "@nodo/db";
import type { Tx } from "@nodo/db";
import { type ActionDef, camposDeDinero, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { area, delArea, id, motivo, puedeDefinir } from "./comun.ts";
import { CUARTOS_DE_FABRICA, type CuartoActual, ETIQUETA_DE_TIPO, LARGO_DE_NOMBRE, TOPE_DE_CUARTOS, cuartoDeLista, planear, type TipoDeCuarto } from "./cuartos.ts";
import { COLECCION_DE_CUARTOS, TIPOS_DE_CUARTO } from "./esquema.ts";
import { coleccionesDe } from "./leer.ts";
import { resumenDeLecturas } from "./lecturas.ts";

// Los cuartos de cada casa. Sin elegir los suyos vale la lista de siempre; al definirlos se guardan en la colección «cuartos»
// (un registro por cuarto) y todo lo que usa un cuarto (cosas y quehaceres) se revisa contra esa lista, en la base y aquí.

export interface Cuartos {
  /** ¿La casa ya eligió los suyos? Si no, es la lista de siempre. */
  configurado: boolean;
  /** Cambia con cada cambio de la lista: quien edita la manda para no pisar a otra persona. */
  version: string;
  cuartos: CuartoActual[];
}

export async function leerCuartos(tx: Tx, areaId: string): Promise<Cuartos> {
  const { rows } = await tx.query(
    `select r.id, r.version, r.data from records r join collections c on c.id = r.collection_id
      where c.area_id = $1 and c.key = 'cuartos' and c.owner_module = 'casa' and not c.archived and not r.archived order by (r.data ->> 'orden')::int, r.id`,
    [areaId],
  );
  if (rows.length === 0) return { configurado: false, version: "de-fabrica", cuartos: CUARTOS_DE_FABRICA.map((c, i) => ({ ...c, id: null, version: 0, orden: i })) };
  const version = createHash("sha1").update(rows.map((r) => `${r.id}:${r.version}`).join(",")).digest("hex").slice(0, 16);
  return { configurado: true, version, cuartos: rows.map((r, i) => ({ id: r.id as string, version: r.version as number, orden: i, nombre: String(r.data.nombre), tipo: (TIPOS_DE_CUARTO as readonly string[]).includes(r.data.tipo) ? (r.data.tipo as TipoDeCuarto) : "otro" })) };
}

/** Cuántas cosas, quehaceres y plantas guarda cada cuarto (por el nombre con que están guardados). */
export async function usosDeCuartos(tx: Tx, areaId: string): Promise<Map<string, { cosas: number; quehaceres: number; plantas: number }>> {
  const { rows } = await tx.query(
    `select r.data ->> 'cuarto' as cuarto, c.key, count(*)::int as n from records r join collections c on c.id = r.collection_id
      where r.area_id = $1 and not r.archived and c.owner_module = 'casa' and c.key in ('cosas', 'quehaceres', 'plantas') and r.data ->> 'cuarto' is not null group by 1, 2`,
    [areaId],
  );
  const usos = new Map<string, { cosas: number; quehaceres: number; plantas: number }>();
  for (const r of rows) {
    const u = usos.get(r.cuarto) ?? { cosas: 0, quehaceres: 0, plantas: 0 };
    u[r.key as "cosas" | "quehaceres" | "plantas"] = r.n;
    usos.set(r.cuarto, u);
  }
  return usos;
}

/** El cuarto de la casa que la persona nombró (sin importar mayúsculas ni acentos); si no existe, dice cuáles hay. */
export async function elegirCuarto(tx: Tx, areaId: string, nombre: string): Promise<string> {
  const lista = (await leerCuartos(tx, areaId)).cuartos;
  const hallado = cuartoDeLista(lista, nombre);
  if (hallado) return hallado;
  throw new DomainError("invalido", `no hay un cuarto «${nombre}» en esta casa: los que hay son ${lista.map((c) => c.nombre).join(", ")}. Quien define la casa los cambia con «definir_cuartos»`);
}

const nombre = z.string().trim().min(1).max(LARGO_DE_NOMBRE);

export const accionesDeCuartos: ActionDef[] = [
  defineAction({
    id: "casa.ver_cuartos",
    descripcion: "Los cuartos de esta casa, en su orden, cada uno con su dibujo («tipo») y cuántas cosas, quehaceres y plantas guarda. Una casa que no eligió los suyos tiene la lista de siempre (Cocina, Baño, Recámara, Sala, Comedor, Lavandería, Patio, Toda la casa y Otro). «version» es lo que se manda a «definir_cuartos» para no pisar un cambio ajeno. Solo lee.",
    permiso: "leer",
    entrada: z.strictObject({ area }),
    salida: z.record(z.string(), z.unknown()),
    area: delArea,
    ejemplo: (e) => ({ area: e.area }),
    async ejecutar({ tx }, e) {
      await coleccionesDe(tx, e.area);
      const [c, usos, define, medido] = await Promise.all([leerCuartos(tx, e.area), usosDeCuartos(tx, e.area), puedeDefinir(tx, e.area), resumenDeLecturas(tx, e.area)]);
      return {
        configurado: c.configurado,
        version: c.version,
        tope: TOPE_DE_CUARTOS,
        puede_definir: define,
        tipos: TIPOS_DE_CUARTO.map((t) => ({ tipo: t, dibujo: ETIQUETA_DE_TIPO[t] })),
        cuartos: c.cuartos.map((x) => ({ nombre: x.nombre, tipo: x.tipo, fijo: x.nombre === "Toda la casa" || x.nombre === "Otro", cosas: usos.get(x.nombre)?.cosas ?? 0, quehaceres: usos.get(x.nombre)?.quehaceres ?? 0, plantas: usos.get(x.nombre)?.plantas ?? 0, ...(medido.porCuarto.has(x.nombre) ? { lecturas: medido.porCuarto.get(x.nombre) } : {}) })),
        energia_mes: medido.energia_mes,
        solar_mes: medido.solar_mes,
      };
    },
  }),

  defineAction({
    id: "casa.definir_cuartos",
    descripcion: `Define los cuartos de esta casa: la lista COMPLETA y en orden (hasta ${TOPE_DE_CUARTOS}, nombres de hasta ${LARGO_DE_NOMBRE} letras, sin repetidos aunque cambien mayúsculas o acentos). Sirve para añadir, renombrar, ordenar y quitar de una vez. Cada cuarto lleva «nombre» y, si quieres, su dibujo «tipo» (sin él se sugiere por el nombre: «Recámara 2» se dibuja como recámara). Para renombrar uno, ponle «antes» con su nombre de hoy: lo que ya guarda ese cuarto pasa al nombre nuevo, todo en una operación que «deshacer_carga» (con su «lote») revierte entera. Un cuarto que no pones se quita; si tenía cosas, quehaceres o plantas, di a dónde pasan en «pasan_a» ({ "Lavado": "Toda la casa" }); nada se pierde. «Toda la casa» y «Otro» siempre existen. Manda la «version» que leíste con «ver_cuartos»: si otra persona cambió la lista, responde «conflicto». Solo quien define la casa. Con «prueba»: true se comprueba sin guardar.`,
    permiso: "definicion",
    prueba: true,
    entrada: z.strictObject({
      area,
      cuartos: z.array(z.strictObject({ nombre, tipo: z.enum(TIPOS_DE_CUARTO).optional().describe("Cómo se dibuja: cocina, bano, recamara, sala, comedor, sala_comedor, lavado, patio, estudio, cochera, pasillo u otro."), antes: nombre.optional().describe("Cómo se llama hoy, si es un cuarto que ya existe con otro nombre.") })).min(1).max(TOPE_DE_CUARTOS).describe("La lista completa, en el orden en que se mostrará."),
      pasan_a: z.record(z.string(), z.string()).optional().describe("Para cada cuarto que quitas y tiene cosas, quehaceres o plantas: a cuál pasan."),
      version: z.string().max(60).optional().describe("La «version» que leíste con «ver_cuartos»."),
      motivo,
      prueba: camposDeDinero.prueba,
    }),
    salida: z.object({
      cuartos: z.array(z.object({ nombre: z.string(), tipo: z.string() })),
      version: z.string(),
      creados: z.number().int(),
      renombrados: z.array(z.object({ de: z.string(), a: z.string() })),
      quitados: z.array(z.string()),
      pasaron: z.object({ cosas: z.number().int(), quehaceres: z.number().int(), plantas: z.number().int() }),
      sin_cambios: z.boolean(),
      lote: id.nullable().describe("«deshacer_carga» con este lote lo deja como estaba."),
      prueba: z.literal(true).optional(),
    }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, cuartos: [{ nombre: "Recámara 1", antes: "Recámara" }, { nombre: "Recámara 2" }, { nombre: "Baño" }, { nombre: "Lavado", antes: "Lavandería" }, { nombre: "Cocina" }, { nombre: "Sala-comedor", antes: "Sala" }, { nombre: "Toda la casa" }, { nombre: "Otro" }], pasan_a: { Comedor: "Sala-comedor", Patio: "Otro" }, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const colecciones = await coleccionesDe(tx, e.area);
      await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`casa:cuartos:${e.area}`]);
      const actual = await leerCuartos(tx, e.area);
      if (e.version !== undefined && e.version !== actual.version) throw new DomainError("conflicto", "alguien más cambió los cuartos mientras los editabas: léelos otra vez con «ver_cuartos» y repite");
      const usos = await usosDeCuartos(tx, e.area);
      const plan = planear(actual.cuartos, e.cuartos, e.pasan_a ?? {}, new Map([...usos].map(([k, u]) => [k, u.cosas + u.quehaceres + u.plantas])));
      if ("error" in plan) throw new DomainError("invalido", plan.error);
      const lista = plan.lista.map((c) => ({ nombre: c.nombre, tipo: c.tipo as string }));
      if (!plan.crear.length && !plan.cambiar.length && !plan.quitar.length && !plan.mover.size) {
        return { cuartos: lista, version: actual.version, creados: 0, renombrados: [], quitados: [], pasaron: { cosas: 0, quehaceres: 0, plantas: 0 }, sin_cambios: true, lote: null };
      }
      const lote = randomUUID();
      const coleccion = colecciones.cuartos ?? (await createCollection(tx, { areaId: e.area, key: "cuartos", name: COLECCION_DE_CUARTOS.nombre, schema: { campos: COLECCION_DE_CUARTOS.campos, orden: Object.keys(COLECCION_DE_CUARTOS.campos) }, reason: e.motivo, ownerModule: "casa", moduleWritesOnly: true })).id;
      // la lista primero: lo que se mueve después ya encuentra su cuarto nuevo (y al deshacer se vuelve en orden inverso)
      for (const q of plan.quitar) await applyChange(tx, { collectionId: coleccion, recordId: q.id, change: { kind: "archive", version: q.version }, reason: e.motivo, batch: lote });
      for (const c of plan.cambiar) await applyChange(tx, { collectionId: coleccion, recordId: c.id, change: { kind: "update", patch: c.patch, version: c.version }, reason: e.motivo, unit: "centavos", batch: lote });
      for (const c of plan.crear) await applyChange(tx, { collectionId: coleccion, change: { kind: "create", data: c }, reason: e.motivo, unit: "centavos", batch: lote });
      const pasaron = { cosas: 0, quehaceres: 0, plantas: 0 };
      if (plan.mover.size) {
        const { rows } = await tx.query(
          `select r.id, r.version, r.collection_id, c.key, r.data ->> 'cuarto' as cuarto from records r join collections c on c.id = r.collection_id
            where r.area_id = $1 and not r.archived and c.owner_module = 'casa' and c.key in ('cosas', 'quehaceres', 'plantas') and r.data ->> 'cuarto' = any($2::text[]) order by r.id`,
          [e.area, [...plan.mover.keys()]],
        );
        for (const r of rows) {
          await applyChange(tx, { collectionId: r.collection_id, recordId: r.id, change: { kind: "update", patch: { cuarto: plan.mover.get(r.cuarto)! }, version: r.version }, reason: e.motivo, unit: "centavos", batch: lote });
          pasaron[r.key as "cosas" | "quehaceres" | "plantas"]++;
        }
      }
      return { cuartos: lista, version: (await leerCuartos(tx, e.area)).version, creados: plan.crear.length, renombrados: plan.renombrados, quitados: plan.quitados, pasaron, sin_cambios: false, lote };
    },
  }),
];
