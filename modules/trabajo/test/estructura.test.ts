import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { type BlockData, computeBlock, validateDashboard } from "@nodo/blocks";
import { validateCollectionSchema } from "@nodo/core";
import { aInstante } from "../src/calculos.ts";
import { colecciones } from "../src/esquema.ts";
import { type Datos, type Reg, type TurnoD } from "../src/leer.ts";
import { calcularResumen, enPesos, paraBloques } from "../src/resumen.ts";
import { horasYPagoDeFabrica, hoySinHoras, sinHoras, tablerosTrabajo } from "../src/tableros.ts";
import { diasDeTexto, horaDeTexto } from "../src/traer-area.ts";

// Lo que se puede comprobar sin base: los esquemas valen, los tableros validan y cada bloque se calcula, con datos vacíos y
// con datos inventados a mano; las acciones no chocan con las de otros módulos.

const Z = "America/Mexico_City";
const HOY = "2026-12-16"; // miércoles
const AHORA = Date.parse("2026-12-16T18:00:00Z"); // 12:00 en México
const ids = Object.fromEntries(Object.keys(colecciones).map((k) => [k, randomUUID()]));
const PARTES = { turnos: true, tareas: true, nomina: true };

const reg = <T,>(id: string, d: T): Reg<T> => ({ id, version: 1, d });
const turno = (id: string, fecha: string, de: string, a: string, extra: Partial<TurnoD> = {}): Reg<TurnoD> =>
  reg(id, { id, empleo: "e1", fecha, entrada: aInstante(fecha, de, Z), salida: aInstante(fecha, a, Z), descanso_min: 0, estado: "Trabajado", propinas: 0, bono: 0, moneda: "MXN", hora_estimada: false, origen: "manual", nota: null, ...extra });

const vacio = (): Datos => ({ area: randomUUID(), colecciones: ids, partes: PARTES, zona: Z, empleos: [], tarifas: [], reglas: [], horarios: [], turnos: [], pagos: [], ausencias: [], festivos: [], proyectos: [], tareas: [], tipos: [], recibos: [], conceptos: [], fondos: [], entregas: [], parametros: [], repartos: [] });
const empleo = reg("e1", { id: "e1", nombre: "Restaurante", moneda: "MXN", periodo: "Semanal" as const, ancla: null, dias_para_pago: 5, ingreso: "2024-12-01", vacaciones_dias: null, hasta: null });
const conDatos = (): Datos => ({
  ...vacio(),
  empleos: [empleo],
  tarifas: [reg("t1", { empleo: "e1", desde: "2026-01-01", hasta: null, por_hora: 10000 })],
  horarios: [reg("h1", { id: "h1", empleo: "e1", nombre: "Matutino", dias: [1, 2, 3, 4, 5], entrada: "08:00", salida: "16:00", descanso_min: 0, desde: null, hasta: null })],
  turnos: [
    turno("a", "2026-12-07", "08:00", "16:00"),
    turno("b", "2026-12-08", "08:00", "16:00"),
    turno("c", "2026-12-09", "08:00", "16:00"),
    turno("d", "2026-12-10", "08:00", "16:00"),
    turno("e", "2026-12-14", "08:00", "16:00"),
    turno("f", "2026-12-15", "08:00", "16:00", { propinas: 5000 }),
    turno("g", "2026-12-17", "08:00", "16:00", { estado: "Programado" }),
  ],
  pagos: [reg("p1", { empleo: "e1", fecha: "2026-12-12", monto: 250000, descuentos: 20000, moneda: "MXN", periodo_desde: "2026-12-07", periodo_hasta: "2026-12-13", nota: null })],
  ausencias: [reg("x1", { empleo: null, tipo: "Vacaciones", desde: "2026-12-28", hasta: "2026-12-30", dias: null, estado: "Aprobada", goce: true, notas: null })],
  festivos: [reg("fs", { empleo: null, fecha: "2026-12-25", nombre: "Navidad", medio_dia: false })],
  proyectos: [reg("pr", { nombre: "Informe", cliente: null, estado: "En curso", entrega: "2026-12-30" })],
  tareas: [reg("ta", { tarea: "Revisar cifras", proyecto: "pr", estado: "Por hacer", prioridad: "Alta", vence: "2026-12-18", nota: null })],
});

/** Las colecciones sin registros: lo que el módulo sembraría y lo que leen los bloques con «coleccion». */
const fuente = (c: string) => {
  const clave = Object.entries(ids).find(([, id]) => id === c)?.[0];
  const def = clave ? colecciones[clave] : undefined;
  return def ? { esquema: validateCollectionSchema({ campos: def.campos, orden: Object.keys(def.campos) }), registros: [] } : undefined;
};

