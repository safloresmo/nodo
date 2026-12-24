import { type AvisosDeModulo, agregarPorMes } from "@nodo/plugin-sdk";

// Lo que Estudio aporta a «Tu año»: los libros que terminaste mes a mes; sin libros, los ratos de estudio.

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export const anioEstudio: NonNullable<AvisosDeModulo["anio"]> = async ({ tx, userId, area, anio }) => {
  const libros = await agregarPorMes(tx, { area, modulo: "estudio", coleccion: "libros", fecha: "terminado", anio, userId, donde: "r.data->>'estado' = 'Leído'" });
  const paginas = await agregarPorMes(tx, { area, modulo: "estudio", coleccion: "lecturas", fecha: "fecha", anio, userId, suma: "(r.data->>'paginas')::numeric" });
  const sesiones = await agregarPorMes(tx, { area, modulo: "estudio", coleccion: "sesiones", fecha: "fecha", anio, userId });
  const registros = libros.total + paginas.total + sesiones.total;
  if (registros === 0) return { registros: 0, lamina: null };
  const n = libros.total > 0 ? libros.n : paginas.total > 0 ? paginas.n : sesiones.n;
  const mayor = n.indexOf(Math.max(...n));
  const leidas = Math.round(paginas.suma.reduce((a, x) => a + x, 0));
  const frase =
    libros.total > 0
      ? `Terminaste ${libros.total === 1 ? "un libro" : `${libros.total} libros`} este año${leidas > 0 ? ` y leíste ${leidas.toLocaleString("es-MX")} páginas` : ""}.`
      : paginas.total > 0
        ? `Leíste ${leidas.toLocaleString("es-MX")} páginas este año, sobre todo en ${MESES[mayor]}.`
        : `Estudiaste ${sesiones.total} ${sesiones.total === 1 ? "vez" : "veces"} este año, sobre todo en ${MESES[mayor]}.`;
  return { registros, lamina: { titulo: "Tus lecturas y tu estudio", frase, dibujo: { tipo: "tiras", meses: n, dinero: false }, meses: n, desde: n.findIndex((x) => x > 0) } };
};
