import { DomainError } from "@nodo/core";
import { type AvisosDeModulo, type RenglonDeSemana, contraLaAnterior, ventanasDeSemana } from "@nodo/plugin-sdk";
import { cumplimientoDeHabitos, sumarDias, unoPorDia } from "./calculos.ts";
import { type Datos, leer } from "./leer.ts";

// Lo que Salud aporta a «Tu semana»: los entrenos, el cambio de peso y los hábitos marcados. Sin dato, sin renglón.

export function semanaDeSalud(datos: Pick<Datos, "pesajes" | "entrenos" | "habitos" | "habitosDefinidos">, hoy: string): RenglonDeSemana[] {
  const { desde, hasta, antesDesde, antesHasta } = ventanasDeSemana(hoy);
  const salida: RenglonDeSemana[] = [];

  const entre = (f: string, a: string, b: string) => f >= a && f <= b;
  const entrenos = datos.entrenos.filter((e) => entre(e.d.fecha, desde, hasta)).length;
  const entrenosAntes = datos.entrenos.filter((e) => entre(e.d.fecha, antesDesde, antesHasta)).length;
  if (entrenos > 0) salida.push({ texto: "Entrenos", valor: String(entrenos), ...notaDe(contraLaAnterior(entrenos, entrenosAntes || null)) });

  // el último peso de la semana contra el último de la anterior
  const pesos = unoPorDia(datos.pesajes.map((p) => ({ fecha: p.d.fecha, kilos: p.d.kilos, medido_en: p.d.medido_en })));
  const ahora = pesos.filter((p) => entre(p.fecha, desde, hasta)).at(-1);
  const antes = pesos.filter((p) => entre(p.fecha, antesDesde, antesHasta)).at(-1);
  if (ahora) {
    const dif = antes ? Math.round((ahora.kilos - antes.kilos) * 10) / 10 : null;
    salida.push({ texto: "Peso", valor: `${Math.round(ahora.kilos * 10) / 10} kg`, ...notaDe(dif === null ? undefined : dif === 0 ? "Igual que la semana anterior" : `${Math.abs(dif)} kg ${dif > 0 ? "más" : "menos"} que la semana anterior`) });
  }

  // los hábitos marcados en los últimos 7 días, sumados; los 7 anteriores se cuentan con el mismo cálculo puesto una semana atrás
  const filas = datos.habitos.map((h) => ({ ...h.d }));
  const hechos = (dia: string) => cumplimientoDeHabitos(filas, datos.habitosDefinidos, dia).reduce((a, h) => a + h.hechos_7, 0);
  const marcados = hechos(hoy);
  if (marcados > 0) salida.push({ texto: "Hábitos cumplidos", valor: String(marcados), ...notaDe(contraLaAnterior(marcados, hechos(sumarDias(hoy, -7)) || null)) });
  return salida;
}

const notaDe = (nota: string | undefined) => (nota ? { nota } : {});

export const semanaSalud: NonNullable<AvisosDeModulo["semana"]> = async ({ tx, area, hoy }) => {
  // un área de módulo «salud» aún genérica (la que dejó una importación) no tiene nada que contar
  const datos = await leer(tx, area, hoy, ["pesajes", "entrenos", "habitos"]).catch((e: unknown) => {
    if (e instanceof DomainError && e.code === "invalido") return null;
    throw e;
  });
  return datos ? semanaDeSalud(datos, hoy) : [];
};
