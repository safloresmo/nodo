import assert from "node:assert/strict";
import { test } from "node:test";
import type { Schema } from "@nodo/core";
import {
  type SourceRecord,
  type Summaries,
  bloquesDelPedido,
  computeBlock,
  diasDelRango,
  inicioDeSemana,
  moverAncla,
  pedidoDeCalendario,
  rangoVisible,
  sumarMeses,
  tocaElRango,
  validateDashboard,
  ventanaDelPedido,
} from "../src/index.ts";

// El calendario: lo que se ve en cada vista y cómo se navega (cruzando de mes y de año, febrero bisiesto, semana de domingo a
// sábado), eventos de varios días como un solo evento, color por tipo y el pedido de otro rango. Las fechas son a mano:
// diciembre de 2026 empieza en martes, el 31 es jueves y el 1 de enero de 2027, viernes; febrero de 2028 es bisiesto y empieza en martes.

const C = "00000000-0000-7000-8000-000000000001";
const esquema: Schema = {
  campos: {
    motivo: { tipo: "texto", etiqueta: "Motivo" },
    desde: { tipo: "fecha" },
    hasta: { tipo: "fecha" },
    tipo: { tipo: "texto", opciones: ["Vacaciones", "Permiso", "Descanso"] },
    libre: { tipo: "texto" },
  },
};
let n = 0;
const reg = (datos: Record<string, unknown>): SourceRecord => ({ id: `r${++n}`, version: 1, datos, creado: `2026-01-${String(n).padStart(2, "0")}T10:00:00.000Z` });
const fuente = (...registros: SourceRecord[]) => (c: string) => (c === C ? { esquema, registros } : undefined);
const cal = (opciones: object, hoy: string, registros: SourceRecord[], ventana?: { desde: string; hasta: string }) => computeBlock({ id: "c", tipo: "calendario", opciones: { coleccion: C, campo_fecha: "desde", campo_titulo: "motivo", vista: "mes", ...opciones } }, fuente(...registros), hoy, undefined, ventana) as any;

test("el rango de cada vista: el mes con sus semanas enteras, la semana que cruza el año y la agenda de seis semanas", () => {
  assert.deepEqual(rangoVisible("mes", "2026-12-15"), { periodo: { desde: "2026-12-01", hasta: "2026-12-31" }, ventana: { desde: "2026-11-30", hasta: "2027-01-03" } });
  // febrero bisiesto, con la semana en lunes y en domingo
  assert.deepEqual(rangoVisible("mes", "2028-02-10").ventana, { desde: "2028-01-31", hasta: "2028-03-05" });
  assert.equal(rangoVisible("mes", "2028-02-10").periodo.hasta, "2028-02-29");
  assert.deepEqual(rangoVisible("mes", "2028-02-10", "domingo").ventana, { desde: "2028-01-30", hasta: "2028-03-04" });
  // un febrero de 28 días que cabe justo en cuatro semanas (empieza en lunes)
  assert.deepEqual(rangoVisible("mes", "2027-02-15").ventana, { desde: "2027-02-01", hasta: "2027-02-28" });
  const semana = rangoVisible("semana", "2026-12-31");
  assert.deepEqual([semana.periodo, semana.ventana], [{ desde: "2026-12-28", hasta: "2027-01-03" }, { desde: "2026-12-28", hasta: "2027-01-03" }]);
  assert.deepEqual(rangoVisible("semana", "2026-12-16", "domingo").periodo, { desde: "2026-12-13", hasta: "2026-12-19" });
  assert.deepEqual(rangoVisible("agenda", "2026-12-14").periodo, { desde: "2026-12-14", hasta: "2027-01-24" });
  assert.equal(inicioDeSemana("2026-12-20"), "2026-12-14");
  assert.equal(inicioDeSemana("2026-12-20", "domingo"), "2026-12-20");
});

