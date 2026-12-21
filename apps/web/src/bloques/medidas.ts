import type { BlockData } from "@nodo/blocks";
import type { BloqueDef } from "./tipos.ts";

// Peso y medidas del cuerpo. El hábito «agua» también existe como casilla: solo se marca un número, nunca un sí o no.

const CLAVES = new Set(["peso", "peso_ultimo", "cambio_semanal", "cambio_mensual", "peso_tendencia", "peso_pesajes", "composicion_corporal"]);
const CAMPOS = new Set(["kilos", "cintura", "cadera", "grasa", "grasa_kg", "musculo", "agua", "hueso", "kg"]);

function objeto(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

function claveDe(o: Record<string, unknown>): string | undefined {
  const clave = objeto(o.resumen).clave;
  return typeof clave === "string" ? clave : undefined;
}

function campoDe(o: Record<string, unknown>): string | undefined {
  const campo = o.campo ?? o.campo_valor;
  return typeof campo === "string" ? campo : undefined;
}

function esMedida(o: Record<string, unknown>): boolean {
  const clave = claveDe(o);
  const campo = campoDe(o);
  return (clave !== undefined && CLAVES.has(clave)) || (campo !== undefined && CAMPOS.has(campo));
}

const comoMedida = <T extends { formato: string }>(d: T): T => ({ ...d, formato: "medida" });

/** Una copia del bloque donde el peso y las medidas se leen como «medida». Lo demás queda igual. */
export function medidasDe(def: BloqueDef, datos: BlockData): BlockData {
  if (datos.estado !== "ok") return datos;
  const o = objeto(def.opciones);
  if (datos.tipo === "tira") {
    const cifras = Array.isArray(o.cifras) ? o.cifras.map(objeto) : [];
    return { ...datos, cifras: datos.cifras.map((c, i) => (esMedida(cifras[i] ?? {}) ? comoMedida(c) : c)) };
  }
  if (datos.tipo === "lista") {
    return { ...datos, columnas: datos.columnas.map((c) => (c.tipo === "numero" && CAMPOS.has(c.campo) ? { ...c, tipo: "medida" as typeof c.tipo } : c)) };
  }
  if (datos.tipo === "fichas") {
    return {
      ...datos,
      fichas: datos.fichas.map((f) => ({ ...f, campos: f.campos.map((c) => (c.tipo === "numero" && CAMPOS.has(c.campo) ? { ...c, tipo: "medida" as typeof c.tipo } : c)) })),
    };
  }
  if (datos.tipo === "galeria") {
    return {
      ...datos,
      tarjetas: datos.tarjetas.map((t) => ({ ...t, campos: t.campos.map((c) => (c.tipo === "numero" && CAMPOS.has(c.campo) ? { ...c, tipo: "medida" as typeof c.tipo } : c)) })),
    };
  }
  if ("formato" in datos && esMedida(o)) return comoMedida(datos);
  return datos;
}
