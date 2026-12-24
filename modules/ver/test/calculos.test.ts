import assert from "node:assert/strict";
import { test } from "node:test";
import { avanceTexto, costoPorHora, esDeLaPlataforma, haceDias, horasTexto, siguienteAvance } from "../src/calculos.ts";
import { pendientesDe } from "../src/avisos.ts";
import { desdeFilas } from "../src/leer.ts";
import { calcularResumen } from "../src/resumen.ts";

const HOY = "2026-12-23";
const col = { titulos: "t", ratos: "r" };
let n = 0;
const fila = (collection_id: string, data: Record<string, unknown>) => ({ id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, collection_id, version: 1, data });
const titulo = (data: Record<string, unknown>) => fila("t", { estado: "Viendo", tipo: "Serie", ...data });
const rato = (t: { id: string }, fecha: string, minutos: number) => fila("r", { titulo: t.id, fecha, minutos });

test("horas y «hace»", () => {
  assert.equal(horasTexto(45), "45 min");
  assert.equal(horasTexto(120), "2 h");
  assert.equal(horasTexto(150), "2 h 30 min");
  assert.equal(haceDias(0), "hoy");
  assert.equal(haceDias(1), "ayer");
  assert.equal(haceDias(5), "hace 5 días");
});

test("la plataforma coincide con un cargo por nombre, sin mayúsculas ni acentos, palabra por palabra", () => {
  assert.ok(esDeLaPlataforma("Netflix", "NETFLIX estándar"));
  assert.ok(esDeLaPlataforma("Disney+", "Disney Plus"));
  assert.ok(esDeLaPlataforma("Prime Video", "prime video"));
  assert.ok(esDeLaPlataforma("Max", "Max"));
  assert.ok(!esDeLaPlataforma("Max", "Maxi despensa"));
  assert.ok(!esDeLaPlataforma("Otra", "Otra cosa"));
  assert.ok(!esDeLaPlataforma("Steam", "Netflix"));
});

test("costo por hora: lo que cuestan los cargos de la plataforma entre las horas del mes; sin cargo o sin horas, nada", () => {
  const cargos = [{ nombre: "Netflix", mes: 21900 }, { nombre: "Netflix extra", mes: 6000 }, { nombre: "Spotify", mes: 12900 }];
  assert.deepEqual(costoPorHora("Netflix", 600, cargos), { cargo_mes: 27900, centavos_por_hora: 2790, cargos: ["Netflix", "Netflix extra"] });
  assert.equal(costoPorHora("Netflix", 0, cargos), null);
  assert.equal(costoPorHora("Steam", 600, cargos), null);
  assert.equal(costoPorHora("Netflix", 600, []), null);
});

test("el avance de una serie sube de capítulo o empieza otra temporada", () => {
  assert.equal(avanceTexto({ temporada: null, capitulo: null }), null);
  assert.equal(avanceTexto({ temporada: 2, capitulo: 5 }), "T2 · cap. 5");
  assert.deepEqual(siguienteAvance({ temporada: null, capitulo: null }, {}), { temporada: 1, capitulo: 1 });
  assert.deepEqual(siguienteAvance({ temporada: 2, capitulo: 5 }, { capitulos: 2 }), { temporada: 2, capitulo: 7 });
  assert.deepEqual(siguienteAvance({ temporada: 2, capitulo: 5 }, { nuevaTemporada: true }), { temporada: 3, capitulo: 1 });
});

test("el resumen: seguir viendo con lo último tocado primero, horas del mes y del año, y el costo por hora de la plataforma que coincide", () => {
  const dark = titulo({ nombre: "Dark", plataforma: "Netflix", temporada: 1, capitulo: 3, tocado: "2026-12-20" });
  const zelda = titulo({ nombre: "Zelda", tipo: "Juego", plataforma: "Nintendo", tocado: "2026-12-22" });
  const vieja = titulo({ nombre: "Vieja", estado: "Terminado", tocado: "2026-03-01" });
  const datos = desdeFilas("a", col, [dark, zelda, vieja, rato(dark, "2026-12-20", 90), rato(zelda, "2026-12-22", 120), rato(dark, "2026-11-02", 45), rato(vieja, "2026-03-01", 60)]);
  const r = calcularResumen(datos, HOY, [{ nombre: "netflix", mes: 21900 }]);
  assert.deepEqual(r.seguir_viendo.map((t) => t.nombre), ["Zelda", "Dark"]);
  assert.equal(r.seguir_viendo[1]!.avance, "T1 · cap. 3");
  assert.equal(r.seguir_viendo[1]!.minutos_total, 135);
  assert.equal(r.mes.minutos, 210);
  assert.deepEqual({ v: r.anio.horas_vistas, j: r.anio.horas_jugadas, t: r.anio.terminados }, { v: 3.3, j: 2, t: 1 });
  assert.deepEqual(r.por_plataforma.map((p) => [p.plataforma, p.costo_por_hora]), [["Nintendo", null], ["Netflix", "146.00"]]);
  assert.equal(r.costo_por_hora?.pesos, "146.00");
  assert.equal(calcularResumen(datos, HOY).costo_por_hora, null, "sin Finanzas no se dice nada");
});

test("vacío: una frase y nada más", () => {
  const r = calcularResumen(desdeFilas("a", col, []), HOY);
  assert.equal(r.frase, "Aún no anotas nada que ver o jugar.");
  assert.deepEqual([r.seguir_viendo, r.titulos, r.por_plataforma, r.costo_por_hora], [[], [], [], null]);
});

test("«Tu día»: solo lo que está viendo y lleva más de una semana sin tocarse, y solo en el resumen completo", () => {
  const datos = desdeFilas("a", col, [titulo({ nombre: "Dark", tocado: "2026-12-10" }), titulo({ nombre: "Reciente", tocado: "2026-12-20" }), titulo({ nombre: "Pausa", estado: "En pausa", tocado: "2026-11-01" }), titulo({ nombre: "Sin rato" })]);
  assert.deepEqual(pendientesDe(datos, HOY, false), []);
  const p = pendientesDe(datos, HOY, true);
  assert.equal(p.length, 1);
  assert.match(p[0]!.texto, /Dark/);
  assert.equal(p[0]!.urgencia, "info");
});