test("los esquemas de las colecciones son válidos y las relaciones apuntan a una colección que va antes", () => {
  const claves = Object.keys(colecciones);
  for (const [clave, def] of Object.entries(colecciones)) {
    assert.doesNotThrow(() => validateCollectionSchema({ campos: def.campos, orden: Object.keys(def.campos) }), clave);
    for (const [k, campo] of Object.entries(def.campos)) if (campo.tipo === "relacion") assert.ok(claves.indexOf(campo.coleccion!) < claves.indexOf(clave), `${clave}.${k} apunta a una colección que va después`);
  }
  assert.deepEqual(Object.entries(colecciones).filter(([, c]) => c.soloModulo).map(([k]) => k), ["pagos", "parametros_laborales", "reparto_utilidades"]);
  // los recibos y sus conceptos no son «solo módulo»: sus reglas viven en la base y así un agente puede deshacerlos con «deshacer_carga»
});

test("los tableros validan, usan los once bloques del catálogo y cada uno se calcula, con el área vacía y con datos", () => {
  const todos = tablerosTrabajo(ids, PARTES);
  assert.deepEqual(todos.map((t) => t.nombre), ["Hoy", "Calendario", "Horas y pago", "Tareas", "Nómina"]);
  assert.deepEqual(tablerosTrabajo(ids, { turnos: false, tareas: true }).map((t) => t.nombre), ["Tareas"]);
  assert.deepEqual(tablerosTrabajo(ids, { turnos: false, tareas: false, nomina: true }).map((t) => t.nombre), ["Nómina"]);
  const tipos = new Set<string>();
  for (const t of todos) {
    const def = validateDashboard(t.definicion);
    for (const b of def.bloques) tipos.add(b.tipo);
    for (const [nombre, datos] of [["vacía", vacio()], ["con datos", conDatos()]] as const) {
      const resumenes = paraBloques(calcularResumen(datos, AHORA, HOY), datos, AHORA);
      for (const b of def.bloques) {
        const r = computeBlock(b as never, fuente, HOY, resumenes) as BlockData;
        assert.equal(r.estado, "ok", `${t.nombre} / ${b.id} (${nombre}): ${JSON.stringify(r)}`);
      }
    }
  }
  assert.deepEqual([...tipos].sort(), ["barras", "calendario", "cifra", "comparacion", "composicion", "fichas", "linea", "lista", "mapa", "progreso", "tira"]);
});

test("la hoja principal dice en tres segundos lo trabajado, lo ganado y el próximo turno (cifras a mano)", () => {
  const datos = conDatos();
  const r = calcularResumen(datos, AHORA, HOY);
  const e = r.empleos[0]!;
  // semana del 14: 2 turnos de 8 h a 100.00 son 1,600.00 y 50.00 de propinas
  assert.deepEqual([e.horas_periodo, e.horas_semana, e.ganado_periodo, e.propinas_periodo, e.total_periodo], [16, 16, 160000, 5000, 165000]);
  // con el programado del jueves: 24 h, 2,400.00 y las mismas propinas
  assert.deepEqual([e.horas_proyectadas_periodo, e.proyectado_periodo], [24, 245000]);
  // lo ganado de todo (6 turnos = 4,800.00) menos lo cobrado en bruto (2,500.00 + 200.00)
  assert.deepEqual([e.cuenta.ganado, e.cuenta.cobrado, e.cuenta.te_deben, e.cuenta.atrasado], [480000, 270000, 210000, 0]);
  // 485,000 centavos en 48 horas: 10,104 por hora
  assert.equal(e.promedio_hora_real, 10104);
  assert.deepEqual(e.pago_esperado, { fecha: "2026-12-18", monto: 50000, periodo_desde: "2026-12-07", estimado: true });
  assert.deepEqual([r.proximo!.turno, r.proximo!.cuando, r.proximo!.hora_entrada, r.proximo!.origen], ["g", "mañana", "08:00", "programado"]);
  // y la hoja principal lo muestra
  const bloque = (id: string) => computeBlock(validateDashboard(tablerosTrabajo(ids, PARTES)[0]!.definicion).bloques.find((b) => b.id === id) as never, fuente, HOY, paraBloques(r, datos, AHORA)) as any;
  assert.equal(bloque("ganado").valor, 165000);
  assert.equal(bloque("horas").valor, 16);
  assert.deepEqual(bloque("proximo").filas[0].valores.turno, "Restaurante 08:00–16:00");
  assert.equal(bloque("cuentas").cifras[2].valor, 210000);
  // la vacaciones por ley: 2 años cumplidos (el 1 de diciembre), 14 días, 3 aprobados en diciembre
  assert.deepEqual([e.vacaciones!.derecho, e.vacaciones!.tomados, e.vacaciones!.restantes], [14, 3, 11]);
  assert.equal(r.tareas!.abiertas, 1);
  assert.equal(r.estimado, true);
});

