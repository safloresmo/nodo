import assert from "node:assert/strict";
import { test } from "node:test";
import { type FilaProyecto, agrupar, inicialDe, nombreLegible, sinTrabajo, tonoDe, ultimaActividad } from "../src/proyectos/logica.ts";

const fila = (nombre: string, etapa: string, extra: Partial<FilaProyecto> = {}): FilaProyecto => ({ proyecto: nombre, version: 1, nombre, etapa, favorito: false, con_portada: false, descripcion: null, enlace: null, actividad_real: null, dormido: false, tareas_abiertas: 0, ...extra });

test("el nombre se lee sin guiones y el dato no cambia", () => {
  assert.equal(nombreLegible("3-demo"), "3 demo");
  assert.equal(nombreLegible("mi_app--temas"), "mi app temas");
  assert.equal(nombreLegible("MC"), "MC");
  assert.equal(nombreLegible("-"), "-");
});

test("inicial y color: estables y de una letra o número", () => {
  assert.equal(inicialDe("3-demo"), "3");
  assert.equal(inicialDe("reglas-uno"), "R");
  assert.equal(inicialDe("  --"), "·");
  assert.equal(tonoDe("Panelverde"), tonoDe("panelverde"));
  assert.ok([1, 2, 3, 4, 5, 6].includes(tonoDe("panelverde")));
  assert.ok(new Set(["panelverde", "juego", "portafolio", "taller", "agenda", "blog", "mc"].map(tonoDe)).size >= 3, "se reparten entre varios colores");
});

test("grupos: fijados, en curso, ideas y diseño, en pausa y lanzados; los vacíos no salen", () => {
  const g = agrupar([fila("b", "Pruebas"), fila("a", "Construcción"), fila("c", "Diseño"), fila("d", "En pausa"), fila("e", "Lanzado"), fila("f", "Idea", { favorito: true })]);
  assert.deepEqual(g.map((x) => [x.clave, x.proyectos.map((p) => p.nombre)]), [["fijados", ["f"]], ["curso", ["a", "b"]], ["ideas", ["c"]], ["pausa", ["d"]], ["lanzados", ["e"]]]);
  assert.deepEqual(g.map((x) => x.plegado), [false, false, false, true, true]);
  assert.deepEqual(agrupar([fila("a", "Pruebas")]).map((x) => x.clave), ["curso"]);
});

test("buscar: sin importar mayúsculas, acentos ni guiones", () => {
  const todos = [fila("3-demo", "Construcción"), fila("Diseño-web", "Construcción"), fila("MC", "Lanzado")];
  assert.deepEqual(agrupar(todos, "3 dem").flatMap((g) => g.proyectos.map((p) => p.nombre)), ["3-demo"]);
  assert.deepEqual(agrupar(todos, "diseno").flatMap((g) => g.proyectos.map((p) => p.nombre)), ["Diseño-web"]);
  assert.deepEqual(agrupar(todos, "zzz"), []);
});

test("última actividad: nunca inventa una fecha", () => {
  assert.equal(ultimaActividad(null, "2026-12-20"), "sin anotar");
  assert.equal(ultimaActividad("2026-12-20", "2026-12-20"), "hoy");
  assert.equal(ultimaActividad("2026-12-19", "2026-12-20"), "ayer");
  assert.equal(ultimaActividad("2026-12-10", "2026-12-20"), "hace 10 días");
  assert.equal(ultimaActividad("2026-09-01", "2026-12-20"), "el 01/09/2026");
});

test("sin trabajo: solo proyectos, nada que contar en los tableros", () => {
  assert.equal(sinTrabajo({ tareas: 0, hitos: 0, bitacora: 0 }), true);
  assert.equal(sinTrabajo({ tareas: 0, hitos: 0, bitacora: 1 }), false);
});
