import type { Tx } from "@nodo/db";
import type { ActionContext, ActionDef } from "@nodo/plugin-sdk";

// Lo que Personas une con lo que ya existe, sin importar de otros módulos: se le entregan sus acciones de lectura (Para regalar, Casa y
// Cuentas entre amigos) y se llaman con la sesión de quien está. Solo se resuelve cuando la persona ligó a alguien; nunca se copia
// una persona de allá, solo se guarda a cuál apunta. Si algo no se puede leer, no hay dato: nunca un error ni una vista más ancha.

export interface Proveedores {
  regalos: ActionDef | undefined;
  casa: ActionDef | undefined;
  amigos: ActionDef | undefined;
}
export type Tipo = "regalos" | "amigos" | "casa";
export interface Opcion {
  tipo: Tipo;
  ref: Record<string, string>;
  nombre: string;
  detalle: string | null;
}
export interface Liga {
  tipo: Tipo;
  nombre: string;
  detalle: string | null;
  ir: string | null;
}

const MAX_AREAS = 4;
const clave = (tipo: string, ref: Record<string, unknown>) => `${tipo}|${JSON.stringify(Object.entries(ref).sort(([a], [b]) => (a < b ? -1 : 1)))}`;

/** Corre una lectura de otro módulo sin que un fallo suyo estropee la transacción: si falla, no hay dato. */
async function intentar<T>(tx: Tx, f: () => Promise<T>): Promise<T | null> {
  await tx.query("savepoint personas_liga");
  try {
    const r = await f();
    await tx.query("release savepoint personas_liga");
    return r;
  } catch {
    await tx.query("rollback to savepoint personas_liga");
    return null;
  }
}

const leerRegalos = (ctx: ActionContext, prov: Proveedores) => (prov.regalos ? intentar(ctx.tx, async () => ((await prov.regalos!.ejecutar!(ctx, {})) as { personas: any[] }).personas) : Promise.resolve(null));
const leerCasa = (ctx: ActionContext, prov: Proveedores, area: string) => (prov.casa ? intentar(ctx.tx, async () => ((await prov.casa!.ejecutar!(ctx, { area, campos: ["personas"] })) as { personas: any[] }).personas) : Promise.resolve(null));
const leerAmigos = (ctx: ActionContext, prov: Proveedores, area: string) => (prov.amigos ? intentar(ctx.tx, async () => ((await prov.amigos!.ejecutar!(ctx, { area })) as { cuentas: any[] }).cuentas) : Promise.resolve(null));
const areasDe = async (tx: Tx, modulo: string): Promise<{ id: string; name: string }[]> => (await tx.query("select id, name from areas where module = $1 and not archived order by created_at, id limit $2", [modulo, MAX_AREAS])).rows;

/** El cumpleaños que guarda «Para regalar» de cada persona ligada ahí (solo de las que se piden). */
export async function regalosPorPersona(ctx: ActionContext, prov: Proveedores, ids: string[]): Promise<Map<string, { mes: number; dia: number; anio: number | null }>> {
  const salida = new Map<string, { mes: number; dia: number; anio: number | null }>();
  if (!ids.length) return salida;
  const enlaces = (await ctx.tx.query("select person_id, ref from people_links where kind = 'regalos' and person_id = any ($1)", [ids])).rows;
  const lista = enlaces.length ? await leerRegalos(ctx, prov) : null;
  for (const l of enlaces) {
    const c = lista?.find((p) => p.id === l.ref.persona)?.fechas?.find((f: any) => f.tipo === "cumple");
    if (c) salida.set(l.person_id, { mes: c.mes, dia: c.dia, anio: c.anio ?? null });
  }
  return salida;
}

