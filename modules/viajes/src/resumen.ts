import { centsToPesos } from "@nodo/core";
import { type Fase, type Presupuesto, type Viaje, type Vigencia, avisosDeDocumentos, diasDelViaje, diasParaSalir, faseDe, maletaDe, presupuestoDe, sinReserva } from "./calculos.ts";
import type { Datos, Reg } from "./leer.ts";

// Lo que la página muestra, ya calculado: lo mismo para quien lo pide por la API que para la web. Todo en centavos; las acciones lo pasan a
// pesos con `enPesos`. Las monedas distintas nunca se suman. Los documentos solo entran si quien pide es la propia persona.

export const dinero = (centavos: number, moneda = "MXN"): string => `${centavos < 0 ? "−" : ""}$${(Math.abs(centavos) / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${moneda === "MXN" ? "" : ` ${moneda}`}`;

export interface Pendiente {
  tipo: "documento" | "reserva" | "maleta" | "fechas";
  texto: string;
  /** Solo los documentos: la página de Documentos de la persona. */
  enlace?: string;
}

export interface ViajeResumen {
  id: string;
  version: number;
  destino: string;
  pais: string | null;
  tipo_destino: string | null;
  estado: string;
  fase: Fase;
  salida: string | null;
  regreso: string | null;
  dias_para_salir: number | null;
  dias_de_viaje: number | null;
  moneda: string;
  presupuesto: Presupuesto;
  paradas: number;
  /** La próxima parada del itinerario (de hoy en adelante), para decir qué sigue. */
  sigue: { dia: string; hora: string | null; que: string } | null;
  hoy_en_itinerario: { id: string; hora: string | null; que: string; lugar: string | null; tipo: string }[];
  maleta: { total: number; empacado: number; falta: number };
  falta: Pendiente[];
}

export interface Resumen {
  hoy: string;
  proximo: string | null;
  viajes: ViajeResumen[];
  /** false si el cruce con Documentos no se hizo (una llave nunca lee los documentos de la persona). */
  documentos_revisados: boolean;
}

const ORDEN: Record<Fase, number> = { en_curso: 0, por_venir: 1, sonado: 2, pasado: 3 };

export function viajeResumen(datos: Datos, r: Reg<Viaje>, hoy: string, docs: Vigencia[] | null): ViajeResumen {
  const v = r.d;
  const fase = faseDe(v, hoy);
  const paradas = datos.itinerario.map((p) => p.d).filter((p) => p.viaje === v.id);
  const maleta = maletaDe(v, datos.equipaje.map((c) => c.d));
  const falta: Pendiente[] = [];
  if (fase !== "pasado" && docs) for (const a of avisosDeDocumentos(v, docs)) falta.push({ tipo: "documento", texto: a.texto, enlace: "/documentos" });
  if (fase === "por_venir" || fase === "en_curso") {
    const sin = sinReserva(v, paradas);
    if (sin.length) falta.push({ tipo: "reserva", texto: sin.length === 1 ? `Falta la clave de reserva de «${sin[0]!.que}».` : `Faltan las claves de reserva de ${sin.length} paradas.` });
    if (fase === "por_venir" && maleta.total === 0) falta.push({ tipo: "maleta", texto: "Aún no hay lista de equipaje." });
    else if (fase === "por_venir" && maleta.falta > 0) falta.push({ tipo: "maleta", texto: maleta.falta === 1 ? "Falta empacar 1 cosa." : `Faltan por empacar ${maleta.falta} cosas.` });
  }
  if (fase === "sonado" && v.estado !== "Soñado") falta.push({ tipo: "fechas", texto: "Pon las fechas de salida y regreso." });
  return {
    id: v.id,
    version: r.version,
    destino: v.destino,
    pais: v.pais,
    tipo_destino: v.tipo_destino,
    estado: v.estado,
    fase,
    salida: v.salida,
    regreso: v.regreso,
    dias_para_salir: diasParaSalir(v, hoy),
    dias_de_viaje: diasDelViaje(v),
    moneda: v.moneda,
    presupuesto: presupuestoDe(v, datos.gastos.map((g) => g.d)),
    paradas: paradas.length,
    sigue: ((p) => (p ? { dia: p.dia, hora: p.hora, que: p.que } : null))([...paradas].filter((x) => x.dia >= hoy).sort((a, b) => `${a.dia} ${a.hora ?? "99"}`.localeCompare(`${b.dia} ${b.hora ?? "99"}`))[0]),
    hoy_en_itinerario: paradas.filter((p) => p.dia === hoy).sort((a, b) => (a.hora ?? "99").localeCompare(b.hora ?? "99")).map((p) => ({ id: p.id, hora: p.hora, que: p.que, lugar: p.lugar, tipo: p.tipo })),
    maleta,
    falta,
  };
}

/** Los viajes de un área, ordenados: el que va, el que sigue (el más cercano), los soñados y al final los pasados. */
export function calcularResumen(datos: Datos, hoy: string, docs: Vigencia[] | null = null): Resumen {
  const viajes = datos.viajes.map((r) => viajeResumen(datos, r, hoy, docs));
  viajes.sort((a, b) => ORDEN[a.fase] - ORDEN[b.fase] || (a.fase === "pasado" ? (b.salida ?? "").localeCompare(a.salida ?? "") : (a.salida ?? "9999").localeCompare(b.salida ?? "9999")) || a.destino.localeCompare(b.destino));
  const proximo = viajes.find((v) => v.fase === "en_curso" || v.fase === "por_venir") ?? null;
  return { hoy, proximo: proximo?.id ?? null, viajes, documentos_revisados: docs !== null };
}

const DINERO = new Set(["presupuesto", "gastado", "queda", "monto", "costo"]);
/** Los centavos de un resumen pasan a pesos exactos, como los reciben y devuelven las acciones. */
export function enPesos(valor: unknown, clave = ""): unknown {
  if (Array.isArray(valor)) return valor.map((v) => enPesos(v, clave));
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, enPesos(v, k)]));
  return DINERO.has(clave) && typeof valor === "number" ? centsToPesos(valor) : valor;
}
