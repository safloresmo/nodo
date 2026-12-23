import { type AvisosDeModulo, MESES_DEL_ANIO, agregarPorMes, mesQueDestaca, primerMes } from "@nodo/plugin-sdk";

// Lo que «Por comprar» aporta a «Tu año»: lo que compraste de tu lista, mes por mes. Sin importes: cada deseo tiene su moneda.

const COMPRADO = "r.data->>'estado' = 'Comprado' or r.data->>'comprado' = 'true'";

export const anioDeseados: NonNullable<AvisosDeModulo["anio"]> = async ({ tx, userId, area, anio }) => {
  const base = { area, modulo: "deseados", coleccion: "deseados", fecha: "comprado_el", anio, userId, donde: COMPRADO } as const;
  const r = await agregarPorMes(tx, base);
  if (r.total === 0) return { registros: 0, lamina: null };
  const mes = mesQueDestaca(r.n);
  const desde = (await primerMes(tx, base)) ?? 0;
  return {
    registros: r.total,
    lamina: {
      titulo: "Tus deseos",
      frase: `Compraste ${r.total} ${r.total === 1 ? "cosa" : "cosas"} de tu lista${r.total > 1 && mes >= 0 ? `. Tu mejor mes fue ${MESES_DEL_ANIO[mes]}` : ""}.`,
      dibujo: { tipo: "bolsas", meses: r.n },
      meses: r.n,
      desde,
    },
  };
};
