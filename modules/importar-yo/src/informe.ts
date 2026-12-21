import type { ResultadoImportacion } from "./importar.ts";
import { type Plan, sumaDeControl } from "./plan.ts";
import type { Aviso } from "./tipos.ts";

// El informe es anónimo: conteos, nombres de áreas, colecciones y campos, y sumas de control. Nunca un valor.

/** Los avisos juntos por clase y detalle, con cuántos son y dónde (los primeros). */
export function agruparAvisos(avisos: Aviso[]): string[] {
  const grupos = new Map<string, string[]>();
  for (const a of avisos) {
    const k = `${a.codigo}${a.detalle ? ` [${a.detalle}]` : ""}`;
    grupos.set(k, [...(grupos.get(k) ?? []), a.donde]);
  }
  return [...grupos].map(([k, donde]) => `aviso: ${k} × ${donde.length} (${donde.slice(0, 3).join(", ")}${donde.length > 3 ? ` y ${donde.length - 3} más` : ""})`);
}

/** Lo que traería la importación, sin tocar la base: para mirar el plan antes de escribir nada. */
export function informeDelPlan(plan: Plan): string[] {
  const l: string[] = [];
  for (const o of plan.omitidas) l.push(`área omitida: ${o.area} (${o.motivo})`);
  for (const a of plan.areas) {
    const vivos = a.colecciones.reduce((n, c) => n + c.registros.filter((r) => !r.archivado).length, 0);
    const total = a.colecciones.reduce((n, c) => n + c.registros.length, 0);
    l.push(`área ${a.ref} → ${a.modulo}: ${a.colecciones.length} colecciones, ${vivos}+${total - vivos} registros, ${a.tableros.length} tableros, ${a.libro.length} renglones de libro`);
    for (const c of a.colecciones) {
      const v = c.registros.filter((r) => !r.archivado).length;
      l.push(`  ${c.clave}: ${v}+${c.registros.length - v} suma ${sumaDeControl(c.registros.map((r) => ({ datos: r.datos, archivado: r.archivado })))}`);
    }
  }
  l.push(...agruparAvisos(plan.avisos));
  return l;
}

export function informeDeResultado(r: ResultadoImportacion): string[] {
  const l = [`creados ${r.creados}, repetidos ${r.repetidos}, tableros ${r.tableros_creados} nuevos y ${r.tableros_repetidos} ya estaban, libro de «yo» importado ${r.libro_importado}`];
  for (const o of r.omitidas) l.push(`área omitida: ${o.area} (${o.motivo})`);
  if (r.cambiados.length) l.push(`cambiaron en «yo» desde la importación anterior (no se tocaron): ${r.cambiados.map((c) => `${c.area}.${c.clave} ×${c.n}`).join(", ")}`);
  for (const c of r.cuentas) l.push(`  ${c.area}.${c.clave}: ${c.esperado.vivos}+${c.esperado.archivados} → ${c.real.vivos}+${c.real.archivados}, suma ${c.esperado.suma === c.real.suma ? "igual" : "DISTINTA"}${c.rechazados ? `, ${c.rechazados} rechazados` : ""}`);
  for (const v of r.verificacion) l.push(`${v.ok ? "ok   " : "FALLA"} ${v.regla}: ${v.detalle}`);
  l.push(...agruparAvisos(r.avisos));
  l.push(r.ok ? "CUADRA" : "NO CUADRA");
  return l;
}
