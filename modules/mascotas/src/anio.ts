import { type AvisosDeModulo, agregarPorMes } from "@nodo/plugin-sdk";

// Lo que Mascotas aporta a «Tu año»: los cuidados hechos mes a mes, de todas tus mascotas.

export const anioMascotas: NonNullable<AvisosDeModulo["anio"]> = async ({ tx, userId, area, anio }) => {
  const { n, total } = await agregarPorMes(tx, { area, modulo: "mascotas", coleccion: "cuidados", fecha: "fecha", anio, userId });
  if (total === 0) return { registros: 0, lamina: null };
  const primero = n.findIndex((x) => x > 0);
  const mayor = n.indexOf(Math.max(...n));
  const mes = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"][mayor]!;
  return {
    registros: total,
    lamina: {
      titulo: "Tus mascotas",
      frase: total === 1 ? "Les anotaste un cuidado este año." : `Les anotaste ${total} cuidados este año, sobre todo en ${mes}.`,
      dibujo: { tipo: "tiras", meses: n, dinero: false },
      meses: n,
      desde: primero,
    },
  };
};
