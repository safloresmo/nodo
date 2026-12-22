import assert from "node:assert/strict";
import { test } from "node:test";
import { type EntrenoDe, alimentacion, avanceDePeso, cumplimientoDeHabitos, diasDeActividad, epley, fechasActivas, fechaEstimadaDePeso, grupoDe, lunesDe, metaVigente, minutosPorTipo, progresoDeEjercicio, promedioDeMetrica, rachaDeFuerza, recordsPersonales, semanasDeEntreno, seriesPorGrupo, suavizar, separarMeta, tendenciaDelPeso, totalDelDia, unoPorDia, volumenDe } from "../src/calculos.ts";

// Cifras de papel: cada número esperado se sacó a mano (la cuenta está en el comentario).

const dia = (i: number) => `2026-12-${String(i + 1).padStart(2, "0")}`;

test("la tendencia pesa lo nuevo 1 − 0.9^días: 80.0 y 79.0 en días seguidos dan 79.9", () => {
  const t = suavizar([{ fecha: "2026-12-01", kilos: 80 }, { fecha: "2026-12-02", kilos: 79 }]);
  assert.equal(Math.round(t[1]!.tendencia * 1000) / 1000, 79.9);
  // tras 3 días sin pesarse el dato nuevo pesa más: 0.9³ = 0.729 → 0.729 × 80 + 0.271 × 79 = 79.729
  const tres = suavizar([{ fecha: "2026-12-01", kilos: 80 }, { fecha: "2026-12-04", kilos: 79 }]);
  assert.equal(Math.round(tres[1]!.tendencia * 1000) / 1000, 79.729);
});

test("15 pesajes diarios de 80.0 bajando 0.1 por día: tendencia 79.29 y −0.35 kg por semana", () => {
  // e(i) = tendencia − peso = 0.9 × e(i−1) + 0.09, con e(0) = 0 → e(14) = 0.9 × (1 − 0.9^14) = 0.6941
  // tendencia = 80 − 1.4 + 0.6941 = 79.2941; la de hace 14 días es 80 → (79.2941 − 80) / 14 × 7 = −0.3529
  const filas = Array.from({ length: 15 }, (_, i) => ({ fecha: dia(i), kilos: Math.round((80 - 0.1 * i) * 10) / 10 }));
  const t = tendenciaDelPeso(filas, dia(14));
  assert.equal(t.estado, "ok");
  assert.equal(t.tendencia_kg, 79.3);
  assert.equal(t.cambio_semanal_kg, -0.35);
  assert.equal(t.cambio_mensual_kg, null);
  assert.equal(t.confianza, "alta");
  assert.deepEqual(t.ultimo, { fecha: dia(14), kg: 78.6 });
  assert.equal(t.puntos.length, 15);
  assert.equal(t.estimado, true);
});

test("con pocos pesajes no hay tendencia ni cambio: dos pesajes, o tres en un solo día de calendario", () => {
  const dos = tendenciaDelPeso([{ fecha: "2026-12-01", kilos: 80 }, { fecha: "2026-12-02", kilos: 79 }], "2026-12-02");
  assert.equal(dos.estado, "pocos_datos");
  assert.equal(dos.tendencia_kg, null);
  assert.equal(dos.cambio_semanal_kg, null);
  assert.deepEqual(dos.ultimo, { fecha: "2026-12-02", kg: 79 });
  assert.match(dos.nota!, /3 pesajes/);
  // tres pesajes en tres días no alcanzan una semana de rango
  const tres = tendenciaDelPeso([1, 2, 3].map((i) => ({ fecha: dia(i), kilos: 80 })), dia(3));
  assert.equal(tres.estado, "pocos_datos");
  assert.deepEqual(tendenciaDelPeso([], dia(3)).estado, "sin_datos");
});