test("sin horas ni empleos el resumen no se rompe y no inventa cifras", () => {
  const r = calcularResumen(vacio(), AHORA, HOY);
  assert.deepEqual([r.empleos, r.proximo, r.en_curso, r.totales.ganado_periodo, r.totales.promedio_hora_real], [[], null, null, 0, null]);
});

test("un turno abierto aparece «en curso» con sus minutos", () => {
  const datos = conDatos();
  datos.turnos.push(reg("ab", { ...turno("ab", "2026-12-16", "10:00", "11:00").d, salida: null }));
  const r = calcularResumen(datos, AHORA, HOY);
  assert.deepEqual([r.en_curso!.turno, r.en_curso!.minutos], ["ab", 120]);
});

test("enPesos pasa a pesos solo el dinero", () => {
  assert.deepEqual(enPesos({ ganado: 160000, horas: 16, cuenta: { te_deben: 5, atrasado: 0 }, desglose_periodo: { sueldo: 324000 }, periodos: [{ falta: 100, horas: 8, turnos: 3 }] }), { ganado: "1600.00", horas: 16, cuenta: { te_deben: "0.05", atrasado: "0.00" }, desglose_periodo: { sueldo: "3240.00" }, periodos: [{ falta: "1.00", horas: 8, turnos: 3 }] });
});

