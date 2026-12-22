import { DomainError } from "@nodo/core";
import { type AvisosDeModulo, type RenglonDeSemana, contraLaAnterior, ventanasDeSemana } from "@nodo/plugin-sdk";
import { minutosNetos } from "./calculos.ts";
import { type Datos, leer } from "./leer.ts";

// Lo que Trabajo aporta a «Tu semana»: las horas y los turnos trabajados (los que cuentan para el pago, también los que salen del horario).

const horas = (min: number): string => {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
};

export function semanaDeTrabajo(turnos: Datos["turnos"], ahora: number, hoy: string): RenglonDeSemana[] {
  const { desde, hasta, antesDesde, antesHasta } = ventanasDeSemana(hoy);
  const trabajados = turnos.filter((t) => t.d.estado === "Trabajado");
  const de = (a: string, b: string) => trabajados.filter((t) => t.d.fecha >= a && t.d.fecha <= b);
  const ahoraT = de(desde, hasta);
  const antesT = de(antesDesde, antesHasta);
  if (ahoraT.length === 0) return [];
  const min = ahoraT.reduce((a, t) => a + minutosNetos(t.d, ahora), 0);
  const minAntes = antesT.reduce((a, t) => a + minutosNetos(t.d, ahora), 0);
  const salida: RenglonDeSemana[] = [];
  if (min > 0) {
    const dif = Math.round(min - minAntes);
    salida.push({ texto: "Horas trabajadas", valor: horas(min), ...(antesT.length ? { nota: dif === 0 ? "Igual que la semana anterior" : `${horas(Math.abs(dif))} ${dif > 0 ? "más" : "menos"} que la semana anterior` } : {}) });
  }
  const nota = contraLaAnterior(ahoraT.length, antesT.length || null);
  salida.push({ texto: "Turnos", valor: String(ahoraT.length), ...(nota ? { nota } : {}) });
  return salida;
}

export const semanaTrabajo: NonNullable<AvisosDeModulo["semana"]> = async ({ tx, area, hoy, ahora }) => {
  const reloj = (ahora ?? new Date()).getTime();
  let datos: Datos;
  try {
    datos = await leer(tx, area, reloj);
  } catch (e) {
    // un área de Trabajo genérica (aún no del módulo) no tiene nada que contar
    if (e instanceof DomainError && e.code === "invalido") return [];
    throw e;
  }
  return datos.partes.turnos ? semanaDeTrabajo(datos.turnos, reloj, hoy) : [];
};
