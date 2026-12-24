import { type AvisosDeModulo, agregarPorMes } from "@nodo/plugin-sdk";
import { horasTexto } from "./calculos.ts";

// Lo que Ver y jugar aporta a «Tu año»: las horas vistas y jugadas mes a mes y lo terminado.

const DE_JUEGO = "exists (select 1 from records t where t.id::text = r.data->>'titulo' and t.data->>'tipo' = 'Juego')";
const minutos = "(r.data->>'minutos')::numeric";

export const anioVer: NonNullable<AvisosDeModulo["anio"]> = async ({ tx, userId, area, anio }) => {
  const juegos = await agregarPorMes(tx, { area, modulo: "ver", coleccion: "ratos", fecha: "fecha", anio, userId, suma: minutos, donde: DE_JUEGO });
  const vistos = await agregarPorMes(tx, { area, modulo: "ver", coleccion: "ratos", fecha: "fecha", anio, userId, suma: minutos, donde: `not ${DE_JUEGO}` });
  const terminados = await agregarPorMes(tx, { area, modulo: "ver", coleccion: "titulos", fecha: "tocado", anio, userId, donde: "r.data->>'estado' = 'Terminado'" });
  const registros = juegos.total + vistos.total + terminados.total;
  if (registros === 0) return { registros: 0, lamina: null };
  const delMes = vistos.suma.map((x, i) => Math.round(((x + juegos.suma[i]!) / 60) * 10) / 10);
  const m = (a: number[]) => Math.round(a.reduce((s, x) => s + x, 0));
  const frase = [m(vistos.suma) > 0 ? `Viste ${horasTexto(m(vistos.suma))}` : null, m(juegos.suma) > 0 ? `jugaste ${horasTexto(m(juegos.suma))}` : null].filter(Boolean).join(" y ");
  const n = vistos.n.map((x, i) => x + juegos.n[i]!);
  return {
    registros,
    lamina: {
      titulo: "Ver y jugar",
      frase: frase ? `${frase} este año.` : `Terminaste ${terminados.total} ${terminados.total === 1 ? "título" : "títulos"} este año.`,
      ...(terminados.total > 0 ? { nota: `Terminaste ${terminados.total} ${terminados.total === 1 ? "título" : "títulos"}` } : {}),
      dibujo: { tipo: "tiras", meses: delMes, dinero: false },
      meses: n,
      desde: n.findIndex((x) => x > 0),
    },
  };
};
