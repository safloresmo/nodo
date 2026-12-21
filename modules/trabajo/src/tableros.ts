import { CATEGORIAS_DE_CALENDARIO } from "./esquema.ts";

// Los tableros que trae cada área de Trabajo. El primero es el de siempre, hecho para el teléfono: lo que llevas ganado y
// trabajado en el periodo y cuándo es el próximo turno, en tres segundos. Después, el calendario (turnos y días libres por tipo, con
// su leyenda y navegable entre meses), las horas y el pago y, si se activó esa parte, las tareas. Lo calculado llega por «resumen»;
// los repartos de tareas leen las colecciones.

export interface Tablero {
  nombre: string;
  definicion: unknown;
}

const igual = (campo: string, valor: unknown) => ({ campo, op: "igual", valor });

/** `ids` trae el id de cada colección por clave, con la de notas; `partes` dice cuáles partes tiene el área. */
export function tablerosTrabajo(ids: Record<string, string>, partes: { turnos: boolean; tareas: boolean; nomina?: boolean } = { turnos: true, tareas: false }): Tablero[] {
  const tableros: Tablero[] = [];
  if (partes.turnos) {
    tableros.push(
      {
        nombre: "Hoy",
        definicion: {
          bloques: [
            { id: "ganado", tipo: "cifra", ancho: 5, opciones: { titulo: "Ganado en el periodo (estimado)", foco: true, resumen: { clave: "ganado_periodo" }, frase: { texto: "Llevas {horas.valor} h en el periodo", sin: "Aún no hay horas este periodo.", pie: "Sigue: {proximo.primero}, {proximo.cuando}" } } },
            { id: "proximo", tipo: "lista", ancho: 4, opciones: { titulo: "Próximo turno", resumen: { clave: "proximo" }, campos: ["turno", "fecha"], limite: 1 } },
            { id: "horas", tipo: "cifra", ancho: 3, opciones: { titulo: "Horas del periodo", resumen: { clave: "horas_periodo" } } },
            { id: "semana-vs", tipo: "comparacion", ancho: 5, opciones: { titulo: "Horas de esta semana", resumen: { clave: "horas_dia" }, periodo: "semana", forma: "barras" } },
            { id: "recientes", tipo: "lista", ancho: 7, opciones: { titulo: "Últimos turnos", resumen: { clave: "turnos_recientes" }, campos: ["fecha", "empleo", "horas", "ganado"], limite: 6 } },
            {
              id: "cuentas",
              tipo: "tira",
              ancho: 12,
              opciones: {
                cifras: [
                  { titulo: "Proyectado del periodo", resumen: { clave: "ganado_proyectado" } },
                  { titulo: "Promedio por hora real", resumen: { clave: "promedio_hora" } },
                  { titulo: "Te deben", resumen: { clave: "te_deben" } },
                ],
              },
            },
            { id: "composicion", tipo: "composicion", ancho: 6, plegado: true, opciones: { titulo: "De dónde viene lo ganado", resumen: { clave: "composicion_periodo" }, campo_etiqueta: "concepto", campo_valor: "monto", forma: "filas" } },
            { id: "dias", tipo: "mapa", ancho: 6, plegado: true, opciones: { titulo: "Días trabajados", resumen: { clave: "horas_dia" }, semanas: 12, unidad: "h" } },
          ],
          orden_movil: ["ganado", "proximo", "horas", "cuentas", "recientes", "semana-vs", "composicion", "dias"],
        },
      },
      {
        nombre: "Calendario",
        definicion: {
          bloques: [
            // el calendario es lo principal: turnos y días libres por tipo, con su leyenda, navegable entre meses
            { id: "calendario", tipo: "calendario", ancho: 12, opciones: { titulo: "Calendario", resumen: { clave: "calendario_dias" }, campo_fecha: "fecha", campo_hasta: "hasta", campo_titulo: "titulo", color_por: "tipo", categorias: [...CATEGORIAS_DE_CALENDARIO], vista: "mes" } },
            { id: "vac-restantes", tipo: "cifra", ancho: 5, opciones: { titulo: "Vacaciones que te quedan (estimado)", resumen: { clave: "vacaciones_restantes" }, frase: { texto: "Te quedan {vac-restantes.valor} días", sin: "Anota tu fecha de ingreso en el empleo para ver tus vacaciones." } } },
            { id: "vacaciones", tipo: "progreso", ancho: 7, opciones: { titulo: "Vacaciones tomadas", resumen: { clave: "vacaciones" }, campo_etiqueta: "nombre", campo_valor: "tomados", campo_meta: "derecho", forma: "barra" } },
          ],
          orden_movil: ["calendario", "vac-restantes", "vacaciones"],
        },
      },
      {
        nombre: "Horas y pago",
        definicion: {
          bloques: [
            { id: "horas-semanas", tipo: "barras", ancho: 7, opciones: { titulo: "Horas por semana", resumen: { clave: "horas_semanas" }, campo_etiqueta: "semana", campo_valor: "horas", forma: "columnas" } },
            { id: "te-deben", tipo: "cifra", ancho: 5, opciones: { titulo: "Lo que te deben", foco: true, resumen: { clave: "te_deben" }, frase: { texto: "{atrasado.valor} ya debieron pagártelo", sin: "No tienes pagos atrasados.", pie: "Lo ganado menos lo cobrado" } } },
            { id: "atrasado", tipo: "cifra", ancho: 4, plegado: true, opciones: { titulo: "Atrasado", resumen: { clave: "atrasado" } } },
            { id: "cobrado", tipo: "progreso", ancho: 5, opciones: { titulo: "Cobrado contra ganado", resumen: { clave: "ganado_cobrado" }, campo_etiqueta: "nombre", campo_valor: "cobrado", campo_meta: "ganado", forma: "barra" } },
            { id: "periodos", tipo: "lista", ancho: 7, opciones: { titulo: "Periodos de pago", resumen: { clave: "periodos" }, campos: ["periodo", "horas", "ganado", "estado"], limite: 8 } },
            { id: "ganado-semana", tipo: "linea", ancho: 12, opciones: { titulo: "Ganado por semana", resumen: { clave: "ganado_semana" }, forma: "barras" } },
          ],
          orden_movil: ["te-deben", "cobrado", "periodos", "horas-semanas", "ganado-semana", "atrasado"],
        },
      },
    );
  }
  if (partes.tareas) {
    tableros.push({
      nombre: "Tareas",
      definicion: {
        bloques: [
          { id: "abiertas", tipo: "cifra", ancho: 4, opciones: { titulo: "Tareas abiertas", foco: true, resumen: { clave: "tareas_abiertas" }, frase: { texto: "Lo que sigue: {vencen.primero}, {vencen.cuando}", sin: "Nada con fecha por ahora." } } },
          { id: "vencen", tipo: "lista", ancho: 8, opciones: { titulo: "Lo que vence primero", resumen: { clave: "tareas" }, campos: ["tarea", "proyecto", "vence"], limite: 6, vence: "vence" } },
          { id: "por-hacer", tipo: "fichas", ancho: 4, opciones: { titulo: "Por hacer", coleccion: ids.tareas, campo_titulo: "tarea", campos: ["proyecto", "prioridad", "vence"], filtro: [igual("estado", "Por hacer")], limite: 4 } },
          { id: "en-curso", tipo: "fichas", ancho: 4, opciones: { titulo: "En curso", coleccion: ids.tareas, campo_titulo: "tarea", campos: ["proyecto", "prioridad", "vence"], filtro: [igual("estado", "En curso")], limite: 4 } },
          { id: "estados", tipo: "composicion", ancho: 4, plegado: true, opciones: { titulo: "Dónde está el trabajo", resumen: { clave: "tareas_por_estado" }, campo_etiqueta: "estado", campo_valor: "tareas", forma: "filas" } },
          { id: "proyectos", tipo: "fichas", ancho: 12, plegado: true, opciones: { titulo: "Proyectos", coleccion: ids.proyectos, campo_titulo: "nombre", campos: ["estado", "entrega"], limite: 6 } },
        ],
      },
    });
  }
  if (partes.nomina) tableros.push({ nombre: "Nómina", definicion: tableroDeNomina(true) });
  return tableros;
}

