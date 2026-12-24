// Los tableros que trae cada área de Casa. El primero es el de siempre, hecho para el teléfono: lo que te toca hoy, lo que ya
// venció en rojo, la nota, los turnos y el súper. Después, el dinero entre quienes viven ahí, lo que vence y la despensa, y la
// constancia. Lo calculado llega por «resumen»; las listas y los repartos leen las colecciones o el resumen según convenga.

const pendiente = (campo: string) => ({ campo, op: "igual", valor: false });

export interface Tablero {
  nombre: string;
  definicion: unknown;
}

/** Lo que decía «Hoy te toca» sin quehaceres, en cada versión de fábrica: es lo único que cambió entre ellas. */
export const SIN_QUEHACERES = ["Define los quehaceres y sus turnos para saber qué toca hoy.", "Hoy no te toca nada en casa."] as const;
/** El tablero «Hoy en casa» de antes del panel con pagos, mantenimiento y garantías: repetía lo que el panel ya muestra. Uno igual a este nunca se editó y se puede reemplazar. */
export const hoyEnCasaAnterior = (ids: Record<string, string>, sin: string = SIN_QUEHACERES[0]) => (
{
    bloques: [
      { id: "toca", tipo: "cifra", ancho: 5, opciones: { titulo: "Hoy te toca", foco: true, resumen: { clave: "toca_hoy_n" }, frase: { texto: "Te toca: {te-toca.primero} ({te-toca.cuando})", sin, pie: "y además: {te-toca.segundo}" } } },
      { id: "quehaceres", tipo: "lista", ancho: 4, opciones: { titulo: "Quehaceres por urgencia", resumen: { clave: "quehaceres" }, campos: ["tarea", "responsable", "proxima"], limite: 6, vence: "proxima", persona: "responsable", estilo: "urgencia" } },
      ...(ids.notas ? [{ id: "nota", tipo: "lista", ancho: 3, opciones: { titulo: "Pendiente", coleccion: ids.notas, campos: ["texto", "vence"], filtro: [{ campo: "clase", op: "igual", valor: "pendiente" }], limite: 1, estilo: "nota" } }] : []),
      { id: "saldos", tipo: "barras", ancho: 4, opciones: { titulo: "Saldos entre ustedes", resumen: { clave: "saldos" }, campo_etiqueta: "nombre", campo_valor: "saldo", forma: "filas" } },
      { id: "turnos", tipo: "lista", ancho: 5, opciones: { titulo: "Turnos de la semana", resumen: { clave: "turnos" }, campos: ["tarea", "responsable", "proxima"], limite: 40, vence: "proxima", persona: "responsable", estilo: "turnos" } },
      { id: "super", tipo: "lista", ancho: 3, opciones: { titulo: "Lista del súper", resumen: { clave: "super" }, campos: ["cosa", "cantidad", "pidio"], limite: 8 } },
      { id: "vence", tipo: "lista", ancho: 4, opciones: { titulo: "Por vencer", resumen: { clave: "vence" }, campos: ["concepto", "fecha", "costo"], limite: 5, vence: "fecha" } },
      { id: "caduca", tipo: "lista", ancho: 4, opciones: { titulo: "Por caducar", resumen: { clave: "caduca" }, campos: ["producto", "caduca"], limite: 5, vence: "caduca" } },
      { id: "te-toca", tipo: "lista", ancho: 4, plegado: true, opciones: { titulo: "Lo tuyo hoy", resumen: { clave: "te_toca" }, campos: ["tarea", "proxima"], limite: 6, vence: "proxima" } },
      { id: "falta", tipo: "lista", ancho: 4, plegado: true, opciones: { titulo: "Falta en la despensa", resumen: { clave: "despensa_falta" }, campos: ["producto", "cantidad", "minimo"], limite: 6 } },
      { id: "por-lugar", tipo: "composicion", ancho: 4, plegado: true, opciones: { titulo: "Dónde se compra", coleccion: ids.super, agrupar_por: { campo: "lugar" }, operacion: "cuenta", filtro: [pendiente("comprado")], forma: "filas" } },
    ],
    orden_movil: ["toca", "quehaceres", "vence", "nota", "turnos", "super", "saldos", "caduca", "te-toca", "falta", "por-lugar"],
  }
);

/**
 * El «Hoy en casa» de ahora: solo lo que el panel de arriba no muestra (los quehaceres de todos, los turnos, los saldos, otros
 * vencimientos, lo que caduca y dónde se compra). Lo que toca hoy, el súper, los pagos y la despensa ya están en el panel.
 */
export function hoyEnCasa(ids: Record<string, string>) {
  const antes = hoyEnCasaAnterior(ids);
  const por = new Map<string, { id: string }>(antes.bloques.map((b: { id: string }) => [b.id, b]));
  const otros = { id: "vence-otros", tipo: "lista", ancho: 4, plegado: true, opciones: { titulo: "Otros vencimientos", resumen: { clave: "vence_otros" }, campos: ["concepto", "fecha", "costo"], limite: 5, vence: "fecha" } };
  const bloques = ["quehaceres", "nota", "saldos", "turnos", "vence-otros", "caduca", "por-lugar"].map((id) => (id === "vence-otros" ? otros : por.get(id))).filter((b) => b !== undefined);
  const orden_movil = ["quehaceres", "nota", "turnos", "saldos", "vence-otros", "caduca", "por-lugar"].filter((id) => bloques.some((b) => b!.id === id));
  return { bloques, orden_movil };
}

