import { normalizeConcept } from "@nodo/core";
import type { Tx } from "@nodo/db";
import type { EmpleoDeHoras, HorarioDeHoras, ReciboDeHoras, TurnoDeHoras } from "./horas.ts";

// Lo que «Por comprar» lee de Trabajo para saber cuánto vale una hora de quien mira: por la base y con su permiso, sin copiar ni escribir
// nada allá. Un área de Trabajo que quien mira no puede leer simplemente no existe para esta cuenta. Un módulo no importa de otro.

const TOPE = 5_000;
const N = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const T = (v: unknown) => (typeof v === "string" && v !== "" ? v : null);

export interface OrigenDeHoras {
  /** Hay al menos un área de Trabajo en el espacio personal de quien mira. */
  hay_trabajo: boolean;
  recibos: ReciboDeHoras[];
  empleos: EmpleoDeHoras[];
  turnos: TurnoDeHoras[];
  horarios: HorarioDeHoras[];
}

const DIAS: Record<string, number> = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };
const diasDe = (v: unknown): number[] =>
  (Array.isArray(v) ? v : []).flatMap((x) => {
    const i = typeof x === "string" ? DIAS[normalizeConcept(x)] : undefined;
    return i === undefined ? [] : [i];
  });

/** Los recibos recientes y lo necesario para contar sus horas, solo del espacio personal de quien mira: un Trabajo que le compartieron es de otra persona. */
export async function leerOrigenDeHoras(tx: Tx, hoy: string): Promise<OrigenDeHoras> {
  const origen: OrigenDeHoras = { hay_trabajo: false, recibos: [], empleos: [], turnos: [], horarios: [] };
  const { rows: areas } = await tx.query("select a.id from areas a join workspaces w on w.id = a.workspace_id where a.module = 'trabajo' and not a.archived and w.kind = 'personal' and w.owner_id = app.user_id() order by a.created_at, a.id");
  origen.hay_trabajo = areas.length > 0;
  // medio año basta para encontrar tres meses con recibo; antes de eso ya no es el sueldo de ahora
  const desde = new Date(Date.parse(`${hoy.slice(0, 7)}-01T00:00:00Z`) - 183 * 86_400_000).toISOString().slice(0, 10);
  for (const { id: area } of areas) {
    const { rows } = await tx.query("select key, id from collections where area_id = $1 and owner_module = 'trabajo' and not archived and key = any($2)", [area, ["recibos", "empleos", "turnos", "horarios"]]);
    const cols = Object.fromEntries(rows.map((r) => [r.key as string, r.id as string]));
    if (!cols.recibos || !cols.empleos) continue;
    const { rows: recibos } = await tx.query("select data from records where collection_id = $1 and not archived and data->>'fecha_pago' >= $2 order by data->>'fecha_pago' desc limit $3", [cols.recibos, desde, TOPE]);
    for (const { data: d } of recibos) {
      if (!T(d.empleo) || !T(d.fecha_pago) || !T(d.periodo_desde) || !T(d.periodo_hasta)) continue;
      origen.recibos.push({ empleo: d.empleo, fecha_pago: d.fecha_pago, periodo_desde: d.periodo_desde, periodo_hasta: d.periodo_hasta, neto: N(d.neto) ?? 0, moneda: T(d.moneda) ?? "MXN" });
    }
    if (!recibos.length) continue;
    const desdeTurnos = recibos.map((r) => r.data.periodo_desde as string).sort()[0]!;
    for (const e of (await tx.query("select id, data from records where collection_id = $1 and not archived", [cols.empleos])).rows) origen.empleos.push({ id: e.id, jornada_horas: N(e.data.jornada_horas) });
    if (cols.turnos) {
      const { rows: turnos } = await tx.query("select data from records where collection_id = $1 and not archived and data->>'fecha' >= $2 and data->>'fecha' <= $3 limit $4", [cols.turnos, desdeTurnos, hoy, TOPE * 4]);
      for (const { data: d } of turnos) origen.turnos.push({ empleo: String(d.empleo ?? ""), fecha: String(d.fecha ?? ""), entrada: String(d.entrada ?? ""), salida: T(d.salida), descanso_min: N(d.descanso_min) ?? 0, estado: String(d.estado ?? "") });
    }
    if (cols.horarios) {
      for (const { data: d } of (await tx.query("select data from records where collection_id = $1 and not archived", [cols.horarios])).rows) {
        if (!T(d.entrada) || !T(d.salida)) continue;
        origen.horarios.push({ empleo: String(d.empleo ?? ""), dias: diasDe(d.dias), entrada: d.entrada, salida: d.salida, descanso_min: N(d.descanso_min) ?? 0, desde: T(d.desde), hasta: T(d.hasta) });
      }
    }
  }
  return origen;
}