test("tres pesajes en dos semanas (uno por semana) bastan para el cambio semanal; con uno solo en ellas, no", () => {
  // 1, 8 y 15 de diciembre: 80, 79, 78 → tendencia 1 = 79.9? no: Δ = 7 → w = 0.9^7 = 0.4783 → 0.4783 × 80 + 0.5217 × 79 = 79.4783
  const f = [{ fecha: dia(0), kilos: 80 }, { fecha: dia(7), kilos: 79 }, { fecha: dia(14), kilos: 78 }];
  const t = tendenciaDelPeso(f, dia(14));
  assert.equal(t.estado, "ok");
  // T2 = 0.4783 × 79.4783 + 0.5217 × 78 = 78.7071; (78.7071 − 80) / 14 × 7 = −0.6465 → −0.65
  assert.equal(t.tendencia_kg, 78.7);
  assert.equal(t.cambio_semanal_kg, -0.65);
  // sin el pesaje de en medio, la ventana de dos semanas tiene solo 2 lecturas
  const sin = tendenciaDelPeso([f[0]!, { fecha: dia(7), kilos: 79 }, { fecha: dia(10), kilos: 78.5 }], dia(10));
  assert.equal(sin.cambio_semanal_kg, null);
});

test("si hace más de 14 días que no te pesas, la tendencia se ve pero no dice cuánto cambia", () => {
  const filas = Array.from({ length: 15 }, (_, i) => ({ fecha: dia(i), kilos: 80 - i * 0.1 }));
  const t = tendenciaDelPeso(filas, "2026-12-31");
  assert.equal(t.estado, "ok");
  assert.equal(t.desactualizada, true);
  assert.equal(t.dias_desde_ultimo, 16);
  assert.equal(t.tendencia_kg, 79.3);
  assert.equal(t.cambio_semanal_kg, null);
  assert.match(t.nota!, /Hace 16 días/);
  assert.equal(t.pesajes_28_dias, 13);
});

test("un solo valor por día: el primero de la mañana, y lo que no trae hora va después", () => {
  const dia1 = unoPorDia([
    { fecha: "2026-12-01", kilos: 81, medido_en: "2026-12-01T20:10:00Z" },
    { fecha: "2026-12-01", kilos: 80, medido_en: "2026-12-01T13:05:00Z" },
    { fecha: "2026-12-01", kilos: 99 },
    { fecha: "2026-12-02", kilos: 79 },
    { fecha: "2026-12-02", kilos: 90 },
  ]);
  assert.deepEqual(dia1.map((p) => p.kilos), [80, 79]);
});

test("avance hacia la meta de peso y fecha estimada", () => {
  // de 90 a 80 con 85 hoy: la mitad
  assert.deepEqual(avanceDePeso(90, 80, 85), { avance: 50, faltan_kg: 5 });
  // un tercio y medio no se redondea hacia arriba: 33.3 → 33
  assert.equal(avanceDePeso(90, 80, 86.67).avance, 33);
  // se pasó de la meta: 100 y no falta nada; si subió respecto del inicio, 0
  assert.deepEqual(avanceDePeso(90, 80, 79), { avance: 100, faltan_kg: 0 });
  assert.equal(avanceDePeso(90, 80, 92).avance, 0);
  // subir de peso: de 60 a 66 con 63
  assert.deepEqual(avanceDePeso(60, 66, 63), { avance: 50, faltan_kg: 3 });
  assert.equal(avanceDePeso(80, 80, 80).avance, null);
  // 5 kg faltan a 0.5 kg por semana: 10 semanas = 70 días
  assert.equal(fechaEstimadaDePeso(85, 80, -0.5, "2026-12-14"), "2027-02-22");
  assert.equal(fechaEstimadaDePeso(85, 80, 0.5, "2026-12-14"), null);
  assert.equal(fechaEstimadaDePeso(85, 80, -0.02, "2026-12-14"), null);
  assert.equal(fechaEstimadaDePeso(85, 80, null, "2026-12-14"), null);
});

test("1RM de Epley: 100 kg × 5 es 116.67; más de 12 repeticiones o sin peso, nada", () => {
  assert.equal(epley(100, 5), 116.67);
  assert.equal(epley(100, 12), 140);
  assert.equal(epley(100, 13), null);
  assert.equal(epley(0, 8), null);
});

test("el volumen suma peso × repeticiones de las series de trabajo con peso", () => {
  // 100×5 = 500; el calentamiento 60×10 no cuenta; 80×8 de fallo = 640; peso corporal (0 kg) no suma
  assert.equal(volumenDe([{ tipo: "normal", peso_kg: 100, repeticiones: 5 }, { tipo: "calentamiento", peso_kg: 60, repeticiones: 10 }, { tipo: "fallo", peso_kg: 80, repeticiones: 8 }, { peso_kg: 0, repeticiones: 12 }, { peso_kg: 50, repeticiones: null }]), 1140);
});

