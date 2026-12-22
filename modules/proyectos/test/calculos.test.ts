import assert from "node:assert/strict";
import { test } from "node:test";
import { type Anotacion, type Hito, type Proyecto, type Tarea, avanceReal, bloqueadaPor, bloqueos, cargaDeLaSemana, diasDeAtraso, diasEnEtapa, filasDeProyectos, lunesDe, proximas, siguienteRepeticion, sumarDias, ultimaActividad } from "../src/calculos.ts";

// Cifras inventadas y hechas a mano. Hoy es miércoles 2026-12-16: la semana va del lunes 14 al domingo 20.
const HOY = "2026-12-16";

const proyecto = (id: string, nombre: string, etapa: string, extra: Partial<Proyecto> = {}): Proyecto => ({ id, nombre, etapa, avance: null, inicio: null, objetivo: null, etapa_desde: null, siguiente: null, descripcion: null, enlace: null, portada: null, favorito: false, creado: "2026-10-01", ...extra });
const tarea = (id: string, extra: Partial<Tarea> = {}): Tarea => ({ id, tarea: id, proyecto: "p1", hecha: false, hecha_el: null, vence: null, prioridad: null, estado: null, depende_de: null, horas: null, repite: null, repite_dia: null, ...extra });
const hito = (id: string, extra: Partial<Hito> = {}): Hito => ({ id, hito: id, proyecto: "p1", fecha: "2026-12-31", cumplido: false, cumplido_el: null, ...extra });
const nota = (id: string, fecha: string, horas: number | null, proyecto: string | null = "p1"): Anotacion => ({ id, fecha, proyecto, horas });

// p1: ocho tareas (cuatro hechas), dos hitos (uno cumplido). t4 espera a t3 y t6 espera a t4.
const tareas: Tarea[] = [
  tarea("a", { hecha: true, hecha_el: "2026-12-01" }),
  tarea("b", { hecha: true, hecha_el: "2026-12-05" }),
  tarea("c", { hecha: true, hecha_el: "2026-12-10" }),
  tarea("d", { hecha: true, hecha_el: "2026-12-12" }),
  tarea("t3", { vence: "2026-12-12", prioridad: "Alta" }),
  tarea("t4", { vence: "2026-12-17", depende_de: "t3", horas: 2 }),
  tarea("t5", { vence: "2026-12-18", horas: 3, prioridad: "Media" }),
  tarea("t6", { vence: "2026-12-19", depende_de: "t4" }),
];
const hitos: Hito[] = [hito("h1", { cumplido: true, cumplido_el: "2026-11-30", fecha: "2026-11-30" }), hito("h2")];

test("avance real: 4 de 8 tareas es 50 %, 1 de 2 hitos es 50 %, y el real es el promedio", () => {
  const a = avanceReal(tareas, hitos, 70);
  assert.deepEqual(a.tareas, { hechas: 4, total: 8 });
  assert.deepEqual(a.hitos, { cumplidos: 1, total: 2 });
  assert.equal(a.por_tareas, 50);
  assert.equal(a.por_hitos, 50);
  assert.equal(a.real, 50);
  // dice 70 y hay 50: se declara de más
  assert.equal(a.desfase, 20);
});

test("avance real: con un solo origen vale ese; sin ninguno no hay número", () => {
  // 1 de 3 tareas, sin hitos: 33 %
  assert.equal(avanceReal([{ hecha: true }, { hecha: false }, { hecha: false }], []).real, 33);
  // 3 de 4 hitos, sin tareas: 75 %
  assert.equal(avanceReal([], [{ cumplido: true }, { cumplido: true }, { cumplido: true }, { cumplido: false }]).real, 75);
  // 1 de 4 tareas (25) y 1 de 2 hitos (50): 37.5 sube a 38
  assert.equal(avanceReal([{ hecha: true }, { hecha: false }, { hecha: false }, { hecha: false }], [{ cumplido: true }, { cumplido: false }]).real, 38);
  const nada = avanceReal([], [], 40);
  assert.equal(nada.real, null);
  assert.equal(nada.desfase, null);
});

test("qué bloquea a qué: t3 detiene a t4 y, por él, a t6; lo hecho o archivado no detiene", () => {
  const b = bloqueos(tareas);
  assert.deepEqual(b.map((x) => [x.tarea.id, x.directas.map((t) => t.id), x.arrastra]), [["t3", ["t4"], 2], ["t4", ["t6"], 1]]);
  const porId = new Map(tareas.map((t) => [t.id, t]));
  assert.equal(bloqueadaPor(porId.get("t4")!, porId)?.id, "t3");
  assert.equal(bloqueadaPor(porId.get("t5")!, porId), null);
  // t3 hecha: t4 queda libre
  const hechaT3 = tareas.map((t) => (t.id === "t3" ? { ...t, hecha: true } : t));
  assert.equal(bloqueadaPor(hechaT3.find((t) => t.id === "t4")!, new Map(hechaT3.map((t) => [t.id, t]))), null);
  // una dependencia que ya no está (archivada) no detiene
  assert.equal(bloqueadaPor(tarea("x", { depende_de: "fantasma" }), new Map()), null);
  // un ciclo (que la base no deja) no cuelga el cálculo
  const ciclo = [tarea("u", { depende_de: "v" }), tarea("v", { depende_de: "u" })];
  assert.deepEqual(bloqueos(ciclo).map((x) => x.arrastra), [1, 1]);
});

