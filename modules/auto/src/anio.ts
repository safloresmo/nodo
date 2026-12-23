import { type AvisosDeModulo, MESES_DEL_ANIO, limitesDeAnio, mesMayor } from "@nodo/plugin-sdk";
import { kmDelPeriodo, lecturasDeKm } from "./calculos.ts";

// Lo que Auto aporta a «Tu año»: los kilómetros de cada mes sumando todos tus autos, con las mismas lecturas del tablero que usa el resto
// de Auto. Solo se traen las lecturas (auto, fecha, km) desde el año anterior, no los renglones enteros.

const finDeMes = (anio: number, m: number) => new Date(Date.UTC(anio, m + 1, 0)).toISOString().slice(0, 10);

export const anioAuto: NonNullable<AvisosDeModulo["anio"]> = async ({ tx, userId, area, anio }) => {
  const { desde, hasta } = limitesDeAnio(anio);
  const { rows } = await tx.query(
    `select r.data->>'auto' as auto, r.data->>'fecha' as fecha, (r.data->>'km')::int as km
       from records r join collections c on c.id = r.collection_id
      where r.area_id = $1 and c.area_id = $1 and c.owner_module = 'auto' and c.key in ('cargas', 'gastos') and not r.archived and not c.archived
        and r.created_by = $2 and r.data->>'km' ~ '^\\d+$' and r.data->>'fecha' between $3 and $4
      order by r.data->>'fecha' limit 5000`,
    [area, userId, `${anio - 1}-01-01`, hasta],
  );
  const lecturas = rows.map((r) => ({ auto: r.auto as string, fecha: r.fecha as string, km: r.km as number }));
  const delAnio = lecturas.filter((l) => l.fecha >= desde);
  if (delAnio.length === 0) return { registros: 0, lamina: null };
  const meses = Array<number>(12).fill(0);
  for (const auto of new Set(lecturas.map((l) => l.auto))) {
    const ls = lecturasDeKm(auto, lecturas as never, [], []);
    for (let m = 0; m < 12; m++) meses[m]! += kmDelPeriodo(ls, `${anio}-${String(m + 1).padStart(2, "0")}-01`, finDeMes(anio, m)).km ?? 0;
  }
  const total = meses.reduce((a, x) => a + x, 0);
  if (total <= 0) return { registros: delAnio.length, lamina: null };
  const mes = mesMayor(meses);
  const parte = meses[mes]! / total;
  const lecturasPorMes = Array<number>(12).fill(0);
  for (const l of delAnio) lecturasPorMes[Number(l.fecha.slice(5, 7)) - 1]!++;
  // antes del primer mes con lecturas no es que no manejaras: es que aún no anotabas
  const primero = lecturas.some((l) => l.fecha < desde) ? 0 : Math.max(0, Number(delAnio[0]!.fecha.slice(5, 7)) - 1);
  return {
    registros: delAnio.length,
    lamina: {
      titulo: "Tu auto",
      frase: `Recorriste ${total.toLocaleString("es-MX")} km${meses.filter((x) => x > 0).length < 2 ? "" : parte >= 0.7 ? `, casi todo en ${MESES_DEL_ANIO[mes]}` : parte >= 0.4 ? `, sobre todo en ${MESES_DEL_ANIO[mes]}` : `. Tu mes más largo fue ${MESES_DEL_ANIO[mes]}`}.`,
      dibujo: { tipo: "camino", meses },
      meses: lecturasPorMes,
      desde: primero,
    },
  };
};
