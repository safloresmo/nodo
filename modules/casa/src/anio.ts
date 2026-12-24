import { type AvisosDeModulo, limitesDeAnio, primerMes } from "@nodo/plugin-sdk";
import { SERVICIOS, type Servicio, esServicio, pagadoEnElAnio } from "./energia-calculos.ts";

// Lo que Casa aporta a «Tu año»: los quehaceres que hiciste, repartidos por cuarto (un quehacer sin cuarto cuenta en «Toda la casa»),
// y lo que pagaste en el año de luz, agua y gas. Con las dos cosas manda el dibujo de los quehaceres y lo pagado va en la cifra.

const EN: Record<string, string> = { Cocina: "en la cocina", Baño: "en el baño", Recámara: "en la recámara", Sala: "en la sala", Comedor: "en el comedor", Lavandería: "en la lavandería", Patio: "en el patio", "Toda la casa": "en toda la casa" };

/** «a, b y c». */
const junta = (l: string[]): string => (l.length < 2 ? (l[0] ?? "") : `${l.slice(0, -1).join(", ")} y ${l[l.length - 1]}`);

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
  // solo pesos y solo lo que ya tiene servicio; un área sin esos campos no tiene la colección y esto no encuentra nada
  const { rows: pagosRows } = await tx.query(
    `select coalesce(p.data->>'servicio', v.data->>'servicio') as servicio, p.data->>'fecha' as fecha, (p.data->>'monto')::bigint as monto
       from records p join collections c on c.id = p.collection_id and c.area_id = $1 and c.owner_module = 'casa' and c.key = 'pagos_hechos' and not c.archived
       left join records v on v.id = case when p.data->>'vencimiento' ~ '^[0-9a-f-]{36}$' then (p.data->>'vencimiento')::uuid end
      where p.area_id = $1 and not p.archived and p.created_by = $2 and p.data->>'fecha' between $3 and $4 and coalesce(p.data->>'moneda', 'MXN') = 'MXN'
        and coalesce(p.data->>'servicio', v.data->>'servicio') = any($5::text[])`,
    [area, userId, desde, hasta, [...SERVICIOS]],
  );
  const pagado = pagadoEnElAnio(pagosRows.filter((r) => esServicio(r.servicio)).map((r) => ({ servicio: r.servicio as Servicio, fecha: r.fecha as string, monto: Number(r.monto) })), anio);
  const recibos = [...pagado.porServicio.values()].reduce((a, x) => a + x.pagos, 0);
  if (total === 0 && recibos === 0) return { registros: 0, lamina: null };
  const quePago = SERVICIOS.filter((s) => pagado.porServicio.has(s)).map((s) => ({ s, n: pagado.porServicio.get(s)!.pagos }));
  const dichoPagos = junta(quePago.map((x, i) => `${i === 0 ? `${x.n} ${x.n === 1 ? "recibo" : "recibos"} ` : `${x.n} `}de ${x.s.toLowerCase()}`));
  const mesesDePagos = Array<number>(12).fill(0);
  for (const r of pagosRows) if (esServicio(r.servicio)) mesesDePagos[Number((r.fecha as string).slice(5, 7)) - 1]!++;
  const primeroPagos = mesesDePagos.findIndex((n) => n > 0);
  if (total === 0) {
    return {
      registros: recibos,
      lamina: { titulo: "Tu casa", frase: `Pagaste ${dichoPagos}.`, dinero: pagado.total, dibujo: { tipo: "tiras", meses: pagado.meses, dinero: true }, meses: mesesDePagos, desde: Math.max(0, primeroPagos) },
    };
  }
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
  const conPagos = recibos > 0 ? { dinero: pagado.total, nota: `Lo pagado en ${junta(quePago.map((x) => x.s.toLowerCase()))}.` } : {};
  return {
    registros: total + recibos,
    lamina: {
      titulo: "Tu casa",
      ...conPagos,
      frase: `Hiciste ${total} ${total === 1 ? "quehacer" : "quehaceres"} en la casa${cuartos.length > 1 && donde ? `, sobre todo ${donde}` : ""}.`,
      dibujo: { tipo: "casita", cuartos: cuartos.slice(0, 9) },
      meses: meses.map((n, i) => n + mesesDePagos[i]!),
      desde: primeroPagos >= 0 ? Math.min(primero, primeroPagos) : primero,
    },
  };
};
