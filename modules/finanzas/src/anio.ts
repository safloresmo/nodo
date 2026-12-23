import { type AvisosDeModulo, MESES_DEL_ANIO, agregarPorMes, mesQueDestaca, primerMes } from "@nodo/plugin-sdk";

// Lo que Finanzas aporta a «Tu año»: lo que entró, lo que salió y lo que quedó, en pesos y mes por mes. Las mismas cuentas que «Tu semana»
// (sin traspasos ni pagos de tarjeta; el apoyo familiar no es ingreso), agregadas en SQL.

const IMPORTE = "(r.data->>'importe')::numeric";
const PESOS = "r.data->>'moneda' = 'MXN'";
const SIN_SALDO_INICIAL = "r.data->>'clase' <> 'saldo_inicial'";

export const anioFinanzas: NonNullable<AvisosDeModulo["anio"]> = async ({ tx, userId, area, anio }) => {
  const base = { area, modulo: "finanzas", coleccion: "movimientos", fecha: "fecha", anio, userId } as const;
  const todos = await agregarPorMes(tx, { ...base, donde: SIN_SALDO_INICIAL });
  if (todos.total === 0) return { registros: 0, lamina: null };
  const gasto = await agregarPorMes(tx, { ...base, suma: `-${IMPORTE}`, donde: `${PESOS} and r.data->>'clase' in ('gasto', 'compra_meses', 'reembolso')` });
  const ingreso = await agregarPorMes(tx, { ...base, suma: IMPORTE, donde: `${PESOS} and r.data->>'clase' = 'ingreso' and coalesce(btrim(r.data->>'procedencia'), '') !~* '^(apoyo|regalo|familia)'` });
  const salio = gasto.suma.map(Math.round);
  const entro = ingreso.suma.map(Math.round);
  const sumar = (v: number[]) => v.reduce((a, x) => a + x, 0);
  if (sumar(salio) <= 0 && sumar(entro) <= 0) return { registros: todos.total, lamina: null };
  const quedo = sumar(entro) - sumar(salio);
  const caro = mesQueDestaca(salio);
  const desde = (await primerMes(tx, { ...base, donde: SIN_SALDO_INICIAL })) ?? 0;
  return {
    registros: todos.total,
    lamina: {
      titulo: "Tu dinero",
      frase: `${quedo >= 0 ? "Entró más de lo que salió" : "Salió más de lo que entró"}${caro >= 0 ? `, y tu mes más caro fue ${MESES_DEL_ANIO[caro]}` : ""}.`,
      dinero: quedo,
      nota: "Es lo que entró menos lo que salió en pesos, sin contar traspasos, pagos de tarjeta ni apoyo familiar.",
      dibujo: { tipo: "tiras", meses: entro, extra: salio, dinero: true },
      meses: todos.n,
      desde,
    },
  };
};