test("navegar: el mes siguiente y anterior cruzan el año sin errores de fin de mes, la semana avanza siete días", () => {
  assert.equal(moverAncla("mes", "2026-12-15", 1), "2027-01-01");
  assert.equal(moverAncla("mes", "2026-12-15", -1), "2026-11-01");
  assert.equal(moverAncla("mes", "2027-01-31", 1), "2027-02-01", "el 31 de enero más un mes es febrero, no un 31 que no existe");
  assert.equal(moverAncla("mes", "2026-01-15", -1), "2025-12-01");
  assert.equal(moverAncla("mes", "2027-03-31", -1), "2027-02-01");
  assert.equal(sumarMeses("2028-01-31", 1), "2028-02-01");
  assert.equal(moverAncla("semana", "2026-12-31", 1), "2027-01-07");
  assert.equal(moverAncla("semana", "2026-12-31", -1), "2026-12-24");
  assert.equal(moverAncla("agenda", "2026-12-14", 1), "2027-01-25");
  assert.equal(diasDelRango({ desde: "2028-02-27", hasta: "2028-03-01" }).join(), "2028-02-27,2028-02-28,2028-02-29,2028-03-01");
  assert.equal(tocaElRango({ fecha: "2026-12-28", hasta: "2027-01-02" }, { desde: "2027-01-02", hasta: "2027-01-08" }), true);
  assert.equal(tocaElRango({ fecha: "2026-12-28", hasta: "2027-01-01" }, { desde: "2027-01-02", hasta: "2027-01-08" }), false);
  assert.equal(tocaElRango({ fecha: "2027-01-08" }, { desde: "2027-01-02", hasta: "2027-01-08" }), true);
});

test("los eventos del mes incluyen los días de los meses vecinos que la cuadrícula muestra; el periodo es el mes", () => {
  const registros = [reg({ desde: "2026-11-30", motivo: "vecino de antes" }), reg({ desde: "2026-12-15", motivo: "medio" }), reg({ desde: "2027-01-03", motivo: "vecino de después" }), reg({ desde: "2027-01-04", motivo: "fuera" })];
  const mes = cal({}, "2026-12-15", registros);
  assert.deepEqual([mes.desde, mes.hasta, mes.eventos.map((e: any) => e.titulo)], ["2026-12-01", "2026-12-31", ["vecino de antes", "medio", "vecino de después"]]);
});

test("un evento de varios días es uno solo: entra al rango si lo toca, también si empezó antes, y cruza el fin de año", () => {
  const registros = [reg({ desde: "2026-12-28", hasta: "2027-01-02", motivo: "vacaciones" }), reg({ desde: "2026-11-20", hasta: "2026-12-02", motivo: "viaje" }), reg({ desde: "2026-12-10", hasta: "2026-12-09", motivo: "al revés" })];
  const dic = cal({ campo_hasta: "hasta" }, "2026-12-15", registros);
  assert.deepEqual(dic.eventos.map((e: any) => [e.titulo, e.fecha, e.hasta]), [["viaje", "2026-11-20", "2026-12-02"], ["al revés", "2026-12-10", undefined], ["vacaciones", "2026-12-28", "2027-01-02"]]);
  // enero: el mismo evento de diciembre sigue; el viaje ya no
  const ene = cal({ campo_hasta: "hasta" }, "2027-01-15", registros, rangoVisible("mes", "2027-01-15").ventana);
  assert.deepEqual(ene.eventos.map((e: any) => e.titulo), ["vacaciones"]);
  assert.deepEqual([ene.desde, ene.hasta], ["2026-12-28", "2027-01-31"], "con un rango pedido, desde y hasta son los que se pidieron");
  // sin «campo_hasta» cada registro dura un día
  assert.equal(cal({}, "2026-12-15", registros).eventos.find((e: any) => e.titulo === "vacaciones").hasta, undefined);
});

