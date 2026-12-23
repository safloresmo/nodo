import { type AvisosDeModulo, limitesDeAnio } from "@nodo/plugin-sdk";

// Lo que Proyectos aporta a «Tu año»: los proyectos que lanzaste, cada uno con su bandera en el mes en que llegó a «Lanzado».

const lista = (nombres: string[]): string => (nombres.length === 1 ? nombres[0]! : `${nombres.slice(0, -1).join(", ")} y ${nombres.at(-1)}`);

export const anioProyectos: NonNullable<AvisosDeModulo["anio"]> = async ({ tx, userId, area, anio }) => {
  const { desde, hasta } = limitesDeAnio(anio);
  const { rows } = await tx.query(
    `select r.data->>'nombre' as nombre, substr(r.data->>'etapa_desde', 6, 2)::int as mes
       from records r join collections c on c.id = r.collection_id
      where r.area_id = $1 and c.area_id = $1 and c.owner_module = 'proyectos' and c.key = 'proyectos' and not r.archived and not c.archived
        and r.created_by = $2 and r.data->>'etapa' = 'Lanzado' and r.data->>'etapa_desde' between $3 and $4
      order by r.data->>'etapa_desde' limit 500`,
    [area, userId, desde, hasta],
  );
  if (rows.length === 0) return { registros: 0, lamina: null };
  const n = rows.length;
  const nombres = rows.map((r) => r.nombre as string);
  const meses = Array<number>(12).fill(0);
  for (const r of rows) meses[r.mes - 1]!++;
  return {
    registros: n,
    lamina: {
      titulo: "Tus proyectos",
      frase: n <= 3 ? `Lanzaste ${lista(nombres)}.` : `Lanzaste ${n} proyectos, entre ellos ${lista(nombres.slice(0, 3))}.`,
      dibujo: { tipo: "banderas", items: rows.slice(0, 4).map((r) => ({ nombre: r.nombre as string, mes: r.mes as number })), mas: Math.max(0, n - 4) },
      meses,
    },
  };
};
