import { type AvisosDeModulo, limitesDeAnio, primerMes } from "@nodo/plugin-sdk";

// Lo que Casa aporta a «Tu año»: los quehaceres que hiciste, repartidos por cuarto. Un quehacer sin cuarto cuenta en «Toda la casa».

const EN: Record<string, string> = { Cocina: "en la cocina", Baño: "en el baño", Recámara: "en la recámara", Sala: "en la sala", Comedor: "en el comedor", Lavandería: "en la lavandería", Patio: "en el patio", "Toda la casa": "en toda la casa" };

export const anioCasa: NonNullable<AvisosDeModulo["anio"]> = async ({ tx, userId, area, anio }) => {
  const { desde, hasta } = limitesDeAnio(anio);
  const { rows } = await tx.query(
    `select coalesce(q.data->>'cuarto', 'Toda la casa') as cuarto, substr(h.data->>'fecha', 6, 2)::int as mes, count(*)::int as n
       from records h join collections c on c.id = h.collection_id and c.area_id = $1 and c.owner_module = 'casa' and c.key = 'hechos' and not c.archived
       left join records q on q.id = case when h.data->>'quehacer' ~ '^[0-9a-f-]{36}$' then (h.data->>'quehacer')::uuid end
      where h.area_id = $1 and not h.archived and h.created_by = $2 and h.data->>'fecha' between $3 and $4
      group by 1, 2`,
    [area, userId, desde, hasta],
  );
  const total = rows.reduce((a, r) => a + r.n, 0);
  if (total === 0) return { registros: 0, lamina: null };
  const porCuarto = new Map<string, number>();
  const meses = Array<number>(12).fill(0);
  for (const r of rows) {
    porCuarto.set(r.cuarto, (porCuarto.get(r.cuarto) ?? 0) + r.n);
    meses[r.mes - 1]! += r.n;
  }
  const cuartos = [...porCuarto].map(([nombre, n]) => ({ nombre, n })).sort((a, b) => b.n - a.n || (a.nombre < b.nombre ? -1 : 1));
  const [mayor] = cuartos;
  const primero = (await primerMes(tx, { area, modulo: "casa", coleccion: "hechos", fecha: "fecha", anio, userId })) ?? 0;
  const donde = EN[mayor!.nombre] ?? (mayor!.nombre === "Otro" ? undefined : `en ${mayor!.nombre}`);
  return {
    registros: total,
    lamina: {
      titulo: "Tu casa",
      frase: `Hiciste ${total} ${total === 1 ? "quehacer" : "quehaceres"} en la casa${cuartos.length > 1 && donde ? `, sobre todo ${donde}` : ""}.`,
      dibujo: { tipo: "casita", cuartos: cuartos.slice(0, 9) },
      meses,
      desde: primero,
    },
  };
};
