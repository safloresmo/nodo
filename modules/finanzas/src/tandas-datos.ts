// Las tandas de un área, leídas de sus registros: lo que el resumen, las proyecciones y las acciones necesitan sin repetir la cuenta.
import { saldos, sumarDias } from "./calculos.ts";
import type { Datos } from "./leer.ts";
import { type DatosDeTanda, type LecturaDeTanda, type LugarDeTanda, type PagoDeTanda, dineroDeOtros, leerTanda } from "./tandas.ts";

export interface TandaLeida {
  id: string;
  version: number;
  d: DatosDeTanda;
  lugares: LugarDeTanda[];
  pagos: (PagoDeTanda & { id: string; lote: string | null })[];
  lectura: LecturaDeTanda;
  /** El saldo de la cuenta de la tanda: positivo, te deben; negativo, debes. */
  saldo: number;
}

export function tandasDelArea(datos: Datos, hoy: string): TandaLeida[] {
  const tandas = datos.tandas ?? [];
  if (tandas.length === 0) return [];
  const saldo = saldos(datos.movimientos.map((m) => m.d));
  return tandas.map((t) => {
    const lugares: LugarDeTanda[] = (datos.tanda_lugares ?? [])
      .filter((l) => l.d.tanda === t.id)
      .map((l) => ({ id: l.id, nombre: l.d.nombre, numero: l.d.numero, tuyo: !!l.d.tuyo, entregado: l.d.entregado ?? null, entregado_monto: l.d.entregado_monto ?? null, entrega_operacion: l.d.entrega_operacion ?? null }));
    const pagos = (datos.tanda_pagos ?? []).filter((p) => p.d.tanda === t.id).map((p) => ({ id: p.id, lugar: p.d.lugar, turno: p.d.turno, fecha: p.d.fecha, monto: p.d.monto, lote: p.d.lote ?? null }));
    return { id: t.id, version: t.version, d: t.d, lugares, pagos, lectura: leerTanda(t.d, lugares, pagos, hoy), saldo: saldo.get(t.d.cuenta) ?? 0 };
  });
}

/** Las cuentas de contraparte de una tanda o de una cuenta entre amigos: no son cuentas de la persona y no entran a las listas de deudas ni de cuentas. */
export const cuentasDeTanda = (datos: Datos): Set<string> => new Set([...(datos.tandas ?? []).map((t) => t.d.cuenta), ...(datos.grupos ?? []).map((g) => g.d.cuenta)]);

/** Lo que guardas de otros por tandas que organizas: está en tus cuentas pero no es tuyo. */
export function dineroAjeno(datos: Datos): number {
  const saldo = saldos(datos.movimientos.map((m) => m.d));
  return (datos.tandas ?? []).reduce((a, t) => a + dineroDeOtros(t.d.rol, saldo.get(t.d.cuenta) ?? 0), 0);
}

/** Los pagos que te faltan por poner de las tandas en que participas, con el día en que tocan (lo atrasado, hoy), hasta `hasta`. */
export function pagosPendientesDeTandas(datos: Datos, hoy: string, hasta: string): { tanda: string; nombre: string; fecha: string; resta: number; cuenta: string | null; cuenta_tanda: string }[] {
  const salida: { tanda: string; nombre: string; fecha: string; resta: number; cuenta: string | null; cuenta_tanda: string }[] = [];
  for (const t of tandasDelArea(datos, hoy)) {
    if (t.d.rol !== "participo" || t.lectura.terminada) continue;
    for (const f of t.lectura.matriz.filter((m) => m.tuyo)) {
      for (const c of f.celdas) {
        if (c.resta <= 0) continue;
        const fecha = t.lectura.turnos.find((x) => x.numero === c.turno)!.fecha;
        // un turno que ya se entregó y sigue sin pagar es una deuda de hoy; uno futuro, de su fecha
        if ((fecha < hoy ? hoy : fecha) <= hasta) salida.push({ tanda: t.id, nombre: t.d.nombre, fecha: fecha < hoy ? hoy : fecha, resta: c.resta, cuenta: t.d.cuenta_pago ?? null, cuenta_tanda: t.d.cuenta });
      }
    }
  }
  return salida;
}

/** Tu turno por cobrar de cada tanda en que participas, si cae de hoy a `dias` días: entrada esperada, no ingreso. */
export function cobrosEsperados(datos: Datos, hoy: string, dias: number): { tanda: string; nombre: string; fecha: string; monto: number }[] {
  const hasta = sumarDias(hoy, dias);
  return tandasDelArea(datos, hoy).flatMap((t) => {
    const turno = t.d.rol === "participo" ? t.lectura.mio?.tu_turno : null;
    return turno && turno.fecha >= hoy && turno.fecha <= hasta ? [{ tanda: t.id, nombre: t.d.nombre, fecha: turno.fecha, monto: turno.monto }] : [];
  });
}
