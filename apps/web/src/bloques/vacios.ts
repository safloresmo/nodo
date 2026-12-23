import type { BlockData } from "@nodo/blocks";
import type { BloqueDef } from "./tipos.ts";

/** Lo que dice una gráfica de un resumen cuando aún no tiene con qué dibujarse: por qué y cómo empezar. */
export const SIN_DATOS: Record<string, { texto: string; falta: string }> = {
  rendimientos_cuentas: { texto: "Ninguna cuenta tiene condiciones de rendimiento.", falta: "Abre una cuenta de ahorro o inversión en «Tus cuentas», más abajo, y anota su tasa para ver cuánto rinde cada mes." },
  faltan: { texto: "No falta nada para el estimado.", falta: "" },
  sin_asignar: { texto: "Todos los ingresos de Finanzas de este ejercicio están asignados.", falta: "" },
  fuentes: { texto: "Todavía no hay fuentes de ingreso asignadas a un régimen.", falta: "" },
  deduccion_tope: { texto: "Aún no hay deducciones con las que medir un tope.", falta: "Regístralas en el formulario de esta página; el tope sale de las reglas del ejercicio." },
  quehaceres: { texto: "Aún no hay quehaceres en casa.", falta: "Define el primero con su frecuencia y las dos personas que se turnan." },
  turnos: { texto: "Esta semana no hay turnos anotados.", falta: "Define un quehacer y quiénes se turnan para ver aquí el calendario." },
  super: { texto: "La lista del súper está vacía.", falta: "Añade el primer producto que haga falta; cualquiera de las dos personas puede hacerlo." },
  gastos: { texto: "Aún no hay gastos compartidos.", falta: "Anota una compra pagada por alguien y el reparto entre quienes viven aquí." },
  pagos: { texto: "No hay pagos pendientes entre ustedes.", falta: "Al registrar gastos compartidos aparecerá aquí quién le paga a quién." },
  despensa_falta: { texto: "Aún no hay productos por reponer.", falta: "Añade un producto a la despensa y fija su mínimo para que aparezca cuando falte." },
  caduca: { texto: "No hay productos por caducar.", falta: "Anota la fecha de caducidad al añadir algo a la despensa." },
  vence: { texto: "No hay vencimientos próximos.", falta: "Añade un servicio, garantía o pago fijo con su fecha y aviso." },
  gastos_recientes: { texto: "Aún no hay gastos de la casa.", falta: "Registra el primer gasto compartido para empezar a calcular saldos." },
};

export interface Vacio {
  /** El título del bloque y su frase corta de «no hay nada». */
  titulo: string;
  texto: string;
  coleccion: string;
}

/**
 * Si un bloque ya cargado no tiene nada que mostrar, lo que diría en su estado vacío; si no, null. Es la misma condición con que
 * cada bloque pinta ese estado. La hoja principal, un calendario, una nota o un error de lectura no cuentan como vacíos.
 */
export function vacioDe(def: BloqueDef, datos: BlockData | undefined): Vacio | null {
  if (!datos || datos.estado !== "ok") return null;
  const o = def.opciones as { titulo?: string; foco?: boolean; estilo?: string; coleccion?: string; resumen?: { clave?: string } };
  if (o.foco === true || def.tipo === "calendario") return null;
  const propio = SIN_DATOS[o.resumen?.clave ?? ""]?.texto;
  const hecho = (texto: string): Vacio => ({ titulo: o.titulo ?? "", texto: propio ?? texto, coleccion: o.coleccion ?? "" });
  if (datos.tipo === "lista" && o.estilo !== "nota" && datos.filas.length === 0) return hecho("Todavía no hay registros.");
  if (datos.tipo === "fichas" && datos.fichas.length === 0) return hecho("Todavía no hay registros.");
  if (datos.tipo === "galeria" && datos.tarjetas.length === 0) return hecho("Todavía no hay registros.");
  if (datos.tipo === "barras" && datos.barras.length === 0) return hecho("Aún no hay registros que agrupar.");
  if (datos.tipo === "barras" && datos.barras.every((b) => b.valor === 0)) return hecho("Todo está en cero en este periodo.");
  if (datos.tipo === "composicion" && !datos.partes.length && !datos.descartadas && !(datos.periodos ?? []).some((p) => p.partes.length)) return hecho("Aún no hay nada que repartir.");
  if (datos.tipo === "comparacion" && (datos.actual.at(-1) ?? 0) === 0 && (datos.anterior.at(-1) ?? 0) === 0) return hecho(`Sin registros ${datos.periodo === "mes" ? "este mes ni el anterior" : "esta semana ni la anterior"}.`);
  if (datos.tipo === "linea" && datos.puntos.length < 2) return hecho(datos.puntos.length ? "La gráfica aparece con el segundo periodo." : "Aún no hay registros con fecha y valor.");
  if (datos.tipo === "progreso" && datos.filas?.length === 0) return hecho("Aún no hay metas con las que medir el avance.");
  return null;
}