const fuerza = (id: string, fecha: string, extra: Partial<EntrenoDe> = {}): EntrenoDe => ({ id, fecha, tipo: "Fuerza", ejercicios: [], ...extra });

test("racha de fuerza: dos días en una semana cumplen la meta de 2, uno no, y la semana en curso nunca resta", () => {
  // hoy lunes 14 dic. Semana del 7 al 13: martes 8 y viernes 11 (dos días: cumple). Semana del 30 nov al 6: solo el 2 (no cumple).
  // Dos entrenos el mismo día cuentan un día. Hoy ya hay uno: la semana en curso lleva 1 de 2.
  const es = [fuerza("a", "2026-12-08"), fuerza("b", "2026-12-11"), fuerza("c", "2026-12-11"), fuerza("d", "2026-12-02"), fuerza("e", "2026-12-14"), { id: "f", fecha: "2026-12-12", tipo: "Caminata", ejercicios: [] }];
  assert.equal(lunesDe("2026-12-14"), "2026-12-14");
  assert.equal(lunesDe("2026-12-13"), "2026-12-07");
  assert.deepEqual(rachaDeFuerza(es, "2026-12-14"), { esta_semana: 1, meta_por_semana: 2, cumplidas_de_8: 1, seguidas: 1, estado: "en_curso", faltan: 1 });
  // con otro día esta semana, la semana cumple y suma a las seguidas
  assert.deepEqual(rachaDeFuerza([...es, fuerza("g", "2026-12-15")], "2026-12-16"), { esta_semana: 2, meta_por_semana: 2, cumplidas_de_8: 1, seguidas: 2, estado: "cumplida", faltan: 0 });
  assert.equal(rachaDeFuerza([{ id: "x", fecha: "2026-12-12", tipo: "Caminata", ejercicios: [] }], "2026-12-14"), null);
  // con meta de 1 cumplen las semanas del 7 y del 30 de noviembre (la de en curso no entra a las cerradas)
  assert.equal(rachaDeFuerza(es, "2026-12-14", 1)!.cumplidas_de_8, 2);
});

test("marcas personales: la mejor serie de cada ejercicio, el primer día en que se logró y el 1RM estimado", () => {
  const banca = (id: string, fecha: string, series: { peso_kg: number; repeticiones: number }[]): EntrenoDe => fuerza(id, fecha, { ejercicios: [{ id: `${id}x`, nombre: "Press de banca", plantilla: "T1", series }] });
  const es = [
    banca("a", "2026-12-01", [{ peso_kg: 80, repeticiones: 5 }]),
    banca("b", "2026-12-10", [{ peso_kg: 85, repeticiones: 3 }, { peso_kg: 50, repeticiones: 15 }]),
    banca("c", "2026-12-12", [{ peso_kg: 85, repeticiones: 3 }]),
    fuerza("d", "2026-12-11", { ejercicios: [{ id: "dx", nombre: "Dominadas", series: [{ peso_kg: 0, repeticiones: 10 }] }] }),
  ];
  // 80×5 → 93.33; 85×3 → 85 × 1.1 = 93.5 (el 10 de dic; el 12 empata y no lo mueve); 50×15 no da 1RM (más de 12 reps)
  const r = recordsPersonales(es, "2026-12-14");
  assert.equal(r.length, 1);
  assert.deepEqual(r[0], { ejercicio: "Press de banca", mejor_peso: { kg: 85, reps: 3, fecha: "2026-12-10" }, rm: { kg: 93.5, fecha: "2026-12-10", estimado: true }, ultimo: "2026-12-10", nuevo: true });
  assert.equal(recordsPersonales(es, "2026-12-30")[0]!.nuevo, false);
  // un entreno de mañana no cuenta hoy
  assert.equal(recordsPersonales([banca("z", "2026-12-20", [{ peso_kg: 200, repeticiones: 1 }])], "2026-12-14").length, 0);
});