/** `ids` trae el id de cada colección por clave, con la de notas. */
export function tablerosCasa(ids: Record<string, string>): Tablero[] {
  return [
    {
      nombre: "Hoy en casa",
      definicion: hoyEnCasa(ids),
    },
    {
      nombre: "Dinero de la casa",
      definicion: {
        bloques: [
          { id: "mi-saldo", tipo: "cifra", ancho: 4, opciones: { titulo: "Tu saldo", foco: true, resumen: { clave: "mi_saldo" }, frase: { texto: "{mis-pagos.primero}", sin: "Aún no hay gastos: registra uno compartido para empezar a cuadrar las cuentas.", pie: "{mis-pagos.segundo}" } } },
          { id: "saldos-dinero", tipo: "barras", ancho: 4, opciones: { titulo: "Quién le debe a quién", resumen: { clave: "saldos" }, campo_etiqueta: "nombre", campo_valor: "saldo", forma: "filas" } },
          { id: "mis-pagos", tipo: "lista", ancho: 4, opciones: { titulo: "Para saldar", resumen: { clave: "mis_pagos" }, campos: ["linea", "monto"], limite: 6 } },
          { id: "pagos", tipo: "lista", ancho: 5, opciones: { titulo: "Para quedar a mano", resumen: { clave: "pagos" }, campos: ["quien", "monto"], limite: 8 } },
          { id: "gastos", tipo: "lista", ancho: 7, opciones: { titulo: "Gastos recientes", resumen: { clave: "gastos" }, campos: ["concepto", "pago", "monto"], limite: 8 } },
          { id: "pagado", tipo: "composicion", ancho: 5, opciones: { titulo: "Quién ha puesto", resumen: { clave: "pagado" }, campo_etiqueta: "nombre", campo_valor: "monto", forma: "filas" } },
          { id: "gasto-vs", tipo: "comparacion", ancho: 7, opciones: { titulo: "Gastado este mes", resumen: { clave: "gasto_dia" }, periodo: "mes" } },
          { id: "gasto-mensual", tipo: "linea", ancho: 12, plegado: true, opciones: { titulo: "Gastos compartidos por mes", resumen: { clave: "gasto_mensual" }, agrupar: "mes", forma: "barras" } },
        ],
        orden_movil: ["mi-saldo", "mis-pagos", "saldos-dinero", "gastos", "pagos", "pagado", "gasto-vs", "gasto-mensual"],
      },
    },
    {
      nombre: "Vencimientos y despensa",
      definicion: {
        bloques: [
          { id: "calendario", tipo: "calendario", ancho: 7, opciones: { titulo: "Este mes en casa", coleccion: ids.vencimientos, campo_fecha: "fecha", campo_titulo: "concepto", vista: "mes" } },
          { id: "garantias", tipo: "lista", ancho: 5, opciones: { titulo: "Garantías", coleccion: ids.vencimientos, campos: ["concepto", "fecha"], filtro: [{ campo: "tipo", op: "igual", valor: "Garantía" }, pendiente("hecho")], orden: { campo: "fecha", sentido: "asc" }, limite: 6, vence: "fecha" } },
          { id: "costo-tipo", tipo: "composicion", ancho: 4, opciones: { titulo: "Lo que costará, por tipo", coleccion: ids.vencimientos, agrupar_por: { campo: "tipo" }, operacion: "suma", campo_valor: "costo", filtro: [pendiente("hecho"), { campo: "fecha", op: "desde", valor: "hoy" }] } },
          { id: "despensa-lugar", tipo: "barras", ancho: 4, opciones: { titulo: "Despensa por lugar", coleccion: ids.despensa, agrupar_por: { campo: "lugar" }, operacion: "suma", campo_valor: "cantidad", forma: "filas" } },
          { id: "falta-despensa", tipo: "lista", ancho: 4, opciones: { titulo: "Falta", resumen: { clave: "despensa_falta" }, campos: ["producto", "cantidad", "minimo"], limite: 6 } },
          { id: "caduca-pronto", tipo: "lista", ancho: 4, opciones: { titulo: "Por caducar", resumen: { clave: "caduca" }, campos: ["producto", "caduca"], limite: 6, vence: "caduca" } },
        ],
      },
    },
    {
      nombre: "Constancia",
      definicion: {
        bloques: [
          { id: "dias", tipo: "mapa", ancho: 12, opciones: { titulo: "Días con quehaceres hechos", coleccion: ids.hechos, campo_fecha: "fecha", semanas: 12 } },
          { id: "hechos", tipo: "barras", ancho: 6, opciones: { titulo: "Quién ha hecho más (30 días)", resumen: { clave: "hechos" }, campo_etiqueta: "nombre", campo_valor: "hechos", forma: "filas" } },
          { id: "por-hacer", tipo: "lista", ancho: 6, opciones: { titulo: "Lo que sigue", resumen: { clave: "quehaceres" }, campos: ["tarea", "responsable", "proxima"], limite: 8, vence: "proxima", persona: "responsable" } },
        ],
      },
    },
  ];
}

/** El bloque que distingue a cada tablero: si un tablero con ese nombre ya lo tiene, el área está al día con él. */
export const MARCAS: Record<string, string> = { "Hoy en casa": "saldos", "Dinero de la casa": "mi-saldo", "Vencimientos y despensa": "falta-despensa", Constancia: "dias" };