/**
 * Con sueldo fijo (sus días marcados no cuentan como horas) y ningún otro turno no se ficha ni se cuentan horas: «Hoy» sale sin ellas y «Horas y pago» no se muestra. Solo si la persona
 * no los editó (mismos bloques que los de fábrica); si aparece un empleo por horas o un turno que no es de sueldo fijo, todo vuelve.
 */
export const sinHoras = (empleos: { sueldo_periodo?: number | null }[], turnos: number): boolean => turnos === 0 && empleos.every((e) => (e.sueldo_periodo ?? 0) > 0);

const FABRICA = tablerosTrabajo({}, { turnos: true, tareas: false });
const mismosBloques = (definicion: unknown, nombre: string) => {
  const ids = (d: unknown) => ((d as { bloques?: { id: string }[] } | null)?.bloques ?? []).map((b) => b.id).sort().join();
  const de = FABRICA.find((t) => t.nombre === nombre);
  return de !== undefined && ids(definicion) === ids(de.definicion);
};
/** Lo que el tablero «Hoy» muestra con sueldo fijo; `null` si ya no es el de fábrica. */
export const hoySinHoras = (definicion: unknown) => (mismosBloques(definicion, "Hoy") ? HOY_SIN_HORAS : null);
export const horasYPagoDeFabrica = (definicion: unknown) => mismosBloques(definicion, "Horas y pago");

// el próximo día de trabajo y cuándo pagan los dice la tarjeta «Hoy» de la página, arriba del tablero
const HOY_SIN_HORAS = {
  bloques: [
    { id: "ganado", tipo: "cifra", ancho: 5, opciones: { titulo: "Ganado en el periodo (estimado)", foco: true, resumen: { clave: "ganado_periodo" }, frase: { texto: "Es lo que lleva tu sueldo de este periodo.", sin: "Aún no hay sueldo este periodo." } } },
    { id: "cuentas", tipo: "tira", ancho: 7, opciones: { cifras: [{ titulo: "Proyectado del periodo", resumen: { clave: "ganado_proyectado" } }, { titulo: "Te deben", resumen: { clave: "te_deben" } }] } },
    { id: "composicion", tipo: "composicion", ancho: 12, plegado: true, opciones: { titulo: "De dónde viene lo ganado", resumen: { clave: "composicion_periodo" }, campo_etiqueta: "concepto", campo_valor: "monto", forma: "filas" } },
  ],
  orden_movil: ["ganado", "cuentas", "composicion"],
};