test("series por grupo muscular: el músculo sale del nombre, el calentamiento no cuenta y solo los últimos 7 días", () => {
  assert.deepEqual(["Sentadilla", "Press de banca", "Remo con barra", "Curl de bíceps", "Press militar", "Plancha", "Curl femoral", "Zumba"].map(grupoDe), ["Piernas", "Pecho", "Espalda", "Brazos", "Hombros", "Core", "Piernas", "Otros"]);
  const es: EntrenoDe[] = [
    fuerza("a", "2026-12-10", { ejercicios: [{ id: "1", nombre: "Sentadilla", series: [{ tipo: "calentamiento" }, { tipo: "normal" }, { tipo: "normal" }] }, { id: "2", nombre: "Press de banca", series: [{}, {}] }] }),
    fuerza("b", "2026-12-07", { ejercicios: [{ id: "3", nombre: "Sentadilla", series: [{}, {}, {}] }] }),
    fuerza("c", "2026-12-12", { ejercicios: [{ id: "4", nombre: "Sentadilla", grupo: "Core", series: [{}] }] }),
  ];
  // hoy 14: del 8 al 14. El 7 queda fuera.
  assert.deepEqual(seriesPorGrupo(es, "2026-12-14"), [{ grupo: "Pecho", series: 2 }, { grupo: "Piernas", series: 2 }, { grupo: "Core", series: 1 }]);
});

test("semanas de entrenamiento: sesiones, días, minutos, series, volumen y esfuerzo, con las vacías en cero", () => {
  const es: EntrenoDe[] = [
    fuerza("a", "2026-12-08", { minutos: 50, esfuerzo: 7, ejercicios: [{ id: "1", nombre: "Banca", series: [{ peso_kg: 100, repeticiones: 5 }, { tipo: "calentamiento", peso_kg: 40, repeticiones: 10 }] }] }),
    { id: "b", fecha: "2026-12-08", tipo: "Caminata", minutos: 30, esfuerzo: 3, ejercicios: [] },
    { id: "c", fecha: "2026-12-14", tipo: "Cardio", ejercicios: [] },
  ];
  const s = semanasDeEntreno(es, "2026-12-15", 3);
  assert.deepEqual(s.map((x) => x.semana), ["2026-11-30", "2026-12-07", "2026-12-14"]);
  assert.deepEqual(s[0], { semana: "2026-11-30", sesiones: 0, dias: 0, minutos: 0, series: 0, volumen: 0, esfuerzo: null });
  // 8 dic: dos sesiones el mismo día, 80 min, 1 serie de trabajo (el calentamiento no), 500 kg, esfuerzo (7 + 3) / 2 = 5
  assert.deepEqual(s[1], { semana: "2026-12-07", sesiones: 2, dias: 1, minutos: 80, series: 1, volumen: 500, esfuerzo: 5 });
  assert.deepEqual(s[2], { semana: "2026-12-14", sesiones: 1, dias: 1, minutos: 0, series: 0, volumen: 0, esfuerzo: null });
});

test("mapa de días y minutos por tipo", () => {
  const es: EntrenoDe[] = [fuerza("a", "2026-12-08", { minutos: 50 }), { id: "b", fecha: "2026-12-08", tipo: "Caminata", minutos: 30, ejercicios: [] }, { id: "c", fecha: "2026-12-10", tipo: "Cardio", ejercicios: [] }, fuerza("d", "2026-10-01", { minutos: 60 })];
  // sin minutos, el día se ve con 1
  assert.deepEqual(diasDeActividad(es, "2026-11-01", "2026-12-14"), [{ fecha: "2026-12-08", valor: 80 }, { fecha: "2026-12-10", valor: 1 }]);
  assert.deepEqual(minutosPorTipo(es, "2026-12-14"), [{ tipo: "Fuerza", minutos: 50, sesiones: 1 }, { tipo: "Caminata", minutos: 30, sesiones: 1 }, { tipo: "Cardio", minutos: 0, sesiones: 1 }]);
});

