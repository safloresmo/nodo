import { type AvisosDeModulo, MESES_DEL_ANIO, agregarPorMes, mesQueDestaca, primerMes } from "@nodo/plugin-sdk";

// Lo que Trabajo aporta a «Tu año»: las horas de los turnos que trabajaste, mes por mes (entrada a salida, menos el descanso sin pago).

const HORAS = "extract(epoch from (r.data->>'salida')::timestamptz - (r.data->>'entrada')::timestamptz) / 3600.0 - coalesce((r.data->>'descanso_min')::numeric, 0) / 60.0";
const TRABAJADO = "r.data->>'estado' = 'Trabajado' and r.data->>'salida' is not null and r.data->>'entrada' is not null";

export const anioTrabajo: NonNullable<AvisosDeModulo["anio"]> = async ({ tx, userId, area, anio }) => {
  const base = { area, modulo: "trabajo", coleccion: "turnos", fecha: "fecha", anio, userId, donde: TRABAJADO } as const;
  const r = await agregarPorMes(tx, { ...base, suma: HORAS });
  if (r.total === 0) return { registros: 0, lamina: null };
  const horas = r.suma.map((h) => Math.max(0, Math.round(h * 10) / 10));
  const total = Math.round(horas.reduce((a, x) => a + x, 0));
  if (total <= 0) return { registros: r.total, lamina: null };
  const mes = mesQueDestaca(horas);
  const desde = (await primerMes(tx, base)) ?? 0;
  return {
    registros: r.total,
    lamina: {
      titulo: "Tu trabajo",
      frase: `Trabajaste ${r.total} ${r.total === 1 ? "turno" : "turnos"}${mes >= 0 && r.total > 1 ? `. El mes con más horas fue ${MESES_DEL_ANIO[mes]}` : ""}.`,
      valor: `${total.toLocaleString("es-MX")} h`,
      dibujo: { tipo: "checador", meses: horas },
      meses: r.n,
      desde,
    },
  };
};
