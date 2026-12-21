import assert from "node:assert/strict";
import { test } from "node:test";
import { type Source, computeBlock, validateDashboard } from "@nodo/blocks";
import { colecciones } from "../src/esquema.ts";
import { type Fila, desdeFilas } from "../src/leer.ts";
import { calcularResumen, paraBloques } from "../src/resumen.ts";
import { tablerosProyectos } from "../src/tableros.ts";
import { avisosProyectos } from "../src/avisos.ts";

// Los tableros y el resumen sin base: datos inventados con cifras hechas a mano. Hoy es miércoles 2026-12-16.
const HOY = "2026-12-16";
const ids = Object.fromEntries(Object.keys(colecciones).map((k, i) => [k, `00000000-0000-7000-8000-00000000000${i + 1}`]));
const fila = (clave: string, id: string, data: Record<string, unknown>, creado = "2026-10-01"): Fila => ({ id, collection_id: ids[clave]!, version: 1, data, created_at: new Date(`${creado}T12:00:00Z`) });

const filas: Fila[] = [
  fila("proyectos", "p1", { nombre: "App", etapa: "Construcción", avance: 70, etapa_desde: "2026-12-01" }),
  fila("proyectos", "p2", { nombre: "Sitio", etapa: "Diseño" }),
  fila("proyectos", "p3", { nombre: "Viejo", etapa: "En pausa" }),
  fila("proyectos", "p4", { nombre: "Listo", etapa: "Lanzado", avance: 100 }),
  ...["a", "b", "c", "d"].map((x, i) => fila("tareas", x, { tarea: x, proyecto: "p1", hecha: true, hecha_el: `2026-12-0${i + 1}` })),
  fila("tareas", "t3", { tarea: "Conectar la búsqueda", proyecto: "p1", hecha: false, vence: "2026-12-12", prioridad: "Alta" }),
  fila("tareas", "t4", { tarea: "Probar con datos", proyecto: "p1", hecha: false, vence: "2026-12-17", depende_de: "t3", horas: 2 }),
  fila("tareas", "t5", { tarea: "Pantalla de ajustes", proyecto: "p1", hecha: false, vence: "2026-12-18", horas: 3 }),
  fila("tareas", "t6", { tarea: "Publicar", proyecto: "p1", hecha: false, vence: "2026-12-19", depende_de: "t4" }),
  fila("hitos", "h1", { hito: "Prototipo", proyecto: "p1", fecha: "2026-11-30", cumplido: true, cumplido_el: "2026-11-30" }),
  fila("hitos", "h2", { hito: "Primera versión", proyecto: "p1", fecha: "2026-12-31", cumplido: false }),
  fila("bitacora", "n1", { fecha: "2026-12-15", proyecto: "p1", entrada: "Conecté la base", horas: 2.5 }),
  fila("bitacora", "n2", { fecha: "2026-11-20", proyecto: "p2", entrada: "Bocetos", horas: 1 }),
  fila("ideas", "i1", { idea: "Un recetario", interes: "Mucho" }),
  fila("ideas", "i2", { idea: "Otra", interes: "Poco" }),
];
const datos = desdeFilas("area", ids, filas);

test("el resumen: avance real, atrasado, bloqueos, lo que sigue, la semana y los dormidos", () => {
  const r = calcularResumen(datos, HOY);
  const app = r.proyectos.find((p) => p.nombre === "App")!;
  // 4 de 8 tareas y 1 de 2 hitos: 50 y 50
  assert.deepEqual([app.avance_por_tareas, app.avance_por_hitos, app.avance_real, app.avance_declarado, app.desfase], [50, 50, 50, 70, 20]);
  assert.deepEqual([app.tareas_abiertas, app.atrasadas, app.bloqueadas], [4, 1, 2]);
  assert.equal(app.dias_en_etapa, 15);
  assert.deepEqual(app.proximo_hito, { hito: "Primera versión", fecha: "2026-12-31" });
  // los activos primero (por etapa), los lanzados y en pausa al final
  assert.deepEqual(r.proyectos.map((p) => p.nombre), ["Sitio", "App", "Listo", "Viejo"]);
  assert.deepEqual(r.por_etapa, { Idea: 0, Diseño: 1, Construcción: 1, Pruebas: 0, Lanzado: 1, "En pausa": 1 });
  assert.deepEqual(r.atrasado.tareas.map((t) => [t.que, t.dias]), [["Conectar la búsqueda", 4]]);
  assert.deepEqual(r.atrasado.hitos, []);
  assert.deepEqual(r.bloqueos.map((b) => [b.que, b.bloquea, b.arrastra]), [["Conectar la búsqueda", ["Probar con datos"], 2], ["Probar con datos", ["Publicar"], 1]]);
  assert.deepEqual(r.proximas.map((t) => t.que), ["Conectar la búsqueda", "Pantalla de ajustes"]);
  assert.deepEqual([r.semana.tareas, r.semana.horas, r.semana.sin_estimar, r.semana.atrasadas_antes, r.semana.horas_anotadas], [3, 5, 1, 1, 2.5]);
  // el sitio lleva 26 días sin nada (su última anotación es del 20 de noviembre); el proyecto en pausa no cuenta como dormido
  assert.deepEqual(r.dormidos.map((d) => [d.nombre, d.dias]), [["Sitio", 26]]);
  assert.deepEqual([r.pausados, r.ideas, r.tareas_abiertas], [1, { total: 2, con_mucho_interes: 1 }, 4]);
});