test("hábitos: hechos de 7 y 28 días, racha y aviso de racha en riesgo; un día sin marcar no cuenta como hecho ni rompe la racha de hoy", () => {
  const filas = [
    { dia: "2026-12-10", agua: true, sueno: true },
    { dia: "2026-12-11", agua: true, sueno: true },
    { dia: "2026-12-12", agua: true, sueno: false },
    { dia: "2026-12-13", agua: true, sueno: true },
  ];
  const h = cumplimientoDeHabitos(filas, [{ clave: "agua", etiqueta: "Tomé agua" }, { clave: "sueno", etiqueta: "Dormí bien" }], "2026-12-14");
  assert.deepEqual(h[0], { clave: "agua", etiqueta: "Tomé agua", hechos_7: 4, hechos_28: 4, dias_registrados_7: 4, racha: 4, marcado_hoy: null, en_riesgo: true, meta_semanal: null, hechos_semana: 0, toca_hoy: true });
  // el sueño falló el 12: la racha es solo el 13
  assert.equal(h[1]!.racha, 1);
  assert.equal(h[1]!.hechos_7, 3);
  assert.equal(h[1]!.en_riesgo, false);
  // marcado hoy: la racha sigue sumando y ya no está en riesgo
  const hoy = cumplimientoDeHabitos([...filas, { dia: "2026-12-14", agua: true }], [{ clave: "agua", etiqueta: "Tomé agua" }], "2026-12-14");
  assert.deepEqual([hoy[0]!.racha, hoy[0]!.marcado_hoy, hoy[0]!.en_riesgo], [5, true, false]);
  // un día explícitamente en falso a media jornada tampoco rompe la racha de ayer
  assert.equal(cumplimientoDeHabitos([...filas, { dia: "2026-12-14", agua: false }], [{ clave: "agua", etiqueta: "x" }], "2026-12-14")[0]!.racha, 4);
});

// Semanas de lunes a domingo; 2026-12-14 es lunes. Cada número se cuenta a mano en el comentario.
const marcas = (...dias: string[]) => dias.map((d) => ({ dia: d, leer: true }));
const leer3 = [{ clave: "leer", etiqueta: "Leer", meta_semanal: 3 }];
// dos semanas cerradas con 3 de 3: del 30-nov al 6-dic y del 7 al 13-dic
const cerradas = marcas("2026-11-30", "2026-12-02", "2026-12-04", "2026-12-07", "2026-12-09", "2026-12-11");

test("meta semanal: semana en curso cumplida suma una semana a la racha", () => {
  // miércoles 16: 14, 15 y 16 marcados = 3 de 3; más 2 semanas cerradas = 3 semanas
  const h = cumplimientoDeHabitos([...cerradas, ...marcas("2026-12-14", "2026-12-15", "2026-12-16")], leer3, "2026-12-16")[0]!;
  assert.deepEqual([h.hechos_semana, h.racha, h.toca_hoy, h.en_riesgo], [3, 3, false, false]);
});

test("meta semanal: en curso y alcanzable no rompe la racha ni avisa", () => {
  // miércoles 16 sin marcar hoy: 2 de 3, quedan 5 días para 1 vez más
  const h = cumplimientoDeHabitos([...cerradas, ...marcas("2026-12-14", "2026-12-15")], leer3, "2026-12-16")[0]!;
  assert.deepEqual([h.hechos_semana, h.racha, h.toca_hoy, h.en_riesgo], [2, 2, false, false]);
});

test("meta semanal: solo avisa cuando faltan tantas veces como días quedan", () => {
  // domingo 20 con 2 de 3: queda hoy y falta 1 → hay que marcarlo hoy y la racha de 2 semanas está en riesgo
  const h = cumplimientoDeHabitos([...cerradas, ...marcas("2026-12-14", "2026-12-15")], leer3, "2026-12-20")[0]!;
  assert.deepEqual([h.racha, h.toca_hoy, h.en_riesgo], [2, true, true]);
  // sábado 19 con 1 de 3: faltan 2 y quedan 2 (sábado y domingo)
  const s = cumplimientoDeHabitos([...cerradas, ...marcas("2026-12-14")], leer3, "2026-12-19")[0]!;
  assert.deepEqual([s.racha, s.toca_hoy], [2, true]);
  // con una racha corta (1 semana) toca hoy pero no se avisa de racha
  assert.equal(cumplimientoDeHabitos(marcas("2026-12-07", "2026-12-09", "2026-12-11", "2026-12-14", "2026-12-15"), leer3, "2026-12-20")[0]!.en_riesgo, false);
});