/** El nombre de cada tablero con el bloque que lo distingue: si ya existe uno con ese nombre, el área está al día con él. */
export const NOMBRES_DE_TABLERO = ["Hoy", "Horas y pago", "Calendario", "Tareas", "Nómina"] as const;

/**
 * El tablero «Nómina». Sin `conFondo` es el de antes del fondo de ahorro: uno igual a ese (salvo los ids de colección) nunca se editó y
 * «actualizar_trabajo» lo reemplaza por el de ahora.
 */
export function tableroDeNomina(conFondo: boolean) {
  return {
    bloques: [
      // sin recibos, la hoja dice cómo empezar (la cifra viene vacía y sale la frase «sin»)
      { id: "neto-ultimo", tipo: "cifra", ancho: 5, opciones: { titulo: "Lo último que te pagaron (neto)", foco: true, resumen: { clave: "nomina_ultimo_neto" }, frase: { texto: "Te depositaron {valor}, ya con descuentos", sin: "Aún no hay recibos: captura uno, sube su XML o pide «registrar_recibo» a tu agente.", pie: "Lo que dice tu recibo; no es asesoría fiscal." } } },
      { id: "ultimo-tira", tipo: "tira", ancho: 7, opciones: { titulo: "Ese recibo, completo", cifras: [{ titulo: "Bruto", resumen: { clave: "nomina_ultimo_bruto" } }, { titulo: "Descuentos", resumen: { clave: "nomina_ultimo_descuentos" } }, { titulo: "Otros pagos", resumen: { clave: "nomina_ultimo_otros" } }] } },
      { id: "percepciones", tipo: "composicion", ancho: 6, opciones: { titulo: "De qué se compone lo que te pagaron", resumen: { clave: "nomina_percepciones" }, campo_etiqueta: "concepto", campo_valor: "monto", forma: "filas" } },
      { id: "deducciones", tipo: "composicion", ancho: 6, opciones: { titulo: "Lo que te descontaron", resumen: { clave: "nomina_deducciones" }, campo_etiqueta: "concepto", campo_valor: "monto", forma: "filas" } },
      { id: "isr-anual", tipo: "cifra", ancho: 4, opciones: { titulo: "ISR retenido en el año", resumen: { clave: "nomina_isr_anual" } } },
      { id: "faltan", tipo: "cifra", ancho: 4, opciones: { titulo: "Recibos que faltan", resumen: { clave: "nomina_faltan" } } },
      { id: "proximo-pago", tipo: "lista", ancho: 4, opciones: { titulo: "Próximo pago (estimado)", resumen: { clave: "nomina_proximo" }, campos: ["periodo", "fecha"], limite: 1 } },
      ...(conFondo
        ? [
            // el fondo de ahorro: sin él, la hoja dice cómo empezar (la cifra viene vacía y sale la frase «sin»)
            { id: "fondo-total", tipo: "cifra", ancho: 4, opciones: { titulo: "Lo que llevas en tu fondo de ahorro", resumen: { clave: "nomina_fondo_total" }, frase: { texto: "Llevas {valor} entre lo tuyo y lo de la empresa", sin: "Aún no hay fondo de ahorro: pídele a tu agente que lo defina y marca ese descuento del recibo como ahorro.", pie: "Sigue: {fondo-entrega.primero}, {fondo-entrega.cuando}" } } },
            { id: "fondo-partes", tipo: "composicion", ancho: 4, opciones: { titulo: "De quién es lo que llevas", resumen: { clave: "nomina_fondo_partes" }, campo_etiqueta: "concepto", campo_valor: "monto", forma: "filas" } },
            { id: "fondo-entrega", tipo: "lista", ancho: 4, opciones: { titulo: "Cuándo se entrega", resumen: { clave: "nomina_fondo_entrega" }, campos: ["concepto", "fecha", "monto"], limite: 2 } },
          ]
        : []),
      { id: "neto-periodos", tipo: "linea", ancho: 12, opciones: { titulo: "Neto por periodo", resumen: { clave: "nomina_neto_periodo" }, forma: "barras" } },
      { id: "recibos", tipo: "lista", ancho: 12, plegado: true, opciones: { titulo: "Tus recibos", resumen: { clave: "nomina_recibos" }, campos: ["periodo", "pagado", "bruto", "neto"], limite: 12 } },
    ],
    orden_movil: ["neto-ultimo", "ultimo-tira", "percepciones", "deducciones", "isr-anual", "proximo-pago", "faltan", ...(conFondo ? ["fondo-total", "fondo-partes", "fondo-entrega"] : []), "neto-periodos", "recibos"],
  };
}
