import type { AvisosDeModulo, Pendiente } from "@nodo/plugin-sdk";
import { ventanasDeSemana } from "@nodo/plugin-sdk";
import { DIAS_SIN_TOCAR, diasHasta, horasTexto } from "./calculos.ts";
import { type Datos, leer } from "./leer.ts";

// Lo que Ver y jugar aporta a «Tu día»: un renglón por lo que está «viendo» y lleva más de una semana sin tocarse. Es solo informativo
// (nunca un aviso al teléfono) y no lleva dinero.

export function pendientesDe(datos: Datos, hoy: string, completo = false): Pendiente[] {
  if (!completo) return [];
  return datos.titulos
    .filter((t) => t.d.estado === "Viendo" && t.d.tocado !== null && diasHasta(t.d.tocado, hoy) > DIAS_SIN_TOCAR)
    .map((t): Pendiente => ({ clave: `ver:olvidado:${t.id}:${t.d.tocado}`, tipo: "ver_olvidado", fecha: hoy, texto: `Sigues con «${t.d.nombre}»`, detalle: `Lo tocaste por última vez hace ${diasHasta(t.d.tocado!, hoy)} días`, urgencia: "info" }));
}

export function semanaDeVer(datos: Datos, hoy: string) {
  const { desde, hasta } = ventanasDeSemana(hoy);
  const ratos = datos.ratos.filter((r) => r.d.fecha >= desde && r.d.fecha <= hasta);
  if (!ratos.length) return [];
  return [{ texto: "Lo que viste o jugaste", valor: horasTexto(ratos.reduce((a, r) => a + r.d.minutos, 0)) }];
}

export const avisosVer: AvisosDeModulo = {
  tipos: [{ id: "ver_olvidado", nombre: "Lo que dejaste a medias", cosa: ["título sin tocar", "títulos sin tocar"] }],
  async hoy({ tx, area, hoy, completo }) {
    return pendientesDe(await leer(tx, area), hoy, completo === true);
  },
  semana: async ({ tx, area, hoy }) => semanaDeVer(await leer(tx, area), hoy),
};