test("meta semanal: si ya no alcanzan los días, la racha se rompe y no se insiste", () => {
  // domingo 20 con 1 de 3: faltan 2 y solo queda 1 día
  const h = cumplimientoDeHabitos([...cerradas, ...marcas("2026-12-14")], leer3, "2026-12-20")[0]!;
  assert.deepEqual([h.racha, h.toca_hoy, h.en_riesgo], [0, false, false]);
});

test("meta semanal: la semana cruza el año (28-dic a 3-ene) sin cortarse", () => {
  // sábado 2 de enero de 2027: 29, 31 y 1 = 3 de 3; la semana anterior (21 a 27-dic) también cumplió
  const filas = marcas("2026-12-21", "2026-12-23", "2026-12-25", "2026-12-29", "2026-12-31", "2027-01-01");
  const h = cumplimientoDeHabitos(filas, leer3, "2027-01-02")[0]!;
  assert.deepEqual([h.hechos_semana, h.racha], [3, 2]);
});

test("meta semanal: el texto de la etiqueta la define y sin ella no hay meta", () => {
  assert.deepEqual(separarMeta("Leer (3 por semana)"), { etiqueta: "Leer", meta_semanal: 3 });
  assert.deepEqual(separarMeta("Tomé agua"), { etiqueta: "Tomé agua", meta_semanal: null });
  assert.equal(separarMeta("Correr (7 por semana)").meta_semanal, null);
  assert.equal(separarMeta("(2 por semana)").meta_semanal, null);
});

test("lo comido en un día: suma de comidas, y el total de un servicio manda sobre ellas", () => {
  const dia13 = [
    { fecha: "2026-12-13", momento: "Desayuno", calorias: 400, proteina: 20, carbohidratos: 50, grasa: 10 },
    { fecha: "2026-12-13", momento: "Comida", calorias: 700, proteina: 40, carbohidratos: 80, grasa: 20 },
    { fecha: "2026-12-13", momento: "Cena", calorias: 300 },
  ];
  assert.deepEqual(totalDelDia(dia13, "2026-12-13"), { macros: { calorias: 1400, proteina: 60, carbohidratos: 130, grasa: 30 }, renglones: 3, parcial: false });
  const con = [...dia13, { fecha: "2026-12-13", momento: "Día", calorias: 2100, proteina: 120, parcial: true }];
  assert.deepEqual(totalDelDia(con, "2026-12-13"), { macros: { calorias: 2100, proteina: 120, carbohidratos: null, grasa: null }, renglones: 1, parcial: true });
  assert.equal(totalDelDia(dia13, "2026-12-14"), null);
});

test("la meta que rige es la de «desde» más reciente que no pase del día", () => {
  const metas = [{ tipo: "calorias", valor: 2000, desde: "2026-11-01" }, { tipo: "calorias", valor: 1800, desde: "2026-12-10" }, { tipo: "calorias", valor: 1500, desde: "2027-01-01" }, { tipo: "proteina", valor: 120 }];
  assert.equal(metaVigente(metas, "calorias", "2026-12-05")?.valor, 2000);
  assert.equal(metaVigente(metas, "calorias", "2026-12-13")?.valor, 1800);
  assert.equal(metaVigente(metas, "calorias", "2026-10-01"), null);
  assert.equal(metaVigente(metas, "proteina", "2026-10-01")?.valor, 120);
});