test("la vista de semana y la de agenda calculan sus rangos; un rango pedido manda sobre la vista", () => {
  const registros = [reg({ desde: "2026-12-28", motivo: "lunes" }), reg({ desde: "2027-01-03", motivo: "domingo" }), reg({ desde: "2027-01-04", motivo: "siguiente" })];
  const semana = cal({ vista: "semana" }, "2026-12-31", registros);
  assert.deepEqual([semana.desde, semana.hasta, semana.eventos.map((e: any) => e.titulo)], ["2026-12-28", "2027-01-03", ["lunes", "domingo"]]);
  const agenda = cal({ vista: "agenda" }, "2026-12-31", registros);
  assert.deepEqual([agenda.desde, agenda.hasta, agenda.eventos.length], ["2026-12-31", "2027-02-10", 2]);
  const pedido = cal({ vista: "semana" }, "2026-12-31", registros, { desde: "2027-01-04", hasta: "2027-01-10" });
  assert.deepEqual(pedido.eventos.map((e: any) => e.titulo), ["siguiente"]);
});

test("color por tipo: el orden es el de las opciones del campo, solo salen los que hay y cada uno lleva su clase", () => {
  const registros = [reg({ desde: "2026-12-02", motivo: "a", tipo: "Descanso" }), reg({ desde: "2026-12-03", motivo: "b", tipo: "Vacaciones" }), reg({ desde: "2026-12-04", motivo: "c", tipo: "Descanso" }), reg({ desde: "2026-12-05", motivo: "d" })];
  const m = cal({ color_por: "tipo" }, "2026-12-15", registros);
  assert.deepEqual(m.categorias, [{ nombre: "Vacaciones", clase: 1 }, { nombre: "Descanso", clase: 3 }]);
  assert.deepEqual(m.eventos.map((e: any) => e.categoria), ["Descanso", "Vacaciones", "Descanso", undefined]);
  // con «categorias» el color es estable aunque el mes no traiga todos
  const fija = cal({ color_por: "tipo", categorias: ["Permiso", "Descanso", "Vacaciones"] }, "2026-12-15", registros);
  assert.deepEqual(fija.categorias, [{ nombre: "Descanso", clase: 2 }, { nombre: "Vacaciones", clase: 3 }]);
  // sin «color_por» no hay categorías
  assert.equal(cal({}, "2026-12-15", registros).categorias, undefined);
  // un campo de texto libre: alfabético, y del séptimo en adelante, gris
  const libres = ["g", "f", "e", "d", "c", "b", "a"].map((v, i) => reg({ desde: `2026-12-0${i + 1}`, motivo: v, libre: v }));
  const siete = cal({ color_por: "libre" }, "2026-12-15", libres);
  assert.deepEqual(siete.categorias.map((c: any) => [c.nombre, c.clase]), [["a", 1], ["b", 2], ["c", 3], ["d", 4], ["e", 5], ["f", 6], ["g", 0]]);
});

test("un calendario puede leer una tabla del resumen del módulo, con rangos y colores calculados", () => {
  const resumenes: Summaries = (clave) => {
    if (clave !== "dias") throw new Error("no existe");
    return {
      tabla: {
        columnas: [{ campo: "fecha", etiqueta: "Día", tipo: "fecha" }, { campo: "hasta", etiqueta: "Hasta", tipo: "fecha" }, { campo: "titulo", etiqueta: "Qué", tipo: "texto" }, { campo: "tipo", etiqueta: "Tipo", tipo: "texto" }],
        filas: [
          { registro: "a", version: 1, valores: { fecha: "2026-12-21", hasta: "2026-12-23", titulo: "Vacaciones", tipo: "Vacaciones" } },
          { registro: "b", version: 1, valores: { fecha: "2026-12-15", titulo: "8 h", tipo: "Día completo" } },
        ],
      },
    };
  };
  const o = { resumen: { clave: "dias" }, campo_fecha: "fecha", campo_hasta: "hasta", campo_titulo: "titulo", color_por: "tipo", categorias: ["Día completo", "Vacaciones"], vista: "mes" };
  const r = computeBlock({ id: "c", tipo: "calendario", opciones: o }, () => undefined, "2026-12-15", resumenes) as any;
  assert.deepEqual(r.eventos.map((e: any) => [e.registro, e.fecha, e.hasta, e.categoria]), [["b", "2026-12-15", undefined, "Día completo"], ["a", "2026-12-21", "2026-12-23", "Vacaciones"]]);
  assert.deepEqual(r.categorias, [{ nombre: "Día completo", clase: 1 }, { nombre: "Vacaciones", clase: 2 }]);
  // una columna que no existe es un error que se explica
  const malo = computeBlock({ id: "c", tipo: "calendario", opciones: { ...o, color_por: "nada" } }, () => undefined, "2026-12-15", resumenes) as any;
  assert.equal(malo.estado, "error");
  assert.match(malo.mensaje, /columna «nada»/);
});