test("lo que sigue: las abiertas que nada detiene, las vencidas primero", () => {
  assert.deepEqual(proximas(tareas).map((t) => t.id), ["t3", "t5"]);
  // dos con la misma fecha: la de más prioridad antes
  const dos = [tarea("baja", { vence: "2026-12-20", prioridad: "Baja" }), tarea("alta", { vence: "2026-12-20", prioridad: "Alta" }), tarea("sin-fecha")];
  assert.deepEqual(proximas(dos).map((t) => t.id), ["alta", "baja", "sin-fecha"]);
});

test("atraso: los días que una tarea se pasó de su fecha; lo hecho o sin fecha no cuenta", () => {
  assert.equal(diasDeAtraso("2026-12-12", false, HOY), 4);
  assert.equal(diasDeAtraso(HOY, false, HOY), null);
  assert.equal(diasDeAtraso("2026-12-17", false, HOY), null);
  assert.equal(diasDeAtraso("2026-12-12", true, HOY), null);
  assert.equal(diasDeAtraso(null, false, HOY), null);
});

test("carga de la semana: 3 tareas, 5 horas estimadas (una sin estimar) y una que viene de antes", () => {
  const c = cargaDeLaSemana(tareas, [nota("1", "2026-12-14", 2.5), nota("2", "2026-12-15", 1), nota("3", "2026-12-10", 4), nota("4", "2026-12-17", 9)], HOY);
  assert.equal(c.desde, "2026-12-14");
  assert.equal(c.hasta, "2026-12-20");
  assert.equal(c.tareas, 3);
  assert.equal(c.horas, 5);
  assert.equal(c.sin_estimar, 1);
  assert.equal(c.atrasadas_antes, 1);
  assert.deepEqual(c.por_dia.map((d) => d.tareas), [0, 0, 0, 1, 1, 1, 0]);
  assert.deepEqual(c.por_dia.map((d) => d.horas), [0, 0, 0, 2, 3, 0, 0]);
  // solo lo anotado hasta hoy y dentro de la semana: 2.5 + 1
  assert.equal(c.horas_anotadas, 3.5);
});

test("fechas: el lunes de un domingo es seis días antes", () => {
  assert.equal(lunesDe("2026-12-20"), "2026-12-14");
  assert.equal(lunesDe("2026-12-14"), "2026-12-14");
  assert.equal(sumarDias("2026-12-31", 1), "2027-01-01");
});

test("proyectos dormidos: 26 días sin nada es dormido; en pausa o lanzado no; una fecha futura no es actividad", () => {
  const ps = [
    proyecto("p1", "App", "Construcción", { avance: 70 }),
    proyecto("p2", "Sitio", "Construcción"),
    proyecto("p3", "Viejo", "En pausa"),
    proyecto("p4", "Listo", "Lanzado"),
    proyecto("p5", "Planeado", "Diseño", { inicio: "2027-02-01", creado: "2026-12-10" }),
  ];
  const bit = [nota("1", "2026-12-15", 1, "p1"), nota("2", "2026-11-20", 2, "p2")];
  const f = Object.fromEntries(filasDeProyectos(ps, tareas, hitos, bit, HOY).map((x) => [x.proyecto.id, x]));
  assert.equal(f.p1!.ultima_actividad, "2026-12-15");
  assert.equal(f.p1!.dias_sin_actividad, 1);
  assert.equal(f.p1!.dormido, false);
  assert.equal(f.p2!.ultima_actividad, "2026-11-20");
  assert.equal(f.p2!.dias_sin_actividad, 26);
  assert.equal(f.p2!.dormido, true);
  // creado el 1 de octubre y sin nada más: 76 días, pero en pausa no es dormido
  assert.equal(f.p3!.dias_sin_actividad, 76);
  assert.equal(f.p3!.dormido, false);
  assert.equal(f.p4!.dormido, false);
  // el inicio planeado para febrero no cuenta: manda el alta del día 10
  assert.equal(f.p5!.ultima_actividad, "2026-12-10");
  assert.equal(f.p5!.dormido, false);
  // un umbral propio: con 1 día, p1 ya está dormido
  assert.equal(filasDeProyectos(ps, tareas, hitos, bit, HOY, 1).find((x) => x.proyecto.id === "p1")!.dormido, true);
});