test("calorías contra objetivo: hoy, lo que queda y el promedio de los 7 días cerrados anteriores (sin parciales, con 3 o más)", () => {
  const metas = [{ tipo: "calorias", valor: 2000, desde: "2026-11-01" }, { tipo: "calorias", valor: 1800, desde: "2026-12-10" }, { tipo: "proteina", valor: 120 }];
  const c = (fecha: string, calorias: number, extra = {}) => ({ fecha, momento: "Día", calorias, ...extra });
  const comidas = [c("2026-12-10", 2000), c("2026-12-11", 1800), c("2026-12-12", 2200), c("2026-12-13", 500, { parcial: true }), c("2026-12-14", 300, { parcial: true })];
  const a = alimentacion(comidas, metas, "2026-12-14");
  // hoy 300 de 1800: quedan 1500; (2000 + 1800 + 2200) / 3 = 2000 en 3 días (el 13 es parcial y no entra)
  assert.equal(a.hoy!.restante_calorias, 1500);
  assert.equal(a.hoy!.objetivo.calorias, 1800);
  assert.equal(a.hoy!.objetivo.proteina, 120);
  assert.equal(a.hoy!.consumido.proteina, null);
  assert.deepEqual(a.promedio_7, { calorias: 2000, proteina: null, carbohidratos: null, grasa: null, dias: 3 });
  assert.deepEqual(a.serie.map((p) => p.valor), [2000, 1800, 2200, 500, 300]);
  assert.deepEqual(a.objetivo_serie.map((p) => p.valor), [1800, 1800, 1800, 1800, 1800]);
  // con solo dos días cerrados no hay promedio
  assert.equal(alimentacion(comidas.slice(0, 2), metas, "2026-12-14").promedio_7, null);
  assert.equal(alimentacion([], metas, "2026-12-14").hoy, null);
});

test("sueño y pasos: promedio de los 7 días anteriores, sin parciales ni sueños de menos de 4 horas sin confirmar", () => {
  const f = [
    { fecha: "2026-12-07", sueno_min: 420 },
    { fecha: "2026-12-08", sueno_min: 480 },
    { fecha: "2026-12-09", sueno_min: 120 },
    { fecha: "2026-12-10", sueno_min: 120, confirmado: true },
    { fecha: "2026-12-11", sueno_min: 450, parcial: true },
    { fecha: "2026-12-13", sueno_min: 360 },
    { fecha: "2026-12-14", sueno_min: 100 },
  ];
  // entran 420, 480, 120 (confirmado) y 360: 1380 / 4 = 345
  assert.deepEqual(promedioDeMetrica(f, "sueno_min", "2026-12-14"), { valor: 345, dias: 4 });
  assert.equal(promedioDeMetrica(f.slice(0, 3), "sueno_min", "2026-12-14"), null);
  assert.equal(promedioDeMetrica(f, "pasos", "2026-12-14"), null);
});

test("metaVigente y los cálculos no mutan lo que reciben", () => {
  const filas = [{ fecha: "2026-12-02", kilos: 79 }, { fecha: "2026-12-01", kilos: 80 }];
  const copia = JSON.stringify(filas);
  tendenciaDelPeso(filas, "2026-12-10");
  unoPorDia(filas);
  assert.equal(JSON.stringify(filas), copia);
});

test("un día cuenta como activo con entreno o con 7,000 pasos", () => {
  const entrenos = [{ fecha: "2026-12-01", minutos: 30 }] as EntrenoDe[];
  const metricas = [{ fecha: "2026-12-02", pasos: 10000 }, { fecha: "2026-12-03", pasos: 6999 }, { fecha: "2026-12-01", pasos: 8000 }];
  assert.deepEqual(fechasActivas(entrenos, metricas, "2026-12-01", "2026-12-31"), ["2026-12-01", "2026-12-02"]);
});

test("los kilos de la tendencia salen redondeados a 0.1", () => {
  const filas = [0, 3, 6, 9, 12].map((i) => ({ fecha: `2026-12-${String(i + 1).padStart(2, "0")}`, kilos: 80.123 + i * 0.0777 }));
  const t = tendenciaDelPeso(filas, "2026-12-13");
  const uno = (n: number) => Math.round(n * 10) / 10 === n;
  assert.ok(uno(t.ultimo!.kg) && uno(t.tendencia_kg!) && t.puntos.every((p) => uno(p.kg) && (p.tendencia === null || uno(p.tendencia))));
});

