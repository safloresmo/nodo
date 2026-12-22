// Las cuentas entre amigos de un área, leídas de sus registros: lo que las acciones y los avisos necesitan sin repetir la cuenta.
import { type GastoDeGrupo, type PagoDeGrupo, type Transferencia, liquidacion, pagosGastoPorGasto, restoSinCuadrar, saldosDelGrupo } from "./amigos.ts";
import { saldos } from "./calculos.ts";
import type { Datos, GastoGuardado, PagoGuardado, PersonaDeGrupo, Reg, DatosDeGrupo } from "./leer.ts";

export interface GrupoLeido {
  id: string;
  version: number;
  d: DatosDeGrupo;
  /** En el orden de su número. */
  personas: Reg<PersonaDeGrupo>[];
  tu: Reg<PersonaDeGrupo>;
  gastos: (Reg<GastoGuardado> & { partes: { id: string; version: number; persona: string; monto: number; unidades: number | null; pedido: number | null }[] })[];
  pagos: Reg<PagoGuardado>[];
  /** Lo que cada persona tiene a favor (positivo) o debe (negativo), con lo ya pagado. */
  saldos: Map<string, number>;
  gasto_por_gasto: number;
  /** Lo que la cuenta del grupo lleva de más o de menos frente a tu saldo en el grupo (con signo); 0 si todo cuadra. No cuenta en el patrimonio. */
  resto: number;
  /** Lo que lleva la cuenta del grupo en tus cuentas: solo lo que anotaste (+: te deben, −: debes). */
  saldo_cuenta: number;
}

export function gruposDelArea(datos: Datos): GrupoLeido[] {
  const grupos = datos.grupos ?? [];
  if (grupos.length === 0) return [];
  const saldoCuentas = saldos(datos.movimientos.map((m) => m.d));
  return grupos.map((g) => {
    const personas = (datos.grupo_personas ?? []).filter((p) => p.d.grupo === g.id).sort((a, b) => a.d.numero - b.d.numero);
    const tu = personas.find((p) => p.d.tuyo) ?? personas[0]!;
    const partes = (datos.grupo_partes ?? []).filter((p) => p.d.grupo === g.id);
    const gastos = (datos.grupo_gastos ?? [])
      .filter((x) => x.d.grupo === g.id)
      .map((x) => ({ ...x, partes: partes.filter((p) => p.d.gasto === x.id).map((p) => ({ id: p.id, version: p.version, persona: p.d.persona, monto: p.d.monto, unidades: p.d.unidades ?? null, pedido: p.d.pedido ?? null })) }))
      .sort((a, b) => (a.d.fecha < b.d.fecha ? -1 : a.d.fecha > b.d.fecha ? 1 : a.id < b.id ? -1 : 1));
    const pagos = (datos.grupo_pagos ?? []).filter((p) => p.d.grupo === g.id).sort((a, b) => (a.d.fecha < b.d.fecha ? -1 : a.d.fecha > b.d.fecha ? 1 : a.id < b.id ? -1 : 1));
    const ids = personas.map((p) => p.id);
    const deGasto: GastoDeGrupo[] = gastos.map((x) => ({ id: x.id, pago: x.d.pago, monto: x.d.monto, partes: x.partes.map((p) => ({ persona: p.persona, monto: p.monto })) }));
    const dePago: PagoDeGrupo[] = pagos.map((p) => ({ de: p.d.de, a: p.d.a, monto: p.d.monto }));
    const s = saldosDelGrupo(ids, deGasto, dePago);
    return {
      id: g.id,
      version: g.version,
      d: g.d,
      personas,
      tu,
      gastos,
      pagos,
      saldos: s,
      gasto_por_gasto: pagosGastoPorGasto(deGasto),
      resto: restoSinCuadrar(saldoCuentas.get(g.d.cuenta) ?? 0, s.get(tu.id) ?? 0),
      saldo_cuenta: saldoCuentas.get(g.d.cuenta) ?? 0,
    };
  });
}

/** Cuánto es tu parte de un gasto. */
export const tuParte = (g: GrupoLeido, gasto: GrupoLeido["gastos"][number]): number => gasto.partes.find((p) => p.persona === g.tu.id)?.monto ?? 0;

/** Los pagos que dejarían a todos a mano, con los menos posibles. Se calcula donde se usa, no al leer el área. */
export const liquidacionDe = (g: GrupoLeido): Transferencia[] => liquidacion(g.saldos, new Map(g.personas.map((p) => [p.id, p.d.numero])));

/** Lo que cada cuenta de grupo lleva de más (o de menos) y no cuenta en el patrimonio. */
export function restosPorCuenta(datos: Datos): Map<string, number> {
  return new Map(gruposDelArea(datos).filter((g) => g.resto !== 0).map((g) => [g.d.cuenta, g.resto]));
}