test("la definición: color_por y campo_hasta se validan contra la colección y los tableros de siempre siguen valiendo", () => {
  const base = { campo_fecha: "desde", campo_titulo: "motivo", vista: "mes" };
  assert.doesNotThrow(() => validateDashboard({ bloques: [{ id: "c", tipo: "calendario", ancho: 12, opciones: { coleccion: C, ...base } }] }));
  const ok = validateDashboard({ bloques: [{ id: "c", tipo: "calendario", ancho: 12, opciones: { coleccion: C, ...base, campo_hasta: "hasta", color_por: "tipo", categorias: ["Vacaciones"] } }] });
  assert.equal(ok.bloques[0]!.opciones.semana_inicia, "lunes", "la semana empieza en lunes por omisión");
  for (const mala of [{ categorias: ["x"] }, { vista: "año" }, { semana_inicia: "martes" }, { categorias: ["a", "b", "c", "d", "e", "f", "g"], color_por: "tipo" }, { resumen: { clave: "x" } }]) {
    assert.throws(() => validateDashboard({ bloques: [{ id: "c", tipo: "calendario", ancho: 12, opciones: { coleccion: C, ...base, ...mala } }] }), /./, JSON.stringify(mala));
  }
  // una colección y un resumen a la vez, o ninguno de los dos
  assert.throws(() => validateDashboard({ bloques: [{ id: "c", tipo: "calendario", ancho: 12, opciones: base }] }), /coleccion/);
  assert.doesNotThrow(() => validateDashboard({ bloques: [{ id: "c", tipo: "calendario", ancho: 12, opciones: { ...base, resumen: { clave: "dias" } } }] }));
});

test("el pedido de otro rango: solo ese bloque, que debe ser un calendario, y no más de dos meses de una vez", () => {
  const bueno = { bloque: "c", desde: "2026-11-30", hasta: "2027-01-03" };
  assert.deepEqual(pedidoDeCalendario.parse(bueno), bueno);
  assert.equal(pedidoDeCalendario.safeParse({ ...bueno, hasta: "2026-11-29" }).success, false);
  assert.equal(pedidoDeCalendario.safeParse({ ...bueno, hasta: "2027-03-01" }).success, false);
  assert.equal(pedidoDeCalendario.safeParse({ ...bueno, desde: "2026-02-30" }).success, false);
  const bloques = [{ id: "c", tipo: "calendario" }, { id: "x", tipo: "cifra" }];
  assert.deepEqual(bloquesDelPedido(bloques, undefined), bloques);
  assert.deepEqual(bloquesDelPedido(bloques, bueno), [bloques[0]]);
  assert.throws(() => bloquesDelPedido(bloques, { ...bueno, bloque: "x" }), /no un calendario/);
  assert.throws(() => bloquesDelPedido(bloques, { ...bueno, bloque: "z" }), /no tiene un bloque/);
  assert.deepEqual(ventanaDelPedido(bueno, "c"), { desde: "2026-11-30", hasta: "2027-01-03" });
  assert.equal(ventanaDelPedido(bueno, "x"), undefined);
});