test("lo que se entiende de los turnos de la aplicación anterior: días en texto y horas", () => {
  assert.deepEqual(diasDeTexto("lunes a sábado"), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(diasDeTexto("Lunes, miércoles y viernes"), [1, 3, 5]);
  assert.deepEqual(diasDeTexto("viernes a lunes"), [0, 1, 5, 6]);
  assert.deepEqual(diasDeTexto("todos los días"), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual([horaDeTexto("22:30"), horaDeTexto("7:05"), horaDeTexto("25:00"), horaDeTexto("de noche"), horaDeTexto(null)], ["22:30", "07:05", null, null, null]);
});

test("con sueldo fijo el promedio por hora cuenta el séptimo día y cada día muestra su parte", () => {
  const datos = vacio();
  datos.empleos = [reg("e1", { ...empleo.d, ingreso: "2026-12-07", sueldo_periodo: 315000, bono_por_dia: 1500 })];
  datos.turnos = ["07", "08", "09", "10", "11", "12"].map((d) => turno(d, `2026-12-${d}`, "14:00", "21:30"));
  const r = calcularResumen(datos, AHORA, HOY);
  // 3,150 + 6 × 15 = 3,240 por 45 horas
  assert.equal(r.empleos[0]!.promedio_hora_real, 7200);
  assert.equal(r.turnos_recientes[0]!.ganado, 46500);
});

test("un recibo de nómina liquida su periodo sin anotar el cobro; un cobro anotado manda", () => {
  const recibo: Reg<any> = reg("r1", { empleo: "e1", periodo_desde: "2026-12-08", periodo_hasta: "2026-12-13", fecha_pago: "2026-12-18", dias_pagados: 6, total_percepciones: 300000, total_deducciones: 20000, total_otros_pagos: 0, neto: 280000, moneda: "MXN", folio_fiscal: null, tipo_nomina: "ordinaria", origen: "capturado", periodicidad: null, salario_base_cotizacion: null, salario_diario_integrado: null, ingreso_finanzas: null, nota: null } as never);
  // sin cobro: la semana del 7 (4 turnos, 3,200.00) queda pagada por el recibo y solo se debe la del 14 (1,600.00)
  const sinCobro = { ...conDatos(), pagos: [], recibos: [recibo] };
  const e = calcularResumen(sinCobro, AHORA, HOY).empleos[0]!;
  assert.deepEqual([e.cuenta.cobrado, e.cuenta.te_deben, e.periodos.find((f) => f.desde === "2026-12-07")!.estado], [320000, 160000, "Cobrado"]);
  // con el cobro anotado de esa semana, el recibo no suma otra vez
  const conCobro = calcularResumen({ ...conDatos(), recibos: [recibo] }, AHORA, HOY).empleos[0]!;
  assert.deepEqual([conCobro.cuenta.cobrado, conCobro.cuenta.te_deben], [270000, 210000]);
  // un recibo extraordinario (aguinaldo) no liquida ningún periodo
  const extra = calcularResumen({ ...conDatos(), pagos: [], recibos: [{ ...recibo, d: { ...recibo.d, tipo_nomina: "extraordinaria" } } as never] }, AHORA, HOY).empleos[0]!;
  assert.equal(extra.cuenta.cobrado, 0);
});

test("con sueldo fijo no hay horas que mostrar, ni al marcar el día; un empleo por horas o un turno de otro lo traen todo", () => {
  const fijo = { ...empleo, d: { ...empleo.d, sueldo_periodo: 800_000 } } as never;
  assert.equal(calcularResumen({ ...vacio(), empleos: [fijo] }, AHORA, HOY).sin_horas, true);
  assert.equal(calcularResumen(vacio(), AHORA, HOY).sin_horas, true, "sin empleo aún no se sabe cómo se paga");
  assert.equal(calcularResumen({ ...vacio(), empleos: [empleo] }, AHORA, HOY).sin_horas, false, "un empleo por horas");
  assert.equal(calcularResumen({ ...vacio(), empleos: [fijo, empleo] }, AHORA, HOY).sin_horas, false, "uno por horas basta");
  assert.equal(calcularResumen({ ...vacio(), empleos: [fijo], turnos: [turno("a", "2026-12-14", "08:00", "16:00")] }, AHORA, HOY).sin_horas, true, "«Sí trabajé» con sueldo fijo guarda un turno y no trae las horas");
  assert.equal(calcularResumen({ ...vacio(), empleos: [fijo], turnos: [turno("a", "2026-12-14", "08:00", "16:00", { empleo: "otro" })] }, AHORA, HOY).sin_horas, false, "un turno de otro empleo");
  // los días de un horario cuentan solos como turnos «supuestos»: no son horas anotadas
  assert.equal(calcularResumen({ ...vacio(), empleos: [fijo], turnos: [turno("s", "2026-12-14", "08:00", "16:00", { supuesto: true })] }, AHORA, HOY).sin_horas, true);
  assert.equal(sinHoras([{ sueldo_periodo: 0 }], 0), false);
  assert.equal(sinHoras([{ sueldo_periodo: null }], 0), false);
});

test("el «Hoy» sin horas valida, no habla de horas ni de turnos y solo reemplaza al de fábrica", () => {
  const [hoy, , horasYPago] = tablerosTrabajo(ids, PARTES) as [{ definicion: any }, unknown, { definicion: any }];
  const sin = hoySinHoras(hoy!.definicion) as { bloques: { id: string; opciones: Record<string, unknown> }[] };
  assert.ok(sin);
  const v = validateDashboard(sin);
  const nombres = JSON.stringify(v.bloques.map((b) => b.opciones.titulo ?? b.opciones.cifras));
  for (const palabra of [/horas/i, /turno/i, /fich/i]) assert.doesNotMatch(nombres, palabra);
  for (const b of v.bloques) assert.ok(computeBlock(b as never, fuente, HOY, paraBloques(calcularResumen({ ...vacio(), empleos: [empleo] }, AHORA, HOY), vacio(), AHORA)).estado, b.id);
  // uno que la persona editó (otro conjunto de bloques) se queda como está
  assert.equal(hoySinHoras({ bloques: hoy!.definicion.bloques.slice(1) }), null);
  assert.ok(horasYPagoDeFabrica(horasYPago!.definicion));
  assert.equal(horasYPagoDeFabrica({ bloques: horasYPago!.definicion.bloques.slice(1) }), false);
});

test("el turno de hoy: antes de empezar es lo próximo, mientras dura es «turno_de_ahora» y al terminar ninguno de los dos", () => {
  const datos = { ...conDatos(), turnos: conDatos().turnos.filter((t) => t.d.fecha < HOY), horarios: conDatos().horarios.map((h) => ({ ...h, d: { ...h.d, dias: [1, 2, 3, 4, 5, 6, 7], desde: null, hasta: null, entrada: "14:00", salida: "21:30" } })) } as never;
  const a = (hora: string) => calcularResumen(datos, Date.parse(aInstante(HOY, hora, (datos as { zona: string }).zona)), HOY);
  assert.deepEqual([a("12:54").proximo!.fecha, a("12:54").turno_de_ahora], [HOY, null]);
  assert.equal(a("16:00").turno_de_ahora!.hora_salida, "21:30");
  assert.ok(a("16:00").proximo!.fecha > HOY);
  assert.equal(a("23:00").turno_de_ahora, null);
});