test("progreso de un ejercicio: mejor peso por día, 1RM, récord con su primer día y las últimas 5 sesiones; nombres sin acentos ni mayúsculas", () => {
  const dom = (id: string, fecha: string, nombre: string, series: { peso_kg: number; repeticiones: number; tipo?: string }[]): EntrenoDe => fuerza(id, fecha, { ejercicios: [{ id: `${id}x`, nombre, series }] });
  const es = [
    dom("a", "2026-12-01", "Press de banca", [{ peso_kg: 80, repeticiones: 5 }]),
    dom("b", "2026-12-03", "PRESS DE BANCA", [{ peso_kg: 90, repeticiones: 3 }, { peso_kg: 100, repeticiones: 1, tipo: "calentamiento" }]),
    dom("c", "2026-12-05", "press de bancá", [{ peso_kg: 90, repeticiones: 3 }]),
    dom("d", "2026-12-07", "Press de banca", [{ peso_kg: 60, repeticiones: 15 }]),
    dom("e", "2026-12-09", "Press de banca", [{ peso_kg: 70, repeticiones: 10 }]),
    dom("f", "2026-12-11", "Press de banca", [{ peso_kg: 75, repeticiones: 8 }]),
    dom("g", "2026-12-12", "Sentadilla", [{ peso_kg: 120, repeticiones: 5 }]),
  ];
  // 80×5 → 93.33; 90×3 → 90 × 1.1 = 99; el calentamiento de 100 no cuenta; 60×15 no da 1RM; 70×10 → 93.33; 75×8 → 95
  const p = progresoDeEjercicio(es, "press de banca", "2026-12-14")!;
  assert.equal(p.medida, "peso");
  assert.equal(p.sesiones, 6);
  assert.deepEqual(p.puntos.map((x) => x.valor), [80, 90, 90, 60, 70, 75]);
  assert.deepEqual(p.rm.map((x) => x.valor), [93.33, 99, 99, 93.33, 95]);
  // el récord de 90 kg se logró el día 3; el día 5 empata y no lo mueve
  assert.deepEqual(p.record, { valor: 90, reps: 3, fecha: "2026-12-03" });
  assert.deepEqual(p.ultimas.map((x) => x.fecha), ["2026-12-11", "2026-12-09", "2026-12-07", "2026-12-05", "2026-12-03"]);
  assert.deepEqual(p.ultimas[4]!.series, [{ peso_kg: 90, repeticiones: 3, duracion_seg: null }]);
  // mañana no cuenta hoy
  assert.equal(progresoDeEjercicio(es, "Sentadilla", "2026-12-11"), null);
});

test("progreso con una sola sesión, sin peso (repeticiones y duración) y sin datos", () => {
  const uno = progresoDeEjercicio([fuerza("a", "2026-12-01", { ejercicios: [{ id: "x", nombre: "Sentadilla", series: [{ peso_kg: 100, repeticiones: 5 }] }] })], "sentadilla", "2026-12-14")!;
  assert.equal(uno.sesiones, 1);
  assert.equal(uno.puntos.length, 1);
  assert.deepEqual(uno.record, { valor: 100, reps: 5, fecha: "2026-12-01" });
  const dominadas = progresoDeEjercicio([fuerza("a", "2026-12-01", { ejercicios: [{ id: "x", nombre: "Dominadas", series: [{ peso_kg: 0, repeticiones: 6 }] }] }), fuerza("b", "2026-12-08", { ejercicios: [{ id: "y", nombre: "Dominadas", series: [{ peso_kg: 0, repeticiones: 8 }, { peso_kg: 0, repeticiones: 7 }] }] })], "Dominadas", "2026-12-14")!;
  assert.equal(dominadas.medida, "repeticiones");
  assert.deepEqual(dominadas.puntos.map((x) => x.valor), [6, 8]);
  assert.deepEqual(dominadas.rm, []);
  assert.deepEqual(dominadas.record, { valor: 8, reps: 8, fecha: "2026-12-08" });
  const plancha = progresoDeEjercicio([fuerza("a", "2026-12-01", { ejercicios: [{ id: "x", nombre: "Plancha", series: [{ duracion_seg: 45 }, { duracion_seg: 60 }] as never }] })], "Plancha", "2026-12-14")!;
  assert.equal(plancha.medida, "duracion");
  assert.equal(plancha.record!.valor, 60);
  // área sin entrenos, o un ejercicio que nunca se hizo
  assert.equal(progresoDeEjercicio([], "Sentadilla", "2026-12-14"), null);
  assert.equal(progresoDeEjercicio([fuerza("a", "2026-12-01", { ejercicios: [{ id: "x", nombre: "Sentadilla", series: [{}] }] })], "Sentadilla", "2026-12-14"), null);
});
