import { type AvisosDeModulo, MESES_DEL_ANIO, agregarPorMes, diasConRegistro, primerMes } from "@nodo/plugin-sdk";

// Lo que Salud aporta a «Tu año»: los días en que entrenaste, uno por cuadrito, tu mejor racha y cuánto cambió tu peso entre el primer y el último pesaje del año.

/** La racha de días seguidos más larga y el mes (0 a 11) en que terminó. */
export function mejorRacha(dias: string): { largo: number; mes: number } {
  let largo = 0;
  let mes = 0;
  let actual = 0;
  const bisiesto = dias.length === 366;
  const meses = [31, bisiesto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const mesDe = (i: number) => {
    let resto = i;
    for (let m = 0; m < 12; m++) {
      if (resto < meses[m]!) return m;
      resto -= meses[m]!;
    }
    return 11;
  };
  for (let i = 0; i < dias.length; i++) {
    actual = dias[i] === "1" ? actual + 1 : 0;
    if (actual > largo) {
      largo = actual;
      mes = mesDe(i);
    }
  }
  return { largo, mes };
}

export const anioSalud: NonNullable<AvisosDeModulo["anio"]> = async ({ tx, userId, area, anio }) => {
  const base = { area, modulo: "salud", fecha: "fecha", anio, userId } as const;
  const [entrenos, pesajes] = await Promise.all([agregarPorMes(tx, { ...base, coleccion: "entrenos" }), agregarPorMes(tx, { ...base, coleccion: "pesajes" })]);
  const registros = entrenos.total + pesajes.total;
  if (entrenos.total === 0) return { registros, lamina: null };
  const { dias, con } = await diasConRegistro(tx, { ...base, coleccion: "entrenos" });
  const racha = mejorRacha(dias);
  let nota: string | undefined;
  if (pesajes.total >= 2) {
    const { rows } = await tx.query(
      `select (select (r.data->>'kilos')::float8 from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.area_id = $1 and c.owner_module = 'salud' and c.key = 'pesajes' and not r.archived and r.created_by = $2 and r.data->>'fecha' between $3 and $4 order by r.data->>'fecha', r.data->>'medido_en' nulls last limit 1) as primero,
              (select (r.data->>'kilos')::float8 from records r join collections c on c.id = r.collection_id where r.area_id = $1 and c.area_id = $1 and c.owner_module = 'salud' and c.key = 'pesajes' and not r.archived and r.created_by = $2 and r.data->>'fecha' between $3 and $4 order by r.data->>'fecha' desc, r.data->>'medido_en' desc nulls last limit 1) as ultimo`,
      [area, userId, `${anio}-01-01`, `${anio}-12-31`],
    );
    const dif = Math.round((rows[0].ultimo - rows[0].primero) * 10) / 10;
    nota = dif === 0 ? "Tu peso quedó igual que a principios de año." : `Tu peso ${dif > 0 ? "subió" : "bajó"} ${Math.abs(dif)} kg en el año.`;
  }
  const desde = (await primerMes(tx, { ...base, coleccion: "entrenos" })) ?? 0;
  return {
    registros,
    lamina: {
      titulo: "Tu cuerpo",
      frase: `Entrenaste ${con} ${con === 1 ? "día" : "días"}${racha.largo >= 3 ? `. Tu mejor racha fue en ${MESES_DEL_ANIO[racha.mes]}, de ${racha.largo} días seguidos` : ""}.`,
      ...(nota ? { nota } : {}),
      dibujo: { tipo: "tejido", dias },
      meses: entrenos.n,
      desde,
    },
  };
};
