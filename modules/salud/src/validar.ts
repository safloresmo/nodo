import { sumarDias, unoPorDia } from "./calculos.ts";
import type { Datos } from "./leer.ts";

export interface Hallazgo {
  nivel: "error" | "aviso";
  mensaje: string;
  registro?: string;
}

/**
 * Lo que la base no impone y conviene mirar. Lo que sí impone (rangos, un pesaje por instante, calorías contra macros, series sin
 * entrenamiento) no puede fallar aquí; si fallara, sería un error de verdad. Nada de esto es un consejo médico.
 */
export function validarSalud(datos: Datos, hoy: string): Hallazgo[] {
  const h: Hallazgo[] = [];

  // un salto de peso grande entre pesajes cercanos suele ser un dato mal escrito (¿libras?) o la báscula de otra persona
  const dias = unoPorDia(datos.pesajes.map((p) => ({ fecha: p.d.fecha, kilos: p.d.kilos, medido_en: p.d.medido_en })));
  const id = new Map(datos.pesajes.map((p) => [`${p.d.fecha}|${p.d.kilos}`, p.id]));
  for (let i = 1; i < dias.length; i++) {
    const [a, b] = [dias[i - 1]!, dias[i]!];
    const gap = (Date.parse(b.fecha) - Date.parse(a.fecha)) / 864e5;
    if ((gap <= 1 && Math.abs(b.kilos - a.kilos) > 2.5) || (gap <= 7 && Math.abs(b.kilos - a.kilos) > 6)) {
      h.push({ nivel: "aviso", registro: id.get(`${b.fecha}|${b.kilos}`), mensaje: `el pesaje del ${b.fecha} (${b.kilos} kg) se aleja ${Math.abs(Math.round((b.kilos - a.kilos) * 10) / 10)} kg del anterior (${a.fecha}): ¿está bien escrito?` });
    }
  }

  // el total del día de un servicio manda: las comidas sueltas de ese mismo día no se cuentan
  const conTotal = new Set(datos.comidas.filter((c) => c.d.momento === "Día").map((c) => c.d.fecha));
  const sueltas = new Set(datos.comidas.filter((c) => c.d.momento !== "Día" && conTotal.has(c.d.fecha)).map((c) => c.d.fecha));
  for (const f of [...sueltas].sort()) h.push({ nivel: "aviso", mensaje: `el ${f} tiene un total del día y comidas sueltas: solo cuenta el total del día` });

  for (const m of datos.metricas) {
    if (m.d.sueno_min != null && m.d.sueno_min < 240 && m.d.confirmado !== true) h.push({ nivel: "aviso", registro: m.id, mensaje: `el sueño del ${m.d.fecha} es de ${m.d.sueno_min} min: no entra a los promedios hasta que lo confirmes` });
  }

  for (const a of datos.agenda) {
    if (a.d.hecho !== true && a.d.fecha < sumarDias(hoy, -7)) h.push({ nivel: "aviso", registro: a.id, mensaje: `«${a.d.que}» del ${a.d.fecha} sigue sin marcarse como hecho` });
  }

  if (datos.habitosDefinidos.length === 0) h.push({ nivel: "aviso", mensaje: "«habitos» no tiene ninguna casilla: no hay hábitos que contar" });
  const pesoMeta = datos.metas.find((m) => m.d.tipo === "peso");
  if (pesoMeta && dias.length === 0) h.push({ nivel: "aviso", registro: pesoMeta.id, mensaje: "hay una meta de peso y ningún pesaje: no hay con qué medir el avance" });
  return h;
}
