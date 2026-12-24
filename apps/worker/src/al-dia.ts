import { DomainError } from "@nodo/core";
import type { Pool } from "@nodo/db";
import { type Registry, runAction } from "@nodo/plugin-sdk";
import type { Manejador } from "./cola.ts";

// La puesta al día automática: cuando una versión trae tableros o campos nuevos de un módulo, cada área recibe lo suyo sin que nadie
// toque «Poner al día». Un trabajo por área (la cola los programa por huella, ver `app.schedule_area_updates`) que corre las mismas
// acciones del botón, con `automatico`: lo que la persona editó o archivó se respeta. Repetirla no cambia nada.

export interface ConfigDeAlDia {
  pool: Pool;
  registro: Registry;
  /** Pausa tras cada área para no cargar el servidor; 200 ms por omisión. */
  pausaMs?: number;
}

/** Qué acciones ponen al día un área de cada módulo; los demás usan la de la plantilla. Las de «antes» suman campos nuevos primero. */
const PROPIA: Record<string, string> = { salud: "salud.actualizar_salud", finanzas: "finanzas.actualizar_area", trabajo: "trabajo.actualizar_trabajo", impuestos: "impuestos.actualizar_impuestos", auto: "auto.actualizar_auto", mascotas: "mascotas.actualizar_mascotas", estudio: "estudio.actualizar_estudio", ver: "ver.actualizar_ver", viajes: "viajes.actualizar_viajes" };
const ANTES: Record<string, string> = { proyectos: "proyectos.actualizar_proyectos", casa: "casa.actualizar_casa" };
const PLANTILLA = "nucleo.actualizar_tableros_de_plantilla";
const MOTIVO = "puesta al día automática";

export function manejadorDeAlDia(c: ConfigDeAlDia): Manejador {
  return async (t) => {
    const [area, huella] = t.key.split(":") as [string, string];
    const vivo = await t.actuar(async (tx) => (await tx.query("select module from areas where id = $1 and not archived", [area])).rows[0]?.module as string | undefined);
    if (!vivo) return;
    const entrada = { area, motivo: MOTIVO, automatico: true };
    const correr = (id: string) => runAction(c.pool, c.registro, { userId: t.userId }, id, entrada);
    // «invalido»: esa área no tiene nada que poner al día con esa acción (un área de la plantilla de antes, un librero sin activar)
    const sinNada = (e: unknown) => {
      if (e instanceof DomainError && e.code === "invalido") return null;
      throw e;
    };
    if (ANTES[vivo]) await correr(ANTES[vivo]!);
    const propia = PROPIA[vivo];
    if (!propia) await correr(PLANTILLA).catch(sinNada);
    else await correr(propia).catch((e) => (vivo === "viajes" ? correr(PLANTILLA) : Promise.reject(e))).catch(sinNada);
    await t.actuar((tx) => tx.query("select app.mark_area_updated($1, $2)", [area, huella]));
    await new Promise((r) => setTimeout(r, c.pausaMs ?? 200));
  };
}