/** Lo que se puede ligar y todavía no está ligado a ninguna persona. */
export async function ofrecerLigas(ctx: ActionContext, prov: Proveedores): Promise<Opcion[]> {
  const ocupadas = new Set((await ctx.tx.query("select kind, ref from people_links")).rows.map((r) => clave(r.kind, r.ref)));
  const salida: Opcion[] = [];
  const poner = (o: Opcion) => {
    if (!ocupadas.has(clave(o.tipo, o.ref))) salida.push(o);
  };
  for (const p of (await leerRegalos(ctx, prov)) ?? []) poner({ tipo: "regalos", ref: { persona: p.id }, nombre: p.nombre, detalle: p.relacion ?? "En Para regalar" });
  for (const a of prov.casa ? await areasDe(ctx.tx, "casa") : []) {
    for (const p of (await leerCasa(ctx, prov, a.id)) ?? []) if (p.persona !== ctx.userId && p.estado === "acceso") poner({ tipo: "casa", ref: { area: a.id, persona: p.persona }, nombre: p.nombre, detalle: `Vive en ${a.name}` });
  }
  for (const a of prov.amigos ? await areasDe(ctx.tx, "finanzas") : []) {
    for (const c of (await leerAmigos(ctx, prov, a.id)) ?? []) {
      for (const p of c.personas ?? []) if (!p.tuyo) poner({ tipo: "amigos", ref: { area: a.id, grupo: c.grupo, persona: p.persona }, nombre: p.nombre, detalle: `En «${c.nombre}»` });
    }
  }
  return salida;
}

const NO_ESTA = { nombre: "Ya no está a tu alcance", detalle: "Lo que ligaste cambió o ya no lo ves: puedes quitar la liga." };

/** Lo ligado a una persona, leído ahora. Una liga que ya no se puede leer se dice y se puede quitar. */
export async function ligasDe(ctx: ActionContext, prov: Proveedores, persona: string): Promise<Liga[]> {
  const enlaces = (await ctx.tx.query("select kind, ref from people_links where person_id = $1 order by kind", [persona])).rows as { kind: Tipo; ref: Record<string, string> }[];
  const salida: Liga[] = [];
  for (const l of enlaces) {
    if (l.kind === "regalos") {
      const p = ((await leerRegalos(ctx, prov)) ?? []).find((x) => x.id === l.ref.persona);
      const ideas = p ? (p.ideas as { estado: string }[]).filter((i) => i.estado === "idea").length : 0;
      salida.push(p ? { tipo: "regalos", nombre: p.nombre, detalle: ideas ? `${ideas} ${ideas === 1 ? "idea" : "ideas"} de regalo` : "En Para regalar", ir: `/regalos/${p.id}` } : { tipo: "regalos", ...NO_ESTA, ir: null });
    } else if (l.kind === "casa") {
      const p = ((await leerCasa(ctx, prov, l.ref.area!)) ?? []).find((x) => x.persona === l.ref.persona);
      salida.push(p ? { tipo: "casa", nombre: p.nombre, detalle: "Vive en tu casa", ir: `/a/${l.ref.area}` } : { tipo: "casa", ...NO_ESTA, ir: null });
    } else {
      const c = ((await leerAmigos(ctx, prov, l.ref.area!)) ?? []).find((x) => x.grupo === l.ref.grupo);
      const yo = c?.personas?.find((x: any) => x.tuyo);
      const el = c?.personas?.find((x: any) => x.persona === l.ref.persona);
      if (!c || !el) {
        salida.push({ tipo: "amigos", ...NO_ESTA, ir: null });
        continue;
      }
      const deuda = (c.liquidacion ?? []).find((t: any) => (t.de === el.persona && t.a === yo?.persona) || (t.de === yo?.persona && t.a === el.persona));
      const detalle = !deuda ? `En «${c.nombre}»: están a mano` : deuda.de === el.persona ? `En «${c.nombre}»: te debe $${deuda.monto}` : `En «${c.nombre}»: le debes $${deuda.monto}`;
      salida.push({ tipo: "amigos", nombre: el.nombre, detalle, ir: `/a/${l.ref.area}/finanzas/amigos` });
    }
  }
  return salida;
}