test("activos cuenta solo los que están en marcha: ni las ideas, ni lanzados, ni en pausa", () => {
  const etapas = [["Idea", "Uno"], ["Idea", "Dos"], ["Diseño", "Tres"], ["Pruebas", "Cuatro"], ["Lanzado", "Cinco"], ["En pausa", "Seis"]];
  const solo = desdeFilas("area", ids, etapas.map(([etapa, nombre], i) => fila("proyectos", `q${i}`, { nombre, etapa })));
  const r = calcularResumen(solo, HOY);
  assert.deepEqual([r.activos, r.en_idea, r.pausados], [2, 2, 1]);
});

test("los tres tableros son válidos y cada bloque se calcula sin error", () => {
  const resumenes = paraBloques(calcularResumen(datos, HOY), datos);
  const fuentes = (c: string): Source | undefined => {
    const clave = Object.keys(ids).find((k) => ids[k] === c);
    if (!clave) return undefined;
    const nombres: Record<string, string> = Object.fromEntries(datos.proyectos.map((p) => [p.id, p.d.nombre]));
    return { esquema: { campos: colecciones[clave]!.campos, orden: Object.keys(colecciones[clave]!.campos) }, etiquetas: nombres, registros: filas.filter((f) => f.collection_id === c).map((f) => ({ id: f.id, version: f.version, datos: f.data, creado: f.created_at.toISOString() })) };
  };
  const tableros = tablerosProyectos(ids);
  assert.equal(tableros.length, 3);
  const tipos = new Set<string>();
  for (const t of tableros) {
    const def = validateDashboard(t.definicion);
    for (const b of def.bloques) {
      tipos.add(b.tipo);
      const d = computeBlock(b, fuentes, HOY, resumenes);
      assert.equal(d.estado, "ok", `${t.nombre} / ${b.id}: ${JSON.stringify(d)}`);
    }
  }
  // el catálogo completo: los once tipos de bloque
  assert.deepEqual([...tipos].sort(), ["barras", "calendario", "cifra", "comparacion", "composicion", "fichas", "linea", "lista", "mapa", "progreso", "tira"]);
});

test("la hoja principal dice lo que sigue y lo atrasado con las cifras del resumen", () => {
  const resumenes = paraBloques(calcularResumen(datos, HOY), datos);
  const [hoy] = tablerosProyectos(ids);
  const def = validateDashboard(hoy!.definicion);
  const fuentes = () => undefined;
  const bloque = (id: string) => computeBlock(def.bloques.find((b) => b.id === id)!, fuentes, HOY, resumenes) as any;
  assert.equal(bloque("sigue").valor, 4);
  assert.deepEqual(bloque("cifras").cifras.map((c: any) => [c.titulo, c.valor]), [["Abiertas", 4], ["Atrasadas", 1], ["Bloqueadas", 2], ["Dormidos", 1]]);
  assert.deepEqual(bloque("atrasadas").filas.map((f: any) => f.valores.que), ["Conectar la búsqueda"]);
  // solo entran al avance los proyectos con tareas o hitos y aún en marcha: App (50 %)
  assert.deepEqual(bloque("avance").filas.map((f: any) => [f.etiqueta, f.valor, f.meta]), [["App", 50, 100]]);
  assert.deepEqual(bloque("semana").barras.map((b: any) => b.valor), [0, 0, 0, 1, 1, 1, 0]);
});

// una transacción de mentira: devuelve las colecciones y las filas de arriba
const tx = { query: async (texto: string) => ({ rows: texto.includes("from collections") ? Object.entries(ids).map(([key, id]) => ({ key, id })) : filas }) } as any;
const avisos = (hoy: string) => avisosProyectos.hoy({ tx, userId: "u", area: "area", hoy });

test("avisos: lo que vence hoy, mañana o la última semana, con su proyecto", async () => {
  const p = await avisos(HOY);
  // la tarea que se pasó hace 4 días y la de mañana; la del viernes aún no
  assert.deepEqual(p.map((x) => [x.tipo, x.fecha, x.texto]), [["proyecto_tarea", "2026-12-12", "Conectar la búsqueda (App)"], ["proyecto_tarea", "2026-12-17", "Probar con datos (App)"]]);
  assert.ok(p.every((x) => x.clave.startsWith("proyectos:tarea:")));
  // un hito que llega mañana
  const hito = await avisos("2026-12-30");
  assert.ok(hito.some((x) => x.tipo === "proyecto_hito" && x.texto === "Primera versión (App)" && x.fecha === "2026-12-31"));
});

test("avisos: los proyectos dormidos solo se recuerdan los lunes", async () => {
  // el miércoles, nada de dormidos
  assert.deepEqual((await avisos(HOY)).filter((x) => x.tipo === "proyecto_dormido"), []);
  // el lunes 14: el sitio lleva 24 días sin nada; la app se movió (lo anotado el 15 aún no cuenta ese lunes)
  const lunes = await avisos("2026-12-14");
  assert.deepEqual(lunes.filter((x) => x.tipo === "proyecto_dormido").map((x) => [x.texto, x.clave]), [["Sitio", "proyectos:dormido:p2:2026-12-14"]]);
});

test("avisos: los tipos son los que el módulo declara", () => {
  assert.deepEqual(avisosProyectos.tipos.map((t) => t.id), ["proyecto_tarea", "proyecto_hito", "proyecto_dormido"]);
});
