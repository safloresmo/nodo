import { DomainError } from "@nodo/core";
import { applyChange, hoyDe } from "@nodo/db";
import type { Tx } from "@nodo/db";
import { type ActionDef, defineAction } from "@nodo/plugin-sdk";
import { z } from "zod";
import { area, delArea, motivo } from "./comun.ts";
import { elegirCuarto } from "./cuartos-acciones.ts";
import { coleccionesDe } from "./leer.ts";

// Lo que la casa mide por su cuenta (Home Assistant u otro): temperatura y humedad por cuarto, energía y solar del día.
// Se guarda lo último de cada cosa, no cada medición: temperatura y humedad, una por cuarto; energía y solar, una por día.

export const TIPOS_DE_LECTURA = ["temperatura", "humedad", "energia", "solar"] as const;
type Tipo = (typeof TIPOS_DE_LECTURA)[number];
export const UNIDAD_DE: Record<Tipo, string> = { temperatura: "°C", humedad: "%", energia: "kWh", solar: "kWh" };
const DEL_DIA: Tipo[] = ["energia", "solar"];

export interface Lectura {
  tipo: Tipo;
  cuarto: string | null;
  valor: number;
  unidad: string;
  momento: string;
}

export async function leerLecturas(tx: Tx, areaId: string): Promise<Lectura[]> {
  const { rows } = await tx.query(
    `select r.data from records r join collections c on c.id = r.collection_id
      where c.area_id = $1 and c.key = 'lecturas' and c.owner_module = 'casa' and not c.archived and not r.archived`,
    [areaId],
  );
  return rows.map((r) => r.data as Lectura);
}

/** Lo último de cada cuarto y lo que va del mes en energía y solar (suma de los días del mes). */
export async function resumenDeLecturas(tx: Tx, areaId: string) {
  const [lecturas, hoy] = [await leerLecturas(tx, areaId), await hoyDe(tx)];
  const mes = hoy.slice(0, 7);
  const porCuarto = new Map<string, Partial<Record<"temperatura" | "humedad", { valor: number; unidad: string; momento: string }>>>();
  const mensual: Record<"energia" | "solar", { kwh: number; dias: Set<string> }> = { energia: { kwh: 0, dias: new Set() }, solar: { kwh: 0, dias: new Set() } };
  for (const l of lecturas) {
    if (l.tipo === "temperatura" || l.tipo === "humedad") {
      if (l.cuarto) porCuarto.set(l.cuarto, { ...porCuarto.get(l.cuarto), [l.tipo]: { valor: l.valor, unidad: l.unidad, momento: l.momento } });
    } else if (l.momento.startsWith(mes)) {
      mensual[l.tipo].kwh += l.valor;
      mensual[l.tipo].dias.add(l.momento.slice(0, 10));
    }
  }
  const total = (t: "energia" | "solar") => (mensual[t].dias.size ? { mes, kwh: Math.round(mensual[t].kwh * 100) / 100, dias: mensual[t].dias.size } : null);
  return { porCuarto, energia_mes: total("energia"), solar_mes: total("solar") };
}

export const accionesDeLecturas: ActionDef[] = [
  defineAction({
    id: "casa.anotar_lectura",
    descripcion: "Anota lo que la casa mide por su cuenta (lo manda Home Assistant u otro sistema): «temperatura» (°C) y «humedad» (%) de un cuarto, y «energia» o «solar» (kWh) del día. Solo se guarda lo último: la temperatura y la humedad de cada cuarto se reemplazan; la energía y lo solar son un total por día, y el último del día gana. «cuarto» es el nombre del cuarto en esta casa (sin importar mayúsculas ni acentos); energía y solar pueden ir sin cuarto. «momento» es cuándo se midió (fecha y hora con zona; sin él, ahora); una lectura más vieja que la guardada se ignora. No abre ni cierra nada: solo anota.",
    permiso: "datos",
    prueba: true,
    entrada: z.strictObject({
      area,
      tipo: z.enum(TIPOS_DE_LECTURA),
      valor: z.number().finite().min(-90).max(10000000),
      cuarto: z.string().trim().min(1).max(40).nullish().describe("Obligatorio en temperatura y humedad."),
      unidad: z.enum(["°C", "%", "kWh"]).optional().describe("La de siempre del tipo: °C, % o kWh."),
      momento: z.iso.datetime({ offset: true }).optional(),
      motivo,
      prueba: z.literal(true).optional().describe("true: se comprueba sin guardar."),
    }),
    salida: z.object({ guardada: z.boolean(), cuarto: z.string().nullable(), tipo: z.string(), valor: z.number(), unidad: z.string(), momento: z.string(), prueba: z.literal(true).optional() }),
    area: delArea,
    ejemplo: (e) => ({ area: e.area, tipo: "temperatura" as const, cuarto: "Sala", valor: 22.5, motivo: "ejemplo" }),
    async ejecutar({ tx }, e) {
      const del_dia = DEL_DIA.includes(e.tipo);
      if (!del_dia && !e.cuarto) throw new DomainError("invalido", `la ${e.tipo} es de un cuarto: manda «cuarto»`);
      if (e.unidad && e.unidad !== UNIDAD_DE[e.tipo]) throw new DomainError("invalido", `la unidad de ${e.tipo} es ${UNIDAD_DE[e.tipo]}`);
      if (e.tipo === "humedad" && (e.valor < 0 || e.valor > 100)) throw new DomainError("invalido", "la humedad va de 0 a 100");
      if (del_dia && e.valor < 0) throw new DomainError("invalido", `la ${e.tipo} del día no puede ser negativa`);
      if (e.tipo === "temperatura" && (e.valor < -60 || e.valor > 100)) throw new DomainError("invalido", "esa temperatura no es de un cuarto: va en °C");
      const colecciones = await coleccionesDe(tx, e.area);
      const cuarto = e.cuarto ? await elegirCuarto(tx, e.area, e.cuarto) : null;
      const ahora = new Date();
      const momento = e.momento ?? ahora.toISOString();
      if (Date.parse(momento) > ahora.getTime() + 3600_000) throw new DomainError("invalido", "el momento está en el futuro");
      const clave = del_dia ? `${e.tipo}|${cuarto ?? ""}|${momento.slice(0, 10)}` : `${e.tipo}|${cuarto}`;
      const salida = { cuarto, tipo: e.tipo, valor: e.valor, unidad: UNIDAD_DE[e.tipo], momento };
      if (e.prueba) return { guardada: false, ...salida, prueba: true as const };
      await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`casa:lectura:${e.area}:${clave}`]);
      const coleccion = colecciones.lecturas;
      if (!coleccion) throw new DomainError("invalido", "esta área todavía no guarda lecturas: quien la administra la pone al día («actualizar_casa»)");
      const previa = (await tx.query("select id, version, data from records where collection_id = $1 and not archived and data ->> 'clave' = $2", [coleccion, clave])).rows[0];
      if (previa && Date.parse(String(previa.data.momento)) >= Date.parse(momento)) return { guardada: false, ...salida };
      const data = { clave, ...salida };
      if (previa) await applyChange(tx, { collectionId: coleccion, recordId: previa.id, change: { kind: "update", patch: data, version: previa.version }, reason: e.motivo, unit: "centavos" });
      else await applyChange(tx, { collectionId: coleccion, change: { kind: "create", data }, reason: e.motivo, unit: "centavos" });
      return { guardada: true, ...salida };
    },
  }),
];