test("fila de proyecto: abiertas, atrasadas, bloqueadas y el próximo hito", () => {
  const [f] = filasDeProyectos([proyecto("p1", "App", "Construcción", { avance: 70 })], tareas, hitos, [], HOY);
  assert.equal(f!.abiertas, 4);
  // solo t3 se pasó (t4 vence mañana)
  assert.equal(f!.atrasadas, 1);
  // t4 espera a t3 y t6 espera a t4
  assert.equal(f!.bloqueadas, 2);
  assert.equal(f!.proximo_hito?.id, "h2");
  assert.equal(f!.avance.desfase, 20);
  // la tarea hecha más reciente es del 12
  assert.equal(f!.ultima_actividad, "2026-12-12");
});

test("última actividad toma lo más reciente entre bitácora, tareas hechas, hitos cumplidos y etapa", () => {
  const p = proyecto("p1", "App", "Pruebas", { etapa_desde: "2026-12-13" });
  assert.equal(ultimaActividad(p, tareas, hitos, [], HOY), "2026-12-13");
  assert.equal(ultimaActividad(p, tareas, hitos, [nota("1", "2026-12-15", 1)], HOY), "2026-12-15");
});

test("días en la etapa", () => {
  assert.equal(diasEnEtapa({ etapa_desde: "2026-12-10" }, HOY), 6);
  assert.equal(diasEnEtapa({ etapa_desde: null }, HOY), null);
  assert.equal(diasEnEtapa({ etapa_desde: "2027-01-01" }, HOY), null);
});

test("actividad real: el alta no cuenta; sin nada más es null", () => {
  const ps = [proyecto("pi", "Importado", "Construcción"), proyecto("pn", "Con notas", "Construcción")];
  const bit = [nota("1", "2026-12-15", 1, "pn")];
  const f = Object.fromEntries(filasDeProyectos(ps, [], [], bit, HOY).map((x) => [x.proyecto.id, x]));
  assert.equal(f.pi!.actividad_real, null);
  assert.equal(f.pi!.ultima_actividad, "2026-10-01");
  assert.equal(f.pn!.actividad_real, "2026-12-15");
});

test("siguienteRepeticion: cada periodo, siempre después del día en que se hizo", () => {
  const f = (v: string, r: string, h: string, dia: number | null = null) => siguienteRepeticion(v, r, h, dia)?.vence;
  assert.equal(f("2026-12-16", "Cada semana", "2026-12-16"), "2026-12-23");
  assert.equal(f("2026-12-16", "Cada dos semanas", "2026-12-16"), "2026-12-30");
  assert.equal(f("2026-12-22", "Cada mes", "2026-12-22"), "2027-01-22");
  assert.equal(f("2026-12-22", "Cada año", "2026-12-22"), "2027-12-22");
  // hecha antes de tiempo: la siguiente es la que sigue, no la misma
  assert.equal(f("2026-12-30", "Cada semana", "2026-12-16"), "2027-01-06");
  assert.equal(siguienteRepeticion("2026-12-16", "A veces", "2026-12-16"), null);
});

test("siguienteRepeticion: atrasada varias veces salta a la que sigue, sin crear una por cada atraso", () => {
  assert.equal(siguienteRepeticion("2026-11-25", "Cada semana", "2026-12-16")?.vence, "2026-12-23");
  assert.equal(siguienteRepeticion("2026-09-10", "Cada mes", "2026-12-16")?.vence, "2027-01-10");
  assert.equal(siguienteRepeticion("2024-02-29", "Cada año", "2026-12-16")?.vence, "2027-02-28");
});

test("siguienteRepeticion: el 31 cae en el último día del mes corto y vuelve al 31 en los largos", () => {
  const ene = siguienteRepeticion("2026-01-31", "Cada mes", "2026-01-31")!;
  assert.deepEqual(ene, { vence: "2026-02-28", dia: 31 });
  const mar = siguienteRepeticion(ene.vence, "Cada mes", "2026-02-28", ene.dia)!;
  assert.deepEqual(mar, { vence: "2026-03-31", dia: 31 });
  assert.equal(siguienteRepeticion("2026-03-31", "Cada mes", "2026-03-31", 31)?.vence, "2026-04-30");
  // bisiesto: el 29 de febrero vuelve cada cuatro años y cae en el 28 los demás
  const feb = siguienteRepeticion("2028-02-29", "Cada año", "2028-02-29")!;
  assert.deepEqual(feb, { vence: "2029-02-28", dia: 29 });
  assert.equal(siguienteRepeticion(feb.vence, "Cada año", "2029-02-28", feb.dia)?.vence, "2030-02-28");
  assert.equal(siguienteRepeticion("2031-02-28", "Cada año", "2031-02-28", 29)?.vence, "2032-02-29");
  // si alguien movió la fecha a mano, el día guardado ya no vale
  assert.deepEqual(siguienteRepeticion("2026-02-10", "Cada mes", "2026-02-10", 31), { vence: "2026-03-10", dia: 10 });
  // atrasada: de enero 31 a febrero, marzo y abril, sin quedarse en 28
  assert.equal(siguienteRepeticion("2026-01-31", "Cada mes", "2026-03-15")?.vence, "2026-03-31");
});
